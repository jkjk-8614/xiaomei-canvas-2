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

export interface UseCommercePageOptions {
  tabId: string
  url: string
  navSeq: number
  visible: boolean
  zoomPercent: number
  onPageUrl: (tabId: string, url: string) => void
  onPageTitle: (tabId: string, title: string) => void
  onNewTab: (url: string, sourceTabId: string) => void
}

export function useCommercePage({
  tabId,
  url,
  navSeq,
  visible,
  zoomPercent,
  onPageUrl,
  onPageTitle,
  onNewTab,
}: UseCommercePageOptions) {
  const host = useRef<HTMLDivElement>(null)
  const onUrlRef = useRef(onPageUrl)
  const onTitleRef = useRef(onPageTitle)
  const onNewTabRef = useRef(onNewTab)
  const lastNavSeqByTab = useRef<Map<string, number>>(new Map())
  const [requestError, setError] = useState('')
  const desktop = isTauri()
  const error = desktop ? requestError : '请在小美画布桌面应用中打开商品网页'
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    onUrlRef.current = onPageUrl
    onTitleRef.current = onPageTitle
    onNewTabRef.current = onNewTab
  }, [onPageUrl, onPageTitle, onNewTab])

  // 全局监听所有商品标签的 URL、标题与新窗口（点击产品链接）事件，避免切标签瞬间漏事件
  useEffect(() => {
    if (!desktop) return
    let active = true
    const cleanups: Array<Promise<() => void>> = [
      listen<{ tabId: string; url: string }>('commerce-page-url', (event) => {
        if (active && event.payload?.tabId && event.payload?.url) {
          onUrlRef.current(event.payload.tabId, event.payload.url)
        }
      }),
      listen<{ tabId: string; title: string }>('commerce-page-title', (event) => {
        if (active && event.payload?.tabId && event.payload?.title) {
          onTitleRef.current(event.payload.tabId, event.payload.title)
        }
      }),
      listen<{ sourceTabId: string; url: string }>('commerce-page-new-tab', (event) => {
        if (active && event.payload?.url) {
          onNewTabRef.current(event.payload.url, event.payload.sourceTabId ?? '')
        }
      }),
    ]
    for (const p of cleanups) void p.catch(() => undefined)
    return () => {
      active = false
      for (const p of cleanups) void p.then((unlisten) => unlisten(), () => undefined)
    }
  }, [desktop])

  useEffect(() => {
    if (!desktop || !visible || !tabId || !url) {
      if (desktop) {
        void enqueue(() => api.setCommercePageBounds(null, null)).catch(() => undefined)
      }
      return
    }
    const element = host.current
    if (!element) return
    let stopped = false
    let displayed = false
    let frame = 0

    const prevSeq = lastNavSeqByTab.current.get(tabId)
    const shouldForceNavigate = prevSeq !== undefined && prevSeq !== navSeq
    lastNavSeqByTab.current.set(tabId, navSeq)

    function position() {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        void enqueue(async () => {
          if (stopped || !element?.isConnected) return
          const rect = element.getBoundingClientRect()
          const vw = document.documentElement.clientWidth
          const vh = document.documentElement.clientHeight
          const clipped =
            rect.left < -2 ||
            rect.top < -2 ||
            rect.right > vw + 4 ||
            rect.bottom > vh + 4 ||
            rect.width < 1 ||
            rect.height < 1
          if (clipped || document.querySelector('dialog[open], .history-overlay, .lightbox, .commerce-more-menu')) {
            await api.setCommercePageBounds(null, null)
            return
          }
          const scale = window.devicePixelRatio / (await getCurrentWindow().scaleFactor())
          if (stopped) return
          const x = Math.max(0, rect.left)
          const y = Math.max(0, rect.top)
          const width = Math.max(1, Math.min(rect.right, vw) - x)
          const height = Math.max(1, Math.min(rect.bottom, vh) - y)
          const bounds = {
            x: x * scale,
            y: y * scale,
            width: width * scale,
            height: height * scale,
          }
          if (displayed) {
            await api.setCommercePageBounds(tabId, bounds)
          } else {
            displayed = true
            try {
              await api.openCommercePage(tabId, url, bounds, shouldForceNavigate)
              if (zoomPercent !== 100) {
                await api.zoomCommercePage(tabId, zoomPercent).catch(() => undefined)
              }
            } catch (reason) {
              displayed = false
              throw reason
            }
          }
          if (!stopped) setError('')
        }).catch((reason) => {
          if (!stopped) setError(String(reason))
        })
      })
    }

    const resize = new ResizeObserver(position)
    resize.observe(element)
    const layout = new MutationObserver(position)
    layout.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'inert', 'class'],
      childList: true,
    })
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
      void enqueue(() => api.setCommercePageBounds(null, null)).catch(() => undefined)
    }
  }, [attempt, desktop, navSeq, tabId, url, visible, zoomPercent])

  useEffect(() => {
    if (!desktop || !visible || !tabId) return
    void enqueue(() => api.zoomCommercePage(tabId, zoomPercent)).catch(() => undefined)
  }, [desktop, tabId, visible, zoomPercent])

  return {
    host,
    error,
    retry: () => setAttempt((value) => value + 1),
    navigate: (direction: 'back' | 'forward' | 'reload') => {
      if (!desktop || !tabId) return
      void enqueue(() => api.navigateCommercePage(tabId, direction)).catch((reason) => setError(String(reason)))
    },
    closeTabPage: (closingTabId: string) => {
      lastNavSeqByTab.current.delete(closingTabId)
      if (!desktop) return
      void enqueue(() => api.closeCommercePage(closingTabId)).catch(() => undefined)
    },
  }
}
