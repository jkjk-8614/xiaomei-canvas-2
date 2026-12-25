import { type Node } from '@xyflow/react'
import { canvasNodePosition } from './canvasGraph'
import { RENDER_RESULT_WIDTH } from './canvasDefaults'

export function canvasResultPosition(source: Node, current: Node[], sourceWidth: number, gap = 86, resultSize = RENDER_RESULT_WIDTH, offsetY = 0) {
  const origin = canvasNodePosition(source, current)
  const position = { x: origin.x + (source.measured?.width ?? sourceWidth) + gap, y: origin.y + offsetY }
  const occupied = current.filter(node => !node.hidden && node.id !== source.id).flatMap(node => {
    const { x, y } = canvasNodePosition(node, current)
    const width = node.measured?.width ?? node.width ?? RENDER_RESULT_WIDTH
    const height = node.measured?.height ?? node.height ?? RENDER_RESULT_WIDTH
    return x < position.x + resultSize && x + width > position.x ? [{ y, height }] : []
  }).sort((a, b) => a.y - b.y)
  for (const { y, height } of occupied) {
    if (position.y < y + height + 24 && position.y + resultSize + 24 > y) position.y = y + height + 24
  }
  return position
}

export function extractGhostPosition(x: number, y: number) {
  const left = Math.max(0, Math.min(x + 14, window.innerWidth - 236))
  const top = Math.max(0, Math.min(y + 14, window.innerHeight - 68))
  return 'translate3d(' + left + 'px,' + top + 'px,0)'
}
