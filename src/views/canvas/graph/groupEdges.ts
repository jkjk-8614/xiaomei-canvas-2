import type { Edge, Node } from '@xyflow/react'
import { canvasPorts, canvasUploadItems, portType } from './canvasNodePorts'
import type { ScreenInputEdge } from './graphTypes.ts'
import { isCanvasImageNode, type CanvasImagePathMap } from './groupLayout.ts'

export function edgeSignature(edge: ScreenInputEdge) {
  return `${edge.source}\0${edge.sourceHandle ?? ''}\0${edge.target}\0${edge.targetHandle ?? ''}\0${edge.screenInputPath ?? ''}`
}

export function normalizeGroupedImageEdges(
  nodes: Node[],
  edges: Edge[],
  imagePathsByNode?: CanvasImagePathMap,
): Edge[] {
  if (!edges.length) return edges
  const nodeById = new Map(nodes.map(node => [node.id, node]))
  const groupIds = new Set(nodes.filter(node => node.type === 'group').map(node => node.id))
  if (!groupIds.size) return edges

  const hiddenImageGroupOf = (nodeId: string) => {
    const node = nodeById.get(nodeId)
    if (!node?.parentId || !groupIds.has(node.parentId)) return undefined
    return isCanvasImageNode(node, imagePathsByNode) ? node.parentId : undefined
  }

  let changed = false
  const seen = new Set<string>()
  const nextEdges: Edge[] = []

  for (const edge of edges) {
    if (edge.sourceHandle === 'archive' || edge.targetHandle === 'archive') {
      nextEdges.push(edge)
      continue
    }
    const srcGroup = hiddenImageGroupOf(edge.source)
    const tgtGroup = hiddenImageGroupOf(edge.target)
    if (srcGroup && srcGroup === tgtGroup) {
      nextEdges.push(edge)
      continue
    }
    let next = edge
    if (srcGroup && next.target !== srcGroup && tgtGroup !== srcGroup && (!next.sourceHandle || portType(next.sourceHandle) === 'image')) {
      next = { ...next, source: srcGroup, sourceHandle: 'image' }
    }
    if (tgtGroup && next.source !== tgtGroup && srcGroup !== tgtGroup && (!next.targetHandle || portType(next.targetHandle) === 'image' || next.targetHandle === 'paint-input')) {
      next = { ...next, target: tgtGroup, targetHandle: 'image' }
    }
    if (next.source === next.target) {
      changed = true
      continue
    }
    const sig = edgeSignature(next)
    if (seen.has(sig)) {
      changed = true
      continue
    }
    seen.add(sig)
    if (next !== edge) changed = true
    nextEdges.push(next)
  }

  return changed ? nextEdges : edges
}

export function ungroupCanvasEdges(
  groupIds: ReadonlySet<string>,
  nodes: Node[],
  edges: Edge[],
  imagePathsByNode?: CanvasImagePathMap,
): Edge[] {
  if (!groupIds.size || !edges.length) return edges
  const orderedMembers = (groupId: string) => nodes
    .filter(node => node.parentId === groupId)
    .sort((a, b) => {
      const rowDiff = Math.round(a.position.y / 90) - Math.round(b.position.y / 90)
      return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
    })

  const seen = new Set<string>()
  const usedIds = new Set<string>()
  const nextEdges: Edge[] = []

  const pushUnique = (edge: Edge) => {
    if (edge.source === edge.target) return
    const sig = edgeSignature(edge)
    if (seen.has(sig)) return
    seen.add(sig)
    let id = edge.id
    if (usedIds.has(id)) {
      id = `e-${edge.source}-${edge.target}-${edge.targetHandle ?? 'default'}-${crypto.randomUUID().slice(0, 8)}`
    }
    usedIds.add(id)
    nextEdges.push(id === edge.id ? edge : { ...edge, id })
  }

  for (const edge of edges) {
    const fromGroup = groupIds.has(edge.source)
    const toGroup = groupIds.has(edge.target)
    if (!fromGroup && !toGroup) {
      pushUnique(edge)
      continue
    }
    const path = (edge as ScreenInputEdge).screenInputPath
    if (fromGroup && !toGroup && path) {
      const member = orderedMembers(edge.source).find(node =>
        imagePathsByNode?.get(node.id)?.includes(path) || canvasUploadItems(node.data).some(item => item.path === path))
      if (member) pushUnique({ ...edge, source: member.id, sourceHandle: 'image' })
      continue
    }
    if (edge.sourceHandle === 'archive' || edge.targetHandle === 'archive') continue
    const sources = fromGroup
      ? orderedMembers(edge.source).filter(node => isCanvasImageNode(node, imagePathsByNode) || canvasPorts(node).outputs.includes('image'))
      : []
    const targets = toGroup
      ? orderedMembers(edge.target).filter(node => isCanvasImageNode(node, imagePathsByNode) || canvasPorts(node).inputs.some(p => p === 'image' || p === 'paint-input'))
      : []

    if (fromGroup && !toGroup) {
      for (const member of sources) {
        pushUnique({ ...edge, source: member.id, sourceHandle: 'image' })
      }
    } else if (!fromGroup && toGroup) {
      for (const member of targets) {
        const targetHandle = member.type === 'paintNode' && !member.data.comfyOutcome ? 'paint-input' : 'image'
        pushUnique({ ...edge, target: member.id, targetHandle })
      }
    } else if (fromGroup && toGroup) {
      for (const src of sources) {
        for (const tgt of targets) {
          const targetHandle = tgt.type === 'paintNode' && !tgt.data.comfyOutcome ? 'paint-input' : 'image'
          pushUnique({ ...edge, source: src.id, sourceHandle: 'image', target: tgt.id, targetHandle })
        }
      }
    }
  }

  return nextEdges
}
