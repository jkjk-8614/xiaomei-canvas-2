import { useId, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { CanvasMaskStroke, CanvasRegion } from '../api'
import { IconCheck, IconImageTool, IconX } from '../components/NavIcons'
import { ProviderSelectOptions } from '../components/ProviderSelectOptions'
import { canvasImageEditProviders, dreaminaOptions, modelDisplayName } from '../providerCapabilities'
import { useWorkbench } from '../store'
import { CanvasMaskOverlay } from './CanvasGuardMask'
import { NodeError } from './CanvasNodeTools'
import { useNodeAction } from './canvasNodeData'
import { pickDefaultImageModel, smartEditDimensions, type PaintInputSize, type SmartEditResolution } from './canvasPaintParams'
import './CanvasSmartEdit.css'

type Point = { x: number; y: number }
type EditRegion = { box: CanvasRegion; text: string }
type Selection = EditRegion & { index: number }
type SelectionDraft = { regions: EditRegion[]; strokes: CanvasMaskStroke[] }
const resolutions: Record<SmartEditResolution, string> = { auto: '自动', '1K': '1K', '2K': '2K', '4K': '4K', source: '原图尺寸' }

export type SmartEdit = {
  dreaminaCanvasResolution?: string
  providerId: string; model: string; prompt: string; size: string; sourceSize: PaintInputSize; resolution: SmartEditResolution
  mask?: CanvasRegion[]; strokes?: CanvasMaskStroke[]
}

function selectionBox(start: Point, end: Point): CanvasRegion {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) }
}

function displayBox(box: CanvasRegion) {
  return { left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }
}

