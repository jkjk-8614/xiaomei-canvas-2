import { normalizeStoryboardState, formatStoryboardScriptMarkdown, getOrderedOutputImages, stripStoryboardTransientForCopy } from './canvasStoryboardModel.ts'
import type { Connection, Edge, Node, XYPosition } from '@xyflow/react'
import type { CanvasLayerSource } from '../api'
import { canvasFileKind, canvasPortMatches, canvasPorts, canvasUploadItems, fileName, portType, type CanvasUploadItem } from './canvasNodePorts'
import { VIDEO_TIMELINE_DESCRIPTION } from './canvasNodeData'

export type ScreenInputEdge = Edge & { screenInputPath?: string; commerceInput?: boolean }

export interface CanvasGraph {
  nodes: Node[]
  edges: Edge[]
}

export const GROUP_IMAGE_SIZE = { width: 180, height: 180 }

const GROUP_PADDING = 14
const GROUP_IMAGE_PADDING = 12
const GROUP_IMAGE_GAP = 8
const GROUP_HEADER_HEIGHT = 38
const GROUP_IMAGE_HEADER_HEIGHT = 36

export type CanvasImagePathMap = ReadonlyMap<string, string[]>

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

export function isCanvasImageNode(node: Node, imagePathsByNode?: CanvasImagePathMap) {
  if (node.type === 'paintNode') {
    const slices = node.data.gridSlices as string[] | undefined
    if (slices && slices.length > 1) return false
    const resultPath = typeof node.data.resultPath === 'string' ? node.data.resultPath : undefined
    if (resultPath && canvasFileKind(resultPath) === 'image') return true
    const comfy = node.data.comfyOutcome as { phase?: string; paths?: string[] } | undefined
    if (comfy?.phase === 'finished' && comfy.paths?.some(path => canvasFileKind(path) === 'image')) return true
    const resolved = imagePathsByNode?.get(node.id)
    return Boolean(resolved?.length && resolved.some(path => canvasFileKind(path) === 'image'))
  }
  if ((node.type !== 'uploadNode' && node.type !== 'assetNode') || node.data.importedMedia) return false
  const items = canvasUploadItems(node.data)
  if (items.length === 1 && canvasFileKind(items[0].path) === 'image') return true
  if (items.length === 0 && node.data.retouchTask) {
    const resolved = imagePathsByNode?.get(node.id)
    return Boolean(resolved?.length && resolved.some(path => canvasFileKind(path) === 'image'))
  }
  return false
}

