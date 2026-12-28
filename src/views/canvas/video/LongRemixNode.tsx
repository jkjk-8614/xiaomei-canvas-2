import { resolveOrderedReferenceImages } from '../paint/canvasReferenceImages'
import { CanvasMediaButton, CreativeInputPort, PlannerPorts } from './CreativeInputPort'
import { useRef, useState } from 'react'
import { api } from '../../../api'
import { IconImageTool, IconTrash } from '../../../components/NavIcons'
import { canvasChatOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { CanvasReferenceStrip } from '../chat/CanvasChatPanels'
import type { AdvancedData } from '../graph/advancedTypes'
import { ModelFields } from '../graph/CanvasNodeTools'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import { useNodeAction } from '../graph/canvasNodeData'
import { useRemixProbe } from './useRemixProbe'
import { RemixPreview } from './RemixPreview'
import { frameWindow, roundTime, splitRanges, suggestCuts, validatePlan, type RemixClip, type RemixPlan } from './remixPlan'
import './VideoCreativeCard.css'

export function LongRemixNode({ id, data }: { id: string; data: AdvancedData }) {
  const action = useNodeAction()
  const [at, setAt] = useState(0)
  const [progress, setProgress] = useState('')
  const cancel = useRef(false)
  const chat = canvasChatOptions(useWorkbench(s => s.providers), data.textModel)
  const linked = data.connected.video ?? []
  const source = linked[0] || data.slotPaths?.video?.[0] || ''
  const probe = useRemixProbe(source)
  const info = probe?.info
  const duration = info?.durationSeconds ?? 0
  const end = Math.min(600, Math.floor(duration * 1000) / 1000)
  const plan: RemixPlan = data.remixPlan?.source === source ? data.remixPlan : {
    source, start: 0, end, cuts: end >= 5 ? suggestCuts(0, end) : [], marks: [], precise: false,
  }
  const patch = (changes: Partial<AdvancedData>) => data.onChange?.(id, changes)
  const update = (changes: Partial<RemixPlan>) => patch({ remixPlan: { ...plan, ...changes } })
  const ranges = splitRanges(plan)
  const ordered = (linked?: string[]) => resolveOrderedReferenceImages(linked, data.referencePaths, data.imageOrder, data.excludedLinkedPaths)
  const refs = ordered(data.connected.image)
  const applyRange = (start: number, finish: number) => {
    if (!(finish <= duration && start >= 0 && finish > start)) throw Error('请检查起止时间')
    update({ start, end: finish, cuts: suggestCuts(start, finish), marks: plan.marks.filter(t => t >= start && t < finish) })
  }
  const toggle = (key: 'marks' | 'cuts', value: number) => {
    const list = plan[key]
    if (list.includes(value)) return update({ [key]: list.filter(t => t !== value) })
    if (value < plan.start || value >= plan.end || (key === 'cuts' && value === plan.start)) throw Error('请选择裁切范围内的时间')
    if (key === 'cuts' && list.length >= 19) throw Error('最多 20 段')
    if (key === 'marks' && ranges.some(r => value >= r.start && value < r.end && r.marks.length >= 6)) throw Error('每段最多 6 帧')
    update({ [key]: [...list, value].sort((a,b) => a-b) })
  }
  async function expand() {
    if (!info || linked.length > 1) throw Error('请选择一条可读取的原片')
    const valid = validatePlan(plan, duration)
    cancel.current = false
    setProgress('检查上游…')
    try {
      const fresh = await data.onEnsureUpstream?.()
      if (fresh?.connected.video?.length && fresh.connected.video[0] !== source) throw Error('上游视频已变化，请检查切点')
      const images = ordered(fresh?.imagePaths ?? data.connected.image)
      if (images.length > 9) throw Error('最多 9 张参考图')
      const clips: RemixClip[] = []
      for (const range of valid) {
        if (cancel.current) return
        setProgress('准备片段 ' + (clips.length + 1) + ' / ' + valid.length)
        const path = await api.canvasVideoSegment(source, [range.start, range.end], 'clip')
        const clip: RemixClip = { start: range.start, end: range.end, path, frames: [] }
        if (plan.precise) for (const mark of range.marks) {
          if (cancel.current) return
          const original = await api.canvasVideoSegment(source, frameWindow(mark, duration), 'still')
          clip.frames.push({ at: roundTime(mark - range.start), original })
        }
        clips.push(clip)
      }
      if (!cancel.current) data.onExpandRemix?.(id, { clips, precise: plan.precise, refs: images, ...chat.selection,
        width: info.width, height: info.height, request: [fresh?.upstreamText, data.request].filter(Boolean).join('\n') })
    } finally { setProgress('') }
  }
  return <div className="nx-node chat-node-card video-creative">
    <PlannerPorts id={id} data={data} />
    <div className="nx-node-header vc-header">
      <div className="vc-heading">
        <span className="vc-heading-icon" aria-hidden="true"><IconImageTool tool="longRemix" size={14} /></span>
        <span className="vc-heading-title">{data.title}</span>
      </div>
      <div className="vc-header-right">
        {info && <span className="vc-header-pill">{ranges.length} 段</span>}
        <button type="button" className="nodrag vc-delete" aria-label="删除长视频节点" title="删除长视频节点" onClick={() => data.onDelete?.(id)}>
          <IconTrash size={14} />
        </button>
      </div>
    </div>
    <div className="vc-body nodrag nowheel">
      <fieldset disabled={action.busy}>
        <div className="vc-section">
          <div className={`vc-source-bar${source ? ' has-media' : ''}`}>
            <CreativeInputPort id="video" label="连接原片视频" />
            <button type="button" className="vc-chip-btn" disabled={!!linked.length} onClick={() => void action.run(async () => {
              const [path] = await api.pickCanvasFiles(false)
              if (!path) return
              if (canvasFileKind(path) !== 'video') throw Error('请选择视频文件')
              setAt(0)
              patch({ slotPaths: { video: [path] }, remixPlan: undefined })
            })}>{linked.length ? '已连接视频' : source ? '更换视频' : '选择长视频'}</button>
            <CanvasMediaButton pick={data.pickCanvasImages} disabled={!!linked.length} value={source} apply={path => {
              setAt(0)
              patch({ slotPaths: { video: path ? [path] : [] }, remixPlan: undefined })
            }} />
            <span className="vc-source-name" title={source}>{source ? fileName(source) : '或连接上游视频'}</span>
          </div>
          <label>复刻模式
            <select aria-label="复刻模式" value={plan.precise ? 'precise' : 'auto'} disabled={!info}
              onChange={e => update({ precise: e.target.value === 'precise' })}>
              <option value="auto">自动复刻</option><option value="precise">精准复刻</option>
            </select>
          </label>
          {source && !info && <small className={probe?.error ? 'vc-notice is-error' : 'vc-notice'}>{probe?.error || '读取原片…'}</small>}
        </div>

        {info && <div className="vc-section vc-divider">
          <RemixPreview key={source} path={source} seconds={duration} large={info.fileSizeBytes > 128 * 1024 * 1024} value={at} change={setAt} />
          <div className="rm-toolbar">
            <button type="button" className="vc-chip-btn" onClick={() => void action.run(async () => applyRange(at, plan.end))}>设起点</button>
            <button type="button" className="vc-chip-btn" onClick={() => void action.run(async () => applyRange(plan.start, at))}>设终点</button>
            <button type="button" className="vc-ghost-btn" onClick={() => void action.run(async () => applyRange(0, end))}>重置</button>
            <strong>{plan.start}–{plan.end} 秒</strong>
          </div>
          {duration > 600 && <small className="vc-notice">每次最多处理 600 秒，请核对起止时间。</small>}
          <div className="rm-toolbar">
            <button type="button" className="vc-chip-btn" onClick={() => void action.run(async () => update({ cuts: suggestCuts(plan.start, plan.end, await api.canvasVideoCuts(source)) }))}>检测并分段</button>
            <button type="button" className="vc-chip-btn" onClick={() => void action.run(async () => toggle('cuts', at))}>添加切点</button>
            <strong>{ranges.length}/20 段 · 每段 5–30 秒</strong>
          </div>
          {plan.precise && <div className="rm-toolbar">
            <button type="button" className="vc-chip-btn" onClick={() => void action.run(async () => toggle('marks', at))}>添加当前帧</button>
            <button type="button" className="vc-chip-btn" onClick={() => update({ marks: [...plan.marks, ...ranges.filter(r => !r.marks.length).map(r => roundTime((r.start+r.end)/2))] })}>空段补中间帧</button>
          </div>}
          <div className="rm-list">{ranges.map((r,i) => <div key={r.start} className="rm-range" data-error={!!r.issue}>
            <div className="vc-row">
              <strong>{i+1} · {r.start}–{r.end}s</strong>
              <span>{r.issue || r.duration + ' 秒'}</span>
              {i > 0 && <button type="button" className="vc-chip-btn" onClick={() => toggle('cuts', r.start)}>合并上段</button>}
            </div>
            {plan.precise && r.marks.length > 0 && <div className="rm-marks">
              {r.marks.map(t => <button type="button" key={t} onClick={() => toggle('marks', t)}>{t}s ×</button>)}
            </div>}
          </div>)}</div>
        </div>}

        <div className="vc-section vc-divider">
          <div className="vc-section-head">
            <CreativeInputPort id="image" label="连接参考图片" />
            <span className="vc-section-title">替换参考图<span className="vc-count">{refs.length}/9</span></span>
            <button type="button" className="vc-chip-btn" onClick={() => void action.run(async () => {
              const picked = await api.pickImageFiles(true)
              if (new Set([...refs,...picked]).size > 9) throw Error('最多 9 张参考图')
              patch({ referencePaths: [...new Set([...(data.referencePaths ?? []), ...picked])],
                excludedLinkedPaths: data.excludedLinkedPaths?.filter(p => !picked.includes(p)) })
            })}>添加图片</button>
            <button type="button" className="vc-chip-btn" onClick={() => data.pickCanvasImages?.(refs, 9, paths => patch({
              referencePaths: paths.filter(p => !data.connected.image?.includes(p)), imageOrder: paths,
              excludedLinkedPaths: data.connected.image?.filter(p => !paths.includes(p)),
            }))}>画布选图</button>
          </div>
          {refs.length > 0 && <CanvasReferenceStrip images={refs} onReorder={imageOrder => patch({ imageOrder })} onRemove={path => void action.run(async () => {
            patch({ excludedLinkedPaths: [...(data.excludedLinkedPaths ?? []), path], referencePaths: data.referencePaths?.filter(p => p !== path) })
          })} />}
          <label>全片要求
            <textarea aria-label="全片要求" rows={2} placeholder="所有片段共用的主体、场景和替换要求" value={data.request ?? ''} onChange={e => patch({ request: e.target.value })} />
          </label>
        </div>

        <div className="vc-section vc-divider">
          <ModelFields label="分析" providers={chat.providers} value={chat.selection} onChange={textModel => patch({ textModel })} />
        </div>
      </fieldset>
      <small className="vc-hint">{data.connected['video:result']?.[0]
        ? '输出合片 · ' + fileName(data.connected['video:result'][0])
        : '右侧输出最近展开的时间线成片'}</small>
      {action.error && <span role="alert">{action.error}</span>}
      {!info && !!data.pendingUpstreamNames?.length && <button type="button" className="vc-action" disabled={action.busy}
        onClick={() => void action.run(async () => { await data.onEnsureUpstream?.() })}>{data.upstreamWaitingLabel || '运行上游并读取原片'}</button>}
      {progress
        ? <button type="button" className="vc-action is-stop" onClick={() => { cancel.current = true }}>{data.upstreamWaitingLabel || progress} · 停止</button>
        : <button type="button" className="vc-action primary" disabled={action.busy || !info} onClick={() => void action.run(expand)}>
          {action.busy ? '处理中…' : '展开 ' + ranges.length + ' 段并连接时间线'}</button>}
      <small className="vc-hint">每次展开会新建一组节点，请逐段确认参数并在时间线导出成片。</small>
    </div>
  </div>
}
