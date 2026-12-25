import type { ChatRequest, ChatResponse } from '../../../types'

interface PromptApi {
  runCanvasChatStream(input: ChatRequest): Promise<ChatResponse>
  cancelCanvasChat(runId: string): Promise<boolean>
}

export function createPromptRuns(api: PromptApi) {
  const active = new Map<string, () => void>()

  async function run(id: string, prepare: () => Promise<{ input: ChatRequest; signature: string }>) {
    const runId = crypto.randomUUID()
    let sent = false
    let stopped = false
    const cancelled = new Promise<null>(resolve => {
      active.set(id, () => {
        if (stopped) return
        stopped = true
        resolve(null)
        // The worker may already have finished. Its result must still be discarded.
        if (sent) void api.cancelCanvasChat(runId).catch(() => {})
      })
    })
    try {
      const request = await Promise.race([prepare(), cancelled])
      if (!request || stopped) return null
      sent = true
      const result = await Promise.race([api.runCanvasChatStream({ ...request.input, runId }), cancelled])
      if (stopped || !result || result.cancelled) return null
      return { text: result.reply, promptRunSignature: request.signature }
    } finally {
      active.delete(id)
    }
  }

  return { run, cancel: (id: string) => active.get(id)?.() }
}
