import type { ChatMessage, ChatUsage } from '../../types'
import { EMPTY_USAGE } from './chatPreferences'

export function emptyThread(sessionId: string) {
  return { sessionId, messages: [] as ChatMessage[], usage: EMPTY_USAGE }
}

type Thread = ReturnType<typeof emptyThread>

export function selectThread(thread: Thread, sessionId: string) {
  return thread.sessionId === sessionId ? thread : emptyThread(sessionId)
}

export function updateMessages(thread: Thread, sessionId: string, update: (messages: ChatMessage[]) => ChatMessage[]) {
  if (thread.sessionId !== sessionId) return thread
  return { ...thread, messages: update(thread.messages) }
}

export function loadThread(thread: Thread, sessionId: string, list: ChatMessage[], usage: ChatUsage) {
  if (thread.sessionId !== sessionId) return thread
  // A reply may have arrived while the history query was in flight.
  const live = new Map(thread.messages.map(message => [message.id, message]))
  const messages = list.filter(m => m.sessionId === sessionId).map(saved => {
    const current = live.get(saved.id)
    live.delete(saved.id)
    if (!current || saved.status !== 'streaming') return saved
    return current.status === 'streaming' ? { ...saved, content: current.content || saved.content } : current
  })
  for (const message of live.values()) {
    if (message.id.startsWith('local-') && messages.some(m => m.seq === message.seq && m.role === message.role)) continue
    messages.push(message)
  }
  return { sessionId, messages, usage }
}

export function appendDeltas(thread: Thread, sessionId: string, chunks: Record<string, string>, createdAt: number) {
  return updateMessages(thread, sessionId, current => {
    const messages = current.slice()
    for (const [id, delta] of Object.entries(chunks)) {
      const index = messages.findIndex(m => m.id === id)
      const message = messages[index]
      if (!message) {
        messages.push({
          id, seq: 0, sessionId, role: 'assistant', content: delta, status: 'streaming',
          error: null, model: '', providerId: '', attachments: [], usage: EMPTY_USAGE, createdAt,
        })
      } else if (message.status === 'streaming') {
        messages[index] = { ...message, content: message.content + delta }
      }
    }
    return messages
  })
}
