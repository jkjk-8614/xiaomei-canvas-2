type Turn = { from: 'user' | 'assistant' | 'tool'; text: string }

export function predictionContext(messages: Turn[]) {
  const history: Turn[] = []
  let remaining = 4000
  for (let i = messages.length - 1; i >= 0 && history.length < 10 && remaining > 0; i--) {
    const { from, text } = messages[i]
    if (from === 'tool' || !text.trim()) continue
    const excerpt = [...text].slice(-Math.min(remaining, 1400))
    history.push({ from, text: excerpt.join('') })
    remaining -= excerpt.length
  }
  return history.reverse()
}

export function needsPrediction(cached: { draft: string; text: string; partial: boolean } | undefined, draft: string, hasImage: boolean) {
  if (!cached || cached.partial) return true
  if (cached.draft === draft) return false
  if (!draft.startsWith(cached.draft) || !cached.text.startsWith(draft)) return true
  return hasImage && cached.text === draft
}

export function predictionText(text: string, draft: string) {
  const message = text.trim()
  if (!message || message === 'NONE' || /[\r\n\t]/.test(message) || message.length > draft.length + 80) return ''
  if (!message.startsWith(draft) || message === draft || /^(用户|助手|assistant|user)[:：]/i.test(message)) return ''
  return message
}
