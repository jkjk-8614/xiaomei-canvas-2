import { useState } from 'react'

export const tools = [
  ['brush', '自由画笔', 'brush'],
  ['rect', '矩形', 'rectangle'],
  ['ellipse', '椭圆', 'ellipse'],
  ['arrow', '箭头', 'diagonalArrow'],
  ['number', '数字标签', 'numberedList'],
  ['text', '文字标签', 'text'],
  ['eraser', '抹除标注', 'eraser'],
] as const
type BrushTool = typeof tools[number][0]
type Point = { x: number; y: number }
type StrokeTool = Exclude<BrushTool, 'text' | 'number'>
type Style = { size: number; color: string }
export type Stroke = Style & { type: StrokeTool; points: Point[] }
export type Label = Style & { type: 'text' | 'number'; at: Point; content: string }
export type Mark = Stroke | Label
type History = { past: Mark[][]; marks: Mark[]; future: Mark[][] }
export const placeholder = '双击编辑'

function isLabel(mark: Mark): mark is Label {
  return mark.type === 'number' || mark.type === 'text'
}

export function useImageBrush() {
  const [tool, setTool] = useState<BrushTool>('brush')
  const [color, setColor] = useState('#ff2d55')
  const [size, setSize] = useState(14)
  const [history, setHistory] = useState<History>({ past: [], marks: [], future: [] })

  function replace(marks: Mark[]) {
    setHistory(state => ({ past: [...state.past, state.marks], marks, future: [] }))
  }

  function undo() {
    setHistory(state => {
      const marks = state.past.at(-1)
      return marks ? { past: state.past.slice(0, -1), marks, future: [state.marks, ...state.future] } : state
    })
  }

  function redo() {
    setHistory(state => {
      const [marks, ...future] = state.future
      return marks ? { past: [...state.past, state.marks], marks, future } : state
    })
  }

  return { tool, setTool, color, setColor, size, setSize, replace, undo, redo, ...history }
}

export type BrushState = ReturnType<typeof useImageBrush>

function labelFont(label: Label) {
  return label.type === 'number'
    ? `700 ${Math.max(16, Math.round(label.size * 1.57))}px Tahoma, system-ui, sans-serif`
    : `900 ${Math.max(16, label.size * 2.15)}px system-ui, "Microsoft YaHei", sans-serif`
}

function drawLabel(context: CanvasRenderingContext2D, label: Label) {
  const { at: { x, y }, color, size, type, content } = label
  context.font = labelFont(label)
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  const halo = 'rgba(255, 255, 255, .92)'
  context.strokeStyle = halo
  context.fillStyle = color
  if (type === 'number') {
    const scale = size / 14
    const radius = Math.max(9, 13.55 * scale)
    context.beginPath()
    context.arc(x, y - .5 * scale, radius, 0, Math.PI * 2)
    context.lineWidth = Math.max(3.5, 6.5 * scale)
    context.stroke()
    context.strokeStyle = color
    context.lineWidth = Math.max(1.6, 2.5 * scale)
    context.stroke()
    const baseline = y + scale
    context.strokeStyle = halo
    context.lineWidth = Math.max(2, size * .42)
    context.strokeText(content, x, baseline)
    context.fillText(content, x, baseline)
  } else {
    context.lineWidth = Math.max(2, size * .32)
    context.strokeText(content, x, y)
    context.fillText(content, x, y)
  }
}

function drawStroke(context: CanvasRenderingContext2D, stroke: Stroke) {
  const { color, size, type, points } = stroke
  const first = points[0]
  const last = points.at(-1)!
  const dx = last.x - first.x
  const dy = last.y - first.y
  context.globalCompositeOperation = type === 'eraser' ? 'destination-out' : 'source-over'
  context.lineWidth = size
  context.strokeStyle = color
  context.fillStyle = color
  context.beginPath()
  if (type === 'rect') context.rect(first.x, first.y, dx, dy)
  if (type === 'ellipse') context.ellipse(first.x + dx / 2, first.y + dy / 2, Math.abs(dx / 2), Math.abs(dy / 2), 0, 0, Math.PI * 2)
  if (type === 'arrow') {
    const direction = Math.atan2(dy, dx)
    const head = Math.min(Math.hypot(dx, dy) * .65, Math.max(11, size * 2.35))
    context.moveTo(first.x, first.y)
    context.lineTo(last.x, last.y)
    context.moveTo(last.x - head * Math.cos(direction - Math.PI / 6), last.y - head * Math.sin(direction - Math.PI / 6))
    context.lineTo(last.x, last.y)
    context.lineTo(last.x - head * Math.cos(direction + Math.PI / 6), last.y - head * Math.sin(direction + Math.PI / 6))
  }
  if (type === 'brush' || type === 'eraser') {
    if (points.length === 1) {
      context.arc(first.x, first.y, size / 2, 0, Math.PI * 2)
      context.fill()
      return
    }
    context.moveTo(first.x, first.y)
    for (const point of points.slice(1)) context.lineTo(point.x, point.y)
  }
  context.stroke()
}

export function drawMarks(context: CanvasRenderingContext2D, marks: Mark[]) {
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (const mark of marks) {
    context.globalCompositeOperation = 'source-over'
    if (isLabel(mark)) drawLabel(context, mark)
    else drawStroke(context, mark)
  }
}

export function exportImageBrush(source: HTMLImageElement, marks: Mark[]) {
  const width = source.naturalWidth
  const height = source.naturalHeight
  if (!width || !height || width * height > 64_000_000) throw new Error('图片尺寸超出画笔导出范围')
  const output = document.createElement('canvas')
  output.width = width
  output.height = height
  const context = output.getContext('2d')
  if (!context) throw new Error('无法导出画笔图片')
  drawMarks(context, marks)
  context.globalCompositeOperation = 'destination-over'
  context.drawImage(source, 0, 0)
  const data = output.toDataURL('image/png')
  if (data === 'data:,') throw new Error('无法导出画笔图片')
  return data
}

