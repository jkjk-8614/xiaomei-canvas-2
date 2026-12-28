import { isTauri } from '@tauri-apps/api/core'
import { LogicalPosition } from '@tauri-apps/api/dpi'
import { Menu } from '@tauri-apps/api/menu'
import { api } from '../../../api'
import { type PointerEvent, type RefObject } from 'react'
import { canDisplayCanvasOriginal } from '../../../canvasPreviewLoader'
import { useWorkbench } from '../../../store'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import { loadContextOriginal, cachedContextOriginal } from '../media/contextOriginal'

// Reuse the native menu and its IPC handlers for the lifetime of this WebView.
let imageMenu: Promise<Menu> | undefined
let menuPath = ''
let copying = false
let nextCopy: string | undefined

function reportError(title: string, error: unknown) {
  useWorkbench.getState().pushToast({ title, body: String(error), tone: 'error' })
}

async function copyOriginal(path: string) {
  if (copying) {
    nextCopy = path
    return
  }
  copying = true
  try {
    await api.copyCanvasImage(path)
    if (!nextCopy || nextCopy === path) useWorkbench.getState().pushToast({ title: '已复制图像', body: fileName(path), tone: 'success' })
  } catch (error) {
    reportError('复制图像失败', error)
  } finally {
    copying = false
    const pending = nextCopy
    nextCopy = undefined
    if (pending && pending !== path) void copyOriginal(pending)
  }
}

async function showImageMenu(path: string, x: number, y: number) {
  menuPath = path
  try {
    imageMenu ??= Menu.new({ items: [
      { text: '复制图像', action: () => void copyOriginal(menuPath) },
      { text: '图像另存为…', action: () => {
        void api.saveCanvasFiles([menuPath]).catch(error => reportError('另存为失败', error))
      } },
    ] })
    await (await imageMenu).popup(new LogicalPosition(x, y))
  } catch (error) {
    imageMenu = undefined
    reportError('无法打开图片菜单', error)
  }
}

type Options = {
  contextHoverTimer: RefObject<number>
  contextMenuTarget: RefObject<HTMLImageElement | null>
  contextSwap: RefObject<{ image: HTMLImageElement; src: string; path: string; original: string; } | null>
}

export function useContextPreview({
  contextHoverTimer, contextMenuTarget, contextSwap,
}: Options) {

  const nativeMenu = isTauri() && navigator.userAgent.includes('Windows')

  function openImageMenu(target: HTMLImageElement, x: number, y: number) {
    const path = target.dataset.originalImage
    if (!nativeMenu || !path || canvasFileKind(path) !== 'image') return false
    void showImageMenu(path, x, y)
    return true
  }

  function hoverContextImage(event: PointerEvent<HTMLDivElement>) {
    if (nativeMenu) return
    window.clearTimeout(contextHoverTimer.current)
    if (!(event.target instanceof HTMLImageElement) || event.buttons !== 0) return
    const target = event.target
    const path = target.dataset.originalImage
    if (!path || canvasFileKind(path) !== 'image') return
    if (!canDisplayCanvasOriginal(useWorkbench.getState().canvasPreviewCache[path])) return
    // Warm the native copy command without changing the bitmap being painted.
    contextHoverTimer.current = window.setTimeout(() => {
      if (!target.isConnected || target.dataset.originalImage !== path || !target.matches(':hover')) return
      void loadContextOriginal(path).catch(() => {})
    }, 120)
  }

  function restoreContextImage() {
    contextMenuTarget.current = null
    const previous = contextSwap.current
    contextSwap.current = null
    if (previous?.image.isConnected && previous.image.dataset.originalImage === previous.path &&
      previous.image.src === previous.original) {
      previous.image.src = previous.src
    }
  }

  function applyOriginalImage(target: HTMLImageElement, path: string, url: string) {
    if (!target.isConnected || target.dataset.originalImage !== path) return
    if (contextSwap.current?.image !== target) contextSwap.current = { image: target, src: target.src, path, original: url }
    if (target.src !== url) target.src = url
  }

  function prepareContextImage(target: EventTarget | null) {
    if (nativeMenu) return
    if (contextMenuTarget.current !== target) restoreContextImage()
    if (!(target instanceof HTMLImageElement)) return
    const path = target.dataset.originalImage
    if (!path || canvasFileKind(path) !== 'image') return
    contextMenuTarget.current = target
    const original = cachedContextOriginal(path)
    if (original) applyOriginalImage(target, path, original)
    else void loadContextOriginal(path).then(url => {
      if (contextMenuTarget.current === target) applyOriginalImage(target, path, url)
    }).catch(() => {})
  }

  return {
    openImageMenu, restoreContextImage, prepareContextImage, hoverContextImage,
  }
}
