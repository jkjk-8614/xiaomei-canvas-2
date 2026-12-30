import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type Ref } from 'react'
import { api } from '../../../api'
import type { CanvasExpansion, CanvasGridLayout, CanvasMaskStroke, CanvasPerspectivePoint, CanvasPerspectiveQuad, CanvasPerspectiveRepair, CanvasRegion } from '../../../api'
import { IconChevronLeft, IconChevronRight, IconGlobe, IconImageTool, IconRefresh, IconX } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { useNodeAction } from '../graph/canvasNodeData'
import { NodeError } from '../graph/CanvasNodeTools'
import { CanvasMaskOverlay } from '../paint/CanvasGuardMask'
import { copyCanvasImage } from './canvasImageClipboard'
import { applyScrollZoomAnchor, captureScrollZoomAnchor, clamp, cropLayout, previewAnchor, previewLayout, zoomPreview, type ScrollZoomAnchor } from './canvasImagePreview'
import { ImageBrushSurface, ImageBrushToolbar } from './CanvasImageBrush'
import { CanvasImageExpand } from './CanvasImageExpand'
import { assetGridSize, type AssetKind } from '../paint/assetPresets'
import { CanvasGridEditor } from '../graph/CanvasGroupGrid'
import { CanvasImagePanorama } from './CanvasImagePanorama'
import { CanvasImageComparison } from './CanvasComparison'
import { exportImageBrush, useImageBrush } from './canvasBrushMarks'
import type { UploadNodeData } from '../CanvasView'

const ratios = ['自由', '原图', '1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3'] as const
type Ratio = typeof ratios[number]
const initial: CanvasRegion = { x: .08, y: .08, width: .84, height: .84 }

const handles = [
  [-1, -1, '左上'], [0, -1, '上'], [1, -1, '右上'], [1, 0, '右'],
  [1, 1, '右下'], [0, 1, '下'], [-1, 1, '左下'], [-1, 0, '左'],
] as const
type Handle = typeof handles[number]
type Direction = readonly [number, number]
type Gesture = { pointer: number; start: Direction; region: CanvasRegion; handle?: Handle }
type Reference = { path: string; label: string }
const defaultCorners: CanvasPerspectiveQuad = [[0, 0], [1, 0], [1, 1], [0, 1]]
const cornerNames = ['左上', '右上', '右下', '左下'] as const
const arrowDirection = (key: string) => ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] })[key]
const initialView = { zoom: 1, x: 0, y: 0 }

export type CanvasImageEditorMode = 'crop' | 'preview' | 'repair' | 'mask' | 'brush' | 'erase' | 'expand' | 'grid'
export type CanvasImageEditorHandle = { open: (mode: CanvasImageEditorMode) => void }

function cropRatio(value: Ratio, imageRatio: number) {
  if (value === '自由') return undefined
  if (value === '原图') return 1
  const [width, height] = value.split(':').map(Number)
  return width / height / imageRatio
}

function fitRatio(box: CanvasRegion, ratio: number) {
  const width = Math.min(box.width, box.height * ratio)
  const height = width / ratio
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height }
}

const edgeHandles: readonly Handle[] = [
  [0, -1, '上'], [1, 0, '右'], [0, 1, '下'], [-1, 0, '左'],
]

function changeBox(box: CanvasRegion, [dx, dy]: Direction, handle: Handle | undefined, ratio: number | undefined, min: Direction): CanvasRegion {
  if (!handle) return { ...box, x: clamp(box.x + dx, 0, 1 - box.width), y: clamp(box.y + dy, 0, 1 - box.height) }
  const [h, v] = handle
  const width = box.width + h * dx
  const height = box.height + v * dy
  const anchorX = box.x + (h < 0 ? box.width : h === 0 ? box.width / 2 : 0)
  const anchorY = box.y + (v < 0 ? box.height : v === 0 ? box.height / 2 : 0)
  const limit = (anchor: number, direction: number) => direction < 0 ? anchor
    : direction > 0 ? 1 - anchor : 1
  let nextWidth = h ? clamp(width, min[0], limit(anchorX, h)) : box.width
  let nextHeight = v ? clamp(height, min[1], limit(anchorY, v)) : box.height
  if (ratio) {
    const useWidth = h !== 0 && (v === 0 || Math.abs(dx) >= Math.abs(dy * ratio))
    nextWidth = clamp(useWidth ? width : height * ratio, Math.max(min[0], min[1] * ratio),
      Math.min(limit(anchorX, h), limit(anchorY, v) * ratio))
    nextHeight = nextWidth / ratio
  }
  const rawX = anchorX - nextWidth * (h < 0 ? 1 : h === 0 ? .5 : 0)
  const rawY = anchorY - nextHeight * (v < 0 ? 1 : v === 0 ? .5 : 0)
  return {
    x: clamp(rawX, 0, 1 - nextWidth),
    y: clamp(rawY, 0, 1 - nextHeight),
    width: nextWidth,
    height: nextHeight,
  }
}

