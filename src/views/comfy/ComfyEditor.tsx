import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { api } from '../../api'

// Serialize show, resize and hide so a slow first creation cannot cover another tab.
let updates = Promise.resolve()

export function ComfyEditor({ url, visible }: { url: string; visible: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const native = isTauri() && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/?#]|$)/i.test(url)

  useEffect(() => {
    const element = host.current
    if (!native || !visible || !element) return
    let disposed = false
    let scheduled = false
    function update() {
      if (scheduled) return
      scheduled = true
      updates = updates.then(async () => {
        scheduled = false
        if (disposed || !element) return
        const { x, y, width, height } = element.getBoundingClientRect()
        const bounds = [Math.max(0, x), Math.max(0, y), width, height]
        await api.displayComfyEditor(url, width && height ? bounds.map(v => v * window.devicePixelRatio) : null)
        if (!disposed) setError('')
      }).catch(err => {
        if (!disposed) setError(String(err))
      })
    }
    const observer = new ResizeObserver(update)
    observer.observe(element)
    window.addEventListener('resize', update)
    return () => {
      disposed = true
      observer.disconnect()
      window.removeEventListener('resize', update)
      updates = updates.then(() => api.displayComfyEditor(url, null)).catch(() => {})
    }
  }, [native, url, visible])

  return (
    <div ref={host} className="comfy-frame-wrap" hidden={!visible}>
      {native ? (
        <div className="nx-desktop-empty" role="status">
          {error || '正在打开 ComfyUI 专业界面…'}
        </div>
      ) : (
        <iframe className="comfy-frame" src={url} title="ComfyUI 专业界面"
          allow="clipboard-read; clipboard-write; fullscreen" />
      )}
    </div>
  )
}