export function CanvasSmartEdit({ path, sourceUrl, documentFill = false, preferred, onClose, onSubmit }: {
  path?: string; sourceUrl?: string; documentFill?: boolean; preferred?: { providerId?: string; model?: string }
  onClose: () => void; onSubmit: (options: SmartEdit) => Promise<void>
}) {
  const imageUrl = useWorkbench(state => sourceUrl ?? (path ? state.imageCache[path] : undefined))
  const ensureImage = useWorkbench(state => state.ensureImageUrl)
  const allProviders = useWorkbench(state => state.providers)
  const [globalPrompt, setGlobalPrompt] = useState('')
  const [resolution, setResolution] = useState<SmartEditResolution>('4K')
  const [choice, setChoice] = useState<{ providerId: string; model?: string }>()
  const [{ draft, history }, setSelections] = useState<{ draft: SelectionDraft; history: SelectionDraft[] }>({
    draft: { regions: [], strokes: [] }, history: [],
  })
  const { regions, strokes } = draft
  const [tool, setTool] = useState<'box' | 'brush'>('box')
  const [brushSize, setBrushSize] = useState(6)
  const [brushPrompt, setBrushPrompt] = useState('')
  const [active, setActive] = useState<Selection>()
  const [preview, setPreview] = useState<CanvasRegion>()
  const [dimensions, setDimensions] = useState<PaintInputSize>()
  const [viewport, setViewport] = useState({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight })
  const [loadFailed, setLoadFailed] = useState(false)
  const [validation, setValidation] = useState('')
  const modal = useRef<HTMLDialogElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLButtonElement>(null)
  const brushTool = useRef<HTMLButtonElement>(null)
  const brushInput = useRef<HTMLTextAreaElement>(null)
  const areaInput = useRef<HTMLTextAreaElement>(null)
  const editForm = useRef<HTMLElement>(null)
  const gesture = useRef<{ id: number; point: Point } | undefined>(undefined)
  const regionLabel = useId()
  const action = useNodeAction()

  const hasSelection = Boolean(regions.length || strokes.length)
  const localOnly = documentFill || Boolean(strokes.length) || (hasSelection && !globalPrompt.trim())
  const brushing = tool === 'brush'
  const pointLimitReached = strokes.reduce((total, stroke) => total + stroke.points.length, 0) >= 8192
  const previewScale = dimensions ? Math.min(1, 1024 / Math.max(dimensions.width, dimensions.height)) : 1
  const brushPixels = dimensions ? Math.max(1, Math.round(Math.min(dimensions.width, dimensions.height) * brushSize / 100)) : 0
  const editProviders = canvasImageEditProviders(allProviders, { includeDreamina: !localOnly })
  const preferredProvider = editProviders.find(provider => provider.id === preferred?.providerId)
  const defaultProvider = documentFill && editProviders.length > 1
    ? undefined
    : editProviders.find(provider => provider.transport === 'http') ?? editProviders[0]
  const selectedProvider = choice
    ? editProviders.find(provider => provider.id === choice.providerId)
    : preferredProvider ?? defaultProvider
  const models = selectedProvider?.models ?? []
  const savedModel = choice?.model ?? (selectedProvider === preferredProvider ? preferred?.model : undefined)
  const selectedModel = selectedProvider ? pickDefaultImageModel(selectedProvider, savedModel) : ''
  const [canvasTier, setCanvasTier] = useState('')
  const canvasModel = selectedProvider?.transport === 'dreamina_canvas' ? dreaminaOptions(selectedModel, true) : undefined
  const canvasResolution = canvasModel?.resolutions.includes(canvasTier) ? canvasTier : canvasModel?.defaultResolution
  const outputResolution = canvasModel ? '2K' : documentFill ? 'source' : resolution

  useLayoutEffect(() => {
    const dialog = modal.current
    const canvas = dialog?.closest('.canvas-fullscreen, [data-smart-edit-host]')
    if (!dialog || !canvas) return
    const measure = () => {
      const { left, top, width, height } = canvas.getBoundingClientRect()
      setViewport({ left, top, width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(canvas)
    dialog.showModal()
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!imageUrl && path) void ensureImage(path).catch(() => setLoadFailed(true))
  }, [ensureImage, imageUrl, path])

  const editingIndex = active?.index
  useLayoutEffect(() => { if (editingIndex !== undefined) areaInput.current?.focus({ preventScroll: true }) }, [editingIndex])

  function readPoint(event: PointerEvent<HTMLButtonElement>): Point {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect()
    const bound = (value: number) => Math.max(0, Math.min(1, value))
    return { x: bound((event.clientX - left) / width), y: bound((event.clientY - top) / height) }
  }

  function closeEditor() {
    setActive(undefined)
    setValidation('')
    requestAnimationFrame(() => (brushing ? brushTool : surface).current?.focus({ preventScroll: true }))
  }

  function updateSelection(change: Partial<SelectionDraft>) {
    setSelections(({ draft, history }) => ({ draft: { ...draft, ...change }, history: [...history.slice(-49), draft] }))
    setValidation('')
  }

  function undoSelection() {
    setSelections(current => {
      const previous = current.history.at(-1)
      return previous ? { draft: previous, history: current.history.slice(0, -1) } : current
    })
    setValidation('')
  }

  function clearGesture() {
    gesture.current = undefined
    setPreview(undefined)
  }

  const confirmRegion = () => {
    if (!active?.text.trim()) return
    const next = { box: active.box, text: active.text.trim() }
    updateSelection({ regions: active.index === regions.length ? [...regions, next] : regions.map((item, i) => i === active.index ? next : item) })
    closeEditor()
  }

  const formWidth = Math.max(0, Math.min(300, viewport.width - 24))
  const [editorPosition, setEditorPosition] = useState<Point>()
  const activeBox = active?.box
  useLayoutEffect(() => {
    const picture = image.current, edit = editForm.current, parent = modal.current, field = stage.current
    if (!activeBox || !picture || !edit || !parent || !field) return
    const measure = () => {
      const rect = picture.getBoundingClientRect(), origin = parent.getBoundingClientRect()
      const right = rect.left - origin.left + (activeBox.x + activeBox.width) * rect.width + 10
      const left = rect.left - origin.left + activeBox.x * rect.width - formWidth - 10
      const y = rect.top - origin.top + activeBox.y * rect.height
      const preferLeft = right + formWidth + 12 > viewport.width && left >= 12
      setEditorPosition({
        x: Math.max(12, Math.min(preferLeft ? left : right, viewport.width - formWidth - 12)),
        y: Math.max(56, Math.min(y, viewport.height - edit.offsetHeight - 12)),
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(field)
    observer.observe(edit)
    return () => observer.disconnect()
  }, [activeBox, formWidth, viewport.width, viewport.height])

  function submit() {
    if (!selectedProvider || !selectedModel || !dimensions || action.busy) return
    if (active) {
      setValidation('请先确认当前区域的修改要求')
      areaInput.current?.focus()
      return
    }
    if (!hasSelection && (documentFill || !globalPrompt.trim())) {
      setValidation(documentFill ? '请先框选或涂抹需要填充的区域' : '请选择要修改的区域，或填写整图修改要求')
      return
    }
    if (strokes.length && !brushPrompt.trim()) {
      setValidation('请填写画笔选区的修改要求')
      brushInput.current?.focus()
      return
    }
    setValidation('')
    void action.run(async () => {
      const { width, height } = dimensions
      const px = (ratio: number, edge: number) => Math.round(ratio * edge)
      const regionalPrompts = regions.map(({ box, text }, index) =>
        `区域 ${index + 1}（左 ${px(box.x, width)}，上 ${px(box.y, height)}，右 ${px(box.x + box.width, width)}，下 ${px(box.y + box.height, height)}）：${text}`)
      const prompt = [`按要求编辑输入图，原图尺寸 ${width} × ${height}。`, ...regionalPrompts,
        strokes.length && `画笔选区要求：${brushPrompt.trim()}`,
        globalPrompt.trim() && `${localOnly ? '补充选区要求' : '整图要求'}：${globalPrompt.trim()}`,
        '保留其余内容和构图，输出完整图片。'].filter(Boolean).join('\n')
      await onSubmit({ providerId: selectedProvider.id, model: selectedModel, prompt,
        dreaminaCanvasResolution: canvasResolution,
        resolution: outputResolution, size: smartEditDimensions(outputResolution, dimensions).size, sourceSize: dimensions,
        mask: localOnly && regions.length ? regions.map(region => region.box) : undefined,
        strokes: localOnly && strokes.length ? strokes : undefined })
      modal.current?.close()
    })
  }

  const title = documentFill ? '创成式填充' : '智能改图'
  const supplemental = documentFill || Boolean(strokes.length)

  return <dialog ref={modal} className="canvas-smart-edit nodrag nopan nowheel" aria-label={title}
    style={{ left: viewport.left, top: viewport.top, width: viewport.width, height: viewport.height }}
    aria-busy={action.busy} onClose={onClose} onCancel={event => {
      if (action.busy || active) event.preventDefault()
      if (!action.busy && active) closeEditor()
    }} onKeyDown={event => {
      event.stopPropagation()
      if (action.busy || active || !history.length || event.shiftKey || event.altKey || event.nativeEvent.isComposing) return
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        undoSelection()
      }
    }}>
    <header className="smart-edit-top">
      <div className="smart-edit-toolbar" role="group" aria-label="选区工具">
        <button type="button" aria-pressed={!brushing} disabled={action.busy || Boolean(active)}
          onClick={() => setTool('box')}><IconImageTool tool="repair" size={15} />框选</button>
        <button type="button" ref={brushTool} aria-pressed={brushing} disabled={action.busy || Boolean(active)}
          onClick={() => setTool('brush')}><IconImageTool tool="brush" size={15} />画笔</button>
        {brushing && <label className="smart-edit-brush-size">笔刷
          <input type="range" min={1} max={20} value={brushSize} disabled={!dimensions || action.busy || Boolean(active)}
            aria-label="笔刷大小" aria-valuetext={`${brushPixels} 像素`} onChange={event => setBrushSize(event.target.valueAsNumber)} />
          <span aria-hidden="true">{brushPixels || '—'} px</span>
        </label>}
        <button type="button" disabled={!history.length || action.busy || Boolean(active)} onClick={undoSelection}>撤销选区</button>
        <button type="button" aria-label="清空选区" title="清空选区" disabled={action.busy || (!hasSelection && !active)}
          onClick={() => { if (hasSelection) updateSelection({ regions: [], strokes: [] }); closeEditor() }}>
          <IconImageTool tool="eraser" size={15} />
        </button>
      </div>
      <button type="button" autoFocus className="smart-edit-close" aria-label={`关闭${title}`} disabled={action.busy}
        onClick={() => modal.current?.close()}><IconX size={18} /></button>
    </header>

    <div ref={stage} className="smart-edit-stage">
      {imageUrl && !loadFailed ? <div ref={image} className={`smart-edit-image${brushing ? ' is-brushing' : ''}`}>
        <img src={imageUrl} alt="智能改图原图" draggable={false}
          onError={() => setLoadFailed(true)}
          onLoad={event => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        {dimensions && (brushing || strokes.length > 0) && <CanvasMaskOverlay
          width={Math.max(1, Math.round(dimensions.width * previewScale))} height={Math.max(1, Math.round(dimensions.height * previewScale))}
          className="smart-edit-mask" editable={brushing && !action.busy && !active} label="在原图涂抹要修改的区域"
          brushDiameter={brushSize / 100} erase={false} color="#2c8dff" strokes={strokes}
          onChange={next => updateSelection({ strokes: next })} />}
        <button type="button" ref={surface} className="smart-edit-surface" aria-label="在原图框选区域，按回车从中心添加"
          disabled={brushing || action.busy || Boolean(active)} onClick={event => {
            if (event.detail === 0) {
              setValidation('')
              setActive({ index: regions.length, box: { x: .2, y: .2, width: .6, height: .6 }, text: '' })
            }
          }} onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return
            gesture.current = { id: event.pointerId, point: readPoint(event) }
            event.currentTarget.setPointerCapture(event.pointerId)
          }} onPointerMove={event => {
            if (gesture.current?.id === event.pointerId) setPreview(selectionBox(gesture.current.point, readPoint(event)))
          }} onPointerUp={event => {
            if (gesture.current?.id !== event.pointerId) return
            const box = selectionBox(gesture.current.point, readPoint(event))
            const { width, height } = event.currentTarget.getBoundingClientRect()
            clearGesture()
            if (box.width * width < 6 || box.height * height < 6) return
            setValidation('')
            setActive({ index: regions.length, box, text: '' })
          }} onPointerCancel={clearGesture} onLostPointerCapture={clearGesture} />
        {regions.map((region, index) => active?.index !== index && <button type="button" key={index}
          aria-label={`编辑区域 ${index + 1}`} title={region.text} disabled={action.busy || Boolean(active)}
          className="smart-edit-mark is-confirmed" style={displayBox(region.box)} onClick={() => setActive({ ...region, index })}>
          <span>{index + 1}</span>
        </button>)}
        {(active || preview) && <div aria-hidden="true" className="smart-edit-mark" style={displayBox(active?.box ?? preview!)}>
          <span>{(active?.index ?? regions.length) + 1}</span>
        </div>}
      </div> : <p className="smart-edit-image-status" role="status">{loadFailed ? '无法读取原图' : '正在加载原图…'}</p>}
    </div>

    {active && <section ref={editForm} className="smart-edit-region-editor" aria-labelledby={regionLabel}
      style={{ width: formWidth, left: editorPosition?.x, top: editorPosition?.y }}>
      <div><strong id={regionLabel}>区域 {active.index + 1}</strong>
        <button type="button" aria-label="取消区域编辑" onClick={closeEditor}>取消</button></div>
      <textarea ref={areaInput} value={active.text} placeholder="这一区域怎么改？例如：换成红色" aria-label="区域修改要求"
        onChange={event => setActive({ ...active, text: event.target.value })} onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); confirmRegion() }
        }} />
      <div>
        <button type="button" onClick={() => {
          if (active.index < regions.length) updateSelection({ regions: regions.filter((_, index) => index !== active.index) })
          closeEditor()
        }}>删除区域</button>
        <button type="button" className="smart-edit-confirm" aria-label="确认区域修改" onClick={confirmRegion}><IconCheck size={13} />确认</button>
      </div>
    </section>}

    <form className="smart-edit-composer" onSubmit={event => { event.preventDefault(); submit() }}>
      {!!regions.length && <div className="smart-edit-chips" aria-label="已确认区域">
        {regions.map((region, index) => <button type="button" key={index} disabled={Boolean(active) || action.busy}
          onClick={() => setActive({ ...region, index })}>区域 {index + 1} · {region.text}</button>)}
      </div>}
      {!!strokes.length && <label className="smart-edit-brush-prompt">画笔选区要求
        <textarea ref={brushInput} placeholder="例如：把涂抹的位置替换为金色边框" value={brushPrompt} disabled={action.busy}
          onChange={event => { setBrushPrompt(event.target.value); setValidation('') }} />
      </label>}
      <div className="smart-edit-prompt">
        <textarea name="prompt" placeholder={supplemental ? '补充选区要求（可选）' : '补充整图修改要求（可选）'}
          aria-label={supplemental ? '补充选区要求' : '整图修改要求'} value={globalPrompt} disabled={action.busy}
          onChange={event => { setGlobalPrompt(event.target.value); setValidation('') }} />
        <button type="submit" disabled={!selectedModel || !dimensions || action.busy}>
          <IconImageTool tool="diagonalArrow" size={13} />{action.busy ? '正在提交…' : documentFill ? '生成填充' : '发送改图'}
        </button>
      </div>
      <div className="smart-edit-fields">
        <label>API 平台
          <select name="provider" title={selectedProvider?.name} value={selectedProvider?.id ?? ''}
            required disabled={!editProviders.length || action.busy}
            onChange={event => setChoice({ providerId: event.target.value })}>
            {!selectedProvider && <option value="" disabled>{editProviders.length ? '请选择 API 平台' : '请先配置图片编辑 API'}</option>}
            <ProviderSelectOptions providers={editProviders} />
          </select>
        </label>
        <label>模型
          <select name="model" title={selectedModel} value={selectedModel}
            required disabled={!selectedProvider || action.busy}
            onChange={event => setChoice({ providerId: selectedProvider?.id ?? '', model: event.target.value })}>
            {!selectedProvider && <option value="">请先选择 API 平台</option>}
            {models.map(model => <option key={model} value={model}>{modelDisplayName(selectedProvider?.transport, model)}</option>)}
          </select>
        </label>
        {canvasModel ? <label>分辨率<select aria-label="智能改图分辨率" value={canvasResolution ?? ''} disabled={action.busy}
          onChange={event => setCanvasTier(event.target.value)}>
          {!canvasModel.resolutions.length && <option value="">模型默认</option>}
          {canvasModel.resolutions.map(value => <option key={value} value={value}>{value}{canvasModel.vip.includes(value) ? '（会员）' : ''}</option>)}
        </select></label> : documentFill ? <span>原图尺寸</span> : <label>分辨率<select name="resolution" aria-label="智能改图分辨率" value={outputResolution} disabled={action.busy}
          onChange={event => setResolution(event.target.value as SmartEditResolution)}>
          {Object.entries(resolutions)
            .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>}
        <span>{documentFill ? '输出 1 层' : '输出 1 张'}</span>
      </div>
      <div className="smart-edit-feedback">
        <NodeError error={validation || action.error} />
        {!validation && !action.error && <span role="status">{active ? '填写这一区域的修改要求。'
          : pointLimitReached ? '画笔笔迹已达上限，请撤销或清空选区。'
            : hasSelection ? (localOnly ? '局部填充只应用到选区。' : '已填写整图要求，整张图都可能改变。')
              : brushing ? '在图片上涂抹要修改的位置。' : documentFill ? '在图片上拖动框选需要填充的位置。'
                : '在图片上拖动框选，也可直接填写整图要求。'}</span>}
      </div>
    </form>
  </dialog>
}
