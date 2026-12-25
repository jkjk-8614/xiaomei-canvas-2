import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { IconImageTool } from '../../../components/NavIcons'
import { drawMarks, placeholder, tools, type BrushState, type Label, type Mark, type Stroke } from './canvasBrushMarks'

type LabelChange = { index: number; label: Label }
type LabelGesture = LabelChange & { pointer: number; x: number; y: number }

export function ImageBrushToolbar({ brush, disabled }: { brush: BrushState; disabled: boolean }) {
  return <div className="canvas-image-crop-mask-controls canvas-image-brush-toolbar" role="group" aria-label="图片画笔工具">
    {tools.map(([key, label, icon]) => <button key={key} type="button" title={label}
      aria-label={label} aria-pressed={brush.tool === key} disabled={disabled} onClick={() => brush.setTool(key)}>
      <IconImageTool tool={icon} size={23} />
    </button>)}
    <label>颜色<input type="color" value={brush.color} disabled={disabled}
      onChange={event => brush.setColor(event.target.value)} /></label>
    <label>笔刷<input type="range" className="canvas-brush-size" value={brush.size} min={2} max={80} disabled={disabled}
      aria-label="笔刷大小（像素）" aria-valuetext={`${brush.size} 像素`}
      style={{ '--brush-progress': `${(brush.size - 2) / 78 * 100}%` } as CSSProperties}
      onChange={event => brush.setSize(event.target.valueAsNumber)} /></label>
    <button type="button" title="撤销" aria-label="撤销" disabled={disabled || !brush.past.length} onClick={brush.undo}>
      <IconImageTool tool="undo" size={22} />
    </button>
    <button type="button" title="恢复" aria-label="恢复" disabled={disabled || !brush.future.length} onClick={brush.redo}>
      <IconImageTool tool="redo" size={22} />
    </button>
    <button type="button" disabled={disabled || !brush.marks.length} onClick={() => brush.replace([])}>
      <IconImageTool tool="eraser" size={22} />清空
    </button>
  </div>
}

