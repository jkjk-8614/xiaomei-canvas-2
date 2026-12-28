import { move } from '../graph/advancedOptions'
import { resolveOrderedReferenceImages } from '../paint/canvasReferenceImages'
import { CanvasMediaButton, CreativeInputPort, PlannerPorts } from './CreativeInputPort'
import { useContext, useRef, useState } from 'react'
import { api } from '../../../api'
import { IconImageTool, IconTrash } from '../../../components/NavIcons'
import { canvasChatOptions, canvasVideoProviders, videoModelsForProvider } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { ModelFields, NodeImage } from '../graph/CanvasNodeTools'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import type { AdvancedData } from '../graph/advancedTypes'
import { useNodeAction } from '../graph/canvasNodeData'
import { videoSheet } from './canvasVideoAnalysis'
import { canvasVideoOptions, resolveVideoResolution } from './canvasVideoOptions'
import { DramaOutput } from './dramaGraph'
import { dramaAssets, dramaDurations, dramaPrompt, dramaRanges, parseDrama, shotText, supportedSeconds,
  type DramaAsset, type DramaDraft, type DramaPlan, type DramaShot } from './dramaPlan'
import { RemixPreview } from './RemixPreview'
import { useRemixProbe } from './useRemixProbe'
import './VideoCreativeCard.css'
import './drama.css'

