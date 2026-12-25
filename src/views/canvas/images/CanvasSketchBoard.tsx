import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { api } from '../../../api'
import { IconImageTool, IconTrash } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'

type Point = { x: number; y: number; pressure: number }
type Stroke = { color: string; width: number; opacity: number; erase: boolean; points: Point[] }

const SIZES = {
  '1:1': [1024, 1024], '4:3': [1024, 768], '3:4': [768, 1024], '3:2': [1023, 682],
  '2:3': [682, 1023], '16:9': [1024, 576], '9:16': [576, 1024],
} as const

export type Sketch = {
  strokes: Stroke[]
  redo?: Stroke[]
  ratio: keyof typeof SIZES
  white: boolean
  canvasVersion?: 2
  needsOutput?: boolean
}

const EMPTY_SKETCH: Sketch = { strokes: [], ratio: '4:3', white: true, canvasVersion: 2 }

function prepareSketch(sketch: Sketch): Sketch {
  const ratio = Object.hasOwn(SIZES, sketch.ratio) ? sketch.ratio : '4:3'
  if (sketch.canvasVersion === 2) return ratio === sketch.ratio ? sketch : { ...sketch, ratio }
  const scale = SIZES[ratio][0] / 768
  const scaleWidth = (stroke: Stroke) => ({ ...stroke, width: stroke.width * scale })
  return { ...sketch, ratio, canvasVersion: 2, strokes: sketch.strokes.map(scaleWidth), redo: sketch.redo?.map(scaleWidth) }
}

function fitSketch(sketch: Sketch, ratio: Sketch['ratio']): Sketch {
  const [oldWidth, oldHeight] = SIZES[sketch.ratio]
  const [width, height] = SIZES[ratio]
  const scale = Math.min(width / oldWidth, height / oldHeight)
  const fit = (stroke: Stroke) => ({ ...stroke, width: stroke.width * scale, points: stroke.points.map(point => ({
    ...point, x: 0.5 + (point.x - 0.5) * oldWidth * scale / width,
    y: 0.5 + (point.y - 0.5) * oldHeight * scale / height,
  })) })
  return { ...sketch, ratio, strokes: sketch.strokes.map(fit), redo: sketch.redo?.map(fit) }
}

function drawStroke(context: CanvasRenderingContext2D, stroke: Stroke, from = 0) {
  const { width, height } = context.canvas
  context.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over'
  context.globalAlpha = stroke.erase ? 1 : stroke.opacity
  context.strokeStyle = stroke.color
  context.fillStyle = stroke.color
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (let index = from; index < stroke.points.length; index++) {
    const point = stroke.points[index]
    const previous = stroke.points[index - 1]
    const size = Math.max(1, stroke.width * point.pressure)
    context.beginPath()
    if (previous) {
      context.lineWidth = size
      context.moveTo(previous.x * width, previous.y * height)
      context.lineTo(point.x * width, point.y * height)
      context.stroke()
    } else {
      context.arc(point.x * width, point.y * height, size / 2, 0, Math.PI * 2)
      context.fill()
    }
  }
  context.globalAlpha = 1
  context.globalCompositeOperation = 'source-over'
}

function drawSketch(canvas: HTMLCanvasElement, strokes: Stroke[]) {
  const context = canvas.getContext('2d')
  if (!context) return
  context.clearRect(0, 0, canvas.width, canvas.height)
  for (const stroke of strokes) drawStroke(context, stroke)
}

