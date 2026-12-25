import type { Connection, Edge, Node } from '@xyflow/react'
import { canvasPortMatches } from './canvasNodePorts'
import { canvasNodePosition } from './geometry.ts'
import { canvasNodeFrameSize } from './groupLayout.ts'

export function planVideoFrameInputs(target: Node, nodes: Node[], edges: Edge[], both: boolean) {
  const sources = new Set(edges.filter(edge => edge.target === target.id && edge.targetHandle === 'video-input')
    .map(edge => edge.source))
  const inputs = nodes.filter(node => sources.has(node.id) && node.type === 'uploadNode' && node.data.videoFrameSlot)
  const added: Node[] = []
  const links: Edge[] = []
  const origin = canvasNodePosition(target, nodes)
  const middle = origin.y + canvasNodeFrameSize(target).height / 2
  const occupied = nodes.filter(node => !node.hidden && node.id !== target.id && node.type !== 'group')
    .map(node => ({ ...canvasNodePosition(node, nodes), ...canvasNodeFrameSize(node) }))
  for (const slot of both ? ['first', 'last'] : ['first']) {
    if (inputs.some(node => node.data.videoFrameSlot === slot)) continue
    const id = crypto.randomUUID()
    const existing = inputs.find(input => input.data.videoFrameSlot !== slot)
    const anchor = existing && canvasNodePosition(existing, nodes)
    const y = anchor ? anchor.y + (slot === 'first' ? -338 : 338)
      : middle - 114 + (both ? (slot === 'first' ? -169 : 169) : 0)
    let x = anchor?.x ?? origin.x - 520
    while (occupied.some(box => box.x < x + 354 && box.x + box.width > x - 38 &&
      box.y < y + 302 && box.y + box.height > y - 32)) x -= 370
    const label = slot === 'first' ? '首帧' : '尾帧'
    added.push({ id, type: 'uploadNode', position: { x, y },
      data: { path: '', label, videoFrameSlot: slot, workflowImageOutput: true } })
    links.push({ id: crypto.randomUUID(), source: id, sourceHandle: 'image',
      target: target.id, targetHandle: 'video-input', type: 'removable' })
  }
  return { added, links, inputs }
}

export function canConnectCanvasNodes(connection: Connection | Edge, edges: Edge[]) {
  if (connection.sourceHandle && connection.targetHandle && !canvasPortMatches(connection.sourceHandle, connection.targetHandle)) return false
  const visited = new Set<string>()
  const pending = [connection.target]
  while (pending.length) {
    const node = pending.pop()!
    if (node === connection.source) return false
    if (visited.has(node)) continue
    visited.add(node)
    for (const edge of edges) {
      if (edge.source === node) pending.push(edge.target)
    }
  }
  return true
}
