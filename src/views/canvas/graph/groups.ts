import type { Node, XYPosition } from '@xyflow/react'
import {
  canvasGroupChrome, canvasGroupGrid, canvasNodeFrameSize, prepareMemberForImageGroup, isCanvasImageNode,
  orderedGroupImages, groupArrangement, canvasGroupColumns, imageGroupGrid, canvasGroupImageSize, hasMemberSize, styleLength,
  type CanvasImagePathMap,
} from './groupLayout.ts'
import { canvasNodePosition } from './geometry.ts'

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
  const columns = canvasGroupColumns(ordered.length, true, groupArrangement(group))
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
      const { positions, size } = imageGroupGrid(orderedGroupImages(members), canvasGroupImageSize(group).width, groupArrangement(group))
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
