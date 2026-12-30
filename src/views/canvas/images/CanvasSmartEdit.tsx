import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { CanvasMaskStroke, CanvasRegion } from '../../../api'
import { IconCheck, IconImageTool, IconTrash, IconX } from '../../../components/NavIcons'
import { ProviderSelectOptions } from '../../../components/ProviderSelectOptions'
import { canvasImageEditProviders, dreaminaOptions, modelDisplayName } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { CanvasMaskOverlay } from '../paint/CanvasGuardMask'
import { NodeError } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { pickDefaultImageModel, smartEditDimensions, type PaintInputSize, type SmartEditResolution } from '../paint/canvasPaintParams'
import './CanvasSmartEdit.css'
import { type Mark, markInstruction, markMask, pointBox } from './smartMarks'

type Point = { x: number; y: number }
type EditRegion = Mark
type Selection = EditRegion & { index: number }
type SelectionDraft = { regions: EditRegion[]; strokes: CanvasMaskStroke[] }
type SelectionState = { draft: SelectionDraft; history: SelectionDraft[]; future: SelectionDraft[] }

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

function isImeComposing(event: KeyboardEvent) {
  return event.nativeEvent.isComposing || event.keyCode === 229
}

function readMaskAccentColor(): string {
  const root = document.documentElement
  const theme = root.dataset.theme
  const accent = root.dataset.accent
  // 浅色皮肤下「墨黑」主色过暗，涂抹在深色画面区域上几乎不可见，使用高辨识度青蓝色保持可见性
  if (accent === 'ink' && theme !== 'dark') return '#0e7490'
  const computed = getComputedStyle(root).getPropertyValue('--c-accent').trim()
  return computed || '#0e7490'
}

