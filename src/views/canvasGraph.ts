import type { Connection, Edge, Node, XYPosition } from '@xyflow/react'
import { canvasFileKind, canvasPortMatches, canvasUploadItems } from './canvasNodePorts'
import { VIDEO_TIMELINE_DESCRIPTION } from './canvasNodeData'

export interface CanvasGraph {
  nodes: Node[]
  edges: Edge[]
}

export const GROUP_IMAGE_SIZE = { width: 180, height: 180 }

const GROUP_PADDING = 14
const GROUP_IMAGE_PADDING = 12
const GROUP_HEADER_HEIGHT = 38
const GROUP_IMAGE_HEADER_HEIGHT = 36

export function isCanvasImageNode(node: Node) {
  if (node.type === 'paintNode') {
    const slices = node.data.gridSlices as string[] | undefined
    if (slices && slices.length > 1) return false
    const resultPath = typeof node.data.resultPath === 'string' ? node.data.resultPath : undefined
    return Boolean(resultPath && canvasFileKind(resultPath) === 'image')
  }
  if ((node.type !== 'uploadNode' && node.type !== 'assetNode') || node.data.importedMedia) return false
  const items = canvasUploadItems(node.data)
  return items.length === 1 && canvasFileKind(items[0].path) === 'image'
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

export function canvasNodeFrameSize(node: Node) {
  const image = isCanvasImageNode(node)
  return {
    width: positiveLength(node.measured?.width) ?? positiveLength(node.width) ?? positiveLength(node.style?.width) ??
      (image ? GROUP_IMAGE_SIZE.width : 260),
    height: positiveLength(node.measured?.height) ?? positiveLength(node.height) ?? positiveLength(node.style?.height) ??
      (image ? GROUP_IMAGE_SIZE.height : 220),
  }
}

export function canvasGroupChrome(members: Node[]) {
  const imageGroup = members.length > 0 && members.every(isCanvasImageNode)
  const padding = imageGroup ? GROUP_IMAGE_PADDING : GROUP_PADDING
  return { imageGroup, padding, header: imageGroup ? GROUP_IMAGE_HEADER_HEIGHT : GROUP_HEADER_HEIGHT }
}

export function canvasGroupColumns(count: number, imageGroup: boolean) {
  if (count <= 1) return 1
  if (imageGroup) return count <= 3 ? count : Math.min(3, Math.ceil(Math.sqrt(count)))
  return Math.min(3, count)
}

export function canvasGroupGrid(members: Node[]) {
  const { imageGroup, padding, header } = canvasGroupChrome(members)
  const columns = canvasGroupColumns(members.length, imageGroup)
  const gap = imageGroup ? 8 : 16
  const sizes = members.map(node => imageGroup
    ? { width: GROUP_IMAGE_SIZE.width, height: GROUP_IMAGE_SIZE.height }
    : canvasNodeFrameSize(node))
  const cellWidth = Math.max(...sizes.map(size => size.width))
  const positions = new Map<string, XYPosition>()
  let y = header
  for (let start = 0; start < members.length; start += columns) {
    const row = members.slice(start, start + columns)
    row.forEach((node, column) => positions.set(node.id, { x: padding + column * (cellWidth + gap), y }))
    y += Math.max(...sizes.slice(start, start + columns).map(size => size.height)) + gap
  }
  return { positions, size: { width: columns * cellWidth + (columns - 1) * gap + 2 * padding, height: y - gap + padding } }
}

export function createCanvasGroup(members: Node[], collapsed = false): Node[] {
  const { imageGroup, padding, header } = canvasGroupChrome(members)
  const ordered = [...members].sort((a, b) => {
    const rowDiff = Math.round(a.position.y / 120) - Math.round(b.position.y / 120)
    return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
  })
  const left = Math.min(...ordered.map(node => node.position.x))
  const top = Math.min(...ordered.map(node => node.position.y))
  const grid = imageGroup ? canvasGroupGrid(ordered) : undefined
  const position = { x: Math.round(left - padding), y: Math.round(top - header) }
  const size = grid?.size ?? {
    width: Math.max(...ordered.map(node => node.position.x + canvasNodeFrameSize(node).width)) - position.x + padding,
    height: Math.max(...ordered.map(node => node.position.y + canvasNodeFrameSize(node).height)) - position.y + padding,
  }
  const id = crypto.randomUUID()
  return [
    { id, type: 'group', data: collapsed ? { collapsed: true } : {}, position, style: size, selected: true },
    ...ordered.map(node => ({ ...node, parentId: id, selected: false, position: grid?.positions.get(node.id) ?? {
      x: node.position.x - position.x, y: node.position.y - position.y,
    } })),
  ]
}

export function ungroupCanvasMembers(
  group: Node,
  members: Node[],
  allNodes: Node[],
  getExpandedSize: (node: Node) => { width: number; height: number },
): Map<string, XYPosition> {
  const positions = new Map<string, XYPosition>()
  if (!members.length) return positions
  const imageGroup = members.every(isCanvasImageNode)
  if (!imageGroup) {
    for (const member of members) positions.set(member.id, canvasNodePosition(member, allNodes))
    return positions
  }
  const ordered = [...members].sort((a, b) => {
    const rowDiff = Math.round(a.position.y / 90) - Math.round(b.position.y / 90)
    return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
  })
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

export function fitCanvasGroups(nodes: Node[]) {
  const groups = nodes.filter(node => node.type === 'group' && !node.data.collapsed)
  if (!groups.length) return nodes
  const patches = new Map<string, Node>()
  for (const group of groups) {
    const members = nodes.filter(node => node.parentId === group.id)
    if (!members.length) continue
    const { padding, header } = canvasGroupChrome(members)
    const boxes = members.map(node => {
      const origin = canvasNodePosition(node, nodes)
      return { node, x: origin.x, y: origin.y, ...canvasNodeFrameSize(node) }
    })
    const left = Math.min(...boxes.map(box => box.x))
    const top = Math.min(...boxes.map(box => box.y))
    const right = Math.max(...boxes.map(box => box.x + box.width))
    const bottom = Math.max(...boxes.map(box => box.y + box.height))
    const position = { x: Math.round(left - padding), y: Math.round(top - header) }
    const width = Math.round(right - left + padding * 2)
    const height = Math.round(bottom - top + header + padding)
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
  const nodes = graph.nodes.map(upgradeCanvasNode)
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
    node.data.kind === 'batch_gen' && Boolean((node.data.batchLoop as { active?: boolean } | undefined)?.active)).map(node => node.id))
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
  return { ...graph, edges, nodes }
}

export function serializeCanvasGraph(nodes: Node[], edges: Edge[]) {
  return JSON.stringify({
    nodes: nodes.map(({ selected: _selected, dragging: _dragging, resizing: _resizing, measured: _measured, ...node }) => {
      const { running: _running, linkedImagePaths: _linked, connected: _connected, upstreamText: _text, fusionCropLinks: _fusionCrops,
        canvasImages: _images, groupImages: _groupImages, memberCount: _memberCount, composerInsets: _composerInsets, ...data } = node.data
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
