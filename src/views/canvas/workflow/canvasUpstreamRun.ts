import { characterInput } from '../graph/characterViews.ts'
import { isSegmentPlanner, matchesVideoSignature, mediaInputSignature } from '../video/mediaInputs.ts'
import { dubInput, type DubSettings } from '../video/dub.ts'
import { expertInputSignature } from '../graph/expertExecution.ts'
import type { Provider } from '../../../types'
import type { ModelConfig } from '../graph/CanvasNodeTools'
import { pickDefaultBreakdownSelection } from '../video/breakdownSelection.ts'
import type { Edge, Node } from '@xyflow/react'
import type { Task } from '../../../types'
import { resolveOrderedReferenceImages } from '../paint/canvasReferenceImages'
import { chatReplyText } from '../chat/canvasChatUtils'
import { batchPaintPending } from '../batch/batchLoopPlan'
import { canvasFileKind } from '../graph/canvasNodePorts.ts'
import { missingVideoInput, videoBreakdownInputSignature } from '../video/videoBreakdownModel.ts'

export function isResultLinkEdge(source: Node, target: Node | undefined): boolean {
  if (!target) return false
  if (target.data.workshopManaged && (target.data.workshopOwner === source.id ||
    (source.type === 'paintNode' && source.data.workshopImage && source.data.workshopOwner === target.data.workshopOwner &&
      source.data.workshopRow === target.data.workshopRow))) return true
  if (target.data.characterResult && source.data.kind === 'character_views') return true
  if (target.data.cloneBatch && source.data.kind === 'one_click_clone') return true
  if (target.data.retouchRunId && source.data.kind === 'product_retouch') return true
  if (target.data.renderResult && (
    source.data.kind === 'ai_render'
    || source.data.kind === 'local_fusion'
    || (target.data.comfyOutcome && source.data.kind === 'comfy_flow')
  )) {
    return true
  }
  return false
}

/** 按后序 DFS 拓扑顺序返回 targetId 的全部上游祖先节点（最上游在前，自动防环） */
export function collectTopologicalUpstream(targetId: string, nodes: Node[], edges: Edge[], characterSlots?: Map<string, 0 | 1 | 'both'>): Node[] {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const incomingByTarget = new Map<string, Edge[]>()
  for (const edge of edges) {
    if (edge.sourceHandle === 'archive' || edge.targetHandle === 'archive') continue
    const list = incomingByTarget.get(edge.target)
    if (list) list.push(edge)
    else incomingByTarget.set(edge.target, [edge])
  }

  const visited = new Set<string>([targetId])
  const visiting = new Set<string>([targetId])
  const ordered: Node[] = []

  function visit(nodeId: string) {
    const target = byId.get(nodeId)
    for (const edge of incomingByTarget.get(nodeId) ?? []) {
      if (nodeId !== targetId && isSegmentPlanner(target?.data.kind) && edge.targetHandle !== 'video:result') continue
      if (nodeId === targetId && edge.targetHandle === 'video:result') continue
      const src = byId.get(edge.source)
      if (!src || isResultLinkEdge(src, target)) continue
      if (visiting.has(src.id)) continue
      if (src.data.kind === 'character_views' && characterSlots) {
        const slot = edge.sourceHandle === 'image:views' ? 1 : 0
        const previous = characterSlots.get(src.id)
        characterSlots.set(src.id, previous === undefined || previous === slot ? slot : 'both')
      }
      if (visited.has(src.id)) continue
      visiting.add(src.id)
      visit(src.id)
      visiting.delete(src.id)
      visited.add(src.id)
      ordered.push(src)
    }
  }

  visit(targetId)
  return ordered
}

