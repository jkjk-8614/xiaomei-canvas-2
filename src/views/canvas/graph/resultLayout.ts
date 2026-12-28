import { type Node } from '@xyflow/react'
import { canvasNodePosition } from './geometry'
import { RENDER_RESULT_WIDTH } from './canvasDefaults'

export function canvasResultPosition(source: Node, current: Node[], sourceWidth: number, gap = 86, resultSize = RENDER_RESULT_WIDTH, offsetY = 0) {
  const origin = canvasNodePosition(source, current)
  const horizontal = source.data.kind === 'comfy_flow'
  const position = { x: origin.x + (source.measured?.width ?? sourceWidth) + gap, y: origin.y + offsetY }
  const axis = horizontal ? 'x' : 'y'
  const occupied = current.filter(node => !node.hidden && node.id !== source.id).flatMap(node => {
    const { x, y } = canvasNodePosition(node, current)
    const fallback = horizontal && node.data.comfyOutcome ? resultSize : RENDER_RESULT_WIDTH
    const width = node.measured?.width ?? node.width ?? fallback
    const height = node.measured?.height ?? node.height ?? fallback
    if (horizontal) return y < position.y + resultSize && y + height > position.y ? [{ start: x, end: x + width }] : []
    return x < position.x + resultSize && x + width > position.x ? [{ start: y, end: y + height }] : []
  }).sort((a, b) => a.start - b.start)
  for (const { start, end } of occupied) {
    if (position[axis] + resultSize + 24 <= start) break
    position[axis] = Math.max(position[axis], end + 24)
  }
  return position
}

export function extractGhostPosition(x: number, y: number) {
  const left = Math.max(0, Math.min(x + 14, window.innerWidth - 236))
  const top = Math.max(0, Math.min(y + 14, window.innerHeight - 68))
  return 'translate3d(' + left + 'px,' + top + 'px,0)'
}