function useMaskBrush() {
  const [size, setSize] = useState(42)
  const [strokes, setStrokes] = useState<CanvasMaskStroke[]>([])
  const [undone, setUndone] = useState<CanvasMaskStroke[][]>([])
  return {
    size, setSize, strokes, undone,
    update(next: CanvasMaskStroke[]) {
      setStrokes(next)
      setUndone([])
    },
    undo() {
      setUndone([...undone, strokes])
      setStrokes(strokes.slice(0, -1))
    },
    redo() {
      setStrokes(undone.at(-1) ?? [])
      setUndone(undone.slice(0, -1))
    },
    clear() {
      setUndone([...undone, strokes])
      setStrokes([])
    },
  }
}

function CropEditor({ path, originalPath, initialMode, references, submit, prepareRepair, saveMask, saveBrush, eraseRegion, expandImage, openOcr, openSmartEdit,
  assetKind, gridImages, gridGap, outputGrid, preferred, galleryPaths, cancel }: {
  path: string
  originalPath?: string
  initialMode: CanvasImageEditorMode
  references: Reference[]
  submit: (region: CanvasRegion) => Promise<void>
  prepareRepair: (input: CanvasPerspectiveRepair) => Promise<void>
  saveMask: (strokes: CanvasMaskStroke[]) => Promise<void>
  eraseRegion: (strokes: CanvasMaskStroke[]) => Promise<void>
  expandImage: (input: CanvasExpansion) => Promise<void>
  openOcr?: () => void
  openSmartEdit?: () => void
  gridImages?: string[]
  assetKind?: AssetKind
  gridGap?: number
  outputGrid?: (paths: string[], layout?: CanvasGridLayout, splitColumns?: number) => void
  preferred?: { providerId?: string; model?: string }
  galleryPaths?: string[]
  saveBrush: (path: string) => void
  cancel: () => void
}) {
  const [url, setUrl] = useState(() => useWorkbench.getState().imageCache[path])
  const [originalUrl, setOriginalUrl] = useState<string>()
  const placeholder = useWorkbench(state => state.canvasPreviewCache[path]?.url)
  const stage = useRef<HTMLDivElement>(null)
  const tabs = useRef<HTMLDivElement>(null)
  const panoramaButton = useRef<HTMLButtonElement>(null)
  const picture = useRef<HTMLDivElement>(null)
  const sourceImage = useRef<HTMLImageElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const panStart = useRef<Direction | undefined>(undefined)
  const frame = useRef(0)
  const [viewport, setViewport] = useState<Direction>()
  const [dimensions, setDimensions] = useState<Direction>()
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState(initialView)
  const [region, setRegion] = useState(initial)
  const [ratio, setRatio] = useState<Ratio>('自由')
  const [mode, setEditorMode] = useState<CanvasImageEditorMode>(initialMode === 'expand' ? 'crop' : initialMode)
  const [openedGrid, setOpenedGrid] = useState(initialMode === 'grid')
  const pendingExpand = useRef(initialMode === 'expand')
  const [panorama, setPanorama] = useState(initialMode === 'preview' && assetKind === 'panorama_720')
  const [comparing, setComparing] = useState(false)
  const [splitPosition, setSplitPosition] = useState(50)
  const [missingOriginal, setMissingOriginal] = useState(false)
  const [reference, setReference] = useState('')
  const [corners, setCorners] = useState<CanvasPerspectiveQuad>(defaultCorners)
  const maskBrush = useMaskBrush()
  const eraseBrush = useMaskBrush()
  const [copied, setCopied] = useState(false)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  useEffect(() => {
    if (saveState !== 'saved') return
    const timer = window.setTimeout(() => setSaveState('idle'), 2000)
    return () => window.clearTimeout(timer)
  }, [saveState])
  const action = useNodeAction()
  const heading = useId()
  const preview = mode === 'preview'
  const showPanorama = preview && panorama && !!url && !!dimensions && !failed
  const compareAvailable = !!originalPath && !missingOriginal && !!dimensions && !failed
  const showComparison = preview && comparing && compareAvailable && !!originalUrl
  const expanding = mode === 'expand'
  const grid = mode === 'grid'
  const annotating = mode === 'brush'
  const erasing = mode === 'erase'
  const marking = mode === 'mask' || erasing
  const brush = erasing ? eraseBrush : maskBrush
  const annotations = useImageBrush()
  const centered = !!galleryPaths
  const layout = preview && dimensions && viewport ? previewLayout(dimensions, viewport, centered) : undefined
  const editLayout = !preview && dimensions && viewport ? cropLayout(dimensions, viewport, centered) : undefined
  const maxZoom = (mode === 'crop' ? editLayout : layout)?.maxZoom ?? 4
  const widthView = layout?.fitWidth

  function setMode(next: CanvasImageEditorMode) {
    if ((preview || mode === 'crop') && next !== mode && view.zoom > 4) setView(initialView)
    setEditorMode(next)
  }

  function stepZoom(factor: number) {
    const bounds = stage.current?.getBoundingClientRect()
    if (!bounds) return
    const anchor = previewAnchor(picture.current, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2, centered)
    setView(current => zoomPreview(current, factor, maxZoom, anchor))
  }

  useEffect(() => {
    const bar = tabs.current
    if ((!grid && !expanding) || !bar) return
    const showTab = () => bar.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    showTab()
    const observer = new ResizeObserver(showTab)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [grid, expanding])

  useEffect(() => {
    if (url) return
    let current = true
    void api.canvasOriginalUrl(path).then(value => { if (current) setUrl(value) },
      () => { if (current) setFailed(true) })
    return () => { current = false }
  }, [path, url])

  useEffect(() => {
    if (!preview || !comparing || !originalPath || originalUrl) return
    let current = true
    void api.canvasOriginalUrl(originalPath).then(value => { if (current) setOriginalUrl(value) },
      () => { if (current) setMissingOriginal(true) })
    return () => { current = false }
  }, [preview, comparing, originalPath, originalUrl])

  const scrollAnchor = useRef<ScrollZoomAnchor | null>(null)
  useEffect(() => {
    const element = stage.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setViewport([entry.contentRect.width, entry.contentRect.height]))
    observer.observe(element)
    function wheel(event: WheelEvent) {
      if (!event.deltaY) return
      event.preventDefault()
      if (!preview) {
        scrollAnchor.current = captureScrollZoomAnchor(element, picture.current, event.clientX, event.clientY)
      }
      const anchor: Direction = preview ? previewAnchor(picture.current, event.clientX, event.clientY, centered) : [0, 0]
      setView(current => zoomPreview(current, event.deltaY < 0 ? 1.12 : 1 / 1.12, maxZoom, anchor))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      element.removeEventListener('wheel', wheel)
      cancelAnimationFrame(frame.current)
    }
  }, [expanding, grid, preview, showPanorama, centered, maxZoom])

  useLayoutEffect(() => {
    if (preview || !scrollAnchor.current) return
    applyScrollZoomAnchor(stage.current, picture.current, scrollAnchor.current)
    scrollAnchor.current = null
  }, [view.zoom, preview])

  const aspect = dimensions ? dimensions[0] / dimensions[1] : 1
  const box = dimensions && viewport
    ? (layout?.baseWidth ?? editLayout?.baseWidth ?? 0) * view.zoom
    : undefined
  const fixedRatio = cropRatio(ratio, aspect)
  const minimum: Direction = dimensions ? [Math.min(.05, 1 / dimensions[0]), Math.min(.05, 1 / dimensions[1])] : [.01, .01]
  const masking = mode === 'mask'
  const repairing = mode === 'repair'
  const editing = mode === 'crop' || repairing
  const referencePath = references.some(item => item.path === reference) ? reference : references[0]?.path
  const validCorners = corners.every(([x, y], index) => {
    const [nx, ny] = corners[(index + 1) % corners.length]
    const [tx, ty] = corners[(index + 2) % corners.length]
    return (nx - x) * (ty - ny) - (ny - y) * (tx - nx) > .000001
  })
  const minSide = dimensions ? Math.min(...dimensions) : 1
  const overlayScale = dimensions ? Math.min(1, 1600 / Math.max(...dimensions)) : 1
  const regionStyle = { left: `${region.x * 100}%`, top: `${region.y * 100}%`,
    width: `${region.width * 100}%`, height: `${region.height * 100}%` }

  function panPicture(event: PointerEvent<HTMLDivElement>) {
    const last = panStart.current
    if (!last || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const deltaX = event.clientX - last[0]
    const deltaY = event.clientY - last[1]
    panStart.current = [event.clientX, event.clientY]
    setView(current => ({ ...current, x: current.x + deltaX, y: current.y + deltaY }))
  }

  function point(event: PointerEvent): Direction | undefined {
    const bounds = picture.current?.getBoundingClientRect()
    return bounds && [(event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height]
  }

  function begin(event: PointerEvent, handle?: Handle) {
    if (event.button !== 0 || !event.isPrimary || action.busy) return
    const start = point(event)
    if (!start) return
    event.preventDefault()
    event.stopPropagation()
    window.getSelection()?.removeAllRanges()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 忽略部分合成事件场景不支持 pointer capture 的情况
    }
    gesture.current = { pointer: event.pointerId, start, region, handle }
  }

  function move(event: PointerEvent, finish = false) {
    const drag = gesture.current
    const at = point(event)
    if (!drag || drag.pointer !== event.pointerId || !at) return
    event.stopPropagation()
    const next = changeBox(drag.region, [at[0] - drag.start[0], at[1] - drag.start[1]], drag.handle, fixedRatio, minimum)
    cancelAnimationFrame(frame.current)
    if (finish) {
      gesture.current = null
      setRegion(next)
    } else {
      frame.current = requestAnimationFrame(() => setRegion(next))
    }
  }

  function dragHandlers(handle?: Handle) {
    return {
      onPointerDown: (event: PointerEvent) => begin(event, handle),
      onPointerMove: (event: PointerEvent) => move(event),
      onPointerUp: (event: PointerEvent) => move(event, true),
      onPointerCancel: (event: PointerEvent) => {
        if (gesture.current?.pointer === event.pointerId) cancelGesture()
      },
      onLostPointerCapture: (event: PointerEvent) => {
        if (gesture.current?.pointer === event.pointerId) cancelGesture()
      },
    }
  }

  function nudge(event: React.KeyboardEvent, handle?: Handle) {
    const direction = arrowDirection(event.key)
    if (!direction || action.busy) return
    const step = event.shiftKey ? .025 : .005
    event.stopPropagation()
    event.preventDefault()
    setRegion(current => changeBox(current, [direction[0] * step, direction[1] * step], handle, fixedRatio, minimum))
  }

  function copyPreview() {
    if (!url) return
    void action.run(async () => { await copyCanvasImage(url); setCopied(true) })
  }

  function savePreview() {
    void action.run(async () => {
      setSaveState('saving')
      let count = 0
      try {
        count = await api.saveCanvasFiles([path])
      } finally {
        setSaveState(count > 0 ? 'saved' : 'idle')
      }
    })
  }

  const previewTools = <div className="canvas-image-preview-actions" role="group" aria-label="原图操作">
    <button type="button" disabled={!url || failed || action.busy} title="在内置 PS 修图中打开图片" onClick={() => {
      cancel()
      useWorkbench.setState({ requestedRetouchImage: path })
      useWorkbench.getState().setTab('ps')
    }}>PS 编辑</button>
    <button type="button" disabled={!url || failed || action.busy} aria-label="复制图片" onClick={copyPreview}>
      <IconImageTool tool="copy" size={13} /><span role="status">{copied ? '已复制' : '复制图片'}</span></button>
    <button type="button" disabled={!url || failed || action.busy} onClick={savePreview}>
      <IconImageTool tool="download" size={13} />
      <span role="status">{saveState === 'saving' ? '保存中…' : saveState === 'saved' ? '已保存' : '下载'}</span></button>
    {galleryPaths && galleryPaths.length > 1 && <button type="button" disabled={action.busy}
      onClick={() => void action.run(async () => { await api.saveCanvasFiles(galleryPaths) })}>
      <IconImageTool tool="download" size={13} />下载全部
    </button>}
  </div>

  const galleryIndex = galleryPaths ? galleryPaths.indexOf(path) : -1
  const showGalleryIndex = preview && galleryPaths && galleryPaths.length > 1 && galleryIndex >= 0
  const gridButton = outputGrid && <button type="button" aria-pressed={grid} disabled={action.busy || failed} onClick={() => {
    setMode('grid')
    setOpenedGrid(true)
  }}><IconImageTool tool="grid" size={14} />宫格切分</button>
  const ocrButton = openOcr && <button type="button" disabled={action.busy || !dimensions || failed}
    onClick={() => { cancel(); openOcr() }}>
    <IconImageTool tool={expanding ? 'scanText' : 'text'} size={14} />OCR 改字</button>

  return <section className="canvas-image-crop-editor" aria-labelledby={heading} aria-busy={(erasing || expanding || grid) && action.busy} data-mode={mode}>
    <header>
      <div><h2 id={heading}>{grid ? '宫格切分'
        : expanding ? '扩图' : erasing ? '遮罩编辑' : annotating ? '画笔编辑' : masking ? '保护蒙版' : repairing ? '局部修复' : editing ? '裁剪图片' : '预览图片'}
        {showGalleryIndex && <span className="canvas-preview-counter">{galleryIndex + 1} / {galleryPaths.length}</span>}</h2>
        <span>{expanding ? '拖动原图定位，拖动边框或角点调整扩展范围'
          : erasing ? '涂抹要清理的位置，生成抹除结果' : masking ? '涂抹要保留的区域，生成后可下载并用于产品保护'
          : repairing ? '选择正确参考图，调整四点透视后生成修复参考'
            : grid ? '按切分线分割图片，间隔会从线两侧扣除'
              : editing ? '拖动裁剪框移动，拖动控制点调整大小' : annotating ? '直接在图片上绘制标记或草图'
                : showGalleryIndex ? '滚轮缩放 · 方向键切图' : '滚轮缩放 · 拖动查看'}</span></div>
      <div ref={tabs} className="canvas-image-crop-tabs" role="group" aria-label="图片编辑工具">
        <button type="button" aria-pressed={preview} disabled={action.busy} onClick={() => {
          if (!preview) { setView(initialView); setCopied(false); setPanorama(false); setComparing(false) }
          setMode('preview')
        }}>
          <IconImageTool tool="eye" size={14} />预览</button>
        <button type="button" aria-pressed={mode === 'crop'} disabled={action.busy} onClick={() => setMode('crop')}>
          <IconImageTool tool="crop" size={14} />裁剪</button>
        <button type="button" aria-pressed={expanding} disabled={action.busy || !dimensions || failed} onClick={() => setMode('expand')}>
          <IconImageTool tool="expand" size={14} />扩图</button>
        {expanding && gridButton}
        <button type="button" aria-pressed={erasing} disabled={action.busy} onClick={() => setMode('erase')}>
          <IconImageTool tool="eraser" size={14} />抹除</button>
        <button type="button" aria-pressed={masking} disabled={action.busy} onClick={() => setMode('mask')}>
          <IconImageTool tool="repair" size={14} />蒙版</button>
        {!expanding && ocrButton}
        <button type="button" aria-pressed={annotating} disabled={action.busy} onClick={() => setMode('brush')}>
          <IconImageTool tool="brush" size={14} />画笔</button>
        {expanding && ocrButton}
        <button type="button" aria-pressed={repairing} disabled={action.busy} onClick={() => setMode('repair')}>
          <IconImageTool tool="edit" size={14} />局部修复</button>
        {openSmartEdit && <button type="button" disabled={action.busy || !dimensions || failed} onClick={() => { cancel(); openSmartEdit() }}>
          <IconImageTool tool="edit" size={14} />智能改图</button>}
        {!expanding && gridButton}
      </div>
      {expanding && <button className="outpaint-download" type="button" title="下载原图" disabled={action.busy}
        onClick={() => void action.run(async () => { await api.saveCanvasFiles([path]) })}>
        <IconImageTool tool="download" size={14} />下载原图</button>}
      <button type="button" aria-label="关闭" autoFocus={!galleryPaths} disabled={action.busy} onClick={cancel}><IconX size={16} /></button>
    </header>
    {expanding && url && dimensions && <CanvasImageExpand url={url} dimensions={dimensions} preferred={preferred}
      action={action} onExpand={async input => { await expandImage(input); cancel() }} />}
    {openedGrid && outputGrid && <CanvasGridEditor action={action} paths={gridImages?.length ? gridImages : [path]} splitSource={path}
      hidden={!grid} initialGridSize={assetGridSize(assetKind)} initialGap={gridGap} onSplit={(paths, columns) => outputGrid(paths, undefined, columns)}
      onOutput={(output, layout) => outputGrid([output], layout)} />}
    {!expanding && !grid && <>
    {mode === 'crop' && <div className="canvas-image-crop-ratios" role="group" aria-label="裁剪比例">
      <span>比例</span>
      {ratios.map(value => <button key={value} type="button" aria-pressed={ratio === value} disabled={!dimensions || action.busy}
        onClick={() => {
          setRatio(value)
          const next = cropRatio(value, aspect)
          if (next) setRegion(current => fitRatio(current, next))
        }}>{value}</button>)}
    </div>}
    {repairing && <div className="canvas-image-crop-mask-controls canvas-image-repair-controls">
      <label>正确参考图<select value={referencePath ?? ''} onChange={event => setReference(event.target.value)}
        disabled={!references.length || action.busy}>
        {!references.length && <option value="">请先在画布中添加参考图</option>}
        {references.map(item => <option key={item.path} value={item.path}>{item.label}</option>)}
      </select></label>
      <button type="button" onClick={() => setCorners(defaultCorners)} disabled={action.busy}>
        <IconRefresh size={19} />重置透视</button>
      <span>框选目标区域，再拖动四个橙色角点贴合包装透视。</span>
    </div>}
    {marking && <div className="canvas-image-crop-mask-controls" role="group" aria-label={erasing ? '抹除笔刷' : '蒙版笔刷'}>
      <label>笔刷<input type="range" className="canvas-brush-size" min={4} max={160} value={brush.size}
        aria-label="笔刷大小（像素）" aria-valuetext={`${brush.size} 像素`}
        style={{ '--brush-progress': `${(brush.size - 4) / 156 * 100}%` } as CSSProperties}
        onChange={event => brush.setSize(event.target.valueAsNumber)} disabled={action.busy} /></label>
      <button type="button" aria-label="撤销" title="撤销" disabled={!brush.strokes.length || action.busy}
        onClick={brush.undo}><IconImageTool tool="undo" size={18} /></button>
      <button type="button" aria-label="恢复" title="恢复" disabled={!brush.undone.length || action.busy}
        onClick={brush.redo}><IconImageTool tool="redo" size={18} /></button>
      <button type="button" disabled={!brush.strokes.length || action.busy} onClick={brush.clear}>
        <IconImageTool tool="eraser" size={18} />清空</button>
      <span>{erasing ? '涂抹要抹除的区域，应用后生成清理结果' : '涂抹需要保护的产品区域，输出白色保护、黑色背景的 PNG 蒙版'}</span>
    </div>}
    {annotating && <ImageBrushToolbar brush={annotations} disabled={!dimensions || action.busy || failed} />}
    {showPanorama ? <CanvasImagePanorama url={url} dimensions={dimensions} tools={previewTools} onClose={() => {
      setPanorama(false)
      requestAnimationFrame(() => panoramaButton.current?.focus({ preventScroll: true }))
    }} /> : <div className="canvas-image-crop-stage" ref={stage}>
      {url && !failed ? <div className="canvas-image-crop-picture" ref={picture}
        style={{ width: box, aspectRatio: aspect, translate: preview ? `${view.x}px ${view.y}px` : undefined }}
        tabIndex={preview ? 0 : undefined} aria-label={preview ? '图片预览，可用方向键移动' : undefined}
        onPointerDown={event => {
          if (!preview || showComparison || !event.isPrimary || event.button !== 0) return
          panStart.current = [event.clientX, event.clientY]
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={panPicture} onPointerUp={panPicture}
        onLostPointerCapture={() => { panStart.current = undefined }}
        onKeyDown={event => {
          const direction = preview && arrowDirection(event.key)
          if (!direction || event.target !== event.currentTarget) return
          event.preventDefault()
          const step = event.shiftKey ? 64 : 16
          setView(current => ({ ...current, x: current.x + direction[0] * step, y: current.y + direction[1] * step }))
        }}>
        {showComparison && originalUrl ? <CanvasImageComparison first={originalUrl} second={url}
          value={splitPosition} onChange={setSplitPosition} compareOriginal
          onPan={(x, y) => setView(current => ({ ...current, x: current.x + x, y: current.y + y }))} /> :
        <img ref={sourceImage} crossOrigin="anonymous" decoding="async" src={url} alt={editing ? '待裁剪原图' : '原图'} draggable={false}
          hidden={!dimensions}
          onLoad={event => {
            setDimensions([event.currentTarget.naturalWidth, event.currentTarget.naturalHeight])
            if (pendingExpand.current) { pendingExpand.current = false; setMode('expand') }
          }}
          onError={() => setFailed(true)} />}
        {marking && dimensions && <div className="canvas-image-crop-mask" inert={action.busy}>
          <CanvasMaskOverlay key={mode} width={Math.max(1, Math.round(dimensions[0] * overlayScale))}
            height={Math.max(1, Math.round(dimensions[1] * overlayScale))}
            brushDiameter={Math.min(1, brush.size / minSide)} erase={false} color="#505050" strokes={brush.strokes}
            onChange={brush.update} label={erasing ? '涂抹要抹除的区域' : '涂抹需要保护的区域'} />
        </div>}
        {annotating && dimensions && <ImageBrushSurface width={dimensions[0]} height={dimensions[1]}
          brush={annotations} disabled={action.busy} />}
        {editing && dimensions && <>
          <div className="canvas-image-crop-backdrop" aria-hidden="true">
            <div className="canvas-image-crop-scrim" style={regionStyle} />
          </div>
          <div className="canvas-image-crop-selection" style={regionStyle} role="group" aria-label="裁剪框"
            tabIndex={action.busy ? -1 : 0} {...dragHandlers()}
            onKeyDown={event => nudge(event)}>
            {edgeHandles.map(handle => <div key={`edge-${handle[2]}`} aria-hidden="true"
              className="canvas-image-crop-edge"
              data-edge={handle[0] === 0 ? (handle[1] < 0 ? 'top' : 'bottom') : (handle[0] < 0 ? 'left' : 'right')}
              {...dragHandlers(handle)} />)}
            {handles.map(handle => <button key={handle[2]} type="button" className="canvas-image-crop-handle"
              aria-label={`调整裁剪框${handle[2]}侧`} disabled={action.busy}
              style={{ '--crop-h': handle[0], '--crop-v': handle[1] } as CSSProperties}
              {...dragHandlers(handle)} onKeyDown={event => nudge(event, handle)} />)}
            {repairing && <PerspectiveCorners corners={corners} onChange={setCorners} disabled={action.busy} />}
          </div>
        </>}
      </div> : null}
      {(!dimensions || failed) && (preview && placeholder && !failed
        ? <img className="canvas-preview-placeholder" src={placeholder} alt="正在读取原图…" draggable={false} />
        : <div className="canvas-image-crop-loading" role="status">{failed ? '无法读取原图' : '正在读取原图…'}</div>)}
      {preview && <>{previewTools}
      {originalUrl && !missingOriginal && <img className="canvas-preview-original-thumb" src={originalUrl}
        hidden={!showComparison} alt="原图缩略图" onError={() => setMissingOriginal(true)} />}
      <div className="canvas-image-preview-actions canvas-panorama-actions" role="group" aria-label="预览操作">
        <button ref={panoramaButton} type="button" aria-pressed="false" disabled={!url || !dimensions || failed || action.busy}
          onClick={() => setPanorama(true)}><IconGlobe size={14} />360全景</button>
        <button type="button" aria-pressed={comparing && compareAvailable} disabled={!compareAvailable || action.busy}
          title={compareAvailable ? undefined : '无原图可对比'} onClick={() => setComparing(value => !value)}>
          <IconImageTool tool="compare" size={14} />{comparing && compareAvailable && !originalUrl ? '读取中…' : '对比原图'}</button>
      </div></>}
    </div>}
    <footer>
      <div className="canvas-preview-zoom-controls" role="group" aria-label="缩放预览">
        {preview && <button type="button" className="canvas-image-crop-zoom-step" aria-label="缩小预览" title="缩小"
          disabled={view.zoom <= 0.25} onClick={() => stepZoom(.8)}>−</button>}
        <button type="button" className="canvas-image-crop-zoom" aria-label="恢复预览缩放"
          title={preview ? '点击重置 100% 缩放' : undefined}
          onClick={() => { setView(initialView) }}>{Math.round(view.zoom * 100)}%</button>
        {preview && <button type="button" className="canvas-image-crop-zoom-step" aria-label="放大预览" title="放大"
          disabled={view.zoom >= maxZoom} onClick={() => stepZoom(1.25)}>+</button>}
        {widthView && !showPanorama && !failed && <button type="button" className="canvas-image-crop-zoom"
          title="按预览区宽度从顶部查看" onClick={() => setView(widthView)}>适宽</button>}
      </div>
      <NodeError error={action.error} />
      {repairing && !validCorners && <NodeError error="请调整橙色角点，使四条边不交叉" />}
      <button type="button" disabled={action.busy} onClick={cancel}>取消</button>
      {marking && <button type="button" className="primary" disabled={action.busy || !brush.strokes.length || failed} onClick={() => {
        void action.run(async () => {
          await (erasing ? eraseRegion : saveMask)(brush.strokes)
          cancel()
        })
      }}><IconImageTool tool={erasing ? 'eraser' : 'repair'} size={18} />
        {erasing ? action.busy ? '正在抹除…' : '执行抹除' : action.busy ? '正在生成蒙版…' : '生成蒙版节点'}</button>}
      {annotating && <button type="button" className="primary" disabled={action.busy || !annotations.marks.length || failed} onClick={() => {
        const image = sourceImage.current
        if (!image) return
        void action.run(async () => {
          const result = await api.saveCanvasClipboardImage(exportImageBrush(image, annotations.marks))
          saveBrush(result)
          cancel()
        })
      }}><IconImageTool tool="brush" size={20} />{action.busy ? '正在保存画笔图片…' : '应用画笔'}</button>}
      {editing && <button className="primary" type="button"
        disabled={action.busy || !dimensions || failed || repairing && (!referencePath || !validCorners)} onClick={() => {
          void action.run(async () => {
            if (repairing && referencePath) await prepareRepair({ region, reference: referencePath, corners })
            else if (!repairing) await submit(region)
            cancel()
          })
        }}><IconImageTool tool={repairing ? 'repair' : 'crop'} size={20} />
        {repairing ? action.busy ? '正在准备…' : '准备局部修复' : action.busy ? '正在保存裁剪结果…' : '应用裁剪'}</button>}
    </footer>
    </>}
  </section>

  function cancelGesture() {
    cancelAnimationFrame(frame.current)
    gesture.current = null
  }
}

function PerspectiveCorners({ corners, disabled, onChange }: {
  corners: CanvasPerspectiveQuad
  disabled: boolean
  onChange: (corners: CanvasPerspectiveQuad) => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const offset = useRef<CanvasPerspectivePoint | undefined>(undefined)
  function setCorner(index: number, [x, y]: CanvasPerspectivePoint) {
    const next = [...corners] as [CanvasPerspectivePoint, CanvasPerspectivePoint, CanvasPerspectivePoint, CanvasPerspectivePoint]
    next[index] = [clamp(x, 0, 1), clamp(y, 0, 1)]
    onChange(next)
  }

  function point(event: PointerEvent): CanvasPerspectivePoint | undefined {
    const rect = surface.current?.getBoundingClientRect()
    return rect && [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]
  }

  function move(event: PointerEvent<HTMLButtonElement>, index: number) {
    const at = point(event)
    if (at && offset.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
      setCorner(index, [at[0] - offset.current[0], at[1] - offset.current[1]])
    }
  }

  return <div ref={surface} className="canvas-image-repair-corners">
    <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none">
      <polygon points={corners.map(([x, y]) => `${x * 100},${y * 100}`).join(' ')} vectorEffect="non-scaling-stroke" />
    </svg>
    {corners.map(([x, y], i) => <button type="button" disabled={disabled} key={cornerNames[i]}
      aria-label={`调整${cornerNames[i]}透视角点，可用方向键移动`}
      style={{ left: `${x * 100}%`, top: `${y * 100}%` }}
      onPointerDown={event => {
        event.stopPropagation()
        const at = point(event)
        if (!at || !event.isPrimary || event.button !== 0) return
        offset.current = [at[0] - x, at[1] - y]
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => { event.stopPropagation(); move(event, i) }}
      onPointerUp={event => { event.stopPropagation(); move(event, i) }}
      onLostPointerCapture={event => { event.stopPropagation(); offset.current = undefined }}
      onKeyDown={event => {
        const direction = arrowDirection(event.key)
        if (!direction) return
        event.preventDefault()
        event.stopPropagation()
        const step = event.shiftKey ? .025 : .005
        setCorner(i, [x + direction[0] * step, y + direction[1] * step])
      }} />)}
  </div>
}

type ImageGalleryPreview = { paths: string[]; onSelect: (path: string) => void; onClose: () => void }

type CanvasImageCropProps = {
  path: string
  originalPath?: string
  editorRef?: Ref<CanvasImageEditorHandle>
  references: Reference[]
  onCrop: (region: CanvasRegion) => Promise<void>
  onPrepareRepair: (input: CanvasPerspectiveRepair) => Promise<void>
  onSaveMask: (strokes: CanvasMaskStroke[]) => Promise<void>
  onSaveBrush: (path: string) => void
  onEraseRegion: (strokes: CanvasMaskStroke[]) => Promise<void>
  onExpandImage: (input: CanvasExpansion) => Promise<void>
  onOpenOcr?: () => void
  onOpenSmartEdit?: () => void
  gridImages?: string[]
  assetKind?: AssetKind
  gridGap?: number
  onOutputGrid?: (paths: string[], layout?: CanvasGridLayout, splitColumns?: number) => void
  preferred?: { providerId?: string; model?: string }
  galleryPreview?: ImageGalleryPreview
}

export function CanvasImageCrop({ path, originalPath, editorRef, references, onCrop, onPrepareRepair, onSaveMask, onSaveBrush, onEraseRegion, onExpandImage, onOpenOcr, onOpenSmartEdit,
  assetKind, gridImages, gridGap, onOutputGrid, preferred, galleryPreview }: CanvasImageCropProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const pointerDownOutside = useRef(false)
  const startInPreview = !!galleryPreview
  const [opened, setOpened] = useState(startInPreview)
  const [initialMode, setInitialMode] = useState<CanvasImageEditorMode>(startInPreview ? 'preview' : 'crop')
  useLayoutEffect(() => {
    const panel = dialog.current
    if (startInPreview && panel && !panel.open) panel.showModal()
  }, [startInPreview])
  function open(mode: CanvasImageEditorMode) {
    setInitialMode(mode)
    dialog.current?.showModal()
    setOpened(true)
  }
  useImperativeHandle(editorRef, () => ({ open }), [])
  function navigate(offset: number) {
    if (!galleryPreview) return
    const { paths, onSelect } = galleryPreview
    if (paths.length < 2) return
    const index = Math.max(0, paths.indexOf(path))
    onSelect(paths[(index + offset + paths.length) % paths.length])
  }
  function isOutsideDialog(event: PointerEvent<HTMLDialogElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom
  }
  return <>
    {!startInPreview && <button type="button" aria-haspopup="dialog" onClick={() => open('crop')}><IconImageTool tool="crop" />裁剪</button>}
    <dialog ref={dialog} aria-label={startInPreview ? '图片预览与编辑' : '裁剪图片'}
      {...({ closedby: 'any' } as Record<string, string>)}
      data-gallery-preview={startInPreview || undefined}
      className="canvas-node-edit-dialog canvas-image-crop-dialog nodrag nopan nowheel"
      onPointerDown={event => {
        pointerDownOutside.current = event.target === event.currentTarget && isOutsideDialog(event)
      }}
      onPointerUp={event => {
        if (pointerDownOutside.current && event.target === event.currentTarget && isOutsideDialog(event)) {
          if (!event.currentTarget.querySelector('.canvas-image-crop-editor[aria-busy="true"]')) {
            event.currentTarget.close()
          }
        }
        pointerDownOutside.current = false
      }}
      onCancel={event => {
        if (event.currentTarget.querySelector('.canvas-image-crop-editor[aria-busy="true"]')) event.preventDefault()
      }}
      onKeyDown={event => {
        event.stopPropagation()
        if (!galleryPreview || galleryPreview.paths.length < 2) return
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        if (event.target instanceof HTMLElement && (event.target.closest('input, textarea, select') || event.target.classList.contains('canvas-image-crop-picture'))) return
        if (!event.currentTarget.querySelector('.canvas-image-crop-editor[data-mode="preview"]')) return
        event.preventDefault()
        navigate(event.key === 'ArrowLeft' ? -1 : 1)
      }} onClose={event => {
        // 兼容模式下模型和参数菜单是内层 dialog，React 会向外传递其关闭事件。
        if (event.target !== event.currentTarget) return
        setOpened(false)
        galleryPreview?.onClose()
      }}>
      {opened && <CropEditor key={path} path={path} originalPath={originalPath} initialMode={initialMode} references={references} submit={onCrop} prepareRepair={onPrepareRepair}
        saveMask={onSaveMask} saveBrush={onSaveBrush} eraseRegion={onEraseRegion} expandImage={onExpandImage}
        openOcr={onOpenOcr} openSmartEdit={onOpenSmartEdit} assetKind={assetKind} gridImages={gridImages} gridGap={gridGap} outputGrid={onOutputGrid}
        preferred={preferred} galleryPaths={galleryPreview?.paths} cancel={() => dialog.current?.close()} />}
      {opened && galleryPreview && galleryPreview.paths.length > 1 && <div className="canvas-image-gallery-navigation" role="group" aria-label="切换图片">
        <button type="button" aria-label="上一张" title="上一张" onClick={() => navigate(-1)}><IconChevronLeft size={18} /></button>
        <button type="button" aria-label="下一张" title="下一张" onClick={() => navigate(1)}><IconChevronRight size={18} /></button>
      </div>}
    </dialog>
  </>
}

type CanvasNodeImageActions = Pick<UploadNodeData, 'canvasImages' | 'onCrop' | 'onEditImage' | 'onCreateMask' | 'onEraseRegion' |
  'onExpandImage' | 'onOpenOcr' | 'onOpenSmartEdit' | 'onOutputImageGrid' | 'onSaveBrush'>

export function CanvasNodeImageEditor({ id, data, path, ...props }: {
  id: string; data: CanvasNodeImageActions & { assetKind?: AssetKind }
} & Pick<CanvasImageCropProps, 'path' | 'originalPath' | 'editorRef' | 'galleryPreview' | 'gridImages' | 'gridGap' | 'preferred'>) {
  return <CanvasImageCrop {...props} assetKind={data.assetKind} path={path} references={data.canvasImages?.filter(item => item.path !== path) ?? []}
    onCrop={async region => { await data.onCrop?.(id, path, region) }}
    onPrepareRepair={async repair => { await data.onEditImage?.(id, path, repair) }}
    onSaveMask={async strokes => { await data.onCreateMask?.(id, path, strokes) }}
    onSaveBrush={result => data.onSaveBrush?.(id, result)}
    onEraseRegion={async strokes => { await data.onEraseRegion?.(id, path, strokes) }}
    onExpandImage={async input => { await data.onExpandImage?.(id, path, input) }}
    onOpenOcr={data.onOpenOcr ? () => data.onOpenOcr?.(id, path) : undefined}
    onOpenSmartEdit={data.onOpenSmartEdit ? () => data.onOpenSmartEdit?.(id, path) : undefined}
    onOutputGrid={data.onOutputImageGrid ? (paths, layout, columns) => data.onOutputImageGrid?.(id, paths, layout, columns) : undefined} />
}