export function nodeDisplayName(node: Node): string {
  if (node.type === 'chatNode') return String(node.data.title || '智能对话')
  if (node.type === 'promptNode') return '提示词'
  if (node.type === 'paintNode' || node.type === 'generatorNode') return String(node.data.title || '绘画')
  if (node.type === 'specialistNode') {
    const kind = String(node.data.kind ?? '')
    if (kind === 'reverse_prompt') return String(node.data.title || '反推提示词')
    if (kind === 'video_breakdown') return String(node.data.title || '逐帧拉片')
    if (kind === 'expert_team') return String(node.data.title || '专家协作')
    if (node.data.title) return String(node.data.title)
  }
  return '上游节点'
}

export function chatNodeInputSignature(
  data: Record<string, unknown>,
  promptParts: string[],
  imagePaths: string[],
  files: string[],
): string {
  const refs = Array.isArray(data.referencePaths) ? data.referencePaths.map(String) : []
  const order = Array.isArray(data.imageOrder) ? data.imageOrder.map(String) : undefined
  const excluded = Array.isArray(data.excludedLinkedPaths) ? data.excludedLinkedPaths.map(String) : undefined
  const turns = Array.isArray(data.turns) ? data.turns.length : 0
  return JSON.stringify({
    creativeKind: data.creativeKind, creative: data.creative,
    systemPrompt: String(data.systemPrompt ?? '').trim(),
    skillId: String(data.skillId ?? ''),
    userPrompt: String(data.userPrompt ?? '').trim(),
    providerId: String(data.providerId ?? ''),
    model: String(data.model ?? ''),
    multiTurn: Boolean(data.multiTurn),
    turns: data.multiTurn ? turns : 0,
    maxContextTurns: typeof data.maxContextTurns === 'number' ? data.maxContextTurns : null,
    temperature: typeof data.temperature === 'number' ? data.temperature : null,
    maxTokens: typeof data.maxTokens === 'number' ? data.maxTokens : null,
    promptParts,
    imagePaths: resolveOrderedReferenceImages(imagePaths, refs, order, excluded),
    files,
  })
}

function matchesChatRun(data: Record<string, unknown>, saved: string, current: string) {
  if (saved === current) return true
  // Older graphs saved the inputs before appending the completed turn and clearing the prompt.
  try {
    const previous = JSON.parse(saved)
    if (typeof previous !== 'object' || previous === null || 'maxContextTurns' in previous) return false
    const { maxContextTurns: _context, ...expected } = JSON.parse(current)
    if (previous.multiTurn && expected.multiTurn) {
      const lastTurn = Array.isArray(data.turns) ? data.turns.at(-1) : undefined
      if (lastTurn?.reply !== data.outputText || Math.min(previous.turns + 1, 30) !== expected.turns) return false
      expected.turns = previous.turns
      if (!expected.userPrompt && lastTurn?.userPrompt === previous.userPrompt) expected.userPrompt = previous.userPrompt
    }
    return saved === JSON.stringify(expected)
  } catch {
    return false
  }
}

export function promptLlmInputSignature(
  data: Record<string, unknown>,
  promptParts: string[],
  references: string[],
): string {
  const textModel = (data.textModel as { providerId?: string; model?: string } | undefined) ?? {}
  return JSON.stringify({
    request: String(data.request ?? '').trim(),
    systemPrompt: String(data.systemPrompt ?? '').trim(),
    providerId: String(textModel.providerId ?? ''),
    model: String(textModel.model ?? ''),
    promptParts,
    references,
  })
}

export function reversePromptInputSignature(
  data: Record<string, unknown>,
  sources: string[],
): string {
  const textModel = (data.textModel as { providerId?: string; model?: string } | undefined) ?? {}
  return JSON.stringify({
    sources,
    instruction: String(data.reverseInstruction ?? '').trim(),
    providerId: String(textModel.providerId ?? ''),
    model: String(textModel.model ?? ''),
  })
}

