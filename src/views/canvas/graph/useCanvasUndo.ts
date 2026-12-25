import { useCallback, useRef, useState } from 'react'
import type { CanvasGraph } from './canvasGraph'

const MAX_UNDO_STEPS = 60

export function useCanvasUndo(graph: CanvasGraph, restore: (graph: CanvasGraph) => void) {
  const past = useRef<CanvasGraph[]>([])
  const future = useRef<CanvasGraph[]>([])
  const lastEdit = useRef<{ key: string; time: number } | null>(null)
  const [counts, setCounts] = useState({ undo: 0, redo: 0 })

  const sync = useCallback(() => {
    setCounts({ undo: past.current.length, redo: future.current.length })
  }, [])

  const record = useCallback((snapshot: CanvasGraph, key?: string) => {
    const now = Date.now()
    if (key && lastEdit.current?.key === key && now - lastEdit.current.time < 1000) {
      lastEdit.current.time = now
      return
    }
    lastEdit.current = key ? { key, time: now } : null
    past.current.push(snapshot)
    if (past.current.length > MAX_UNDO_STEPS) past.current.shift()
    future.current = []
    sync()
  }, [sync])

  function move(from: CanvasGraph[], to: CanvasGraph[]) {
    const snapshot = from.pop()
    if (!snapshot) return false
    lastEdit.current = null
    to.push(graph)
    restore(snapshot)
    sync()
    return true
  }

  return {
    record,
    canUndo: counts.undo > 0,
    canRedo: counts.redo > 0,
    undo: () => move(past.current, future.current),
    redo: () => move(future.current, past.current),
  }
}
