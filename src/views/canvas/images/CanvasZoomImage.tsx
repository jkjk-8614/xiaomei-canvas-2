import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react'
import { useStoreApi } from '@xyflow/react'
import { api, convertCanvasPreviewToken } from '../../../api'
import {
  CANVAS_PREVIEW_FULL_EDGE,
  CANVAS_PREVIEW_THUMB_EDGE,
  canDisplayCanvasOriginal,
  createCanvasPreviewScheduler,
  decodePreviewDataUrl,
  isCanvasPreviewProtocolUrl,
  previewSatisfiesEdge,
} from '../../../canvasPreviewLoader'
import { useWorkbench, type CanvasImagePreview } from '../../../store'
import { canvasDetailEdge, canvasThumbnailSize, isDownscaledPreview, previewZoomLimit } from './canvasImageResolution'

const thumbnails = new WeakMap<CanvasImagePreview, Blob>()

// An IPC success only confirms registration. WebView may still reject the URL.
const recovery = createCanvasPreviewScheduler<{ failedUrl: string; dataUrl: string }>({
  maxConcurrent: 2,
  hasCached: path => !isCanvasPreviewProtocolUrl(useWorkbench.getState().canvasPreviewCache[path]?.url),
  load: async path => {
    const failedUrl = useWorkbench.getState().canvasPreviewCache[path].url
    const { dataUrl } = await api.readInlineCanvasPreview(path)
    return dataUrl?.startsWith('data:image/') ? { failedUrl, dataUrl } : null
  },
  commitBatch: entries => useWorkbench.setState(state => {
    const canvasPreviewCache = { ...state.canvasPreviewCache }
    for (const [path, { failedUrl, dataUrl }] of entries) {
      const current = canvasPreviewCache[path]
      if (current?.url !== failedUrl) continue
      canvasPreviewCache[path] = {
        ...current, url: decodePreviewDataUrl(dataUrl).url,
        maxEdge: CANVAS_PREVIEW_FULL_EDGE, thumbUrl: undefined,
      }
    }
    return { canvasPreviewCache }
  }),
})

// One subscription per editor. Avoid decoding and replacing image sources as
// the pointer moves across each zoom boundary or the edge of the viewport.
type FlowStore = ReturnType<typeof useStoreApi>
type Update = (zoom: number) => void
function createImageQueue(store: FlowStore) {
  const listeners = new Set<Update>()
  const pending = new Set<Update>()
  let timer: number | undefined
  let frame: number | undefined
  let lastZoom = store.getState().transform[2]
  function flush() {
    frame = undefined
    const zoom = store.getState().transform[2]
    let count = 0
    for (const update of pending) {
      pending.delete(update)
      update(zoom)
      if (++count === 4) break
    }
    if (pending.size) frame = requestAnimationFrame(flush)
  }
  function schedule(update: Update) {
    pending.add(update)
    if (timer === undefined && frame === undefined) frame = requestAnimationFrame(flush)
  }
  const unsubscribe = store.subscribe((state, previous) => {
    if (state.transform === previous.transform) return
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = undefined
      const zoom = store.getState().transform[2]
      if (lastZoom !== zoom) {
        lastZoom = zoom
        listeners.forEach(schedule)
      } else if (pending.size) {
        frame = requestAnimationFrame(flush)
      }
    }, 160)
  })
  return {
    watch(update: Update) {
      listeners.add(update)
      return () => {
        listeners.delete(update)
        pending.delete(update)
        if (listeners.size) return
        unsubscribe()
        window.clearTimeout(timer)
        if (frame !== undefined) cancelAnimationFrame(frame)
        queues.delete(store.getState)
      }
    },
    schedule,
  }
}
const queues = new WeakMap<FlowStore['getState'], ReturnType<typeof createImageQueue>>()

type Props = ComponentPropsWithoutRef<'img'> & {
  path: string
  preview?: CanvasImagePreview
}

async function loadDetail(path: string, level: 'original' | number) {
  if (level === 'original') return useWorkbench.getState().imageCache[path] ?? api.canvasOriginalUrl(path)
  const { previewToken, dataUrl } = await api.readCanvasImagePreview(path, level)
  return previewToken ? convertCanvasPreviewToken(previewToken) : dataUrl
}

