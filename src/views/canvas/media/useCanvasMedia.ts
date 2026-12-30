import { useEffect, useState } from 'react'
import { api } from '../../../api'
import { canvasFileKind } from '../graph/canvasNodePorts'

export function useCanvasMedia(path: string, attempt = 0) {
  const [media, setMedia] = useState<{ path: string; attempt: number; url?: string; error?: string }>()
  const kind = /\.(avi|m4v)$/i.test(path) ? 'video' : canvasFileKind(path)
  useEffect(() => {
    if (kind !== 'video' && kind !== 'audio') return
    let loadedUrl = ''
    let cancelled = false
    void api.readCanvasMedia(path).then(async bytes => {
      if (cancelled) return
      const extension = path.split('.').at(-1)?.toLowerCase()
      const type = ({ mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska',
        avi: 'video/x-msvideo', m4v: 'video/mp4',
        mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac' } as Record<string, string>)[extension ?? '']
      const url = URL.createObjectURL(new Blob([bytes], { type }))
      loadedUrl = url
      await api.registerMainMediaDownload(url, path).catch(() => {})
      if (cancelled) {
        if (loadedUrl === url) loadedUrl = ''
        URL.revokeObjectURL(url)
        void api.unregisterMainMediaDownload(url).catch(() => {})
        return
      }
      setMedia({ path, url, attempt })
    }).catch(error => { if (!cancelled) setMedia({ path, error: String(error), attempt }) })
    return () => {
      cancelled = true
      if (loadedUrl) {
        const url = loadedUrl
        loadedUrl = ''
        URL.revokeObjectURL(url)
        void api.unregisterMainMediaDownload(url).catch(() => {})
      }
    }
  }, [kind, path, attempt])
  return media?.path === path && media.attempt === attempt ? media : undefined
}
