import { type PointerEvent, type RefObject, type Dispatch, type SetStateAction } from 'react'
import { type XYPosition } from '@xyflow/react'
import { collectCanvasEdgePolylines, segmentHitsPolyline, type EdgePolyline } from '../canvasNavHelpers'

type Options = {
  eraser: RefObject<{
    x: number
    y: number
    bounds: DOMRect
    points: XYPosition[]
    polylines: EdgePolyline[]
    ids: Set<string>
    } | null>
  setEraserTrail: Dispatch<SetStateAction<{ points: XYPosition[]; hitIds: string[]; } | null>>
  suppressCopyContextMenu: RefObject<boolean>
}

export function useEdgeEraser({
  eraser, setEraserTrail, suppressCopyContextMenu,
}: Options) {

  function traceEraser(x: number, y: number) {
    const trace = eraser.current
    if (!trace) return
    const prev = { x: trace.x, y: trace.y }
    const next = { x, y }
    for (const poly of trace.polylines) {
      if (trace.ids.has(poly.id)) continue
      if (segmentHitsPolyline(prev, next, poly, 7)) {
        trace.ids.add(poly.id)
      }
    }
    const count = Math.max(1, Math.ceil(Math.hypot(x - trace.x, y - trace.y) / 10))
    for (let step = 1; step <= count; step++) {
      for (const element of document.elementsFromPoint(
        trace.x + (x - trace.x) * step / count, trace.y + (y - trace.y) * step / count,
      )) {
        const edge = element.closest('.react-flow__edge')
        const id = edge?.getAttribute('data-id') ?? element.closest('.edge-remove-btn')?.getAttribute('data-edge-id')
        if (id) trace.ids.add(id)
      }
    }
    const relX = x - trace.bounds.left
    const relY = y - trace.bounds.top
    const lastPt = trace.points[trace.points.length - 1]
    if (!lastPt || Math.hypot(relX - lastPt.x, relY - lastPt.y) >= 2.5) {
      trace.points.push({ x: relX, y: relY })
      if (trace.points.length > 180) trace.points.shift()
    }
    trace.x = x
    trace.y = y
    setEraserTrail({ points: [...trace.points], hitIds: [...trace.ids] })
  }

  function startEraser(event: PointerEvent<HTMLDivElement>) {
    if (!(event.ctrlKey || event.metaKey) || event.button !== 2 || !(event.target instanceof Element) ||
      !event.target.closest('.react-flow')) return
    event.preventDefault()
    event.stopPropagation()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 忽略部分环境中 pointer capture 不可用的情况
    }
    event.currentTarget.focus({ preventScroll: true })
    suppressCopyContextMenu.current = true
    const bounds = event.currentTarget.getBoundingClientRect()
    const startPt = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
    const polylines = collectCanvasEdgePolylines(event.currentTarget)
    eraser.current = {
      x: event.clientX,
      y: event.clientY,
      bounds,
      points: [startPt],
      polylines,
      ids: new Set(),
    }
    traceEraser(event.clientX, event.clientY)
  }

  return {
    startEraser, traceEraser,
  }
}
