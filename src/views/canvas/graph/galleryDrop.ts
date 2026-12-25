import type { Edge, Node } from '@xyflow/react'
import { canvasFileKind, canvasUploadItems, fileName, type CanvasUploadItem } from './canvasNodePorts'
import {
  isCanvasImageNode, positiveLength, GROUP_IMAGE_SIZE, canvasNodeFrameSize, stripStyleDimensions,
  type CanvasImagePathMap,
} from './groupLayout.ts'
import { canvasNodePosition } from './geometry.ts'
import { edgeSignature } from './groupEdges.ts'

export function isUploadGalleryNode(node: Node): boolean {
  if (node.type !== 'uploadNode' || node.data.importedMedia || node.data.cloneBatch || node.data.uploadFolded) {
    return false
  }
  return canvasUploadItems(node.data).length > 1
}

export function extractDroppableImageItems(node: Node, imagePathsByNode?: CanvasImagePathMap): CanvasUploadItem[] {
  if (node.type === 'uploadNode' || node.type === 'assetNode') {
    if (node.data.importedMedia || node.data.cloneBatch) return []
    const items = canvasUploadItems(node.data)
    if (items.length > 0) {
      return items.filter(item => canvasFileKind(item.path) === 'image')
    }
    if (node.data.retouchTask) {
      const resolved = imagePathsByNode?.get(node.id) ?? []
      return resolved
        .filter(path => canvasFileKind(path) === 'image')
        .map(path => ({ path, label: fileName(path) }))
    }
    return []
  }
  if (node.type === 'paintNode' && isCanvasImageNode(node, imagePathsByNode)) {
    const resolved = imagePathsByNode?.get(node.id)
    const paths = resolved?.length
      ? resolved
      : typeof node.data.resultPath === 'string'
        ? [node.data.resultPath]
        : []
    return paths
      .filter(path => canvasFileKind(path) === 'image')
      .map(path => ({ path, label: fileName(path) }))
  }
  return []
}

function estimateUploadGallerySize(node: Node): { width: number; height: number } {
  const measuredW = positiveLength(node.measured?.width) ?? positiveLength(node.width) ?? positiveLength(node.style?.width)
  const measuredH = positiveLength(node.measured?.height) ?? positiveLength(node.height) ?? positiveLength(node.style?.height)
  if (measuredW && measuredH) return { width: measuredW, height: measuredH }
  const items = canvasUploadItems(node.data)
  const layout = (node.data.uploadLayout as string | undefined) ?? 'grid'
  const columns = layout === 'vertical' ? 1 : Math.min(layout === 'horizontal' ? 5 : 3, Math.max(1, items.length))
  const tile = layout === 'grid' && columns === 3 ? GROUP_IMAGE_SIZE : { width: 175, height: 130 }
  const rows = layout === 'horizontal' ? 1 : Math.min(4, Math.ceil(items.length / columns))
  return {
    width: measuredW ?? (layout === 'vertical' ? 211 : columns * tile.width + (columns - 1) * 8 + 40),
    height: measuredH ?? (rows * tile.height + (rows - 1) * (layout === 'vertical' ? 12 : 8) + 36),
  }
}

