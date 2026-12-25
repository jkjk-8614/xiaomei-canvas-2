import type { ChatHistoryTurn } from '../../../types'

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

export const CHAT_IMAGE_ONLY = '模型只返回了图片。请换用支持看图的对话模型，并要求只输出文字。'

// 部分平台将图片放在文本增量中。未收到右括号时也要隐藏已到达的编码。
export function chatReplyText(text: string): string {
  return text.replace(/!\[[^\]\r\n]*\]\s*\(\s*data:image\/[\w.+-]+;base64,[^)]*\)?/gi, '')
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
    const replyText = chatReplyText(turn.reply).trim()
    if (!replyText && turn.reply.trim()) continue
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
  const content = chatReplyText(visible).replace(/^\s*\n+/, '')
  return { reasoning: chatReplyText(reasoning), content, thinkingActive }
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