export function CanvasSmartEdit({ path, sourceUrl, documentFill = false, preferred, onClose, onSubmit, initialPrompt = '' }: {
  initialPrompt?: string
  path?: string; sourceUrl?: string; documentFill?: boolean; preferred?: { providerId?: string; model?: string }
  onClose: () => void; onSubmit: (options: SmartEdit) => Promise<void>
}) {
  const imageUrl = useWorkbench(state => sourceUrl ?? (path ? state.imageCache[path] : undefined))
  const ensureImage = useWorkbench(state => state.ensureImageUrl)
  const allProviders = useWorkbench(state => state.providers)
  const [globalPrompt, setGlobalPrompt] = useState(initialPrompt)
  const [resolution, setResolution] = useState<SmartEditResolution>('4K')
  const [choice, setChoice] = useState<{ providerId: string; model?: string }>()
  const [{ draft, history, future }, setSelections] = useState<SelectionState>({
    draft: { regions: [], strokes: [] }, history: [], future: [],
  })
  const { regions, strokes } = draft
  const [tool, setTool] = useState<NonNullable<Mark['shape']> | 'brush' | 'erase'>('box')
  const marker = useId()
  const [brushSize, setBrushSize] = useState(6)
  const [brushPrompt, setBrushPrompt] = useState('')
  const [active, setActive] = useState<Selection>()
  const [preview, setPreview] = useState<CanvasRegion>()
  const [dimensions, setDimensions] = useState<PaintInputSize>()
  const [viewport, setViewport] = useState({ left: 0, top: 0, width: window.innerWidth, height: window.innerHeight })
  const [loadFailed, setLoadFailed] = useState(false)
  const [validation, setValidation] = useState('')
  const [maskColor, setMaskColor] = useState(() => readMaskAccentColor())
  const modal = useRef<HTMLDialogElement>(null)
  const topBar = useRef<HTMLElement>(null)
  const composerRef = useRef<HTMLFormElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const image = useRef<HTMLDivElement>(null)
  const surface = useRef<HTMLButtonElement>(null)
  const boxTool = useRef<HTMLButtonElement>(null)
  const brushTool = useRef<HTMLButtonElement>(null)
  const brushInput = useRef<HTMLTextAreaElement>(null)
  const areaInput = useRef<HTMLTextAreaElement>(null)
  const editForm = useRef<HTMLElement>(null)
  const gesture = useRef<{ id: number; point: Point } | undefined>(undefined)
  const regionLabel = useId()
  const brushSizeId = useId()
  const action = useNodeAction()

  const hasSelection = Boolean(regions.length || strokes.length)
  const localOnly = documentFill || Boolean(strokes.length) || (hasSelection && !globalPrompt.trim())
  const brushing = tool === 'brush' || tool === 'erase'
  const pointLimitReached = strokes.reduce((total, stroke) => total + stroke.points.length, 0) >= 8192
  const previewScale = dimensions ? Math.min(1, 1024 / Math.max(dimensions.width, dimensions.height)) : 1
  const brushPixels = dimensions ? Math.max(1, Math.round(Math.min(dimensions.width, dimensions.height) * brushSize / 100)) : 0
  const brushDotSize = Math.round(5 + ((brushSize - 1) / 19) * 11)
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

  useEffect(() => {
    const syncMaskColor = () => setMaskColor(readMaskAccentColor())
    syncMaskColor()
    const observer = new MutationObserver(syncMaskColor)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-accent'] })
    return () => observer.disconnect()
  }, [])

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
    setSelections(({ draft: currentDraft, history: past }) => ({
      draft: { ...currentDraft, ...change },
      history: [...past.slice(-49), currentDraft],
      future: [],
    }))
    setValidation('')
  }

  function undoSelection() {
    setSelections(current => {
      const previous = current.history.at(-1)
      if (!previous) return current
      return {
        draft: previous,
        history: current.history.slice(0, -1),
        future: [current.draft, ...current.future.slice(0, 49)],
      }
    })
    setValidation('')
  }

  function redoSelection() {
    setSelections(current => {
      const next = current.future[0]
      if (!next) return current
      return {
        draft: next,
        history: [...current.history.slice(-49), current.draft],
        future: current.future.slice(1),
      }
    })
    setValidation('')
  }

  function removeRegion(index: number) {
    updateSelection({ regions: regions.filter((_, i) => i !== index) })
  }

  function clearGesture() {
    gesture.current = undefined
    setPreview(undefined)
  }

  const confirmRegion = () => {
    if (!active?.text.trim()) return
    const next = { box: active.box, text: active.text.trim(), shape: active.shape, from: active.from }
    updateSelection({ regions: active.index === regions.length ? [...regions, next] : regions.map((item, i) => i === active.index ? next : item) })
    closeEditor()
  }

  const formWidth = Math.max(0, Math.min(312, viewport.width - 24))
  const [editorPosition, setEditorPosition] = useState<Point>()
  const activeBox = active?.box
  useLayoutEffect(() => {
    const picture = image.current, edit = editForm.current, parent = modal.current, field = stage.current
    if (!activeBox || !picture || !edit || !parent || !field) return
    const measure = () => {
      const rect = picture.getBoundingClientRect(), origin = parent.getBoundingClientRect()
      const topInset = (topBar.current?.offsetHeight ?? 58) + 6
      const bottomInset = origin.bottom - field.getBoundingClientRect().bottom + 8
      const right = rect.left - origin.left + (activeBox.x + activeBox.width) * rect.width + 12
      const left = rect.left - origin.left + activeBox.x * rect.width - formWidth - 12
      const y = rect.top - origin.top + activeBox.y * rect.height
      const preferLeft = right + formWidth + 12 > viewport.width && left >= 12
      const maxY = Math.max(topInset, viewport.height - edit.offsetHeight - bottomInset)
      setEditorPosition({
        x: Math.max(12, Math.min(preferLeft ? left : right, viewport.width - formWidth - 12)),
        y: Math.max(topInset, Math.min(y, maxY)),
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(field)
    observer.observe(edit)
    if (composerRef.current) observer.observe(composerRef.current)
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
      const regionalPrompts = regions.map((region, index) => {
        const { box } = region
        return `区域 ${index + 1}（左 ${px(box.x, width)}，上 ${px(box.y, height)}，右 ${px(box.x + box.width, width)}，下 ${px(box.y + box.height, height)}）：${markInstruction(region)}`
      })
      const prompt = [`按要求编辑输入图，原图尺寸 ${width} × ${height}。`, ...regionalPrompts,
        strokes.length && `画笔选区要求：${brushPrompt.trim()}`,
        globalPrompt.trim() && `${localOnly ? '补充选区要求' : '整图要求'}：${globalPrompt.trim()}`,
        initialPrompt ? '除指定变化外保留其余内容，输出完整图片。' : '保留其余内容和构图，输出完整图片。'].filter(Boolean).join('\n')
      await onSubmit({ providerId: selectedProvider.id, model: selectedModel, prompt,
        dreaminaCanvasResolution: canvasResolution,
        resolution: outputResolution, size: smartEditDimensions(outputResolution, dimensions).size, sourceSize: dimensions,
        mask: localOnly && regions.length ? regions.flatMap(region => markMask(region, width, height)) : undefined,
        strokes: localOnly && strokes.length ? strokes : undefined })
      modal.current?.close()
    })
  }

  function handleComposerKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !isImeComposing(event)) {
      event.preventDefault()
      submit()
    }
  }

  const title = documentFill ? '创成式填充' : '智能改图'
  const supplemental = documentFill || Boolean(strokes.length)
  const canSubmit = Boolean(selectedModel && dimensions && !action.busy)

  return <dialog ref={modal} className="canvas-smart-edit nodrag nopan nowheel" aria-label={title}
    style={{ left: viewport.left, top: viewport.top, width: viewport.width, height: viewport.height }}
    aria-busy={action.busy} onClose={onClose} onCancel={event => {
      if (action.busy || active) event.preventDefault()
      if (!action.busy && active) closeEditor()
    }} onKeyDown={event => {
      event.stopPropagation()
      if (action.busy || active || event.altKey || isImeComposing(event)) return
      if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLInputElement) return
      const key = event.key.toLowerCase()
      if ((event.ctrlKey || event.metaKey) && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) redoSelection()
        else undoSelection()
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && key === 'y') {
        event.preventDefault()
        redoSelection()
      }
    }}>
    <header ref={topBar} className="smart-edit-top">
      <div className="smart-edit-identity">
        <span className="smart-edit-title">{title}</span>
        {dimensions && <span className="smart-edit-dims">{dimensions.width} × {dimensions.height}</span>}
      </div>

      <div className="smart-edit-top-end">
        <button type="button" className="smart-edit-close" aria-label={`关闭${title}`} title={`关闭${title} (Esc)`}
          disabled={action.busy} onClick={() => modal.current?.close()}>
          <IconX size={16} />
        </button>
      </div>
    </header>

    <div ref={stage} className="smart-edit-stage">
      {imageUrl && !loadFailed ? <div ref={image} className={`smart-edit-image${brushing ? ' is-brushing' : ''}`}>
        <img src={imageUrl} alt="智能改图原图" draggable={false}
          onError={() => setLoadFailed(true)}
          onLoad={event => setDimensions({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
        {dimensions && (brushing || strokes.length > 0) && <CanvasMaskOverlay
          width={Math.max(1, Math.round(dimensions.width * previewScale))} height={Math.max(1, Math.round(dimensions.height * previewScale))}
          className="smart-edit-mask" editable={brushing && !action.busy && !active} label="在原图涂抹要修改的区域"
          brushDiameter={brushSize / 100} erase={tool === 'erase'} color={maskColor} strokes={strokes}
          onChange={next => updateSelection({ strokes: next })} />}
        <button type="button" ref={surface} className="smart-edit-surface" aria-label="在原图框选区域，按回车从中心添加"
          disabled={brushing || action.busy || Boolean(active)} onClick={event => {
            if (event.detail === 0) {
              setValidation('')
              setActive({ index: regions.length, shape: brushing ? 'box' : tool, box: { x: .2, y: .2, width: .6, height: .6 }, text: '' })
            }
          }} onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return
            gesture.current = { id: event.pointerId, point: readPoint(event) }
            event.currentTarget.setPointerCapture(event.pointerId)
          }} onPointerMove={event => {
            if (gesture.current?.id === event.pointerId) setPreview(selectionBox(gesture.current.point, readPoint(event)))
          }} onPointerUp={event => {
            if (gesture.current?.id !== event.pointerId) return
            const from = gesture.current.point, to = readPoint(event)
            let box = selectionBox(from, to)
            const { width, height } = event.currentTarget.getBoundingClientRect()
            clearGesture()
            if (tool === 'arrow') box = pointBox(to, 48 / width, 48 / height)
            else if (box.width * width < 6 || box.height * height < 6) {
              if (documentFill) return
              box = tool === 'text' ? pointBox(to, .42, .1) : pointBox(to, 60 / width, 60 / height)
            }
            setValidation('')
            setActive({ index: regions.length, box, text: '', shape: brushing ? 'box' : tool, from: tool === 'arrow' ? from : undefined })
          }} onPointerCancel={clearGesture} onLostPointerCapture={clearGesture} />
        <svg className="se-guides" width="100%" height="100%" aria-hidden="true">
          <defs><marker id={marker} markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="currentColor" /></marker></defs>
          {[...regions.filter((_,i) => i !== active?.index), active].map((r,i) => r?.from && <line key={i}
            x1={r.from.x * 100 + '%'} y1={r.from.y * 100 + '%'} x2={(r.box.x + r.box.width / 2) * 100 + '%'}
            y2={(r.box.y + r.box.height / 2) * 100 + '%'} stroke="currentColor" strokeWidth="2.5" markerEnd={'url(#' + marker + ')'} />)}
        </svg>
        {regions.map((region, index) => active?.index !== index && <button type="button" key={index} data-shape={region.shape}
          aria-label={`编辑区域 ${index + 1}`} title={`区域 ${index + 1}：${region.text}`} disabled={action.busy || Boolean(active)}
          className="smart-edit-mark is-confirmed" style={displayBox(region.box)} onClick={() => setActive({ ...region, index })}>
          <span>{index + 1}</span>
          {region.shape === 'text' && <b>{region.text}</b>}
        </button>)}
        {(active || preview) && <div aria-hidden="true" className="smart-edit-mark is-active" data-shape={active?.shape ?? tool} style={displayBox(active?.box ?? preview!)}>
          <span>{(active?.index ?? regions.length) + 1}</span>
        </div>}
      </div> : <p className="smart-edit-image-status" role="status">{loadFailed ? '无法读取原图，请关闭后重试' : '正在加载原图…'}</p>}
    </div>

      <div className="smart-edit-toolbar" role="group" aria-label="选区工具">
        <div className="smart-edit-tool-group" role="group" aria-label="选区模式">
          <button type="button" ref={boxTool} autoFocus aria-pressed={tool === 'box'} disabled={action.busy || Boolean(active)}
            onClick={() => setTool('box')}>
            <IconImageTool tool="repair" size={15} /><span>{documentFill ? '框选' : '标记'}</span>
          </button>
          <button type="button" ref={brushTool} aria-pressed={tool === 'brush'} disabled={action.busy || Boolean(active)}
            onClick={() => setTool('brush')}>
            <IconImageTool tool="brush" size={15} /><span>画笔</span>
          </button>
          {!documentFill && ([['arrow','箭头','↗'], ['text','文字','T'], ['ellipse','圆形','◯'], ['erase','橡皮擦','']] as const)
            .map(([value, label, glyph]) => <button key={value} type="button" title={value === 'erase' ? '擦除画笔选区' : label}
              aria-label={label} aria-pressed={tool === value} disabled={action.busy || !!active || (value === 'erase' && !strokes.length)}
              onClick={() => setTool(value)}>{glyph || <IconImageTool tool="eraser" size={15} />}</button>)}
        </div>

        {brushing && <>
          <span className="smart-edit-divider" aria-hidden="true" />
          <div className="smart-edit-brush-size">
            <label htmlFor={brushSizeId}>笔刷</label>
            <span className="smart-edit-brush-dot" aria-hidden="true">
              <i style={{ width: brushDotSize, height: brushDotSize }} />
            </span>
            <input id={brushSizeId} type="range" min={1} max={20} value={brushSize}
              disabled={!dimensions || action.busy || Boolean(active)}
              aria-label="笔刷大小" aria-valuetext={`${brushPixels} 像素`}
              onChange={event => setBrushSize(event.target.valueAsNumber)} />
            <output htmlFor={brushSizeId}>{brushPixels ? `${brushPixels} px` : '—'}</output>
          </div>
        </>}

        <span className="smart-edit-divider" aria-hidden="true" />

        <div className="smart-edit-action-group" role="group" aria-label="选区历史操作">
          <button type="button" disabled={!history.length || action.busy || Boolean(active)}
            title="撤销选区 (Ctrl+Z)" onClick={undoSelection}>
            <IconImageTool tool="undo" size={14} /><span>撤销</span>
          </button>
          <button type="button" className="smart-edit-icon-btn" disabled={!future.length || action.busy || Boolean(active)}
            aria-label="重做选区" title="重做选区 (Ctrl+Shift+Z)" onClick={redoSelection}>
            <IconImageTool tool="redo" size={14} />
          </button>
          <button type="button" className="smart-edit-icon-btn is-danger" aria-label="清空选区" title="清空全部选区"
            disabled={action.busy || (!hasSelection && !active)}
            onClick={() => { if (hasSelection) updateSelection({ regions: [], strokes: [] }); closeEditor() }}>
            <IconTrash size={14} />
          </button>
        </div>
      </div>

    {active && <section ref={editForm} className="smart-edit-region-editor" aria-labelledby={regionLabel}
      style={{ width: formWidth, left: editorPosition?.x, top: editorPosition?.y }}>
      <div className="smart-edit-region-head">
        <strong id={regionLabel}>
          <span className="smart-edit-region-badge">{active.index + 1}</span>
          区域 {active.index + 1} {active.shape === 'text' ? '要添加的文字' : '修改要求'}
        </strong>
        <button type="button" className="smart-edit-region-cancel" aria-label="取消区域编辑" title="取消 (Esc)" onClick={closeEditor}>
          <IconX size={14} />
        </button>
      </div>
      <textarea ref={areaInput} value={active.text} placeholder={active.shape === 'text' ? '输入要排印的文字' : '这一区域怎么改？例如：换成红色礼服'} aria-label="区域修改要求"
        onChange={event => setActive({ ...active, text: event.target.value })} onKeyDown={event => {
          if (event.key === 'Enter' && (!event.shiftKey || event.ctrlKey || event.metaKey)) {
            event.preventDefault()
            if (isImeComposing(event)) return
            confirmRegion()
          }
        }} />
      <div className="smart-edit-region-foot">
        <button type="button" className="smart-edit-region-delete" onClick={() => {
          if (active.index < regions.length) removeRegion(active.index)
          closeEditor()
        }}>删除区域</button>
        <button type="button" className="smart-edit-confirm" aria-label="确认区域修改" disabled={!active.text.trim()} onClick={confirmRegion}>
          <IconCheck size={13} />确认
        </button>
      </div>
    </section>}

    <form ref={composerRef} className="smart-edit-composer" onSubmit={event => { event.preventDefault(); submit() }}>
      {!!regions.length && <div className="smart-edit-chips" aria-label="已确认区域">
        {regions.map((region, index) => <div key={index} className="smart-edit-chip">
          <button type="button" className="smart-edit-chip-edit" disabled={Boolean(active) || action.busy}
            title={`编辑区域 ${index + 1}：${region.text}`} onClick={() => setActive({ ...region, index })}>
            <span className="smart-edit-chip-index">{index + 1}</span>
            <span className="smart-edit-chip-text">{region.text}</span>
          </button>
          <button type="button" className="smart-edit-chip-remove" disabled={Boolean(active) || action.busy}
            aria-label={`删除区域 ${index + 1}`} title={`删除区域 ${index + 1}`} onClick={() => removeRegion(index)}>
            <IconX size={12} />
          </button>
        </div>)}
      </div>}

      {!!strokes.length && <label className="smart-edit-brush-prompt">
        <span>画笔选区要求</span>
        <textarea ref={brushInput} rows={1} placeholder="描述涂抹区域要改成什么，例如：把涂抹位置替换为暖色光晕背景" value={brushPrompt} disabled={action.busy}
          onChange={event => { setBrushPrompt(event.target.value); setValidation('') }}
          onKeyDown={handleComposerKeyDown} />
      </label>}

      <div className="smart-edit-prompt">
        <textarea name="prompt" rows={1} placeholder={supplemental ? '补充选区要求（可选）' : '补充整图修改要求（可选），Ctrl+Enter 快速发送'}
          aria-label={supplemental ? '补充选区要求' : '整图修改要求'} value={globalPrompt} disabled={action.busy}
          onChange={event => { setGlobalPrompt(event.target.value); setValidation('') }}
          onKeyDown={handleComposerKeyDown} />
        <button type="submit" className="smart-edit-submit" disabled={!canSubmit}>
          <IconImageTool tool="diagonalArrow" size={14} />
          <span>{action.busy ? '正在提交…' : documentFill ? '生成填充' : '发送改图'}</span>
        </button>
      </div>

      <div className="smart-edit-fields">
        <label className="smart-edit-field">
          <span>API 平台</span>
          <select name="provider" title={selectedProvider?.name} value={selectedProvider?.id ?? ''}
            required disabled={!editProviders.length || action.busy}
            onChange={event => setChoice({ providerId: event.target.value })}>
            {!selectedProvider && <option value="" disabled>{editProviders.length ? '请选择 API 平台' : '请先配置图片编辑 API'}</option>}
            <ProviderSelectOptions providers={editProviders} />
          </select>
        </label>
        <label className="smart-edit-field">
          <span>模型</span>
          <select name="model" title={selectedModel} value={selectedModel}
            required disabled={!selectedProvider || action.busy}
            onChange={event => setChoice({ providerId: selectedProvider?.id ?? '', model: event.target.value })}>
            {!selectedProvider && <option value="">请先选择 API 平台</option>}
            {models.map(model => <option key={model} value={model}>{modelDisplayName(selectedProvider?.transport, model)}</option>)}
          </select>
        </label>
        {canvasModel ? <label className="smart-edit-field is-compact">
          <span>分辨率</span>
          <select aria-label="智能改图分辨率" value={canvasResolution ?? ''} disabled={action.busy}
            onChange={event => setCanvasTier(event.target.value)}>
            {!canvasModel.resolutions.length && <option value="">模型默认</option>}
            {canvasModel.resolutions.map(value => <option key={value} value={value}>{value}{canvasModel.vip.includes(value) ? '（会员）' : ''}</option>)}
          </select>
        </label> : documentFill ? <span className="smart-edit-badge">原图尺寸</span> : <label className="smart-edit-field is-compact">
          <span>分辨率</span>
          <select name="resolution" aria-label="智能改图分辨率" value={outputResolution} disabled={action.busy}
            onChange={event => setResolution(event.target.value as SmartEditResolution)}>
            {Object.entries(resolutions)
              .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>}
        <span className="smart-edit-badge">{documentFill ? '输出 1 层' : '输出 1 张'}</span>
      </div>

      <div className="smart-edit-feedback">
        <NodeError error={validation || action.error} />
        {!validation && !action.error && <span role="status">{active ? '填写这一区域的修改要求，按回车确认。'
          : pointLimitReached ? '画笔笔迹已达上限，请撤销或清空选区。'
            : hasSelection ? (localOnly ? '局部填充模式：仅修改已选区域，保留其余画面。' : '整图协同模式：已填写整图要求，整体画面可能联动变化。')
              : brushing ? '在图片上涂抹需要修改的位置，可在工具栏调节笔刷大小。'
                : documentFill ? '在图片上拖动框选需要填充的位置。'
                  : tool === 'arrow' ? '拖动箭头指向修改目标，虚线框为实际选区。'
                  : tool === 'text' ? '拖出文字范围，再输入要添加的文字。'
                  : tool === 'ellipse' ? '拖动圈出需要修改的位置。'
                  : '点击标记或拖动框选局部区域，也可直接填写整图要求。'}</span>}
      </div>
    </form>
  </dialog>
}
