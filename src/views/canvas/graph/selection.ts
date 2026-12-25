import type { Edge, Node } from '@xyflow/react'
import type { CanvasGraph } from './graphTypes.ts'
import { canvasNodePosition } from './geometry.ts'

export function canvasSelectionIds(nodes: Node[], selectedIds: string[]) {
  const children = new Map<string, string[]>()
  for (const node of nodes) {
    if (!node.parentId) continue
    const siblings = children.get(node.parentId)
    if (siblings) siblings.push(node.id)
    else children.set(node.parentId, [node.id])
  }
  const ids = new Set(selectedIds)
  for (const id of ids) {
    for (const child of children.get(id) ?? []) ids.add(child)
  }
  return ids
}

export function selectedCanvasGraph(nodes: Node[], edges: Edge[]): CanvasGraph {
  const ids = canvasSelectionIds(nodes, nodes.filter((node) => node.selected).map((node) => node.id))
  return {
    nodes: nodes.filter((node) => ids.has(node.id)).map((node) => {
      if (!node.parentId || ids.has(node.parentId)) return node
      return { ...node, parentId: undefined, extent: undefined, position: canvasNodePosition(node, nodes) }
    }),
    edges: edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
  }
}
