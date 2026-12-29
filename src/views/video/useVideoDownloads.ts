import { useSyncExternalStore } from 'react'
import { api } from '../../api'

// A job poll can block until the entire file is saved. Share one independent
// local snapshot across all visible running jobs, without polling the provider.
const listeners = new Set<() => void>()
let labels: Record<string, string> = {}
let timer: number | undefined
let generation = 0

async function refresh(epoch: number) {
  const downloads = await api.videoDownloadProgress().catch(() => ({}))
  if (epoch !== generation) return
  const next: Record<string, string> = {}
  for (const [id, { received, total }] of Object.entries(downloads)) {
    const amount = total && total > 0
      ? `${Math.min(99, Math.floor(received * 100 / total))}%`
      : `${(received / 1048576).toFixed(1)} MiB`
    next[id] = `视频下载中 ${amount}`
  }
  if (Object.keys(next).length || Object.keys(labels).length) {
    labels = next
    listeners.forEach(notify => notify())
  }
  if (epoch === generation) timer = window.setTimeout(() => void refresh(epoch), 1000)
}

function subscribe(notify: () => void) {
  listeners.add(notify)
  if (listeners.size === 1) void refresh(++generation)
  return () => {
    listeners.delete(notify)
    if (!listeners.size) {
      generation++
      window.clearTimeout(timer)
      labels = {}
    }
  }
}

const inactive = () => () => {}

export function useVideoDownloads(active: boolean) {
  return useSyncExternalStore(active ? subscribe : inactive, () => active ? labels : undefined)
}
