import type { CanvasProject } from '../../types'

const key = 'xiaomei-canvas-recents'

export function readCanvasRecents(): Map<string, number> {
  try {
    const entries = JSON.parse(localStorage.getItem(key) ?? '[]')
    return new Map(entries.filter((entry: unknown) =>
      Array.isArray(entry) && typeof entry[0] === 'string' && Number.isFinite(entry[1])))
  } catch {
    return new Map()
  }
}

export function recordCanvasUse(id: string) {
  try {
    const times = readCanvasRecents()
    times.delete(id)
    times.set(id, Date.now() / 1000)
    localStorage.setItem(key, JSON.stringify([...times].slice(-500)))
  } catch {
    // Storage can be unavailable. The library still has modification times.
  }
}

export function lastCanvasUse(canvas: CanvasProject, times: Map<string, number>) {
  return Math.max(canvas.updatedAt, times.get(canvas.id) ?? 0)
}
