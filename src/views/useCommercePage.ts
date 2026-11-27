import { useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { api } from '../api'

let operations: Promise<unknown> = Promise.resolve()

function enqueue<T>(operation: () => Promise<T>) {
  const next = operations.then(operation, operation)
  operations = next.catch(() => undefined)
  return next
}

export function useCommercePage(url: string, visible: boolean, onPageUrl: (url: string) => void) {
  const host = useRef<HTMLDivElement>(null)
  const callback = useRef(onPageUrl)
  const [requestError, setError] = useState('')
  const desktop = isTauri()
  const error = desktop ? requestError : '请在小美画布桌面应用中打开商品网页'
  const [attempt, setAttempt] = useState(0)

  useEffect(() => { callback.current = onPageUrl }, [onPageUrl])

  useEffect(() => {
    if (!desktop || !visible || !url) return
    const element = host.current
    if (!element) return
    let stopped = false
    let displayed = false
    let frame = 0
    const unlisten = listen<{ url: string }>('commerce-page-url', (event) => {
      if (!stopped && displayed) callback.current(event.payload.url)
    })
    void unlisten.catch(() => undefined)

    function position() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        void enqueue(async () => {
          if (stopped || !element?.isConnected) return
          const rect = element.getBoundingClientRect()
          const clipped = rect.left < 0 || rect.top < 0 || rect.right > document.documentElement.clientWidth + 1 ||
            rect.bottom > document.documentElement.clientHeight + 1 || rect.width < 1 || rect.height < 1
          if (clipped || document.querySelector('dialog[open], .history-overlay, .lightbox')) {
            await api.setCommercePageBounds(null)
            return
          }
          const scale = window.devicePixelRatio / await getCurrentWindow().scaleFactor()
          if (stopped) return
          const bounds = { x: rect.left * scale, y: rect.top * scale, width: rect.width * scale, height: rect.height * scale }
          if (displayed) {
            await api.setCommercePageBounds(bounds)
          } else {
            displayed = true
            try {
              await api.openCommercePage(url, bounds)
            } catch (reason) {
              displayed = false
              throw reason
            }
          }
          if (!stopped) setError('')
        }).catch((reason) => { if (!stopped) setError(String(reason)) })
      })
    }
    const resize = new ResizeObserver(position)
    resize.observe(element)
    const layout = new MutationObserver(position)
    layout.observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['open', 'inert'], childList: true })
    window.addEventListener('resize', position)
    document.addEventListener('scroll', position, true)
    position()
    return () => {
      stopped = true
      cancelAnimationFrame(frame)
      resize.disconnect()
      layout.disconnect()
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', position, true)
      void unlisten.then((remove) => remove(), () => undefined)
      void enqueue(() => api.setCommercePageBounds(null)).catch(() => undefined)
    }
  }, [attempt, desktop, url, visible])

  return {
    host,
    error,
    retry: () => setAttempt((value) => value + 1),
    navigate: (direction: 'back' | 'forward' | 'reload') => {
      void enqueue(() => api.navigateCommercePage(direction)).catch((reason) => setError(String(reason)))
    },
  }
}
