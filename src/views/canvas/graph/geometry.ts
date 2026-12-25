import type { Node, XYPosition } from '@xyflow/react'

const minimumNodeSizes: Partial<Record<string, readonly [number, number]>> = {
  chatNode: [360, 360],
  promptNode: [260, 240],
  ai_render: [440, 430],
  one_click_clone: [504, 436],
  color_restore: [320, 360],
  multi_table: [380, 280],
  reverse_prompt: [320, 180],
  video: [300, 300],
  video_breakdown: [320, 388],
  video_timeline: [420, 360],
  product_retouch: [356, 400],
  comfy_flow: [340, 320],
  compare_slider: [320, 240],
  sketch_board: [340, 0],
}

export function canvasNodeMinimumSize(kind: unknown) {
  return typeof kind === 'string' && Object.hasOwn(minimumNodeSizes, kind) ? minimumNodeSizes[kind] : undefined
}

export function canvasNodePosition(node: Node, nodes: Node[]): XYPosition {
  const position = { ...node.position }
  const seen = new Set([node.id])
  let parentId = node.parentId
  while (parentId && !seen.has(parentId)) {
    const parent = nodes.find((item) => item.id === parentId)
    if (!parent) break
    seen.add(parentId)
    position.x += parent.position.x
    position.y += parent.position.y
    parentId = parent.parentId
  }
  return position
}

export function canvasResultPositionBeside(source: Node, nodes: Node[], size: { width: number; height: number }, gap: number): XYPosition {
  const sourcePosition = canvasNodePosition(source, nodes)
  const width = (node: Node) => node.measured?.width ?? node.width ?? (Number.parseFloat(String(node.style?.width ?? '')) || 520)
  const height = (node: Node) => node.measured?.height ?? node.height ?? (Number.parseFloat(String(node.style?.height ?? '')) || 520)
  const position = { x: sourcePosition.x + width(source) + gap, y: sourcePosition.y }
  const nearby = nodes.flatMap(node => {
    if (node.parentId || node.hidden || node.id === source.id) return []
    const { x, y } = canvasNodePosition(node, nodes)
    if (x + width(node) <= position.x || x >= position.x + size.width) return []
    return [{ y, bottom: y + height(node) }]
  }).sort((a, b) => a.y - b.y)
  for (const item of nearby) {
    if (item.y < position.y + size.height && item.bottom > position.y) position.y = item.bottom + 40
  }
  return position
}
