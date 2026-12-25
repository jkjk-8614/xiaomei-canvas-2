import type { Node } from '@xyflow/react'
import { canvasNodePosition } from '../graph/geometry'
import type { CodexImageSelection } from './CanvasCodexImages'

export function orderedCodexImages(
  selected: Node[],
  nodes: Node[],
  images: (node: Node) => Omit<CodexImageSelection, 'nodeId'>,
): CodexImageSelection[] {
  const entries = selected.flatMap(node => {
    const group = { nodeId: node.id, ...images(node) }
    return group.paths.length ? [{ group, ...canvasNodePosition(node, nodes) }] : []
  }).sort((a, b) => a.y - b.y)

  // Match the batch canvas tolerance, anchoring each row to its topmost node.
  const ordered: CodexImageSelection[] = []
  for (let start = 0; start < entries.length;) {
    let end = start + 1
    while (end < entries.length && entries[end].y - entries[start].y <= 48) end++
    const row = entries.slice(start, end).sort((a, b) => a.x - b.x)
    for (const entry of row) ordered.push(entry.group)
    start = end
  }
  return ordered
}
