import type { CSSProperties } from 'react'
import type { Edge, Node } from '@xyflow/react'
import { collectBatchLoopPositionImages, EMPTY_LOOP_POSITION_MAP, sameStringListMap } from '../batch/batchOutputs'

export interface NodeSpec {
  width?: number
  height?: number
  className: string
  hidden: boolean
  style?: CSSProperties
  data: Record<string, unknown>
}

// Each editor owns its caches. Reuse unchanged values so dragging one card
// does not replace every node or every batch input in the graph.
export function createBatchSelector() {
  let previous = EMPTY_LOOP_POSITION_MAP
  return (structuralNodes: Node[], nodes: Node[], edges: Edge[], imagePathsByNode: Map<string, string[]>, isAnyNodeInteracting: boolean) => {
    const activeBatchNodes = structuralNodes.filter(node =>
      node.data.kind === 'batch_loop')
    if (!activeBatchNodes.length) {
      previous = EMPTY_LOOP_POSITION_MAP
      return EMPTY_LOOP_POSITION_MAP
    }
    const sourceNodes = isAnyNodeInteracting ? structuralNodes : nodes
    const next = new Map<string, string[]>()
    for (const batchNode of activeBatchNodes) {
      next.set(batchNode.id, collectBatchLoopPositionImages(batchNode.id, sourceNodes, edges, imagePathsByNode))
    }
    if (sameStringListMap(previous, next)) {
      return previous
    }
    previous = next
    return next
  }
}

interface CacheEntry {
  raw: Node
  spec: NodeSpec
  inMulti: boolean
  dropTarget: boolean
  connectTarget: boolean
  node: Node
}

export function createNodeSelector() {
  let prevCache = new Map<string, CacheEntry>()
  return (nodes: Node[], decoratedSpecsById: Map<string, NodeSpec>, dropHoverGroupId: string | null, multiConnectTargetId: string | null) => {
    const nextCache = new Map<string, CacheEntry>()
    const topSelectedCount = nodes.reduce((acc, node) => acc + (node.selected && !node.parentId && node.type !== 'group' ? 1 : 0), 0)
    const multiActive = topSelectedCount >= 2
    const result = nodes.map((n) => {
      const spec = decoratedSpecsById.get(n.id)
      if (!spec) return n
      const inMulti = multiActive && Boolean(n.selected && !n.parentId && n.type !== 'group')
      const dropTarget = dropHoverGroupId === n.id
      const connectTarget = multiConnectTargetId === n.id
      const cached = prevCache.get(n.id)
      if (cached && cached.raw === n && cached.spec === spec && cached.inMulti === inMulti && cached.dropTarget === dropTarget && cached.connectTarget === connectTarget) {
        nextCache.set(n.id, cached)
        return cached.node
      }
      const nextNode: Node = {
        ...n,
        width: spec.width,
        height: spec.height,
        className: [spec.className, dropTarget && n.type === 'group' && 'is-drop-target-group',
          n.data.videoFrameSlot && 'canvas-frame-input-node', dropTarget && n.data.videoFrameSlot && 'is-frame-target',
          connectTarget && 'is-multi-connect-target'].filter(Boolean).join(' '),
        hidden: spec.hidden,
        style: spec.style,
        data: inMulti || dropTarget ? { ...spec.data, inMultiSelection: inMulti, dropTarget } : spec.data,
      }
      nextCache.set(n.id, { raw: n, spec, inMulti, dropTarget, connectTarget, node: nextNode })
      return nextNode
    })
    prevCache = nextCache
    return result
  }
}