export interface UpstreamNeedCheckContext {
  connected?: Record<string, string[]>
  promptParts: string[]
  imagePaths: string[]
  connectedFiles: string[]
  providers?: Provider[]
  pathsByNode: ReadonlyMap<string, string[]>
  taskById: ReadonlyMap<string, Task>
  characterSlot?: 0 | 1 | 'both'
  paintNeedsRefresh?: (node: Node, task: Task, prompts: string[], images: string[]) => boolean
}

export function nodeHasExecutableInput(node: Node, ctx: UpstreamNeedCheckContext): boolean {
  if (node.type === 'chatNode') {
    const refs = Array.isArray(node.data.referencePaths) ? node.data.referencePaths : []
    const hasPrompt = Boolean(String(node.data.userPrompt ?? '').trim() || ctx.promptParts.length)
    return Boolean(node.data.creativeKind) || hasPrompt || ctx.imagePaths.length > 0 || refs.length > 0 || ctx.connectedFiles.length > 0
  }
  if (node.type === 'promptNode') {
    const req = String(node.data.request ?? '').trim()
    return Boolean(req)
  }
  if (node.type === 'specialistNode' && node.data.kind === 'reverse_prompt') {
    const slotImages = ((node.data.slotPaths as Record<string, string[]> | undefined)?.image ?? []).filter(Boolean)
    return ctx.imagePaths.length > 0 || slotImages.length > 0
  }
  if (node.type === 'specialistNode' && node.data.kind === 'video_dub') return true
  if (node.type === 'specialistNode' && node.data.kind === 'video_breakdown') {
    const linkedVideos = ctx.connectedFiles.filter((path) => canvasFileKind(path) === 'video')
    const slotVideos = ((node.data.slotPaths as Record<string, string[]> | undefined)?.video ?? []).filter(Boolean)
    return linkedVideos.length > 0 || slotVideos.length > 0
  }
  if (node.type === 'specialistNode' && node.data.kind === 'expert_team') {
    const experts = Array.isArray(node.data.experts) ? node.data.experts : []
    return experts.length > 0
  }
  if ((node.type === 'paintNode' || node.type === 'generatorNode') && !node.data.comfyOutcome && !node.data.renderResult) {
    if (Array.isArray(node.data.activeTaskIds) && node.data.activeTaskIds.length) {
      return Boolean(node.data.running) || batchPaintPending(node.data.activeTaskIds, ctx.taskById)
    }
    const refs = Array.isArray(node.data.referencePaths) ? node.data.referencePaths : []
    const hasPrompt = Boolean(String(node.data.extraPrompt ?? '').trim() || ctx.promptParts.length)
    return hasPrompt || ctx.imagePaths.length > 0 || refs.length > 0
  }
  return false
}

