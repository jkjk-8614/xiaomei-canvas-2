import { create } from 'zustand'

type Result = { ok: boolean; detail: string }
type Startup = {
  pending: Promise<Result> | null
  seconds: number
}

export const useComfyStartup = create<Startup>(() => ({ pending: null, seconds: 0 }))

// Keep one startup alive when switching between settings and the workbench.
export function startComfyService(start: () => Promise<string>, probe: () => Promise<Result>) {
  const current = useComfyStartup.getState().pending
  if (current) return current

  const started = Date.now()
  const timer = setInterval(() => {
    useComfyStartup.setState({ seconds: Math.floor((Date.now() - started) / 1000) })
  }, 1000)

  async function waitForService(): Promise<Result> {
    try {
      await start()
    } catch (err) {
      return { ok: false, detail: '启动失败，' + (err instanceof Error ? err.message : String(err)) }
    }
    while (Date.now() - started < 120000) {
      try {
        const result = await probe()
        if (result.ok) return result
      } catch {
        // A connection can be refused until the server starts listening.
      }
      await new Promise(resolve => setTimeout(resolve, 2000))
    }
    return { ok: false, detail: '等待 2 分钟仍未连接。请重新检测，或在 ComfyUI 设置中查看启动日志。' }
  }

  const pending = waitForService().finally(() => {
    clearInterval(timer)
    useComfyStartup.setState({ pending: null, seconds: 0 })
  })
  useComfyStartup.setState({ pending, seconds: 0 })
  return pending
}
