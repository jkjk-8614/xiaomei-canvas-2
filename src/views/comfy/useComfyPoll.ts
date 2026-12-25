import { useEffect, useRef } from 'react'
import { api } from '../../api'
import type { ComfyRun } from './comfyTypes'

type ComfyCompletion =
  | { phase: 'paused'; message: string }
  | { phase: 'failed'; message: string }
  | { phase: 'finished'; paths: string[] }

export function useComfyPoll(run: ComfyRun | null | undefined, onComplete: (result: ComfyCompletion) => void) {
  const complete = useRef(onComplete)
  useEffect(() => { complete.current = onComplete }, [onComplete])
  useEffect(() => {
    if (!run) return
    let active = true
    let timer: number | undefined
    async function poll(task: ComfyRun) {
      try {
        const status = await api.comfyWorkflowStatus(task.url, task.id)
        if (!active) return
        if (status.state === 'waiting') {
          if (Date.now() < task.deadline) timer = window.setTimeout(() => void poll(task), 1500)
          else complete.current({ phase: 'paused', message: '等待超时，可继续查询。' })
        } else if (status.state === 'failed') {
          complete.current({ phase: 'failed', message: status.message })
        } else {
          const paths = await Promise.all(status.images.map(image => api.saveComfyOutput(task.url, image)))
          if (active) complete.current({ phase: 'finished', paths })
        }
      } catch (error) {
        if (active) complete.current({ phase: 'paused', message: error instanceof Error ? error.message : String(error) })
      }
    }
    void poll(run)
    return () => { active = false; window.clearTimeout(timer) }
  }, [run])
}