/** 判断某个上游节点是否需要先运行（或正在运行需要等待） */
export function shouldRunUpstreamNode(node: Node, ctx: UpstreamNeedCheckContext): boolean {
  if (node.data.kind === 'character_views') {
    const paths = ctx.pathsByNode.get(node.id)
    const input = characterInput(node.data, ctx.promptParts, ctx.imagePaths)
    if (node.data.characterSignature === input.alternateSignature) return ctx.characterSlot !== 0 || !paths?.[0]
    if (node.data.characterSignature !== input.signature) return true
    if (paths?.filter(Boolean).length === 1 && typeof ctx.characterSlot === 'number') return !paths[ctx.characterSlot]
    return Boolean(node.data.running) || !paths?.[0] || !paths[1]
  }
  if (node.type === 'specialistNode' && (node.data.kind === 'video' || node.data.kind === 'video_timeline')) {
    const timeline = node.data.kind === 'video_timeline'
    if (!timeline && (node.data.videoTask || node.data.videoStatus) && node.data.videoStatus !== 'SUCCEEDED') return true
    if (!node.data.resultPath) return true
    if (!node.data.mediaSignature) return false
    const text = timeline ? '' : ctx.promptParts.join('\n')
    const connected = ctx.connected ?? {}
    if (timeline) return node.data.mediaSignature !== mediaInputSignature(node.data, text, connected)
    return !matchesVideoSignature(String(node.data.mediaSignature), node.data, text, connected, ctx.providers)
  }
  if (node.type === 'specialistNode' && node.data.kind === 'video_dub') {
    if (!node.data.resultPath || node.data.running) return true
    try {
      const input = dubInput(node.data.dub as DubSettings, ctx.connectedFiles.filter(p => canvasFileKind(p) === 'video'),
        ctx.connectedFiles.filter(p => canvasFileKind(p) === 'audio'), ctx.promptParts)
      return node.data.dubSignature !== JSON.stringify(input)
    } catch { return true }
  }
  if (node.type === 'uploadNode' && node.data.batchLoopOutput && Array.isArray(node.data.activeTaskIds)) {
    return Boolean(node.data.running) || batchPaintPending(node.data.activeTaskIds, ctx.taskById)
  }
  if (node.type === 'chatNode') {
    const output = chatReplyText(String(node.data.outputText ?? '')).trim()
    const status = (node.data.chatRun as { status?: string } | undefined)?.status
    if (node.data.creativeKind && status !== 'succeeded') return true
    if (!output || status === 'cancelled' || status === 'failed') return nodeHasExecutableInput(node, ctx)
    const savedSig = typeof node.data.chatRunSignature === 'string' ? node.data.chatRunSignature : undefined
    if (savedSig) {
      const currentSig = chatNodeInputSignature(node.data, ctx.promptParts, ctx.imagePaths, ctx.connectedFiles)
      if (!matchesChatRun(node.data, savedSig, currentSig)) return nodeHasExecutableInput(node, ctx)
    }
    return false
  }
  if (node.type === 'promptNode') {
    const req = String(node.data.request ?? '').trim()
    if (!req) return false
    const text = String(node.data.text ?? '').trim()
    if (!text) return true
    const savedSig = typeof node.data.promptRunSignature === 'string' ? node.data.promptRunSignature : undefined
    if (savedSig) {
      const refs = [...new Set([...ctx.imagePaths, ...((node.data.referencePaths as string[] | undefined) ?? [])])]
      const currentSig = promptLlmInputSignature(node.data, ctx.promptParts, refs)
      if (currentSig !== savedSig) return true
    }
    return false
  }
  if (node.type === 'specialistNode' && node.data.kind === 'reverse_prompt') {
    const slotImages = ((node.data.slotPaths as Record<string, string[]> | undefined)?.image ?? []).filter(Boolean)
    const sources = ctx.imagePaths.length ? ctx.imagePaths : slotImages
    if (!sources.length) return false
    const output = String(node.data.outputText ?? '').trim()
    if (!output) return true
    const savedSig = typeof node.data.reverseRunSignature === 'string' ? node.data.reverseRunSignature : undefined
    if (savedSig) {
      const currentSig = reversePromptInputSignature(node.data, sources)
      if (currentSig !== savedSig) return true
    }
    return false
  }
  if (node.type === 'specialistNode' && node.data.kind === 'video_breakdown') {
    const linkedVideos = ctx.connectedFiles.filter((path) => canvasFileKind(path) === 'video')
    const slotVideos = ((node.data.slotPaths as Record<string, string[]> | undefined)?.video ?? []).filter(Boolean)
    const videoPath = linkedVideos[0] ?? slotVideos[0] ?? ''
    if (!videoPath) return false
    const output = String(node.data.outputText ?? '').trim()
    if (!output || missingVideoInput(output)) return true
    if (node.data.breakdownSourcePath && node.data.breakdownSourcePath !== videoPath) return true
    const status = (node.data.breakdownRun as { status?: string } | undefined)?.status
    if (status === 'failed' || status === 'cancelled') return true
    const savedSig = typeof node.data.breakdownRunSignature === 'string' ? node.data.breakdownRunSignature : undefined
    if (savedSig) {
      const data = ctx.providers
        ? { ...node.data, textModel: pickDefaultBreakdownSelection(ctx.providers, node.data.textModel as ModelConfig | undefined).selection }
        : node.data
      const currentSig = videoBreakdownInputSignature(data, videoPath, ctx.promptParts.join('\n'))
      if (currentSig !== savedSig) return true
    }
    return false
  }
  if (node.type === 'specialistNode' && node.data.kind === 'expert_team') {
    const experts = Array.isArray(node.data.experts) ? node.data.experts : []
    if (!experts.length) return false
    const output = String(node.data.outputText ?? '').trim()
    return Boolean(node.data.expertReview) || !output || node.data.expertRunSignature !== expertInputSignature(
      node.data, ctx.promptParts.join('\n'), ctx.imagePaths, ctx.connectedFiles,
    )
  }
  if ((node.type === 'paintNode' || node.type === 'generatorNode') && !node.data.comfyOutcome && !node.data.renderResult) {
    const lastTaskId = typeof node.data.lastTaskId === 'string' ? node.data.lastTaskId : undefined
    const task = lastTaskId ? ctx.taskById.get(lastTaskId) : undefined
    if (task && (task.status === 'queued' || task.status === 'running')) return true
    const existing = ctx.pathsByNode.get(node.id) ?? []
    if (existing.length > 0) {
      return Boolean(task && nodeHasExecutableInput(node, ctx)
        && ctx.paintNeedsRefresh?.(node, task, ctx.promptParts, ctx.imagePaths))
    }
    return nodeHasExecutableInput(node, ctx)
  }
  return false
}