export function ImageBrushSurface({ width, height, brush, disabled }: {
  width: number; height: number; brush: BrushState; disabled: boolean
}) {
  const surface = useRef<HTMLCanvasElement>(null)
  const gesture = useRef<{ pointer: number; stroke: Stroke } | null>(null)
  const labelGesture = useRef<LabelGesture | null>(null)
  const movedLabel = useRef(false)
  const frame = useRef(0)
  const [selection, setSelection] = useState<number>()
  const [edit, setEdit] = useState<{ index: number; value: string }>()
  const [draft, setDraft] = useState<LabelChange>()
  const scale = Math.min(1, 2048 / Math.max(width, height))
  const selected = selection === undefined ? undefined : brush.marks[selection]
  const editing = edit ? brush.marks[edit.index] : undefined

  const paint = useCallback((marks: Mark[], skip?: number) => {
    const canvas = surface.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    context.resetTransform()
    context.clearRect(0, 0, canvas.width, canvas.height)
    context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    drawMarks(context, skip === undefined ? marks : marks.filter((_, index) => index !== skip))
  }, [width, height])

  useEffect(() => {
    paint(draft ? brush.marks.map((mark, index) => index === draft.index ? draft.label : mark) : brush.marks, edit?.index)
    return () => cancelAnimationFrame(frame.current)
  }, [brush.marks, draft, edit?.index, paint])

  function schedule() {
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      paint(gesture.current ? [...brush.marks, gesture.current.stroke] : brush.marks, edit?.index)
    })
  }

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(width, (event.clientX - rect.left) / rect.width * width)),
      y: Math.max(0, Math.min(height, (event.clientY - rect.top) / rect.height * height)),
    }
  }

  function begin(event: PointerEvent<HTMLCanvasElement>) {
    if (disabled || gesture.current || event.button !== 0 || !event.isPrimary) return
    const at = point(event)
    const { tool, size, color, marks } = brush
    setSelection(undefined)
    if (tool === 'number' || tool === 'text') {
      const content = tool === 'number' ? String(marks.filter(mark => mark.type === 'number').length + 1) : placeholder
      brush.replace([...marks, { type: tool, at, content, size, color }])
      if (tool === 'text') setSelection(marks.length)
    } else {
      event.currentTarget.setPointerCapture(event.pointerId)
      gesture.current = { pointer: event.pointerId, stroke: { type: tool, points: [at], size, color } }
      schedule()
    }
  }

  function update(event: PointerEvent<HTMLCanvasElement>, finish = false) {
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    const { stroke } = active
    const at = point(event)
    const last = stroke.points.at(-1)!
    const freehand = stroke.type === 'brush' || stroke.type === 'eraser'
    if (Math.hypot(at.x - last.x, at.y - last.y) >= .25) {
      if (freehand) stroke.points.push(at)
      else stroke.points[1] = at
    }
    if (finish) {
      gesture.current = null
      if (freehand || stroke.points.length > 1) brush.replace([...brush.marks, stroke])
    }
    schedule()
  }

  function commitText() {
    if (!edit) return
    const content = edit.value.trim() || placeholder
    const label = brush.marks[edit.index]
    if (label?.type === 'text' && content !== label.content) {
      brush.replace(brush.marks.map((mark, index) => index === edit.index ? { ...label, content } : mark))
    }
    setEdit(undefined)
  }

  function placeLabel(label: Label, dx: number, dy: number): Label {
    return { ...label, at: {
      x: Math.max(0, Math.min(width, label.at.x + dx)),
      y: Math.max(0, Math.min(height, label.at.y + dy)),
    } }
  }

  function saveLabel(index: number, label: Label) {
    brush.replace(brush.marks.map((mark, current) => current === index ? label : mark))
  }

  function startLabel(event: PointerEvent<HTMLButtonElement>, index: number, label: Label) {
    if (!event.isPrimary || event.button !== 0) return
    labelGesture.current = { pointer: event.pointerId, index, label, x: event.clientX, y: event.clientY }
    movedLabel.current = false
    setSelection(index)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveLabel(event: PointerEvent<HTMLButtonElement>, finish = false) {
    const active = labelGesture.current
    const rect = surface.current?.getBoundingClientRect()
    if (!active || active.pointer !== event.pointerId || !rect?.width || !rect.height) return
    const dx = event.clientX - active.x
    const dy = event.clientY - active.y
    const moved = Math.hypot(dx, dy) >= 3
    const label = placeLabel(active.label, dx / rect.width * width, dy / rect.height * height)
    if (finish) {
      labelGesture.current = null
      movedLabel.current = moved
      setDraft(undefined)
      if (moved) saveLabel(active.index, label)
    } else if (moved) {
      setDraft({ index: active.index, label })
    }
  }

  function labelPosition(label: Label) {
    return {
      left: `${label.at.x / width * 100}%`, top: `${label.at.y / height * 100}%`,
      width: `${Math.max(label.size * 2, label.content.length * label.size * 1.55) / width * 100}%`,
      height: `${label.size * 3 / height * 100}%`,
    }
  }

  return <div className="canvas-image-brush-surface" inert={disabled}>
    <canvas ref={surface} width={Math.max(1, Math.round(width * scale))} height={Math.max(1, Math.round(height * scale))}
      aria-label="在原图上绘制标注" onPointerDown={begin} onPointerMove={event => update(event)}
      onPointerUp={event => update(event, true)} onLostPointerCapture={event => {
        if (gesture.current?.pointer !== event.pointerId) return
        gesture.current = null
        schedule()
      }} />
    {brush.tool === 'text' && brush.marks.map((mark, index) => mark.type === 'text' && edit?.index !== index
      ? <button key={index} className="canvas-image-brush-label" type="button"
        style={labelPosition(draft?.index === index ? draft.label : mark)}
        aria-label={`编辑文字标签 ${mark.content}`} data-selected={mark === selected}
        onPointerDown={event => startLabel(event, index, mark)}
        onPointerMove={event => moveLabel(event)} onPointerUp={event => moveLabel(event, true)}
        onLostPointerCapture={event => {
          if (labelGesture.current?.pointer !== event.pointerId) return
          labelGesture.current = null
          setDraft(undefined)
        }}
        onClick={event => {
          setSelection(index)
          if (event.detail === 0 || event.detail >= 2 && !movedLabel.current) {
            setEdit({ index, value: mark.content === placeholder ? '' : mark.content })
          }
        }}
        onKeyDown={event => {
          const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key]
          if (!direction) return
          event.preventDefault()
          const step = event.shiftKey ? 5 : 1
          setSelection(index)
          saveLabel(index, placeLabel(mark, direction[0] * step, direction[1] * step))
        }} />
      : null)}
    {edit && editing?.type === 'text' && <input className="canvas-image-brush-label-input" aria-label="文字标签内容"
      style={{ ...labelPosition(editing), height: undefined }} value={edit.value} maxLength={160} autoFocus
      onFocus={event => event.currentTarget.select()} onChange={event => setEdit({ ...edit, value: event.target.value })}
      onBlur={commitText} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') event.currentTarget.blur()
        if (event.key === 'Escape') { event.preventDefault(); setEdit(undefined) }
      }} />}
  </div>
}
