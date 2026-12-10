import type { ChatHistoryTurn } from '../types'

export interface ChatConversationTurn {
  id: string
  userPrompt: string
  reply: string
  reasoning?: string
  imageCount: number
  model: string
  seconds: number
  createdAt: number
}

export const DEFAULT_CHAT_CONTEXT_TURNS = 6

/**
 * 合并上游连线图片与手动选取的参考图，并严格遵循用户自定义的拖拽排序（imageOrder）。
 * 如果某张上游连线图被用户主动移除（excludedLinkedPaths），则不再参与编号与提交；
 * 若后续用户又通过「从画布选择」主动选中了同一张图，则以 referencePaths 为准自动恢复展示。
 */
export function resolveOrderedChatImages(
  linkedImagePaths?: string[],
  referencePaths?: string[],
  imageOrder?: string[],
  excludedLinkedPaths?: string[],
): string[] {
  const excluded = new Set((excludedLinkedPaths ?? []).filter(Boolean))
  const explicit = new Set((referencePaths ?? []).filter(Boolean))
  const active: string[] = []
  const seen = new Set<string>()

  const pushUnique = (path: string) => {
    const trimmed = path.trim()
    if (!trimmed || seen.has(trimmed)) return
    seen.add(trimmed)
    active.push(trimmed)
  }

  for (const path of linkedImagePaths ?? []) {
    const trimmed = path.trim()
    if (!trimmed) continue
    if (excluded.has(trimmed) && !explicit.has(trimmed)) continue
    pushUnique(trimmed)
  }
  for (const path of referencePaths ?? []) {
    pushUnique(path)
  }

  if (!imageOrder?.length || active.length <= 1) return active

  const activeSet = new Set(active)
  const ordered: string[] = []
  const placed = new Set<string>()
  for (const path of imageOrder) {
    const trimmed = path.trim()
    if (activeSet.has(trimmed) && !placed.has(trimmed)) {
      ordered.push(trimmed)
      placed.add(trimmed)
    }
  }
  for (const path of active) {
    if (!placed.has(path)) ordered.push(path)
  }
  return ordered
}

/** 将有序参考图列表中的 fromIndex 元素移动到 toIndex，返回全新数组。 */
export function reorderChatImages(ordered: string[], fromIndex: number, toIndex: number): string[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= ordered.length ||
    toIndex >= ordered.length
  ) {
    return [...ordered]
  }
  const next = [...ordered]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}

/** 根据多轮对话开关与上下文轮数上限，构造传给模型的历史消息数组。 */
export function buildChatHistoryPayload(
  turns: ChatConversationTurn[] | undefined,
  multiTurn: boolean,
  maxContextTurns = DEFAULT_CHAT_CONTEXT_TURNS,
): ChatHistoryTurn[] {
  if (!multiTurn || !turns?.length) return []
  const limit = Math.max(1, Math.min(20, Math.round(maxContextTurns || DEFAULT_CHAT_CONTEXT_TURNS)))
  const recent = turns.slice(-limit)
  const payload: ChatHistoryTurn[] = []
  for (const turn of recent) {
    const userText = turn.userPrompt.trim()
    const replyText = turn.reply.trim()
    if (!userText && !replyText) continue
    if (userText) payload.push({ role: 'user', content: userText })
    if (replyText) payload.push({ role: 'assistant', content: replyText })
  }
  return payload
}

/**
 * 实时分离流式或完整输出中的思考过程与正文。
 * 既支持后端独立推送的 explicitReasoning（如 reasoning_content），
 * 也支持部分模型内联输出的 `<think>...</think>` 块（包括流式尚未闭合的 `<think>`）。
 */
export function splitStreamingThinkContent(
  rawContent: string,
  explicitReasoning = '',
): { reasoning: string; content: string; thinkingActive: boolean } {
  const inlineParts: string[] = []
  let visible = ''
  let cursor = rawContent
  let thinkingActive = false

  while (cursor.length > 0) {
    const openIdx = cursor.indexOf('<think>')
    if (openIdx === -1) {
      visible += cursor
      break
    }
    visible += cursor.slice(0, openIdx)
    const afterOpen = cursor.slice(openIdx + '<think>'.length)
    const closeIdx = afterOpen.indexOf('</think>')
    if (closeIdx === -1) {
      const partial = afterOpen.trim()
      if (partial) inlineParts.push(partial)
      thinkingActive = true
      break
    }
    const block = afterOpen.slice(0, closeIdx).trim()
    if (block) inlineParts.push(block)
    cursor = afterOpen.slice(closeIdx + '</think>'.length)
  }

  const trimmedExplicit = explicitReasoning.trim()
  const reasoning = [trimmedExplicit, ...inlineParts].filter(Boolean).join('\n\n')
  const content = visible.replace(/^\s*\n+/, '')
  return { reasoning, content, thinkingActive }
}

/** 将耗时秒数格式化为紧凑状态文案，如 `0s`、`14s`、`1m 08s`。 */
export function formatChatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0))
  if (safe < 60) return `${safe}s`
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${mins}m ${String(secs).padStart(2, '0')}s`
}

/** 规范化温度、最大输出 Token 与上下文轮数，避免异常值写入请求。 */
export function normalizeChatOptions(input: {
  temperature?: number
  maxTokens?: number
  maxContextTurns?: number
}) {
  const temperature =
    typeof input.temperature === 'number' && Number.isFinite(input.temperature)
      ? Math.round(Math.max(0, Math.min(2, input.temperature)) * 100) / 100
      : undefined
  const maxTokens =
    typeof input.maxTokens === 'number' && Number.isFinite(input.maxTokens) && input.maxTokens > 0
      ? Math.round(Math.max(64, Math.min(65536, input.maxTokens)))
      : undefined
  const maxContextTurns =
    typeof input.maxContextTurns === 'number' && Number.isFinite(input.maxContextTurns)
      ? Math.round(Math.max(1, Math.min(20, input.maxContextTurns)))
      : DEFAULT_CHAT_CONTEXT_TURNS
  return { temperature, maxTokens, maxContextTurns }
}