export function CanvasZoomImage({ path, preview, src, onLoad, onError, ...props }: Props) {
  const image = useRef<HTMLImageElement>(null)
  const [loadedSize, setLoadedSize] = useState<{ src: string; width: number; height: number }>()
  const size = loadedSize && loadedSize.src === src ? loadedSize : undefined
  const store = useStoreApi()
  const [quality, setQuality] = useState<'preview' | 'original' | 'thumbnail' | number>('preview')
  const detailLevel = quality === 'original' || typeof quality === 'number' ? quality : undefined
  const [generatedThumbnail, setGeneratedThumbnail] = useState<string>()
  const [detail, setDetail] = useState<string>()
  const hasNativeThumb = Boolean(preview?.thumbUrl && preview.thumbUrl !== src)
  const thumbnail = quality === 'thumbnail'
    ? (hasNativeThumb ? preview?.thumbUrl : generatedThumbnail)
    : undefined

  useEffect(() => {
    const element = image.current
    if (!element || !size) return
    const queue = queues.get(store.getState) ?? createImageQueue(store)
    queues.set(store.getState, queue)
    let visible = false
    const update = (zoom: number) => {
      if (!visible) {
        setDetail(undefined)
        setQuality(previous => previous === 'thumbnail' ? previous : 'preview')
        return
      }
      const fit = getComputedStyle(element).objectFit
      if (!element.width || !element.height) return
      const limit = previewZoomLimit(size, element, window.devicePixelRatio, fit)
      const hasFullPreview = previewSatisfiesEdge(preview, CANVAS_PREVIEW_FULL_EDGE)
      if (hasFullPreview && zoom > limit && isDownscaledPreview(preview, size)) {
        setQuality(canDisplayCanvasOriginal(preview) ? 'original' : canvasDetailEdge(size, zoom, limit))
        return
      }
      setDetail(undefined)
      if (!hasFullPreview) {
        if (zoom > limit * 1.05) {
          void useWorkbench.getState().ensureCanvasPreview(path, 'image', {
            priority: 'high',
            maxEdge: CANVAS_PREVIEW_FULL_EDGE,
          })
        }
        setQuality('preview')
        return
      }
      const small = canvasThumbnailSize(size)
      if (hasNativeThumb && size.width > 0 && size.height > 0) {
        const edge = Math.max(size.width, size.height)
        const scale = Math.min(1, CANVAS_PREVIEW_THUMB_EDGE / edge)
        const nativeThumbSize = {
          width: Math.max(1, Math.round(size.width * scale)),
          height: Math.max(1, Math.round(size.height * scale)),
        }
        if (zoom <= previewZoomLimit(nativeThumbSize, element, window.devicePixelRatio, fit)) {
          setQuality('thumbnail')
          return
        }
      } else if (small && zoom <= previewZoomLimit(small, element, window.devicePixelRatio, fit)) {
        setQuality('thumbnail')
        return
      }
      setQuality('preview')
    }
    const unwatch = queue.watch(update)
    const measure = () => queue.schedule(update)
    const resize = new ResizeObserver(measure)
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible) {
        resize.observe(element)
        window.addEventListener('resize', measure)
      } else {
        resize.disconnect()
        window.removeEventListener('resize', measure)
      }
      measure()
    })
    observer.observe(element)
    return () => {
      unwatch()
      observer.disconnect()
      resize.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [hasNativeThumb, path, preview, size, store])

  useEffect(() => {
    if (quality !== 'thumbnail' || hasNativeThumb) return
    const element = image.current
    const small = size && canvasThumbnailSize(size)
    if (!element || !small || !preview) return
    let cancelled = false
    let url: string | undefined
    const show = (blob: Blob | null) => {
      if (!blob || cancelled) return
      thumbnails.set(preview, blob)
      url = URL.createObjectURL(blob)
      setGeneratedThumbnail(url)
    }
    const cached = thumbnails.get(preview)
    if (cached) show(cached)
    const idle = cached ? undefined : window.requestIdleCallback(() => {
      if (!element.complete || !element.naturalWidth) return
      const canvas = document.createElement('canvas')
      canvas.width = small.width
      canvas.height = small.height
      const context = canvas.getContext('2d')
      if (!context) return
      try {
        context.drawImage(element, 0, 0, small.width, small.height)
        canvas.toBlob(show, 'image/webp', 0.84)
      } catch {
        // Keep the regular preview if the WebView cannot encode this image.
      }
    }, { timeout: 900 })
    return () => {
      cancelled = true
      if (idle !== undefined) window.cancelIdleCallback(idle)
      if (url) URL.revokeObjectURL(url)
      setGeneratedThumbnail(undefined)
    }
  }, [hasNativeThumb, preview, quality, size])

  useEffect(() => {
    if (detailLevel === undefined) return
    // Keep the last usable detail while changing levels. Never put zoom-only
    // images in the shared cache used by other nodes and the overview.
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const url = await loadDetail(path, detailLevel)
        if (cancelled || !url) return
        // A registered preview URL can still fail in WebView2. Keep the
        // displayed image intact until the replacement is ready to paint.
        const candidate = new Image()
        if (isCanvasPreviewProtocolUrl(url)) candidate.crossOrigin = 'anonymous'
        else if (props.crossOrigin != null) candidate.crossOrigin = props.crossOrigin
        candidate.src = url
        await candidate.decode()
        if (!cancelled) setDetail(url)
      } catch {
        // The file may have moved since its preview was cached.
      }
    }, 120)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [detailLevel, path, props.crossOrigin])

  const activeSrc = detail ?? thumbnail ?? src
  return <img loading="lazy" decoding="async" {...props}
    crossOrigin={isCanvasPreviewProtocolUrl(activeSrc) ? 'anonymous' : props.crossOrigin}
    data-original-image={path} ref={image} src={activeSrc}
    onLoad={event => {
      const { naturalWidth: width, naturalHeight: height } = event.currentTarget
      if (src && event.currentTarget.getAttribute('src') === src && width && height && preview?.width && preview.height && !/\.gif$/i.test(path)) {
        setLoadedSize(prev => prev?.src === src && prev.width === width && prev.height === height ? prev : { src, width, height })
      }
      onLoad?.(event)
    }}
    onError={detail
      ? () => setDetail(undefined)
      : thumbnail
        ? () => { setGeneratedThumbnail(undefined); setQuality('preview') }
        : async event => {
          if (src && isCanvasPreviewProtocolUrl(src) && preview?.url === src) {
            await recovery.enqueue(path)
            if (image.current !== event.target || useWorkbench.getState().canvasPreviewCache[path]?.url !== src) return
          }
          onError?.(event)
        }} />
}
