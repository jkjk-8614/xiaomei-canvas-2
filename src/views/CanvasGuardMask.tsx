import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { CanvasMaskStroke } from '../api'
import { useWorkbench } from '../store'
import { useCanvasMaskControls } from './canvasNodeData'

type Point = CanvasMaskStroke['points'][number]

type Props = {
  path: string
  strokes: CanvasMaskStroke[]
  onChange: (strokes: CanvasMaskStroke[]) => void
  inline?: boolean
  erase: boolean
}

export function CanvasGuardMask({ path, strokes, onChange, inline, erase }: Props) {
  const controls = useCanvasMaskControls(6)
  return <CanvasGuardSurface path={path} strokes={strokes} onChange={onChange} inline={inline} erase={erase} controls={controls} />
}

export function CanvasGuardSurface({ path, strokes, onChange, inline, erase, controls, productTool }: Props & {
  controls: ReturnType<typeof useCanvasMaskControls>
  productTool?: '涂抹商品' | '橡皮擦' | '框选商品'
}) {
  const url = useWorkbench(state => state.imageCache[path])
  const ensure = useWorkbench(state => state.ensureImageUrl)
  const { size, setSize, redo, setRedo, cleared, setCleared } = controls
  const [zoom, setZoom] = useState(100)
  const [dimensions, setDimensions] = useState({ width: 1, height: 1, imageShortSide: 0 })
  const pointCount = strokes.reduce((sum, stroke) => sum + stroke.points.length + Number(!!stroke.region), 0)
  const boxMode = productTool === '框选商品'
  useEffect(() => { void ensure(path) }, [ensure, path])

  const history = <>
      <button type="button" disabled={!strokes.length && cleared?.after !== strokes} onClick={() => {
        const after = cleared?.after === strokes ? cleared.before : strokes.slice(0, -1)
        setRedo({ after, next: [strokes, ...(redo?.after === strokes ? redo.next : [])] })
        onChange(after)
      }}>撤销</button>
      <button type="button" disabled={redo?.after !== strokes || !redo.next.length} onClick={() => {
        if (redo?.after !== strokes || !redo.next.length) return
        const [after, ...next] = redo.next
        setRedo({ after, next })
        onChange(after)
      }}>重做</button>
      <button type="button" className={productTool ? 'canvas-guard-clear' : undefined} disabled={!strokes.length} onClick={() => {
        const after: CanvasMaskStroke[] = []
        setRedo(undefined)
        setCleared({ after, before: strokes })
        onChange(after)
      }}>清空保护区</button>
  </>
  return <div className={`canvas-node-tools${productTool ? ' canvas-guard-surface' : ''}`}>
    {productTool ? <>
      <div className="canvas-tool-row canvas-guard-mask-actions">
        {boxMode ? <strong>在图上拖出商品保护区</strong> : <label>画笔大小
          <input type="range" min={1} max={20} value={size} onChange={event => setSize(event.target.valueAsNumber)} />
          <output>{dimensions.imageShortSide ? `${Math.max(1, Math.round(dimensions.imageShortSide * size / 100))} px` : '—'}</output>
        </label>}
        {history}
      </div>
      <small className="canvas-guard-edit-note">{boxMode ? '框内背景也会被保留，可用橡皮擦修整。' : erase
        ? '擦掉不小心涂出商品边缘的灰色区域。' : '涂成灰色的商品区域将被标记为保留区，背景留空。'}</small>
    </> : <>
      <div className="canvas-tool-row">{history}</div>
      <div className="canvas-tool-fields">
        <label>笔刷大小 · {size}%<input type="range" min={1} max={20} value={size}
          onChange={event => setSize(event.target.valueAsNumber)} /></label>
        {!inline && <label>预览缩放 · {zoom}%<input type="range" min={100} max={250} step={25} value={zoom}
          onChange={event => setZoom(event.target.valueAsNumber)} /></label>}
      </div>
    </>}
    <div className="guard-mask-scroll">
      {url ? <div className="guard-mask-image" style={{ width: inline
        ? `min(100%, ${(productTool ? 243 : 240) * dimensions.width / dimensions.height}px)`
        : `min(${zoom}%, ${(productTool ? 61.2 : 0.62 * zoom) * dimensions.width / dimensions.height}vh)` }}>
        <img src={url} alt="待标记的商品原图" draggable={false} onLoad={event => {
          const { naturalWidth, naturalHeight } = event.currentTarget
          const scale = 768 / Math.max(naturalWidth, naturalHeight)
          setDimensions({ width: Math.max(1, Math.round(naturalWidth * scale)), height: Math.max(1, Math.round(naturalHeight * scale)),
            imageShortSide: Math.min(naturalWidth, naturalHeight) })
        }} />
        <CanvasMaskOverlay width={dimensions.width} height={dimensions.height} label="拖动标记保护区域"
          brushDiameter={size / 100} erase={erase} rectangle={boxMode} color={productTool ? '#858585' : '#12b0f1'}
          strokes={strokes} onChange={next => { setRedo(undefined); onChange(next) }} />
      </div> : <p>正在读取商品原图…</p>}
    </div>
    {pointCount >= 8192 && <p role="status">笔迹已达上限，请撤销部分笔迹或清空后重画。</p>}
  </div>
}