/** 轻量判断：只看某节点的直接与间接上游是否存在「尚未产出或待更新」的可执行节点，返回节点名称列表供界面提示 */
export function pendingUpstreamDisplayNames(
  targetId: string,
  nodes: Node[],
  edges: Edge[],
  pathsByNode: ReadonlyMap<string, string[]>,
  taskById: ReadonlyMap<string, Task>,
  collectInputs: (nodeId: string) => { promptParts: string[]; imagePaths: string[]; connectedFiles: string[] },
  paintNeedsRefresh?: UpstreamNeedCheckContext['paintNeedsRefresh'],
  providers?: Provider[],
): string[] {
  const characterSlots = new Map<string, 0 | 1 | 'both'>()
  const ancestors = collectTopologicalUpstream(targetId, nodes, edges, characterSlots)
  if (!ancestors.length) return []
  const names: string[] = []
  const willProduceOutput = new Set<string>()

  for (const node of ancestors) {
    const inputs = collectInputs(node.id)
    const ctx: UpstreamNeedCheckContext = {
      ...inputs,
      characterSlot: characterSlots.get(node.id),
      providers,
      pathsByNode,
      taskById,
      paintNeedsRefresh,
    }
    // 如果更上游节点将会产生输出，补充占位以便下游链路判定能识别到间接依赖
    const hasPendingParent = edges.some((edge) =>
      edge.target === node.id
      && edge.sourceHandle !== 'archive'
      && edge.targetHandle !== 'archive'
      && willProduceOutput.has(edge.source),
    )
    const effectiveCtx = hasPendingParent && !ctx.promptParts.length
      ? { ...ctx, promptParts: ['__pending_upstream__'] }
      : ctx

    if (shouldRunUpstreamNode(node, effectiveCtx)) {
      willProduceOutput.add(node.id)
      names.push(nodeDisplayName(node))
    } else if (hasPendingParent && (node.type === 'chatNode' || node.type === 'promptNode')) {
      const hasOutput = Boolean(String(node.data.outputText ?? node.data.text ?? '').trim())
      if (!hasOutput && nodeHasExecutableInput(node, effectiveCtx)) {
        willProduceOutput.add(node.id)
        names.push(nodeDisplayName(node))
      }
    }
  }
  return names
}
