import { useEffect, useId, useRef, useState } from 'react'
import { api, type CanvasVectorSettings } from '../../../api'
import { IconX } from '../../../components/NavIcons'
import { canvasChatOptions, supportsChat } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { fileName } from '../graph/canvasNodePorts'
import { useNodeAction } from '../graph/canvasNodeData'
import { staticSvgFromReply } from './canvasVectorMarkup'

const defaults: CanvasVectorSettings = { imageType: 'logo', detail: 'balanced', colorMode: 'color' }
type Mode = 'local' | 'external'

export function CanvasImageVector({ path, onClose }: { path: string; onClose: () => void }) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const source = useWorkbench(state => state.imageCache[path])
  const providers = useWorkbench(state => state.providers)
  const [mode, setMode] = useState<Mode>('local')
  const [options, setOptions] = useState(defaults)
  const [analysisModel, setAnalysisModel] = useState('')
  const [svgModel, setSvgModel] = useState('')
  const [describing, setDescribing] = useState(false)
  const [results, setResults] = useState<Partial<Record<Mode, string>>>({})
  const resultUrls = useRef<Partial<Record<Mode, string>>>({})
  const local = useNodeAction()
  const external = useNodeAction()
  const useApi = mode === 'external'
  const action = useApi ? external : local
  const result = results[mode]
  const available = providers.filter(provider => supportsChat(provider) && (provider.transport !== 'http' || provider.hasKey))
  const choices = (entries: typeof providers) => entries.flatMap(provider => provider.models.map(model => ({
    id: JSON.stringify([provider.id, model]), label: model, platform: provider.name, providerId: provider.id, model,
  })))
  const analysis = choices(canvasChatOptions(available).providers)
  const renderers = choices(available.filter(provider => provider.transport === 'http'))
    .filter(option => /(?:^|[\s/])gpt-image-2\.6(?:$|[.-])/i.test(option.model))
  const recognizer = analysis.find(option => option.id === analysisModel)
  const renderer = renderers.find(option => option.id === svgModel)
  const ready = Boolean(source && (!useApi || recognizer && renderer))
  const unavailable = useApi && (!analysis.length || !renderers.length)

  useEffect(() => {
    const pane = dialog.current
    const urls = resultUrls.current
    if (pane && !pane.open) pane.showModal()
    return () => {
      for (const url of Object.values(urls)) URL.revokeObjectURL(url)
    }
  }, [])

  async function convert() {
    let svg: string
    if (useApi) {
      if (!recognizer || !renderer) return
      setDescribing(true)
      const { reply } = await api.runMultimodalChat({ providerId: recognizer.providerId, model: recognizer.model, imagePaths: [path],
        userPrompt: '描述图片，以便重绘为可编辑 SVG。列出画幅、背景、从后到前的物体、形状、相对位置、颜色、轮廓和可见文字。仅提供画面描述。' })
      if (!dialog.current) return
      const description = reply.trim()
      if (!description) throw new Error('识图模型没有返回画面描述，请重试')
      setDescribing(false)
      const { reply: markup } = await api.runMultimodalChat({ providerId: renderer.providerId, model: renderer.model,
        systemPrompt: '根据画面描述生成一个可独立打开的静态 SVG。返回完整 SVG XML。使用可编辑的路径、基本形状、文字和 SVG 渐变。保留画幅、配色和结构。不要包含脚本、样式表、事件、外部资源或位图。',
        userPrompt: description.slice(0, 16_000) })
      svg = staticSvgFromReply(markup)
    } else {
      svg = await api.vectorizeCanvasImage(path, options)
    }
    if (!dialog.current) return
    const next = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    const previous = resultUrls.current[mode]
    if (previous) URL.revokeObjectURL(previous)
    resultUrls.current[mode] = next
    setResults(current => ({ ...current, [mode]: next }))
  }

  return <dialog ref={dialog} aria-labelledby={title} className="canvas-node-edit-dialog canvas-image-vector nodrag nopan nowheel"
    onClose={onClose} onKeyDown={event => event.stopPropagation()}>
    <header>
      <div><h2 id={title}>矢量转换</h2><p>转换为可编辑的 SVG，下载后可在矢量软件中继续编辑。</p></div>
      <form method="dialog"><button type="submit" aria-label="关闭矢量转换"><IconX size={16} /></button></form>
    </header>
    <div className="canvas-vector-mode" role="group" aria-label="转换方式">
      <button type="button" aria-pressed={!useApi} disabled={action.busy} onClick={() => setMode('local')}>本地模型</button>
      <button type="button" aria-pressed={useApi} disabled={action.busy} onClick={() => setMode('external')}>外接 API</button>
    </div>
    {useApi ? <div className="canvas-vector-options is-external">
      <label>识图模型<select value={recognizer?.id ?? ''} disabled={action.busy || !analysis.length} onChange={event => setAnalysisModel(event.target.value)}>
        <option value="">请选择支持图片输入的模型</option>
        {analysis.map(option => <option key={option.id} value={option.id}>{option.label} · {option.platform}</option>)}
      </select></label>
      <label>SVG 模型<select value={renderer?.id ?? ''} disabled={action.busy || !renderers.length} onChange={event => setSvgModel(event.target.value)}>
        <option value="">请选择 GPT Image 2.6</option>
        {renderers.map(option => <option key={option.id} value={option.id}>{option.label} · {option.platform}</option>)}
      </select></label>
    </div> : <div className="canvas-vector-options">
      <label>图片类型<select autoFocus value={options.imageType} disabled={action.busy} onChange={event => {
        const imageType = event.target.value as CanvasVectorSettings['imageType']
        setOptions(previous => ({ ...previous, imageType }))
      }}><option value="logo">Logo / 图标</option><option value="illustration">插画</option></select></label>
      <label>细节程度<select value={options.detail} disabled={action.busy} onChange={event => {
        const detail = event.target.value as CanvasVectorSettings['detail']
        setOptions(previous => ({ ...previous, detail }))
      }}><option value="simple">简化</option><option value="balanced">均衡</option><option value="detailed">保留细节</option></select></label>
      <label>颜色模式<select value={options.colorMode} disabled={action.busy} onChange={event => {
        const colorMode = event.target.value as CanvasVectorSettings['colorMode']
        setOptions(previous => ({ ...previous, colorMode }))
      }}><option value="color">彩色</option><option value="monochrome">黑白</option></select></label>
    </div>}
    <div className="canvas-vector-previews">
      <figure><figcaption>原图</figcaption><div>{source && <img src={source} alt="待转换原图" />}</div></figure>
      <figure><figcaption>SVG 预览<button type="button" disabled={!result || !ready || action.busy} onClick={() => void action.run(convert)}>刷新预览</button></figcaption>
        <div>{result ? <img src={result} alt="矢量转换结果" /> : <span>转换后在这里查看效果</span>}</div>
      </figure>
    </div>
    <p className="canvas-vector-note">{result ? '可下载 SVG，或调整选项后刷新预览。' : useApi
      ? '选择识图模型和 SVG 模型后开始重绘。' : '选择图片类型和细节程度，然后开始转换。'}</p>
    <div className="canvas-vector-status" role="status" data-error={!!action.error}>
      {action.error || (action.busy ? useApi ? describing ? '正在识图…' : '正在重绘 SVG…' : '正在转换…'
        : result ? '转换完成' : unavailable ? '请先在 API 设置中配置识图模型和 GPT Image 2.6'
          : useApi ? '原图会发送给识图模型，画面描述会发送给 SVG 模型。两次调用均可能计费。' : '本地转换已就绪')}
    </div>
    <footer>
      <button type="button" className="primary" disabled={action.busy || !ready} onClick={() => void action.run(convert)}>
        {useApi ? '重绘为 SVG' : '转换为 SVG'}</button>
      {result ? <a href={result} download={`${fileName(path).replace(/\.[^.]+$/, '')}.svg`}>下载 SVG</a> : <button type="button" disabled>下载 SVG</button>}
    </footer>
  </dialog>
}
