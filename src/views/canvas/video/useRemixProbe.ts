import { useEffect, useState } from 'react'
import { api, type CanvasVideoProbe } from '../../../api'

export function useRemixProbe(path: string) {
  const [result, setResult] = useState<{ path: string; info?: CanvasVideoProbe; error?: string }>()
  useEffect(() => {
    if (!path) return
    let live = true
    void api.canvasVideoProbe(path).then(info => {
      if (live) setResult({ path, info })
    }, error => { if (live) setResult({ path, error: String(error) }) })
    return () => { live = false }
  }, [path])
  return result?.path === path ? result : undefined
}