export function DramaNode({ id, data }: { id: string; data: AdvancedData }) {
  const remake = data.kind === 'drama_remake'
  const d = data.drama ?? {}
  const action = useNodeAction()
  const deliver = useContext(DramaOutput)
  const controller = useRef<AbortController | null>(null)
  const [progress, setProgress] = useState('')
  const [seekRequest, setSeekRequest] = useState<{ at: number }>()
  const [at, setAt] = useState(0)
  const [focus, setFocus] = useState(0)
  const [result, setResult] = useState('')
  const providers = useWorkbench(state => state.providers)
  const chat = canvasChatOptions(providers, data.textModel)
  const videos = canvasVideoProviders(providers)
  const choice = videos.find(item => item.provider.id === data.imageModel?.providerId) ?? videos[0]
  const provider = choice?.provider
  const model = choice?.models.find(m => m === data.imageModel?.model) ?? choice?.models.at(0) ?? ''
  const source = remake ? data.connected.video?.[0] || d.source || '' : ''
  const probe = useRemixProbe(source)
  const info = probe?.info
  const length = info?.durationSeconds ?? 0
  const seconds = remake ? Math.round(length) : d.seconds ?? 60
  const useClip = remake && !!d.useClip
  const local = d.assets ?? []
  const boundAssets = (connected: AdvancedData['connected']) => {
    const all = dramaAssets(local, connected.image ?? [], d.labels, connected)
    const byPath = new Map(all.map(asset => [asset.path, asset]))
    return resolveOrderedReferenceImages([...byPath.keys()], [], data.imageOrder, data.excludedLinkedPaths)
      .map(path => byPath.get(path)!)
  }
  const assets = boundAssets(data.connected)
  const genre = d.genre ?? '场景带货'
  const complete = remake || !!d.complete
  const lines = complete ? (d.dialogue ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean) : []
  const { caps } = canvasVideoOptions(provider, model, 10, 'auto')
  const aspect = d.aspect && caps.aspects.includes(d.aspect) ? d.aspect : caps.aspects.includes('9:16') ? '9:16' : caps.aspects[0]
  const resolution = resolveVideoResolution(caps, d.resolution)
  const allowed = supportedSeconds(provider ? caps : undefined)
  const pauses = d.pauseSource === source ? d.pauses ?? [] : []
  let durations: number[] = []
  let issue = ''
  try {
    if (remake && (data.connected.video?.length ?? 0) > 1) throw Error('只可连接一条短剧原片')
    if (remake && length > 300) throw Error('原片超过 5 分钟，请先裁剪')
    if (!remake || info) durations = dramaDurations(seconds, allowed, d.split ? d.manual ?? '' : undefined, pauses)
  } catch (e) { issue = e instanceof Error ? e.message : String(e) }
  const ranges = dramaRanges(durations, remake ? length : undefined)
  const plan = d.plan
  const index = plan && focus < plan.shots.length ? focus : 0
  const current = plan?.shots[index]
  const patch = (changes: Partial<AdvancedData>) => { setResult(''); data.onChange?.(id, changes) }
  const update = (changes: Partial<DramaDraft>) => patch({ drama: { ...d, ...changes } })
  const updatePlan = (changes: Partial<DramaPlan>) => { if (plan) update({ plan: { ...plan, ...changes } }) }
  const updateShot = (changes: Partial<DramaShot>) => {
    if (plan) updatePlan({ shots: plan.shots.map((s,i) => i === index ? { ...s, ...changes } : s) })
  }
  function add(paths: string[], role: DramaAsset['role']) {
    const added = [...new Set(paths)].filter(path => !assets.some(a => a.path === path))
    if (added.length) patch({
      drama: { ...d, assets: [...local.filter(item => !added.includes(item.path)), ...added.map(path => ({ path, role, name: '' }))] },
      excludedLinkedPaths: data.excludedLinkedPaths?.filter(path => !added.includes(path)),
    })
  }
  function changeAsset(a: DramaAsset, changes: Partial<DramaAsset>) {
    if (local.some(item => item.path === a.path)) update({ assets: local.map(item => item.path === a.path ? { ...item, ...changes } : item) })
    else update({ labels: { ...d.labels, [a.path]: { role: a.role, name: a.name, ...changes } } })
  }
  function input(images: DramaAsset[], text: string) {
    const brief = [text, data.request, !complete && d.dialogue].filter(Boolean).join('\n').trim()
    return { brief, signature: JSON.stringify([source, length, images.map(a => [a.path,a.role,a.name]), brief, lines, durations, genre, aspect, d.direct, chat.selection.providerId, chat.selection.model]) }
  }
  const stale = !!plan && plan.signature !== input(assets, data.upstreamText ?? '').signature
  async function perform(produce: boolean) {
    const control = new AbortController()
    controller.current = control
    const signal = control.signal
    const runId = crypto.randomUUID()
    const cancel = () => { void api.cancelCanvasChat(runId).catch(() => {}) }
    signal.addEventListener('abort', cancel)
    setResult('')
    try {
      if (issue || !durations.length) throw Error(issue || '请选择有效原片')
      setProgress('检查素材与上游…')
      const fresh = await data.onEnsureUpstream?.()
      signal.throwIfAborted()
      if (remake && (fresh?.connected.video?.[0] || d.source || source) !== source) throw Error('上游原片已变化，请重新核对切点')
      const images = boundAssets(fresh?.connected ?? data.connected)
      const { brief, signature } = input(images, fresh?.upstreamText ?? data.upstreamText ?? '')
      if (!images.some(a => a.role === '人物')) throw Error('请添加人物图或将连入图片标为人物')
      if (!remake && genre.includes('带货') && !images.some(a => a.role === '商品')) throw Error('带货题材需要商品图')
      if (!remake && data.connected.video?.length) throw Error('原片请使用短剧复刻节点，带货节点接收图片和文字')
      if (!remake && !brief && !lines.length) throw Error('请填写剧情、卖点或对白')
      if (!remake && complete && !lines.length) throw Error('完整对白模式需要逐行填写原稿')
      if (produce) {
        if (!deliver || !plan || plan.signature !== signature) throw Error('输入已变化，请重新生成全片策划')
        if (!provider || !model) throw Error('请先配置视频 API 并选择模型')
        if (d.automatic && provider.transport === 'http' && !provider.hasKey) throw Error('请在 API 设置中配置视频平台密钥')
        if (plan.shots.some(s => !s.picture.trim())) throw Error('请补齐各段镜头指令')
        const clips: string[] = []
        for (const [i, range] of ranges.entries()) {
          const options = canvasVideoOptions(provider, model, durations[i], 'auto')
          const limits = options.caps
          if (!supportedSeconds(limits).includes(durations[i]) || (options.yanzu && options.yanzu.duration !== durations[i]))
            throw Error('第 ' + (i+1) + ' 段时长不受支持')
          if (!limits.modes.includes('auto') && !(images.length === 1 && !useClip && limits.modes.includes('image')))
            throw Error('当前模型不支持此参考方式，请更换视频模型')
          if (images.length > limits.maxImages || Number(useClip) > limits.maxVideos || images.length + Number(useClip) > limits.maxTotalReferences)
            throw Error('参考素材超过模型上限，请减少图片、取消原片参考或更换视频模型')
          if (limits.promptLimit && shotText(plan,i,images).length > limits.promptLimit) throw Error('第 ' + (i+1) + ' 段超过提示词上限')
          if (useClip) {
            setProgress('准备原片 ' + (i+1) + '/' + ranges.length)
            clips.push(await api.canvasVideoSegment(source, [range.start, range.end], 'clip'))
            signal.throwIfAborted()
          }
        }
        await deliver(id, { plan, clips, assets: images, automatic: !!d.automatic, aspect, resolution,
          video: { providerId:provider.id, model } }, signal, p => {
          setProgress(p.message)
          if (p.status !== 'running') setResult(p.message)
        })
        if (!d.automatic) setResult('已连接分段视频和合片时间线。请核对各段后生成。')
        return
      }
      const { providerId, model: analysisModel } = chat.selection
      if (!providerId || !analysisModel) throw Error('请配置支持识图的对话平台和模型')
      const imagePaths = images.map(a => a.path)
      let observation = ''
      const base = { providerId, model: analysisModel, runId }
      if (remake) {
        if (d.direct) {
          setProgress('识别原片与对白…')
          const reply = await api.runCanvasVideoBreakdownStream({ ...base, protocol:'auto', videoPath: source,
            userPrompt: '按时间顺序描述画面、角色、动作、场景切换和说话人。逐句转写能听清的对白，标明时间，听不清处标为未知。' })
          if (reply.cancelled || !reply.reply.trim()) throw Error('原片分析未完成')
          observation = reply.reply
        } else {
          setProgress('提取原片采样…')
          const sheet = await videoSheet(source)
          imagePaths.push(sheet.path)
          observation = '最后一张是原片采样图。' + sheet.note
        }
      }
      signal.throwIfAborted()
      setProgress('策划 ' + durations.length + ' 段短剧…')
      const response = await api.runCanvasChatStream({ ...base, imagePaths, maxTokens: 8192,
        userPrompt: dramaPrompt({ remake, genre, assets: images, brief, durations, lines, observation, aspect }) })
      signal.throwIfAborted()
      if (response.cancelled) throw Error('策划已停止')
      const next = parseDrama(response.reply, durations, lines, signature)
      setFocus(0)
      update({ plan: next })
    } finally {
      signal.removeEventListener('abort', cancel)
      controller.current = null
      setProgress('')
    }
  }

  return <div className="nx-node chat-node-card video-creative drama-node">
    <PlannerPorts id={id} data={data} />
    <div className="nx-node-header vc-header">
      <div className="vc-heading">
        <span className="vc-heading-icon" aria-hidden="true">
          <IconImageTool tool={remake ? 'dramaRemake' : 'dramaSell'} size={14} />
        </span>
        <span className="vc-heading-title">{data.title}</span>
      </div>
      <div className="vc-header-right">
        {durations.length > 0 && <span className="vc-header-pill">{durations.length} 段 · {seconds}s</span>}
        <button type="button" className="nodrag vc-delete" aria-label="删除短剧节点" title="删除短剧节点" disabled={action.busy} onClick={() => data.onDelete?.(id)}>
          <IconTrash size={14} />
        </button>
      </div>
    </div>
    <div className="vc-body nodrag nowheel">
      <fieldset disabled={action.busy}>
        <div className="vc-section">
          {remake ? <>
            <div className={`vc-source-bar${source ? ' has-media' : ''}`}>
              <CreativeInputPort id="video" label="连接原片视频" />
              <button type="button" className="vc-chip-btn" disabled={!!data.connected.video?.length} onClick={() => void action.run(async () => {
                const [path] = await api.pickCanvasFiles(false)
                if (!path) return
                if (canvasFileKind(path) !== 'video') throw Error('请选择视频文件')
                setAt(0)
                setSeekRequest(undefined)
                update({ source: path, pauses: [], split: false })
              })}>{data.connected.video?.length ? '已连接原片' : source ? '更换原片' : '选择原片'}</button>
              <CanvasMediaButton pick={data.pickCanvasImages} value={d.source} disabled={!!data.connected.video?.length} apply={source => {
                setAt(0)
                setSeekRequest(undefined)
                update({ source, pauses: [], split: false })
              }} />
              <span className="vc-source-name" title={source}>{source ? fileName(source) : '或连接视频 · 最长 5 分钟'}</span>
            </div>
            {probe?.error && <small role="alert">{probe.error}</small>}
            {info && <RemixPreview key={source} path={source} seconds={length} seekRequest={seekRequest} value={at} change={setAt} large={info.fileSizeBytes > 128*1024*1024} />}
            <div className="vc-grid">
              <label>原片分析<select value={d.direct ? 'direct' : 'frames'} onChange={e => update({ direct: e.target.value === 'direct' })}>
                <option value="frames">抽帧 · 不含音轨</option><option value="direct">整片 · 需视频理解</option></select></label>
              <label>视频生成参考<select value={useClip ? 'clip' : 'images'} onChange={e => update({ useClip:e.target.value === 'clip' })}>
                <option value="images">仅替换图</option><option value="clip">替换图和原片分段</option></select></label>
            </div>
          </> : <div className="vc-grid">
            <label>短剧类型<select value={genre} onChange={e => update({ genre:e.target.value })}>
              {['场景带货','外星人带货','外星人科普','自定义剧情'].map(g => <option key={g}>{g}</option>)}</select></label>
            <label>总时长
              <span className="vc-unit-input">
                <input type="number" min="1" max="300" value={seconds || ''} onChange={e => update({ seconds:Number(e.target.value) })} />
                <em>秒</em>
              </span>
            </label>
          </div>}
        </div>

        <div className="vc-section vc-divider">
          <div className="vc-section-head">
            <CreativeInputPort id="image" label="连接素材图片" />
            <span className="vc-section-title">素材绑定{assets.length > 0 && <span className="vc-count">{assets.length}</span>}</span>
          </div>
          {([['人物','image:person'], ['商品','image:product'], ['固定素材','image:fixed']] as const).map(([role, port]) =>
            <div className="vc-section-head" key={port}>
              <CreativeInputPort id={port} label={'连接' + role + '图片'} />
              <span className="vc-section-title">{role}</span>
              <button type="button" className="vc-chip-btn" onClick={() => void action.run(async () => add(await api.pickImageFiles(true), role))}>+ {role}</button>
              <button type="button" className="vc-chip-btn" onClick={() => data.pickCanvasImages?.([], 20, paths => add(paths, role))}>画布选图</button>
            </div>)}
          <div className="dr-assets">{assets.map((a,i) => <div key={a.path} className="dr-asset-row">
            <NodeImage path={a.path} label={'图'+(i+1)} thumbnail />
            <span className="dr-asset-index">图{i+1}</span>
            <select aria-label={'图'+(i+1)+'用途'} value={a.role} onChange={e => changeAsset(a,{role:e.target.value as DramaAsset['role']})}>
              <option>人物</option><option>商品</option><option>固定素材</option></select>
            <input aria-label={'图'+(i+1)+'说明'} placeholder={a.role === '人物' ? '角色名或替换谁' : '名称与用途'} value={a.name} onChange={e => changeAsset(a,{name:e.target.value})} />
            <div className="dr-order">
              <button type="button" disabled={!i} aria-label={'上移图'+(i+1)}
                onClick={() => patch({ imageOrder: move(assets, i, -1).map(item => item.path) })}>↑</button>
              <button type="button" disabled={i === assets.length - 1} aria-label={'下移图'+(i+1)}
                onClick={() => patch({ imageOrder: move(assets, i, 1).map(item => item.path) })}>↓</button>
              <button type="button" className="dr-asset-remove" aria-label={'移除图'+(i+1)} onClick={() => patch({
                drama: { ...d, assets: local.filter(item => item.path !== a.path) },
                excludedLinkedPaths: [...(data.excludedLinkedPaths ?? []), a.path],
                imageOrder: data.imageOrder?.filter(path => path !== a.path),
              })}>×</button>
            </div>
          </div>)}</div>
        </div>

        <div className="vc-section vc-divider">
          <label>短剧要求
            <textarea aria-label="短剧要求" rows={2} placeholder={remake ? '说明角色、场景替换与改编方向' : '剧情、商品真实卖点、受众和使用场景'} value={data.request ?? ''} onChange={e => patch({request:e.target.value})} />
          </label>
          {!remake && <label>对白模式
            <select aria-label="对白模式" value={complete ? 'full' : 'partial'} onChange={e => update({ complete:e.target.value === 'full' })}>
              <option value="partial">剧情或部分对白 · 允许补写</option><option value="full">完整对白 · 按原句分配</option>
            </select>
          </label>}
          <label>对白原稿
            <textarea aria-label="对白原稿" rows={2} placeholder={remake ? '原片完整对白（可选），每行一次发言。改词请在策划中进行' : '每行一次发言，建议写明角色名'} value={d.dialogue ?? ''} onChange={e => update({dialogue:e.target.value})} />
          </label>
        </div>

        <div className="vc-section vc-divider">
          <ModelFields label="策划" providers={chat.providers} value={chat.selection} onChange={textModel => patch({textModel})} />
          <ModelFields label="视频" providers={videos.map(v => v.provider)} modelsFor={videoModelsForProvider} value={{providerId:provider?.id,model}} onChange={imageModel => patch({imageModel})} />
          <div className="vc-grid">
            <label>画幅<select value={aspect} onChange={e => update({aspect:e.target.value})}>{caps.aspects.map(v => <option key={v}>{v}</option>)}</select></label>
            <label>画质<select value={resolution} onChange={e => update({resolution:e.target.value})}>{caps.resolutions.map(v => <option key={v} disabled={!!caps.resolutionReasons[v]}>{v}</option>)}</select></label>
          </div>
          <div className="vc-row">
            <select aria-label="分段方式" value={d.split ? 'manual':'auto'} onChange={e => update({split:e.target.value === 'manual',manual:durations.join(' + ')})}>
              <option value="auto">自动分段</option><option value="manual">手动分段</option></select>
            {remake && <button type="button" className="vc-chip-btn" disabled={!info || length>300} onClick={() => void action.run(async () => update({pauseSource:source,pauses:await api.canvasDialoguePauses(source),split:false}))}>检测对白停顿</button>}
            <span className="dr-split-summary">{durations.length} 段 · {seconds} 秒</span>
          </div>
          {d.split && <input aria-label="每段秒数" placeholder="各段秒数，用 + 分隔" value={d.manual ?? ''} onChange={e => update({manual:e.target.value})} />}
          <small className="vc-hint">{allowed.length>16 ? allowed[0]+'–'+allowed.at(-1) : allowed.join(' / ')} 秒可选 · {durations.join(' + ')}</small>
          {remake && d.pauseSource === source && <small className="vc-notice">检测到 {pauses.length} 个静音间隔。自动分段优先靠近停顿，请试听检查切点。</small>}
          {remake && !!ranges.length && <div className="dr-tabs">
            {ranges.map((r,i) => <button type="button" key={r.start} aria-pressed={r.start <= at && at < r.end}
              onClick={() => { setAt(r.start); setSeekRequest({ at: r.start }) }}>{i+1} · {r.start}–{r.end.toFixed(2)} 秒</button>)}
          </div>}
          {issue && <small role="alert">{issue}</small>}
        </div>

        {remake && !info && !!data.pendingUpstreamNames?.length && <button type="button" className="vc-action"
          disabled={action.busy} onClick={() => void action.run(async () => { await data.onEnsureUpstream?.() })}>
          {data.upstreamWaitingLabel || '运行上游并读取原片'}</button>}
        <button type="button" className="vc-action primary" disabled={!!issue || (remake && !info)} onClick={() => void action.run(() => perform(false))}>
          {plan ? '重新策划全片' : remake ? '推理原片并策划全片' : '生成全片策划'}</button>

        {plan && current && <div className="vc-output">
          <div className="vc-section-head">
            <span className="vc-section-title">全片策划<span className="vc-count">{plan.shots.length} 段</span></span>
          </div>
          {stale && <small role="alert">上游、素材或策划条件已变化，请重新策划。</small>}
          <label>全片设定
            <textarea aria-label="全片设定" value={plan.summary} onChange={e => updatePlan({summary:e.target.value})} />
          </label>
          <div className="dr-tabs">{plan.shots.map((_,i) => <button type="button" key={i} aria-pressed={i === index} onClick={() => setFocus(i)}>
            第 {i+1} 段 · {plan.durations[i]}s</button>)}</div>
          <label>镜头指令<textarea rows={3} value={current.picture} onChange={e => updateShot({picture:e.target.value})} /></label>
          {current.original && <details><summary>查看分配的对白原稿</summary><div className="vc-disclosure-body"><p>{current.original}</p></div></details>}
          <label>成片对白<textarea value={current.dialogue} onChange={e => updateShot({dialogue:e.target.value})} /></label>
          <label>全片流程
            <select aria-label="全片流程" value={d.automatic ? 'auto':'review'} onChange={e => update({automatic:e.target.value === 'auto'})}>
              <option value="review">逐段审核 · 仅展开节点</option><option value="auto">自动生成 · 逐段提交并合片</option>
            </select>
          </label>
          {d.automatic && <small className="vc-notice">将向 {provider?.name} 提交 {plan.shots.length} 个视频任务，可能产生费用。失败后可在对应视频节点单独重试。</small>}
          <button type="button" className="vc-action primary" disabled={stale || !!issue} onClick={() => void action.run(() => perform(true))}>
            {d.automatic ? '提交 '+plan.shots.length+' 段视频并合片' : '展开分段视频和时间线'}</button>
        </div>}
      </fieldset>
      <small className="vc-hint">{data.connected['video:result']?.[0]
        ? '输出合片 · ' + fileName(data.connected['video:result'][0])
        : '右侧输出最近展开的时间线成片'}</small>
      {progress && <button type="button" className="vc-action is-stop" onClick={() => controller.current?.abort()}>{data.upstreamWaitingLabel || progress} · 停止</button>}
      {action.error && <small role="alert">{action.error}</small>}
      {result && <small role="status" className="vc-notice">{result}</small>}
    </div>
  </div>
}
