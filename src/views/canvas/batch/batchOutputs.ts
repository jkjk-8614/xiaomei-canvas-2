import { isAdjustment } from '../images/imageAdjustments'
import { characterOutput } from '../graph/characterViews.ts'
import { type Edge, type Node } from '@xyflow/react'
import { resolveOrderedReferenceImages } from '../paint/canvasReferenceImages'
import { type ConnectedInputs } from '../graph/CanvasNodeTools'
import { type GuardSettings } from '../graph/canvasNodeData'
import { canvasUploadImages, linkedGalleryPaths, portType } from '../graph/canvasNodePorts'
import { canvasNodePosition } from '../graph/canvasGraph'
import { selectedFrames } from '../video/remixPlan'
import { type ChatNodeData } from '../graph/nodeTypes'

// Keep the persisted prompt / prompt:shot:N handles compatible with existing canvases.
export function effectiveOutputPort(source: Node, edge: Edge) {
  const port = portType(edge.sourceHandle) ?? 'image'
  if (source.data.kind === 'multi_table' && port === 'prompt' &&
      ['video-input', 'paint-input', 'chat-input', 'table'].includes(edge.targetHandle ?? '')) return 'mixed'
  return port
}

export function linkedOutputImages(
  src: Node, target: Node | undefined, nodes: Node[], edges: Edge[], pathsByNode: Map<string, string[]>, handle?: string | null,
): string[] {
  if (src.data.kind === 'character_views') return characterOutput(pathsByNode.get(src.id) ?? [], handle)
  if (src.data.batchLoopOutput && Array.isArray(src.data.activeTaskIds)) return pathsByNode.get(src.id) ?? []
  if (src.data.kind === 'smart_storyboard' && target?.data.workshopOwner === src.id) {
    const story = src.data.story as import('../video/storyboard/types').StoryboardState | undefined
    const item = story?.modes.film.items.find(row => row.id === target.data.workshopRow)
    const path = item?.imageHistory[item.activeVersionIndex]?.path
    return path ? [path] : []
  }
  if (src.data.kind === 'smart_storyboard' && target?.data.frameSource === src.id) {
    return (target.data.videoKeyframes as string[] | undefined) ?? []
  }
  return linkedGalleryPaths(src, target) ?? collectOutputImages(src, nodes, edges, pathsByNode)
}

export function collectOutputImages(
  node: Node, nodes: Node[], edges: Edge[], pathsByNode: Map<string, string[]>, visited = new Set<string>(),
): string[] {
  if (visited.has(node.id)) return []
  if (node.type === 'group') {
    visited.add(node.id)
    const grouped = nodes.filter(child => child.parentId === node.id).flatMap(child =>
      child.type === 'uploadNode' || child.type === 'assetNode'
        ? canvasUploadImages(child.data).map(item => item.path)
        : collectOutputImages(child, nodes, edges, pathsByNode, visited))
    visited.delete(node.id)
    return [...new Set(grouped)]
  }
  const kind = node.data.kind
  const isChat = node.type === 'chatNode'
  const forwardsAnalysis = isChat || kind === 'expert_team'
  const forwardsReference = kind === 'multi_table' || isAdjustment(kind) || kind === 'camera_control' || kind === 'product_guard'
  if (kind === 'character_views') return (pathsByNode.get(node.id) ?? []).filter(Boolean)
  if (!forwardsAnalysis && !forwardsReference) return pathsByNode.get(node.id) ?? []
  if (forwardsAnalysis && (node.data.downstreamMode ?? (isChat ? 'text_and_image' : 'text_only')) !== 'text_and_image') return []

  visited.add(node.id)
  const linkedFrames: string[] = []
  const inputs = edges.filter(edge => edge.target === node.id && edge.targetHandle !== 'archive')
    .flatMap(edge => {
      const source = nodes.find(item => item.id === edge.source)
      if (!source) return []
      const port = effectiveOutputPort(source, edge)
      if (port !== 'image' && port !== 'mixed') return []
      const paths = source.data.kind === 'character_views' ? characterOutput(pathsByNode.get(source.id) ?? [], edge.sourceHandle)
        : linkedGalleryPaths(source, node) ?? collectOutputImages(source, nodes, edges, pathsByNode, visited)
      if (edge.targetHandle === 'image:frames') {
        linkedFrames.push(...paths)
        return []
      }
      return paths
    })
  visited.delete(node.id)
  if (kind === 'multi_table') return [...new Set(inputs)]
  if (forwardsAnalysis) {
    const cData = node.data as ChatNodeData
    const refs = resolveOrderedReferenceImages(inputs, cData.referencePaths, cData.imageOrder, cData.excludedLinkedPaths)
    return cData.creativeKind === 'precise_remix' ? [...new Set(linkedFrames.length ? linkedFrames : selectedFrames(cData.creative?.frames)), ...refs] : refs
  }
  const original = inputs.length ? inputs : (node.data.slotPaths as ConnectedInputs | undefined)?.image ?? []
  if (kind === 'portrait_retouch') {
    return original[0] && original[0] === node.data.resultSource && typeof node.data.resultPath === 'string' ? [node.data.resultPath] : []
  }
  if (isAdjustment(kind)) return original.slice(0, 1)
  const reference = node.data.resultSource === original[0] ? pathsByNode.get(node.id) ?? [] : []
  const settings = node.data.guardSettings as GuardSettings | undefined
  const details = kind === 'product_guard' && node.data.keepMarks !== false && settings?.detailMode && settings.detailMode !== '只用商品原图'
    ? settings.detailPaths ?? [] : []
  const angles = kind === 'product_guard' && settings?.allowChanges !== false &&
    (settings?.angleEnabled ?? node.data.guardMode === '换拍摄角度') ? settings?.anglePaths ?? [] : []
  return [...new Set([...original, ...reference, ...details, ...angles])]
}