export function CanvasMaskOverlay({ width, height, brushDiameter, erase, rectangle, color, strokes, onChange, label, className, editable = true }: {
  width: number; height: number; brushDiameter: number; erase: boolean; rectangle?: boolean; color: string
  strokes: CanvasMaskStroke[]; onChange: (strokes: CanvasMaskStroke[]) => void; label: string
  className?: string; editable?: boolean
}) {
  const overlay = useRef<HTMLCanvasElement>(null)
  const current = useRef<{ pointer: number; stroke: CanvasMaskStroke } | null>(null)
  const pointCount = strokes.reduce((sum, stroke) => sum + stroke.points.length + Number(!!stroke.region), 0)
  const redraw = (context: CanvasRenderingContext2D) => {
    context.clearRect(0, 0, context.canvas.width, context.canvas.height)
    for (const stroke of strokes) drawStroke(context, stroke, color)
  }

  useEffect(() => {
    const context = overlay.current?.getContext('2d')
    if (!context) return
    context.clearRect(0, 0, width, height)
    for (const stroke of strokes) drawStroke(context, stroke, color)
  }, [width, height, strokes, color])

  const pointAt = (event: PointerEvent<HTMLCanvasElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) }
  }

  return <canvas ref={overlay} width={width} height={height} className={className} aria-label={editable ? label : undefined} aria-hidden={!editable}
    onPointerDown={event => {
      if (!editable || event.button !== 0 || current.current || pointCount >= 8192) return
      const stroke = { erase, size: brushDiameter, points: [pointAt(event)] }
      current.current = { pointer: event.pointerId, stroke }
      event.currentTarget.setPointerCapture(event.pointerId)
      const context = event.currentTarget.getContext('2d')
      if (context && !rectangle) drawStroke(context, stroke, color)
    }}
    onPointerMove={event => {
      const active = current.current
      if (!editable || !active || active.pointer !== event.pointerId || pointCount + active.stroke.points.length >= 8192) return
      const point = pointAt(event)
      const context = event.currentTarget.getContext('2d')
      if (rectangle) {
        const start = active.stroke.points[0]
        active.stroke.region = { x: Math.min(start.x, point.x), y: Math.min(start.y, point.y),
          width: Math.abs(start.x - point.x), height: Math.abs(start.y - point.y) }
        if (context) {
          redraw(context)
          drawStroke(context, active.stroke, color)
        }
        return
      }
      const previous = active.stroke.points.at(-1)!
      if (Math.hypot(point.x - previous.x, point.y - previous.y) < 0.002) return
      active.stroke.points.push(point)
      if (context) drawStroke(context, { ...active.stroke, points: [previous, point] }, color)
    }}
    onPointerCancel={event => {
      if (current.current?.pointer !== event.pointerId) return
      current.current = null
      const context = event.currentTarget.getContext('2d')
      if (context) redraw(context)
    }}
    onLostPointerCapture={event => {
      const active = current.current
      if (!active || active.pointer !== event.pointerId) return
      current.current = null
      if (!editable) {
        const context = event.currentTarget.getContext('2d')
        if (context) redraw(context)
        return
      }
      if (rectangle) {
        const region = active.stroke.region
        if (!region || region.width * width < 2 || region.height * height < 2) {
          const context = event.currentTarget.getContext('2d')
          if (context) redraw(context)
          return
        }
        active.stroke.points = []
      }
      const context = event.currentTarget.getContext('2d')
      if (context) {
        redraw(context)
        drawStroke(context, active.stroke, color)
      }
      onChange([...strokes, active.stroke])
    }} />
}

function drawStroke(context: CanvasRenderingContext2D, { erase, size, points, region }: CanvasMaskStroke, color: string) {
  if (!points.length && !region) return
  const { width, height } = context.canvas
  const radius = size * Math.min(width, height) / 2
  context.globalCompositeOperation = erase ? 'destination-out' : 'source-over'
  context.fillStyle = color
  if (region) {
    context.fillRect(region.x * width, region.y * height, region.width * width, region.height * height)
    return
  }
  context.strokeStyle = context.fillStyle
  context.lineWidth = radius * 2
  context.lineCap = 'round'
  context.lineJoin = 'round'
  const [first, ...rest] = points
  context.beginPath()
  if (!rest.length) {
    context.arc(first.x * width, first.y * height, radius, 0, 2 * Math.PI)
    context.fill()
  } else {
    context.moveTo(first.x * width, first.y * height)
    for (const point of rest) context.lineTo(point.x * width, point.y * height)
    context.stroke()
  }
}
