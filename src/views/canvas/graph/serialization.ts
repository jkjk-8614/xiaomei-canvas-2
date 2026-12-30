import { isAdjustment } from '../images/imageAdjustments'
import { expandInlineCharacterResults, repairDisplacedCharacterResults } from './characterResults.ts'
import { canvasPorts } from './canvasNodePorts.ts'
import { normalizeStoryboardState, formatStoryboardScriptMarkdown, getOrderedOutputImages } from '../video/canvasStoryboardModel.ts'
import type { Edge, Node } from '@xyflow/react'
import { VIDEO_TIMELINE_DESCRIPTION } from './canvasNodeData'
import type { CanvasGraph } from './graphTypes.ts'
import { normalizeGroupedImageEdges } from './groupEdges.ts'

function upgradeCanvasNode(node: Node): Node {
  if (node.data.kind === 'batch_gen' && node.data.generationType === '主图') {
    const { screens, otherPlan } = node.data
    const previous = otherPlan as { screens?: unknown[]; studies?: unknown[]; open?: boolean } | undefined
    if (!previous && Array.isArray(screens) && screens.some(screen => screen?.detail)) {
      return { ...node, data: { ...node.data, generationType: '详情页' } }
    }
    if ((!Array.isArray(screens) || !screens.length) && previous?.screens?.length) {
      return { ...node, data: { ...node.data, generationType: '详情页', otherPlan: undefined,
        screens: previous.screens, detailStudies: previous.studies, batchOverviewOpen: previous.open } }
    }
  }
  if (node.data.kind === 'shot_manager') {
    const story = normalizeStoryboardState({ mode: 'film', executionMode: 'fast', imageModel: node.data.imageModel,
      ratio: node.data.shotRatio || '16:9', resolution: node.data.shotResolution })
    return { ...node, data: { ...node.data, story, kind: 'smart_storyboard', icon: '▦',
      title: node.data.title && node.data.title !== '分镜出图管理' ? node.data.title : '智能分镜工坊' } }
  }
  if (node.data.kind === 'smart_storyboard') {
    const story = normalizeStoryboardState(node.data.story)
    const title = node.data.title === '智能分镜' ? '智能分镜工坊' : node.data.title
    const active = story.modes[story.mode]
    return { ...node, data: { ...node.data, title, story, storyImages: getOrderedOutputImages(active),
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
    return legacyTitle || data.title === '一键详情' ? { ...node, data: { ...node.data, title: '一键套图',
      subtitle: '规划并生成商品详情页、主图和 SKU 图' } } : node
  })
  const edgeIds = new Set<string>()
  const timelines = new Set(nodes.filter(node => node.data.kind === 'video_timeline').map(node => node.id))
  const videoNodes = new Set(nodes.filter(node => node.data.kind === 'video').map(node => node.id))
  const tables = new Set(nodes.filter(node => node.data.kind === 'multi_table').map(node => node.id))
  const paintNodes = new Set(nodes.filter(node =>
    (node.type === 'paintNode' || node.type === 'generatorNode') && !node.data.comfyOutcome).map(node => node.id))
  const promptNodes = new Set(nodes.filter(node => node.type === 'promptNode').map(node => node.id))
  const creativeImageNodes = new Set(nodes.filter(node => node.data.creativeKind && canvasPorts(node).inputs.includes('image')).map(node => node.id))
  const chatLikeNodes = new Set(nodes.filter(node => node.type === 'chatNode' || node.data.kind === 'expert_team').map(node => node.id))
  const mixedOutputNodes = new Set(nodes.filter(node =>
    node.type === 'chatNode' || node.data.kind === 'expert_team'
    || (isAdjustment(node.data.kind) && node.data.kind !== 'portrait_retouch')
    || node.data.kind === 'camera_control' || node.data.kind === 'product_guard'
    || node.data.kind === 'smart_storyboard').map(node => node.id))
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
    if (mixedOutputNodes.has(next.source) && (!next.sourceHandle || next.sourceHandle === 'prompt' || next.sourceHandle === 'image' || next.sourceHandle === 'video')) {
      next = { ...next, sourceHandle: 'mixed' }
    }
    if (timelines.has(next.target) && ['image', 'video'].includes(next.targetHandle ?? '')) {
      next = { ...next, targetHandle: 'media' }
    } else if (videoNodes.has(next.target) && ['prompt', 'image'].includes(next.targetHandle ?? '')) {
      next = { ...next, targetHandle: 'video-input' }
    } else if (tables.has(next.target) && (next.targetHandle === 'prompt' || next.targetHandle === 'file')) {
      next = { ...next, targetHandle: 'table' }
    } else if (paintNodes.has(next.target) && (!next.targetHandle || next.targetHandle === 'prompt' || next.targetHandle === 'image')) {
      next = { ...next, targetHandle: 'paint-input' }
    } else if (promptNodes.has(next.target) && (!next.targetHandle || next.targetHandle === 'prompt' || next.targetHandle === 'image')) {
      next = { ...next, targetHandle: 'prompt-input' }
    } else if (chatLikeNodes.has(next.target) && !(next.targetHandle === 'image' && creativeImageNodes.has(next.target))
      && (!next.targetHandle || ['prompt', 'image', 'file'].includes(next.targetHandle))) {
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
  repairDisplacedCharacterResults(nodes, edges)
  expandInlineCharacterResults(nodes, edges)
  return { ...graph, edges: normalizeGroupedImageEdges(nodes, edges), nodes }
}

export function serializeCanvasGraph(nodes: Node[], edges: Edge[]) {
  return JSON.stringify({
    nodes: nodes.map(({ selected: _selected, dragging: _dragging, resizing: _resizing, measured: _measured, ...node }) => {
      const { running: _running, linkedImagePaths: _linked, connected: _connected, upstreamText: _text, fusionCropLinks: _fusionCrops,
        canvasImages: _images, groupImages: _groupImages, memberCount: _memberCount, composerInsets: _composerInsets,
        upstreamWaitingLabel: _waiting, pendingUpstreamNames: _pendingUpstream, batchLoopSource: _batchLoopSource,
        loopPositionImages: _loopPositionImages, loopRunning: _loopRunning, hasLoopTarget: _hasLoopTarget,
        breakdownStartedAt: _breakdownStartedAt, activeRunId: _activeRunId, thinkingActive: _thinkingActive, ...data } = node.data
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