export function CanvasSketchBoard({ sketch: savedSketch = EMPTY_SKETCH, outputPath, onChange }: {
  sketch?: Sketch
  outputPath?: string
  onChange: (patch: { sketch?: Sketch; path?: string }) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const active = useRef<Stroke | null>(null)
  const sketch = useMemo(() => prepareSketch(savedSketch), [savedSketch])
  const latestSketch = useRef(sketch)
  const [erase, setErase] = useState(false)
  const [color, setColor] = useState('#111827')
  const [width, setWidth] = useState(18)
  const [opacity, setOpacity] = useState(100)
  const [busy, setBusy] = useState(false)
  const pushToast = useWorkbench((state) => state.pushToast)
  const [canvasWidth, canvasHeight] = SIZES[sketch.ratio]

  useEffect(() => {
    latestSketch.current = sketch
    if (canvas.current) drawSketch(canvas.current, sketch.strokes)
  }, [sketch])

  function editSketch(next: Sketch) {
    latestSketch.current = next
    onChange({ sketch: { ...next, needsOutput: true } })
  }

  function point(event: PointerEvent<HTMLCanvasElement>): Point {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: (event.clientX - rect.left) / rect.width,
      y: (event.clientY - rect.top) / rect.height,
      pressure: event.pointerType === 'pen' ? 0.4 + 1.23 * event.pressure : 1,
    }
  }

  function start(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || !event.isPrimary) return
    const context = event.currentTarget.getContext('2d')
    if (!context) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const stroke = { color, width, opacity: opacity / 100, erase, points: [point(event)] }
    active.current = stroke
    drawStroke(context, stroke)
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const stroke = active.current
    if (!stroke || !event.isPrimary) return
    const context = event.currentTarget.getContext('2d')
    if (!context) return
    stroke.points.push(point(event))
    drawStroke(context, stroke, stroke.points.length - 1)
  }

  function finish(event: PointerEvent<HTMLCanvasElement>) {
    if (!active.current || !event.isPrimary) return
    editSketch({ ...sketch, strokes: [...sketch.strokes, active.current], redo: [] })
    active.current = null
  }

  async function exportImage() {
    if (!canvas.current || busy) return
    const source = canvas.current
    const output = document.createElement('canvas')
    output.width = source.width
    output.height = source.height
    const context = output.getContext('2d')
    if (!context) return
    if (sketch.white) {
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, output.width, output.height)
    }
    context.drawImage(source, 0, 0)
    setBusy(true)
    try {
      const path = await api.saveCanvasClipboardImage(output.toDataURL('image/png'))
      onChange({ path, ...(latestSketch.current === sketch ? { sketch: { ...sketch, needsOutput: false } } : {}) })
      void useWorkbench.getState().ensureImageUrl(path)
      pushToast({ title: '手绘图片已输出', body: '', tone: 'success' })
    } catch (error) {
      pushToast({ title: '无法输出手绘图', body: String(error), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="canvas-sketch nodrag nopan">
      <div className="row sketch-tools">
        <button type="button" className="btn small" aria-label="画笔" title="画笔" aria-pressed={!erase} onClick={() => setErase(false)}>
          <IconImageTool tool="brush" /></button>
        <button type="button" className="btn small" aria-label="橡皮" title="橡皮" aria-pressed={erase} onClick={() => setErase(true)}>
          <IconImageTool tool="eraser" /></button>
        <input aria-label="画笔颜色" type="color" value={color} onChange={(event) => setColor(event.target.value)} />
        <label className="row sketch-tool-range"><IconImageTool tool="info" size={13} /><input aria-label="笔刷大小" type="range" min={1} max={120} value={width}
          onChange={(event) => setWidth(Number(event.target.value))} /><span aria-hidden="true">{width}</span></label>
        <label className="row sketch-tool-range"><input aria-label="不透明度" type="range" min={2} max={100} value={opacity}
          onChange={(event) => setOpacity(Number(event.target.value))} /><span aria-hidden="true">{opacity}%</span></label>
        <button type="button" className="btn small" aria-label="撤销笔画" title="撤销笔画" disabled={!sketch.strokes.length} onClick={() => {
          const stroke = sketch.strokes.at(-1)
          if (stroke) editSketch({ ...sketch, strokes: sketch.strokes.slice(0, -1), redo: [...(sketch.redo ?? []), stroke] })
        }}><IconImageTool tool="undo" /></button>
        <button type="button" className="btn small" aria-label="重做笔画" title="重做笔画" disabled={!sketch.redo?.length} onClick={() => {
          const stroke = sketch.redo?.at(-1)
          if (stroke) editSketch({ ...sketch, strokes: [...sketch.strokes, stroke], redo: sketch.redo?.slice(0, -1) })
        }}><IconImageTool tool="redo" /></button>
        <button type="button" className="btn small" aria-label="清空画板" title="清空画板" disabled={!sketch.strokes.length && !sketch.redo?.length}
          onClick={() => editSketch({ ...sketch, strokes: [], redo: [] })}><IconTrash /></button>
      </div>
      <div className={`sketch-surface ${sketch.white ? '' : 'transparent'}`}>
        {!sketch.strokes.length && <div className="sketch-empty"><IconImageTool tool="pencil" size={23} /><span>在画布中绘制</span></div>}
        <canvas ref={canvas} width={canvasWidth} height={canvasHeight} aria-label="手绘区"
          onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} />
      </div>
      <div className="row between sketch-output">
        <div className="row">
          <button type="button" className="btn small sketch-background" aria-label="白底" aria-pressed={sketch.white}
            title={sketch.white ? '切换透明背景' : '切换白底'} onClick={() => editSketch({ ...sketch, white: !sketch.white })}>
            <span aria-hidden="true" />{sketch.white ? '白底' : '透明'}</button>
          <label className="row">比例<select aria-label="手绘比例" value={sketch.ratio}
            onChange={(event) => editSketch(fitSketch(sketch, event.target.value as Sketch['ratio']))}>
            {Object.keys(SIZES).map((ratio) => <option key={ratio}>{ratio}</option>)}
          </select></label>
          <span className="muted" role="status">{busy ? '正在输出…' : outputPath && !sketch.needsOutput ? '已输出'
            : sketch.strokes.length ? '待输出' : '尚未输出'}</span>
        </div>
        <button type="button" className="btn small primary" disabled={busy || !sketch.strokes.length}
          onClick={() => void exportImage()}><IconImageTool tool="send" size={13} />输出图片</button>
      </div>
      <small className="sketch-footer">完成后点击“输出图片”，再连接下游节点</small>
    </div>
  )
}