function styleLength(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function positiveLength(value: unknown) {
  const length = styleLength(value)
  return length !== undefined && length > 0 ? length : undefined
}

interface PreGroupSizeSnapshot {
  width?: number
  height?: number
  cardSized?: boolean
}

function stripStyleDimensions(style: Node['style']): Node['style'] {
  if (!style) return undefined
  const { width: _w, height: _h, ...rest } = style
  return Object.keys(rest).length ? rest : undefined
}

function hasMemberSize(node: Node) {
  return node.width !== undefined || node.height !== undefined
    || node.style?.width !== undefined || node.style?.height !== undefined || Boolean(node.data.cardSized)
}

/** 图片在组内共用分组的缩略图尺寸，暂存其组外自定义尺寸以便解组时还原。 */
export function prepareMemberForImageGroup(node: Node): Node {
  const existingSnapshot = node.data.preGroupSize as PreGroupSizeSnapshot | undefined
  const rawWidth = positiveLength(node.width) ?? positiveLength(node.style?.width)
  const rawHeight = positiveLength(node.height) ?? positiveLength(node.style?.height)
  const hasExplicitSize = rawWidth !== undefined || rawHeight !== undefined || Boolean(node.data.cardSized)
  const nextStyle = stripStyleDimensions(node.style)
  const snapshot: PreGroupSizeSnapshot | undefined = existingSnapshot ?? (hasExplicitSize ? {
    width: rawWidth,
    height: rawHeight,
    cardSized: Boolean(node.data.cardSized),
  } : undefined)

  const needsCleanup = node.measured !== undefined || hasMemberSize(node)
  if (!needsCleanup && existingSnapshot === snapshot) return node

  const { measured: _measured, width: _width, height: _height, ...restNode } = node
  return {
    ...restNode,
    style: nextStyle,
    data: {
      ...node.data,
      ...(snapshot ? { preGroupSize: snapshot } : {}),
      ...(node.data.cardSized ? { cardSized: undefined } : {}),
    },
  }
}

/** 节点离开分组（解散或单独拖出）时恢复组外原有尺寸快照。 */
export function restoreMemberFromGroup(node: Node): Node {
  const snapshot = node.data.preGroupSize as PreGroupSizeSnapshot | undefined
  if (!snapshot) return node
  const { preGroupSize: _ignored, ...restData } = node.data
  const { measured: _measured, ...restNode } = node
  return {
    ...restNode,
    ...(snapshot.width ? { width: snapshot.width } : {}),
    ...(snapshot.height ? { height: snapshot.height } : {}),
    data: {
      ...restData,
      ...(snapshot.cardSized ? { cardSized: true } : {}),
    },
  }
}

function clampGroupImageEdge(value: number) {
  return Math.max(96, Math.min(900, Math.round(value)))
}

export function canvasGroupImageSize(group?: Node) {
  const edge = positiveLength(group?.data.groupImageEdge)
  if (!edge) return GROUP_IMAGE_SIZE
  const side = clampGroupImageEdge(edge)
  return { width: side, height: side }
}

export function canvasNodeFrameSize(node: Node, imagePathsByNode?: CanvasImagePathMap, group?: Node) {
  const image = isCanvasImageNode(node, imagePathsByNode)
  if (image && node.parentId) return canvasGroupImageSize(group)
  // 连续调整分组时，React Flow 的 measured 可能还停在上一帧。
  if (node.type === 'group' && !node.data.collapsed) {
    const width = positiveLength(node.style?.width)
    const height = positiveLength(node.style?.height)
    if (width && height) return { width, height }
  }
  return {
    width: positiveLength(node.measured?.width) ?? positiveLength(node.width) ?? positiveLength(node.style?.width) ??
      (image ? GROUP_IMAGE_SIZE.width : 260),
    height: positiveLength(node.measured?.height) ?? positiveLength(node.height) ?? positiveLength(node.style?.height) ??
      (image ? GROUP_IMAGE_SIZE.height : 220),
  }
}

export function canvasGroupChrome(members: Node[], imagePathsByNode?: CanvasImagePathMap) {
  const imageGroup = members.length > 0 && members.every(node => isCanvasImageNode(node, imagePathsByNode))
  const padding = imageGroup ? GROUP_IMAGE_PADDING : GROUP_PADDING
  return { imageGroup, padding, header: imageGroup ? GROUP_IMAGE_HEADER_HEIGHT : GROUP_HEADER_HEIGHT }
}

export function canvasGroupColumns(count: number, imageGroup: boolean) {
  if (count <= 1) return 1
  if (imageGroup) return count <= 3 ? count : Math.min(3, Math.ceil(Math.sqrt(count)))
  return Math.min(3, count)
}

function orderedGroupImages(members: Node[]) {
  return [...members].sort((a, b) => {
    const rowDiff = Math.round(a.position.y / 90) - Math.round(b.position.y / 90)
    return rowDiff || a.position.x - b.position.x
  })
}

function imageGroupGrid(members: Node[], edge: number) {
  const columns = canvasGroupColumns(members.length, true)
  const rows = Math.ceil(members.length / columns)
  const pitch = edge + GROUP_IMAGE_GAP
  const positions = new Map(members.map(({ id }, index) => [id, {
    x: GROUP_IMAGE_PADDING + index % columns * pitch,
    y: GROUP_IMAGE_HEADER_HEIGHT + Math.floor(index / columns) * pitch,
  }]))
  const size = {
    width: 2 * GROUP_IMAGE_PADDING + columns * pitch - GROUP_IMAGE_GAP,
    height: GROUP_IMAGE_HEADER_HEIGHT + GROUP_IMAGE_PADDING + rows * pitch - GROUP_IMAGE_GAP,
  }
  return { positions, size }
}

export function canvasGroupGrid(members: Node[], imagePathsByNode?: CanvasImagePathMap, group?: Node) {
  const { imageGroup, padding, header } = canvasGroupChrome(members, imagePathsByNode)
  if (imageGroup) return { ...imageGroupGrid(members, canvasGroupImageSize(group).width), imageGroup }
  const columns = canvasGroupColumns(members.length, false)
  const gap = 16
  const sizes = members.map(node => canvasNodeFrameSize(node, imagePathsByNode, group))
  const cellWidth = Math.max(...sizes.map(size => size.width))
  const positions = new Map<string, XYPosition>()
  let y = header
  for (let start = 0; start < members.length; start += columns) {
    const row = members.slice(start, start + columns)
    row.forEach((node, column) => positions.set(node.id, { x: padding + column * (cellWidth + gap), y }))
    y += Math.max(...sizes.slice(start, start + columns).map(size => size.height)) + gap
  }
  return { positions, size: { width: columns * cellWidth + (columns - 1) * gap + 2 * padding, height: y - gap + padding }, imageGroup }
}

/** 从按下手柄时的尺寸和顺序计算，避免连续取整导致偏移。 */
export function createCanvasGroupResize(group: Node, members: Node[], imagePathsByNode?: CanvasImagePathMap) {
  const { imageGroup, padding } = canvasGroupChrome(members, imagePathsByNode)
  if (!imageGroup) {
    const { width, height } = canvasNodeFrameSize(group)
    const frames = members.map(node => ({ ...node.position, ...canvasNodeFrameSize(node, imagePathsByNode, group) }))
    const minWidth = Math.max(200, ...frames.map(frame => frame.x + frame.width + padding))
    const minHeight = Math.max(160, ...frames.map(frame => frame.y + frame.height + padding))
    return (dx: number, dy: number) => ({
      size: { width: Math.max(minWidth, Math.round(width + dx)), height: Math.max(minHeight, Math.round(height + dy)) },
      imageEdge: undefined, positions: undefined,
    })
  }

  const edge = canvasGroupImageSize(group).width
  const ordered = orderedGroupImages(members)
  const columns = canvasGroupColumns(members.length, true)
  const rows = Math.ceil(members.length / columns)
  return (dx: number, dy: number) => {
    const deltaX = dx / columns
    const deltaY = dy / rows
    const delta = Math.abs(deltaX) >= Math.abs(deltaY) ? deltaX : deltaY
    const nextEdge = clampGroupImageEdge(edge + delta)
    return { ...imageGroupGrid(ordered, nextEdge), imageEdge: nextEdge }
  }
}

function edgeSignature(edge: ScreenInputEdge) {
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

export function createCanvasGroup(
  members: Node[],
  collapsed = false,
  imagePathsByNode?: CanvasImagePathMap,
): Node[] {
  const { imageGroup, padding, header } = canvasGroupChrome(members, imagePathsByNode)
  const ordered = [...members].sort((a, b) => {
    const rowDiff = Math.round(a.position.y / 120) - Math.round(b.position.y / 120)
    return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
  })
  const left = Math.min(...ordered.map(node => node.position.x))
  const top = Math.min(...ordered.map(node => node.position.y))
  const grid = imageGroup ? canvasGroupGrid(ordered, imagePathsByNode) : undefined
  const position = { x: Math.round(left - padding), y: Math.round(top - header) }
  const size = grid?.size ?? {
    width: Math.max(...ordered.map(node => node.position.x + canvasNodeFrameSize(node, imagePathsByNode).width)) - position.x + padding,
    height: Math.max(...ordered.map(node => node.position.y + canvasNodeFrameSize(node, imagePathsByNode).height)) - position.y + padding,
  }
  const id = crypto.randomUUID()
  return [
    { id, type: 'group', data: collapsed ? { collapsed: true } : {}, position, style: size, selected: true },
    ...ordered.map(node => {
      const normalized = imageGroup ? prepareMemberForImageGroup(node) : node
      return {
        ...normalized,
        parentId: id,
        selected: false,
        position: grid?.positions.get(node.id) ?? {
          x: node.position.x - position.x, y: node.position.y - position.y,
        },
      }
    }),
  ]
}

export function ungroupCanvasMembers(
  group: Node,
  members: Node[],
  allNodes: Node[],
  getExpandedSize: (node: Node) => { width: number; height: number },
  imagePathsByNode?: CanvasImagePathMap,
): Map<string, XYPosition> {
  const positions = new Map<string, XYPosition>()
  if (!members.length) return positions
  const imageGroup = members.every(node => isCanvasImageNode(node, imagePathsByNode))
  if (!imageGroup) {
    for (const member of members) positions.set(member.id, canvasNodePosition(member, allNodes))
    return positions
  }
  const ordered = orderedGroupImages(members)
  const columns = canvasGroupColumns(ordered.length, true)
  const gap = 28
  const origin = canvasNodePosition(group, allNodes)
  const sizes = ordered.map(getExpandedSize)
  const colWidths = Array.from({ length: columns }, () => 0)
  ordered.forEach((_, idx) => {
    const col = idx % columns
    colWidths[col] = Math.max(colWidths[col], sizes[idx].width)
  })
  let y = Math.round(origin.y)
  for (let start = 0; start < ordered.length; start += columns) {
    const row = ordered.slice(start, start + columns)
    const rowHeight = Math.max(...sizes.slice(start, start + columns).map(size => size.height))
    let x = Math.round(origin.x)
    row.forEach((node, col) => {
      positions.set(node.id, { x, y })
      x += colWidths[col] + gap
    })
    y += rowHeight + gap
  }
  return positions
}

export function fitCanvasGroups(nodes: Node[], imagePathsByNode?: CanvasImagePathMap) {
  const groups = nodes.filter(node => node.type === 'group' && !node.data.collapsed)
  if (!groups.length) return nodes
  const patches = new Map<string, Node>()
  for (const group of groups) {
    const members = nodes.filter(node => node.parentId === group.id)
    if (!members.length) continue
    const { imageGroup, padding, header } = canvasGroupChrome(members, imagePathsByNode)
    if (imageGroup) {
      // 拖出或删除首图、中间图片时，外框大小可能不变，仍需逐格补位。
      const { positions, size } = imageGroupGrid(orderedGroupImages(members), canvasGroupImageSize(group).width)
      if (group.style?.width !== size.width || group.style?.height !== size.height ||
        group.width !== undefined || group.height !== undefined) {
        patches.set(group.id, { ...group, width: undefined, height: undefined, style: { ...group.style, ...size } })
      }
      for (const member of members) {
        const position = positions.get(member.id)!
        const normalized = hasMemberSize(member) ? prepareMemberForImageGroup(member) : member
        if (normalized === member && position.x === member.position.x && position.y === member.position.y) continue
        patches.set(member.id, { ...normalized, position })
      }
      continue
    }

    // 首次加载时任务结果尚未解析，先保留组坐标，避免按混合组的边距挪动图片组。
    if (!imagePathsByNode && members.some(node => node.data.lastTaskId || node.data.retouchTask)) continue
    const boxes = members.map(node => {
      const origin = canvasNodePosition(node, nodes)
      const frame = canvasNodeFrameSize(node, imagePathsByNode, group)
      return { node, x: origin.x, y: origin.y, ...frame }
    })
    const left = Math.min(...boxes.map(box => box.x))
    const top = Math.min(...boxes.map(box => box.y))
    const right = Math.max(...boxes.map(box => box.x + box.width))
    const bottom = Math.max(...boxes.map(box => box.y + box.height))
    const width = Math.max(group.width ?? 0, Math.round(right - left + padding * 2))
    const height = Math.max(group.height ?? 0, Math.round(bottom - top + header + padding))

    const position = { x: Math.round(left - padding), y: Math.round(top - header) }
    const origin = canvasNodePosition(group, nodes)
    const frameWidth = styleLength(group.style?.width) ?? group.measured?.width ?? 0
    const frameHeight = styleLength(group.style?.height) ?? group.measured?.height ?? 0
    const moved = Math.abs(origin.x - position.x) > 0.5 || Math.abs(origin.y - position.y) > 0.5
    const resized = Math.abs(frameWidth - width) > 0.5 || Math.abs(frameHeight - height) > 0.5
    if (!moved && !resized) continue
    const shift = { x: position.x - origin.x, y: position.y - origin.y }
    patches.set(group.id, {
      ...group,
      position: { x: group.position.x + shift.x, y: group.position.y + shift.y },
      style: { ...group.style, width, height },
    })
    for (const box of boxes) {
      const next = { x: box.x - position.x, y: box.y - position.y }
      if (Math.abs(next.x - box.node.position.x) > 0.01 || Math.abs(next.y - box.node.position.y) > 0.01) {
        patches.set(box.node.id, { ...box.node, position: next })
      }
    }
  }
  return patches.size ? nodes.map(node => patches.get(node.id) ?? node) : nodes
}

const minimumNodeSizes: Partial<Record<string, readonly [number, number]>> = {
  chatNode: [360, 360],
  promptNode: [260, 240],
  ai_render: [440, 430],
  one_click_clone: [504, 436],
  color_restore: [320, 360],
  multi_table: [380, 280],
  reverse_prompt: [320, 180],
  video: [300, 300],
  video_timeline: [420, 360],
  product_retouch: [356, 400],
  comfy_flow: [340, 320],
  compare_slider: [320, 240],
  sketch_board: [340, 0],
}

export function canvasNodeMinimumSize(kind: unknown) {
  return typeof kind === 'string' && Object.hasOwn(minimumNodeSizes, kind) ? minimumNodeSizes[kind] : undefined
}

function upgradeCanvasNode(node: Node): Node {
  // Before separate plans, only detail pages could produce structured screens.
  if (node.data.kind === 'batch_gen' && node.data.generationType === '主图' && !node.data.otherPlan
    && Array.isArray(node.data.screens) && node.data.screens.some(screen => screen?.detail)) {
    return { ...node, data: { ...node.data,
      otherPlan: { screens: node.data.screens, studies: node.data.detailStudies ?? [], open: node.data.batchOverviewOpen },
      screens: [], detailStudies: [], batchOverviewOpen: false,
    } }
  }
  if (node.data.kind === 'smart_storyboard') {
    const story = normalizeStoryboardState(node.data.story)
    const active = story.modes[story.mode]
    return { ...node, data: { ...node.data, story, storyImages: getOrderedOutputImages(active),
      outputText: active.items.some(i => i.prompt.trim()) ? formatStoryboardScriptMarkdown(story) : '' } }
  }
  const data = node.data
  if (node.type === 'specialistNode' && data.kind === 'video_timeline' && typeof data.timelineSubtitle !== 'string') {
    const timelineSubtitle = typeof data.subtitle === 'string' && data.subtitle !== VIDEO_TIMELINE_DESCRIPTION ? data.subtitle : ''
    return { ...node, data: { ...data, timelineSubtitle } }
  }
  const kind = typeof data.title === 'string' ? {
    'AI 渲染': 'ai_render', '一键复刻': 'one_click_clone', '产品精修': 'product_retouch',
    '专家协作': 'expert_team', '批量生成': 'batch_gen',
  }[data.title] : undefined
  const oldPaint = node.type === 'paintNode' && typeof node.data.subtitle === 'string' &&
    (kind === 'ai_render' || kind === 'one_click_clone' || kind === 'product_retouch')
  const oldExperts = node.type === 'chatNode' && kind === 'expert_team'
  const oldBatch = node.type === 'storyboardNode' && kind === 'batch_gen'
  if (!oldPaint && !oldExperts && !oldBatch) return node
  return { ...node, type: 'specialistNode', data: {
    ...data, kind,
    ...(oldPaint && { request: data.extraPrompt, count: data.n, imageModel: { providerId: data.providerId, model: data.model },
      slotPaths: { image: data.referencePaths } }),
    ...(oldExperts && { request: data.userPrompt, textModel: { providerId: data.providerId, model: data.model },
      experts: typeof data.systemPrompt === 'string' && data.systemPrompt.trim() && data.systemPrompt !== '设定身份、规则和输出格式'
        ? [{ id: node.id, name: '已保存的专家', instructions: data.systemPrompt }] : [] }),
    ...(oldBatch && Array.isArray(data.screens) && {
      screens: data.screens.map(screen => ({
        ...screen, prompt: [screen.subline, screen.prompt].filter(Boolean).join('\n'),
      })),
    }),
  } }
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

const chatRunFields = ['chatRun', 'chatStartedAt', 'activeRunId', 'thinkingActive', 'reasoningText']
const videoRunFields = ['videoTask', 'videoRun', 'videoStatus', 'videoError', 'resultPath', 'flowVideos']
const paintRunFields = [
  'lastTaskId', 'taskIds', 'activeTaskIds', 'paintSubmissionError', 'expansionSubmissionError', 'resultPath', 'resultReplacements', 'resultDisplayWidth',
  'resultSplitTaskId', 'resultSplitNodeIds', 'resultTaskIndex', 'resultSplitFrom',
  'importedMedia', 'gridSlices', 'gridSlicesFolded', 'gridSliceGap',
]

// 分层按画布、来源 ID 和路径轮询历史。同一份剪贴板每次落到画布上都需要独立的来源 ID。
export function bindCanvasCopy(node: Node, id: string, canvasId: string): Node {
  if (node.type !== 'layerOutputNode') return { ...node, id }
  const data = { ...node.data }
  for (const field of layerRunFields) delete data[field]
  data.layerSource = { ...(data.layerSource as CanvasLayerSource), canvasId, sourceNodeId: id }
  return { ...node, id, data }
}

const layerRunFields = ['layerJobId', 'layerPaths', 'layerUids', 'resultPath', 'resultReplacements']
const specialistRunFields = ['lastTaskId', 'taskIds', 'activeTaskIds', 'renderResultTaskId', 'retouchRunId',
  'retouchRun', 'cloneRun', 'batchLoopTasks', 'comfyRun', 'latestComfyResult']

// 复制可编辑的流程时保留输入和对话正文，生成任务和结果只属于原节点。
export function serializeCanvasCopy(nodes: Node[], edges: Edge[]) {
  const copies = nodes.map(node => {
    const editablePaint = (node.type === 'paintNode' || node.type === 'generatorNode')
      && !node.data.renderResult && !node.data.comfyOutcome && !node.data.retouchRunId
    let fields: string[]
    if (node.data.kind === 'smart_storyboard') {
      return { ...node, data: { ...node.data, story: stripStoryboardTransientForCopy(node.data.story), storyImages: [], taskIds: [] } }
    }
    if (editablePaint) fields = paintRunFields
    else if (node.type === 'chatNode') fields = chatRunFields
    else if (node.type === 'layerOutputNode') fields = layerRunFields
    else if (node.type === 'specialistNode' || node.type === 'storyboardNode') {
      fields = specialistRunFields
      if (node.data.kind === 'video') fields = [...fields, ...videoRunFields]
      if (node.data.kind === 'comfy_flow') fields = [...fields, 'resultPaths']
      if (node.data.kind === 'batch_gen') fields = [...fields, 'resultPath']
    }
    else return node
    const data = { ...node.data }
    for (const field of fields) delete data[field]
    if (data.kind === 'batch_gen' || node.type === 'storyboardNode') {
      const other = data.otherPlan as { screens?: Record<string, unknown>[] } | undefined
      if (Array.isArray(other?.screens)) {
        data.otherPlan = { ...other, screens: other.screens.map(({ taskId: _taskId, ...entry }) => entry) }
      }
      for (const key of ['screens', 'skuItems']) {
        if (Array.isArray(data[key])) data[key] = data[key].map(({ taskId: _taskId, ...entry }) => entry)
      }
    }
    return { ...node, data }
  })
  return serializeCanvasGraph(copies, edges)
}

type AltDragImage = { path: string; position?: XYPosition; width?: number; height?: number }

export function prepareAltDragNodes(nodes: Node[], ids: ReadonlySet<string>, getPaintResult?: (node: Node) => AltDragImage | undefined) {
  const copies = nodes.filter(node => ids.has(node.id)).map(node => {
    let copy = node
    if (getPaintResult && (node.type === 'paintNode' || node.type === 'generatorNode')) {
      const result = getPaintResult(node)
      if (result && canvasFileKind(result.path) === 'image') {
        const { path, ...bounds } = result
        copy = { ...node, ...bounds, type: 'uploadNode', data: { path, label: fileName(path) } }
      }
    } else if (node.type === 'uploadNode' && node.data.path && node.data.retouchTask) {
      const { retouchRunId: _runId, retouchTask: _task, retouchSubmissionError: _err, lastTaskId: _taskId, ...data } = node.data
      copy = { ...node, data }
    }
    if (!copy.parentId || ids.has(copy.parentId)) return copy
    return { ...copy, parentId: undefined, extent: undefined, position: canvasNodePosition(copy, nodes) }
  })
  return readCanvasGraph(serializeCanvasCopy(copies, [])).nodes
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

export function readCanvasGraph(json: string): CanvasGraph {
  const graph = JSON.parse(json) as CanvasGraph | null
  if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) {
    throw new Error('请选择小美画布 Next 导出的画布或工作流 JSON。')
  }
  const ids = new Set<string>()
  for (const node of graph.nodes) {
    if (!node || typeof node.id !== 'string' || !node.id || ids.has(node.id) ||
      !node.position || !Number.isFinite(node.position.x) || !Number.isFinite(node.position.y) ||
      !node.data || typeof node.data !== 'object' || Array.isArray(node.data)) {
      throw new Error('工作流中存在无效或重复的节点。')
    }
    ids.add(node.id)
  }
  const nodes = graph.nodes.map(upgradeCanvasNode).map(node => {
    if (node.data.kind !== 'batch_gen') return node
    const { batchLoop, ...data } = node.data
    const loop = batchLoop as { active?: boolean } | undefined
    const legacyTitle = !data.title || ['批量生成', '批量生图'].includes(String(data.title))
    if (loop?.active) {
      const { active: _active, ...settings } = loop
      return { ...node, data: { ...data, kind: 'batch_loop', batchLoop: settings,
        title: legacyTitle ? '批量执行' : data.title, subtitle: '循环执行绘画节点，生成多张图片' } }
    }
    return legacyTitle ? { ...node, data: { ...node.data, title: '一键详情',
      subtitle: '规划并生成商品详情页、主图和 SKU 图' } } : node
  })
  const edgeIds = new Set<string>()
  const timelines = new Set(nodes.filter(node => node.data.kind === 'video_timeline').map(node => node.id))
  const videoNodes = new Set(nodes.filter(node => node.data.kind === 'video').map(node => node.id))
  const tables = new Set(nodes.filter(node => node.data.kind === 'multi_table').map(node => node.id))
  const paintNodes = new Set(nodes.filter(node =>
    (node.type === 'paintNode' || node.type === 'generatorNode') && !node.data.comfyOutcome).map(node => node.id))
  const promptNodes = new Set(nodes.filter(node => node.type === 'promptNode').map(node => node.id))
  const chatLikeNodes = new Set(nodes.filter(node => node.type === 'chatNode' || node.data.kind === 'expert_team').map(node => node.id))
  const mixedOutputNodes = new Set(nodes.filter(node =>
    node.type === 'chatNode' || node.data.kind === 'expert_team'
    || node.data.kind === 'camera_control' || node.data.kind === 'product_guard').map(node => node.id))
  const fusionNodes = new Set(nodes.filter(node => node.data.kind === 'local_fusion').map(node => node.id))
  const batchLoopNodes = new Set(nodes.filter(node =>
    node.data.kind === 'batch_loop').map(node => node.id))
  for (const edge of graph.edges) {
    if (!edge || typeof edge.id !== 'string' || !edge.id || edgeIds.has(edge.id) ||
      !ids.has(edge.source) || !ids.has(edge.target)) {
      throw new Error('工作流中存在无效或重复的连线。')
    }
    edgeIds.add(edge.id)
  }
  const edges = graph.edges.map(edge => {
    let next = edge
    if (mixedOutputNodes.has(next.source) && (!next.sourceHandle || next.sourceHandle === 'prompt' || next.sourceHandle === 'image')) {
      next = { ...next, sourceHandle: 'mixed' }
    }
    if (timelines.has(next.target) && ['image', 'video', 'audio'].includes(next.targetHandle ?? '')) {
      next = { ...next, targetHandle: 'media' }
    } else if (videoNodes.has(next.target) && ['prompt', 'image', 'video', 'audio'].includes(next.targetHandle ?? '')) {
      next = { ...next, targetHandle: 'video-input' }
    } else if (tables.has(next.target) && (next.targetHandle === 'prompt' || next.targetHandle === 'file')) {
      next = { ...next, targetHandle: 'table' }
    } else if (paintNodes.has(next.target) && (!next.targetHandle || next.targetHandle === 'prompt' || next.targetHandle === 'image')) {
      next = { ...next, targetHandle: 'paint-input' }
    } else if (promptNodes.has(next.target) && (!next.targetHandle || next.targetHandle === 'prompt' || next.targetHandle === 'image')) {
      next = { ...next, targetHandle: 'prompt-input' }
    } else if (chatLikeNodes.has(next.target) && (!next.targetHandle || ['prompt', 'image', 'file'].includes(next.targetHandle))) {
      next = { ...next, targetHandle: 'chat-input' }
    } else if (fusionNodes.has(next.target) && (!next.targetHandle || next.targetHandle === 'image' || next.targetHandle === 'image:patch' || next.targetHandle === 'prompt')) {
      next = { ...next, targetHandle: 'fusion-input' }
    } else if (batchLoopNodes.has(next.target) && (!next.targetHandle || ['image', 'image:reference', 'prompt'].includes(next.targetHandle))) {
      next = { ...next, targetHandle: 'paint-input' }
    }
    return next
  })
  // Older loop outputs only stored the final task on the paint node.
  if (batchLoopNodes.size) {
    const byId = new Map(nodes.map(node => [node.id, node]))
    for (const edge of edges) {
      if (!batchLoopNodes.has(edge.source) || edge.sourceHandle !== 'image' || !paintNodes.has(edge.target)) continue
      const runs = byId.get(edge.source)?.data.batchLoopTasks
      const paint = byId.get(edge.target)?.data
      if (!paint || paint.activeTaskIds || paint.renderResult || !Array.isArray(runs) || runs.length < 2) continue
      const ids = runs.map(run => run?.taskId)
      if (ids.every(id => typeof id === 'string') && ids.at(-1) === paint.lastTaskId) paint.activeTaskIds = ids
    }
  }
  return { ...graph, edges: normalizeGroupedImageEdges(nodes, edges), nodes }
}

export function serializeCanvasGraph(nodes: Node[], edges: Edge[]) {
  return JSON.stringify({
    nodes: nodes.map(({ selected: _selected, dragging: _dragging, resizing: _resizing, measured: _measured, ...node }) => {
      const { running: _running, linkedImagePaths: _linked, connected: _connected, upstreamText: _text, fusionCropLinks: _fusionCrops,
        canvasImages: _images, groupImages: _groupImages, memberCount: _memberCount, composerInsets: _composerInsets,
        upstreamWaitingLabel: _waiting, pendingUpstreamNames: _pendingUpstream, batchLoopSource: _batchLoopSource,
        loopPositionImages: _loopPositionImages, loopRunning: _loopRunning, hasLoopTarget: _hasLoopTarget, ...data } = node.data
      return { ...node, data }
    }),
    edges: edges.map(({ selected: _selected, data: _data, ...edge }) => edge),
  })
}

export function graphNodeCount(json: string) {
  try {
    return readCanvasGraph(json).nodes.length
  } catch {
    return 0
  }
}

export function formatCanvasDate(timestamp: number) {
  const date = new Date(timestamp * 1000)
  return date.toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

export function downloadGraph(title: string, json: string) {
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${title.replace(/[<>:"/\\|?*]/g, '_')}.json`
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