export function findDropTargetContainer(
  draggedNodes: Node[],
  allNodes: Node[],
  imagePathsByNode?: CanvasImagePathMap,
  emptyGroupSize: { width: number; height: number } = { width: 340, height: 286 },
): Node | undefined {
  if (!draggedNodes.length) return undefined
  if (draggedNodes.some(node => node.type === 'group')) return undefined

  const draggedIds = new Set(draggedNodes.map(node => node.id))
  const byId = new Map(allNodes.map(node => [node.id, node]))
  for (const node of draggedNodes) {
    const existing = byId.get(node.id)
    byId.set(node.id, existing ? { ...existing, position: node.position } : node)
  }
  const mergedNodes = allNodes.map(node => byId.get(node.id) ?? node)

  const boxes = draggedNodes.map(node => {
    const current = byId.get(node.id) ?? node
    const pos = canvasNodePosition(current, mergedNodes)
    const size = isUploadGalleryNode(current)
      ? estimateUploadGallerySize(current)
      : canvasNodeFrameSize(current, imagePathsByNode, current.parentId ? byId.get(current.parentId) : undefined)
    return { x: pos.x, y: pos.y, width: size.width, height: size.height }
  })
  const dragLeft = Math.min(...boxes.map(b => b.x))
  const dragTop = Math.min(...boxes.map(b => b.y))
  const dragRight = Math.max(...boxes.map(b => b.x + b.width))
  const dragBottom = Math.max(...boxes.map(b => b.y + b.height))
  const dragWidth = Math.max(1, dragRight - dragLeft)
  const dragHeight = Math.max(1, dragBottom - dragTop)
  const dragArea = dragWidth * dragHeight
  const center = { x: dragLeft + dragWidth / 2, y: dragTop + dragHeight / 2 }

  const canDropInGallery = draggedNodes.every(node => extractDroppableImageItems(byId.get(node.id) ?? node, imagePathsByNode).length > 0)

  let best: { node: Node; score: number } | undefined
  for (const item of mergedNodes) {
    if (draggedIds.has(item.id)) continue
    const isGroup = item.type === 'group' && !item.data.collapsed
    const isGallery = canDropInGallery && !item.parentId && isUploadGalleryNode(item)
    if (!isGroup && !isGallery) continue

    const pos = canvasNodePosition(item, mergedNodes)
    const size = isGroup
      ? {
          width: positiveLength(item.style?.width) ?? positiveLength(item.measured?.width) ?? emptyGroupSize.width,
          height: positiveLength(item.style?.height) ?? positiveLength(item.measured?.height) ?? emptyGroupSize.height,
        }
      : estimateUploadGallerySize(item)

    const insideCenter =
      center.x >= pos.x && center.y >= pos.y && center.x <= pos.x + size.width && center.y <= pos.y + size.height
    const interW = Math.max(0, Math.min(dragRight, pos.x + size.width) - Math.max(dragLeft, pos.x))
    const interH = Math.max(0, Math.min(dragBottom, pos.y + size.height) - Math.max(dragTop, pos.y))
    const overlapRatio = (interW * interH) / dragArea

    if (!insideCenter && overlapRatio < 0.25) continue
    const score = (insideCenter ? 10 : 0) + overlapRatio
    if (!best || score >= best.score) {
      best = { node: item, score }
    }
  }
  return best?.node
}

export function mergeNodesIntoUploadGallery(
  galleryId: string,
  draggedIds: ReadonlySet<string>,
  allNodes: Node[],
  allEdges: Edge[],
  imagePathsByNode?: CanvasImagePathMap,
): {
  nodes: Node[]
  edges: Edge[]
  addedCount: number
  skippedCount: number
  totalCount: number
} {
  const gallery = allNodes.find(node => node.id === galleryId)
  if (!gallery || !isUploadGalleryNode(gallery)) {
    return { nodes: allNodes, edges: allEdges, addedCount: 0, skippedCount: 0, totalCount: 0 }
  }
  const existing = canvasUploadItems(gallery.data)
  const existingPaths = new Set(existing.map(item => item.path))
  const added: CanvasUploadItem[] = []
  let skippedCount = 0
  const consumedIds = new Set<string>()

  for (const node of allNodes) {
    if (!draggedIds.has(node.id) || node.id === galleryId) continue
    const items = extractDroppableImageItems(node, imagePathsByNode)
    if (!items.length) continue
    let nodeAddedAny = false
    for (const item of items) {
      if (existingPaths.has(item.path)) {
        skippedCount += 1
      } else {
        existingPaths.add(item.path)
        added.push(item)
        nodeAddedAny = true
      }
    }
    if (nodeAddedAny) consumedIds.add(node.id)
  }

  if (!added.length) {
    return { nodes: allNodes, edges: allEdges, addedCount: 0, skippedCount, totalCount: existing.length }
  }

  const nextItems = [...existing, ...added]
  const nextStyle = stripStyleDimensions(gallery.style)
  const nextNodes = allNodes
    .filter(node => !consumedIds.has(node.id))
    .map(node => {
      if (node.id !== galleryId) return { ...node, selected: false }
      const { width: _w, height: _h, measured: _m, ...restNode } = node
      return {
        ...restNode,
        selected: true,
        style: nextStyle,
        data: {
          ...node.data,
          path: nextItems[0].path,
          label: nextItems[0].label,
          uploadImages: nextItems,
          uploadSelection: added.map(item => item.path),
          cardSized: undefined,
        },
      }
    })

  const seenEdges = new Set<string>()
  const nextEdges: Edge[] = []
  for (const edge of allEdges) {
    let next = edge
    if (consumedIds.has(next.source)) {
      next = { ...next, source: galleryId, sourceHandle: 'image' }
    }
    if (consumedIds.has(next.target)) {
      next = { ...next, target: galleryId, targetHandle: 'image' }
    }
    if (next.source === next.target) continue
    const sig = edgeSignature(next)
    if (seenEdges.has(sig)) continue
    seenEdges.add(sig)
    nextEdges.push(next)
  }

  return {
    nodes: nextNodes,
    edges: nextEdges,
    addedCount: added.length,
    skippedCount,
    totalCount: nextItems.length,
  }
}
