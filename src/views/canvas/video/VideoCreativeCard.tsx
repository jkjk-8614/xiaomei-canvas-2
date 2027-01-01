import { CanvasMediaButton, CreativeInputPort } from './CreativeInputPort'
import { PreciseFrames } from './PreciseFrames'
import { useRef, useState } from 'react'
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react'
import { api } from '../../../api'
import { IconImageTool, IconTarget, IconTrash } from '../../../components/NavIcons'
import { ProviderSelectOptions } from '../../../components/ProviderSelectOptions'
import { canvasChatOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { CanvasReferenceStrip } from '../chat/CanvasChatPanels'
import { MediaService } from './MediaService'
import { NodeMedia, NodePorts } from '../graph/CanvasNodeTools'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import type { ChatNodeData } from '../graph/nodeTypes'
import { resolveOrderedReferenceImages } from '../paint/canvasReferenceImages'
import { creativeDefaults, strategies, styles, type CreativeSettings } from './videoCreative'
import './VideoCreativeCard.css'

export function VideoCreativeCard({ id, data, selected }: NodeProps<Node<ChatNodeData>>) {
  const all = useWorkbench(state => state.providers)
  const { providers, selection } = canvasChatOptions(all, data)
  const models = providers.find(p => p.id === selection.providerId)?.models ?? []
  const [message, setMessage] = useState('')
  const precise = data.creativeKind === 'precise_remix'
  const [frameBusy, setFrameBusy] = useState('')
  const stop = useRef(false)
  const product = data.creativeKind === 'product_video'
  const remix = data.creativeKind === 'video_remix'
  const settings = { ...creativeDefaults, ...data.creative }
  const beat = remix && settings.strategy === '音频卡点'
  const direct = !product && (beat || settings.direct)
  const videos = data.connected?.video ?? []
  const depthEnabled = (precise && settings.referenceMode === '深度视频') || (remix && settings.strategy === '深度复刻')
  const linkedDepth = data.connected?.['video:depth']?.[0]
  const linkedVideo = videos.some(path => path !== settings.source)
  const images = resolveOrderedReferenceImages(data.linkedImagePaths, data.referencePaths, data.imageOrder, data.excludedLinkedPaths)
  const limit = product || precise ? 9 : 30
  const busy = Boolean(frameBusy || data.running || data.upstreamWaitingLabel)
  const patch = (value: Partial<ChatNodeData>) => { setMessage(''); data.onChange?.(id, value) }
  const update = (value: Partial<CreativeSettings>) => patch({ creative: { ...settings, ...value } })
  const field = (name: keyof CreativeSettings, label: string, values: string[], disabled = false) =>
    <label>{label}<select disabled={disabled} value={String(settings[name])}
      onChange={e => update({ [name]: e.target.value })}>
      {values.map(v => <option key={v}>{v}</option>)}
    </select></label>

  const headIcon = product ? <IconImageTool tool="productVideo" size={14} />
    : precise ? <IconTarget size={14} />
      : remix ? <IconImageTool tool="autoRemix" size={14} />
        : <IconImageTool tool="scanSearch" size={14} />
  const statusPill = frameBusy
    ? { text: frameBusy, tone: 'is-live' }
    : data.upstreamWaitingLabel
      ? { text: '等待上游', tone: 'is-live' }
      : data.running
        ? { text: '分析中', tone: 'is-live' }
        : data.chatRun?.status === 'succeeded'
          ? { text: '已完成', tone: 'is-done' }
          : data.chatRun?.status === 'failed'
            ? { text: '失败', tone: 'is-error' }
            : undefined

  function addImages(paths: string[]) {
    const refs = [...new Set([...(data.referencePaths ?? []), ...paths])]
    if (new Set([...images, ...paths]).size > limit) return setMessage('最多添加 ' + limit + ' 张图片')
    patch({ referencePaths: refs, excludedLinkedPaths: data.excludedLinkedPaths?.filter(p => !paths.includes(p)) })
  }
  async function pick(key: 'source' | 'depth' | 'images', chosen?: string) {
    try {
      if (key === 'images') return addImages(await api.pickImageFiles(true))
      const [path] = chosen === undefined ? await api.pickCanvasFiles(false) : [chosen]
      if (!path) {
        if (chosen === '') update(key === 'depth' ? { depth: '', depthSource: '' } : { source: '' })
        return
      }
      if (canvasFileKind(path) !== 'video') return setMessage('请选择 MP4、MOV、WebM 或 MKV 视频')
      if (key === 'depth') {
        if (videos.length !== 1 || videos[0] === path) return setMessage('请先选择一条原片，再导入独立的深度视频')
        const [source, depth] = await Promise.all([api.canvasVideoProbe(videos[0]), api.canvasVideoProbe(path)])
        if (Math.abs(source.durationSeconds - depth.durationSeconds) > 0.5) return setMessage('深度视频与原片时长不匹配')
        return update({ depth: path, depthSource: videos[0], depthMode: 'manual' })
      }
      update({ [key]: path, ...(precise && key === 'source' && path !== settings.source ? { frames: [], frameSource: undefined } : {}) })
    } catch (error) { setMessage(String(error)) }
  }

  return <div className="nx-node chat-node-card video-creative" data-chat-status={data.chatRun?.status}>
    <NodePorts inputs={['chat-input']} outputs={['mixed']} separateOutputShortcut="mixed"
      onAddImageOutput={selected && data.onAddFromResult ? (x, y, h) => data.onAddFromResult?.(id, x, y, h) : undefined} />
    {(precise || remix) && !depthEnabled && <Handle type="target" position={Position.Left} id="video:depth"
      isConnectable={false} style={{ visibility: 'hidden' }} />}
    <div className="nx-node-header vc-header">
      <div className="vc-heading">
        <span className="vc-heading-icon" aria-hidden="true">{headIcon}</span>
        <span className="vc-heading-title">{data.title}</span>
      </div>
      <div className="vc-header-right">
        {statusPill && <span className={`vc-header-pill ${statusPill.tone}`}>{statusPill.text}</span>}
        <button type="button" className="nodrag vc-delete" aria-label="删除节点" title="删除节点" onClick={() => data.onDelete?.(id)}>
          <IconTrash size={14} />
        </button>
      </div>
    </div>
    <div className="vc-body nodrag nowheel">
      <fieldset disabled={busy}>
        {!product && <div className="vc-section">
          <div className={`vc-source-bar${videos.length ? ' has-media' : ''}`}>
            <CreativeInputPort id="video" label="连接原片视频" />
            <button type="button" className="vc-chip-btn" disabled={linkedVideo} onClick={() => void pick('source')}>
              {linkedVideo ? '已连接视频' : settings.source ? '更换视频' : '选择视频'}
            </button>
            <CanvasMediaButton pick={data.pickCanvasImages} value={settings.source} disabled={linkedVideo} apply={path => void pick('source', path)} />
            <span className="vc-source-name" title={videos.join('\n')}>{videos.length ? videos.map(fileName).join('、') : '或从左侧连接视频'}</span>
            {settings.source && !linkedVideo && <button type="button" className="vc-ghost-btn" onClick={() => update({ source: '' })}>移除</button>}
          </div>
          {!precise && <div className="vc-row">
            <select aria-label="分析方式" disabled={beat} value={direct ? 'direct' : 'frames'}
              onChange={e => update({ direct: e.target.value === 'direct' })}>
              <option value="frames">抽帧分析</option><option value="direct">整片分析</option>
            </select>
            <span>{direct ? '需支持视频输入，整片发送至所选平台' : '需支持识图，不含音轨'}</span>
          </div>}
        </div>}

        {(product || precise || (remix && !direct) || images.length > 0) && <div className="vc-section vc-divider">
          <div className="vc-section-head">
            {(product || precise || remix) && <CreativeInputPort id="image" label="连接参考图片" />}
            <span className="vc-section-title">
              {product ? '商品图' : remix ? '替换参考图' : '参考图'}
              <span className="vc-count">{images.length}/{limit}</span>
            </span>
            <button type="button" className="vc-chip-btn" onClick={() => void pick('images')}>本地图片</button>
            <button type="button" className="vc-chip-btn" onClick={() => data.pickCanvasImages?.([], limit, addImages)}>画布选图</button>
          </div>
          {images.length > 0 && <CanvasReferenceStrip images={images}
            onReorder={imageOrder => patch({ imageOrder })}
            onRemove={p => patch({ referencePaths: data.referencePaths?.filter(x => x !== p),
              excludedLinkedPaths: [...(data.excludedLinkedPaths ?? []), p], imageOrder: images.filter(x => x !== p) })} />}
        </div>}

        {precise && <div className="vc-section vc-divider">
          <PreciseFrames key={videos[0] ?? ''} path={videos.length === 1 ? videos[0] : ''} settings={settings} data={data}
            update={update} report={setMessage} setBusy={label => { stop.current = false; setFrameBusy(label) }} stop={stop} />
        </div>}

        {product && <div className="vc-section vc-divider">
          <div className="vc-grid">
            {field('style', '带货风格', styles)}
            {field('transition', '转场', ['硬切', '硬切配合转场'])}
            {settings.style !== '不进行口播' && field('narration', '口播与字幕', ['口播+字幕', '口播无字幕', '纯动画无口播'])}
            {settings.style !== '不进行口播' && settings.narration !== '纯动画无口播' && field('speed', '语速', ['慢', '正常', '快'])}
          </div>
          <label>角色定位
            <input aria-label="角色定位" placeholder="留空由模型根据首图判断" value={settings.role} onChange={e => update({ role: e.target.value })} />
          </label>
        </div>}

        {remix && <div className="vc-section vc-divider">
          <div className="vc-grid">
            {field('strategy', '复刻策略', Object.keys(strategies))}
            {field('format', '提示词适配', ['通用视频模型', 'Seedance'])}
          </div>
        </div>}

        {precise && <div className="vc-section vc-divider">
          <div className="vc-grid">
            <label>视频参考方式
              <select aria-label="视频参考方式" value={settings.referenceMode ?? '原视频'}
                onChange={e => update({ referenceMode: e.target.value as CreativeSettings['referenceMode'] })}>
                <option>原视频</option><option>深度视频</option><option>仅关键帧</option>
              </select>
            </label>
            <label>脚本秒数
              <span className="vc-unit-input">
                <input type="number" min={1} max={300} value={settings.duration || ''} onChange={e => update({ duration: Number(e.target.value) })} />
                <em>秒</em>
              </span>
            </label>
          </div>
          <small className="vc-hint">成片时长以视频节点为准</small>
        </div>}

        {depthEnabled && <div className="vc-section vc-divider">
          <div className="vc-section-head">
            <CreativeInputPort id="video:depth" label="连接深度视频" />
            <span className="vc-section-title">深度视频</span>
            <select disabled={!!linkedDepth} aria-label="深度来源" value={settings.depthMode ?? (settings.depth ? 'manual' : 'local')}
              onChange={e => update({ depthMode: e.target.value as CreativeSettings['depthMode'], depth: '', depthSource: '' })}>
              <option value="local">本地自动生成 · Depth Anything V2 Small</option><option value="api">API 生成</option><option value="manual">手动导入</option>
            </select>
          </div>
          {linkedDepth ? <span className="vc-source-name">已连接 · {fileName(linkedDepth)}</span> : settings.depthMode === 'api' ? <>
            <MediaService operation="depthApi" value={settings.depthService} change={depthService => update({ depthService, depth: '' })} />
            <small>将上传原片，平台须支持 /videos/depth 同步返回 MP4。</small>
          </> : settings.depthMode === 'manual' || (!settings.depthMode && settings.depth)
            ? <div className="vc-row"><button type="button" className="vc-chip-btn" onClick={() => void pick('depth')}>导入深度视频</button>
              <CanvasMediaButton pick={data.pickCanvasImages} value={settings.depth} apply={path => void pick('depth', path)} /></div>
            : <div className="vc-grid">
              <label>采样帧率<select value={settings.depthFps ?? 6} onChange={e => update({ depthFps: +e.target.value, depth: '' })}>
                {[2, 4, 6, 8, 12].map(n => <option key={n} value={n}>{n} 帧/秒</option>)}
              </select></label>
              <label>深度方向<select value={settings.depthInvert ? '1' : '0'} onChange={e => update({ depthInvert: e.target.value === '1', depth: '' })}>
                <option value="0">近白远黑</option><option value="1">近黑远白</option>
              </select></label>
            </div>}
          {linkedDepth ? <NodeMedia key={linkedDepth} path={linkedDepth} inline /> : settings.depth && (!settings.depthSource || settings.depthSource === videos[0])
            ? <><div className="vc-source-bar has-media">
              <span className="vc-source-name" title={settings.depth}>{fileName(settings.depth)}</span>
              <button type="button" className="vc-ghost-btn" onClick={() => update({ depth: '', depthSource: '' })}>移除</button>
            </div>
              <NodeMedia key={settings.depth} path={settings.depth} inline /></>
            : <small>{settings.depthMode === 'manual' ? '请导入与当前原片等长的深度视频' : '分析时自动生成，供下游视频模型作视频参考。'}</small>}
        </div>}

        {(product || remix) && <div className="vc-row">
          <label>脚本秒数
            <span className="vc-unit-input" style={{ width: 84 }}>
              <input type="number" min={1} max={300} value={settings.duration || ''} onChange={e => update({ duration: Number(e.target.value) })} />
              <em>秒</em>
            </span>
          </label>
          <span>成片时长以视频节点为准</span>
        </div>}

        {!!data.connected?.file?.length && <small className="vc-notice">附加文档：{data.connected.file.map(fileName).join('、')}</small>}

        <label>创作要求
          <textarea aria-label="创作要求" rows={2} value={data.userPrompt} onChange={e => patch({ userPrompt: e.target.value })}
            placeholder={product ? '首图为商品。可补充卖点、受众和口播重点' : remix || precise ? '保留哪些运镜？用哪张图替换哪个主体？' : '可指定分析重点，留空分析分镜并提取完整提示词'} />
        </label>

        <div className="vc-grid vc-divider">
          <label>分析平台<select value={selection.providerId ?? ''} onChange={e => {
            const next = canvasChatOptions(all, { providerId: e.target.value }).selection
            patch({ providerId: next.providerId, model: next.model })
          }}>
            {!providers.length && <option value="">请先配置对话 API</option>}
            <ProviderSelectOptions providers={providers} />
          </select></label>
          <label>分析模型{models.length ? <select value={selection.model} onChange={e => patch({ model: e.target.value })}>
            {models.map(m => <option key={m}>{m}</option>)}
          </select> : <input disabled={!selection.providerId} value={data.model} onChange={e => patch({ model: e.target.value })} />}</label>
        </div>
      </fieldset>

      {frameBusy
        ? <button type="button" className="vc-action is-stop" onClick={() => { stop.current = true }}>{frameBusy} · 停止</button>
        : <button type="button" className={`vc-action${data.running ? ' is-stop' : ''}`} disabled={Boolean(data.upstreamWaitingLabel)}
            onClick={() => data.running ? data.onCancelChat?.(id) : data.onRunChat?.(id)}>
            {data.upstreamWaitingLabel || (data.running ? '分析中 · 停止' : product ? '生成带货脚本' : remix || precise ? '分析复刻提示词' : '开始推理')}
          </button>}

      {message && <span role="status" className="vc-notice">{message}</span>}

      <div className="vc-output">
        <div className="vc-section-head">
          <span className="vc-section-title">{product ? '带货脚本' : '视频提示词'}</span>
          <button type="button" className="vc-chip-btn" disabled={!data.outputText}
            onClick={() => void navigator.clipboard.writeText(data.outputText).then(() => setMessage('已复制'), () => setMessage('复制失败，请手动选择文本'))}>复制</button>
          <button type="button" className="vc-link-btn" disabled={busy} onClick={() => data.onSpawnVideoFromCreative?.(id)}>连接视频节点 →</button>
        </div>
        {!product && !remix && data.outputText?.includes('【成片提示词】') && <small>下游视频仅使用【成片提示词】之后的内容</small>}
        <textarea aria-label="编辑分析结果" className="vc-output-textarea" rows={product || remix || precise ? 4 : 5} value={data.outputText ?? ''}
          readOnly={busy || (!product && data.chatRun?.status !== 'succeeded')}
          placeholder="分析完成后可在这里改稿，连接下游后由视频节点提交生成。"
          onChange={e => patch({ outputText: e.target.value })} />
      </div>
    </div>
  </div>
}
