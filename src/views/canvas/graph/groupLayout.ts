import type { Node, XYPosition } from '@xyflow/react'
import { canvasFileKind, canvasUploadItems } from './canvasNodePorts'

export const GROUP_IMAGE_SIZE = { width: 180, height: 180 }

const GROUP_PADDING = 14
const GROUP_IMAGE_PADDING = 12
const GROUP_IMAGE_GAP = 8
const GROUP_HEADER_HEIGHT = 38
const GROUP_IMAGE_HEADER_HEIGHT = 36

export type CanvasImagePathMap = ReadonlyMap<string, string[]>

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

export function styleLength(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

export function positiveLength(value: unknown) {
  const length = styleLength(value)
  return length !== undefined && length > 0 ? length : undefined
}

interface PreGroupSizeSnapshot {
  width?: number
  height?: number
  cardSized?: boolean
}

export function stripStyleDimensions(style: Node['style']): Node['style'] {
  if (!style) return undefined
  const { width: _w, height: _h, ...rest } = style
  return Object.keys(rest).length ? rest : undefined
}

export function hasMemberSize(node: Node) {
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

export type CanvasArrangement = 'grid' | 'horizontal' | 'vertical'

export function groupArrangement(group?: Node): CanvasArrangement {
  const mode = group?.data.arrangement
  return mode === 'horizontal' || mode === 'vertical' ? mode : 'grid'
}

export function canvasGroupColumns(count: number, imageGroup: boolean, mode: CanvasArrangement = 'grid') {
  if (mode === 'vertical') return 1
  if (mode === 'horizontal') return Math.max(1, count)
  if (count <= 1) return 1
  if (imageGroup) return count <= 3 ? count : Math.min(3, Math.ceil(Math.sqrt(count)))
  return Math.min(3, count)
}

export function orderedGroupImages(members: Node[]) {
  return [...members].sort((a, b) => {
    const rowDiff = Math.round(a.position.y / 90) - Math.round(b.position.y / 90)
    return rowDiff || a.position.x - b.position.x
  })
}

export function reorderGroupImage(nodes: Node[], group: Node, memberId: string, point: XYPosition, paths: CanvasImagePathMap) {
  const members = nodes.filter(item => item.parentId === group.id)
  const moving = members.find(item => item.id === memberId)
  if (!moving || members.length < 2 || !canvasGroupChrome(members, paths).imageGroup) return nodes

  // 拖动中的节点坐标已改变，只用其余成员还原原有顺序。
  const ordered = orderedGroupImages(members.filter(item => item !== moving))
  const mode = groupArrangement(group)
  const edge = canvasGroupImageSize(group).width
  const pitch = edge + GROUP_IMAGE_GAP
  const columns = canvasGroupColumns(members.length, true, mode)
  const column = Math.floor((point.x - GROUP_IMAGE_PADDING + GROUP_IMAGE_GAP / 2) / pitch)
  const row = Math.floor((point.y - GROUP_IMAGE_HEADER_HEIGHT + GROUP_IMAGE_GAP / 2) / pitch)
  const index = Math.max(0, row) * columns + Math.max(0, Math.min(columns - 1, column))
  ordered.splice(index, 0, moving)
  const { positions } = imageGroupGrid(ordered, edge, mode)
  let cursor = 0
  return nodes.map(item => {
    if (item.parentId !== group.id) return item
    const member = ordered[cursor++]
    return { ...member, dragging: false, position: positions.get(member.id)! }
  })
}

export function imageGroupGrid(members: Node[], edge: number, mode: CanvasArrangement = 'grid') {
  const columns = canvasGroupColumns(members.length, true, mode)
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

export function canvasGroupGrid(members: Node[], imagePathsByNode?: CanvasImagePathMap, group?: Node, mode = groupArrangement(group)) {
  const { imageGroup, padding, header } = canvasGroupChrome(members, imagePathsByNode)
  if (imageGroup) return { ...imageGroupGrid(members, canvasGroupImageSize(group).width, mode), imageGroup }
  const columns = canvasGroupColumns(members.length, false, mode)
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
  const mode = groupArrangement(group)
  const columns = canvasGroupColumns(members.length, true, mode)
  const rows = Math.ceil(members.length / columns)
  return (dx: number, dy: number) => {
    const deltaX = dx / columns
    const deltaY = dy / rows
    const delta = Math.abs(deltaX) >= Math.abs(deltaY) ? deltaX : deltaY
    const nextEdge = clampGroupImageEdge(edge + delta)
    return { ...imageGroupGrid(ordered, nextEdge, mode), imageEdge: nextEdge }
  }
}
