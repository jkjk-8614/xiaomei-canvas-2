import { type PointerEvent, type RefObject } from 'react'
import { canDisplayCanvasOriginal } from '../../../canvasPreviewLoader'
import { useWorkbench } from '../../../store'
import { canvasFileKind } from '../graph/canvasNodePorts'
import { loadContextOriginal, cachedContextOriginal } from '../media/contextOriginal'

type Options = {
  contextHoverTimer: RefObject<number>
  contextMenuTarget: RefObject<HTMLImageElement | null>
  contextSwap: RefObject<{ image: HTMLImageElement; src: string; path: string; original: string; } | null>
}

export function useContextPreview({
  contextHoverTimer, contextMenuTarget, contextSwap,
}: Options) {

  function hoverContextImage(event: PointerEvent<HTMLDivElement>) {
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
    restoreContextImage, prepareContextImage, hoverContextImage,
  }
}