export const EMPTY_LOOP_POSITION_MAP = new Map<string, string[]>()

export function sameStringListMap(a: Map<string, string[]>, b: Map<string, string[]>) {
  if (a.size !== b.size) return false
  for (const [key, listA] of a) {
    const listB = b.get(key)
    if (!listB || listA.length !== listB.length) return false
    for (let i = 0; i < listA.length; i += 1) {
      if (listA[i] !== listB[i]) return false
    }
  }
  return true
}

function sortByCanvasReadingOrder<T extends { x: number; y: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => (Math.abs(a.y - b.y) > 48 ? a.y - b.y : a.x - b.x))
}

export function collectBatchLoopPositionImages(
  batchId: string,
  nodes: Node[],
  edges: Edge[],
  pathsByNode: Map<string, string[]>,
  nodeById?: Map<string, Node>,
  incomingByTarget?: Map<string, Edge[]>,
): string[] {
  const incoming = (incomingByTarget ? incomingByTarget.get(batchId) ?? [] : edges.filter(edge => edge.target === batchId))
    .filter(edge => edge.sourceHandle !== 'archive' && edge.targetHandle !== 'archive')
  const batch = nodeById ? nodeById.get(batchId) : nodes.find(node => node.id === batchId)
  const entries: { x: number; y: number; paths: string[] }[] = []
  for (const edge of incoming) {
    const sourcePort = portType(edge.sourceHandle) ?? 'image'
    if (sourcePort !== 'image' && sourcePort !== 'mixed') continue
    const src = nodeById ? nodeById.get(edge.source) : nodes.find(node => node.id === edge.source)
    if (!src) continue
    if (src.type === 'group') {
      const members = nodes.filter(child => child.parentId === src.id)
      for (const child of members) {
        const paths = child.type === 'uploadNode' || child.type === 'assetNode'
          ? canvasUploadImages(child.data).map(item => item.path)
          : collectOutputImages(child, nodes, edges, pathsByNode)
        if (!paths.length) continue
        const pos = canvasNodePosition(child, nodes)
        entries.push({ x: pos.x, y: pos.y, paths })
      }
    } else {
      const paths = linkedGalleryPaths(src, batch) ?? collectOutputImages(src, nodes, edges, pathsByNode)
      if (!paths.length) continue
      const pos = canvasNodePosition(src, nodes)
      entries.push({ x: pos.x, y: pos.y, paths })
    }
  }
  return [...new Set(sortByCanvasReadingOrder(entries).flatMap(entry => entry.paths))]
}
