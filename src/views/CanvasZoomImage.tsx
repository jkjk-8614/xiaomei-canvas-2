import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react'
import { useStoreApi } from '@xyflow/react'
import { api } from '../api'
import { useWorkbench, type CanvasImagePreview } from '../store'
import { canvasThumbnailSize, isDownscaledPreview, previewZoomLimit } from './canvasImageResolution'

const thumbnails = new WeakMap<CanvasImagePreview, Blob>()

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

export function CanvasZoomImage({ path, preview, src, onLoad, onError, ...props }: Props) {
  const image = useRef<HTMLImageElement>(null)
  const [size, setSize] = useState<{ width: number; height: number }>()
  const store = useStoreApi()
  const [quality, setQuality] = useState<'preview' | 'original' | 'thumbnail'>('preview')
  const needsOriginal = quality === 'original'
  const [thumbnail, setThumbnail] = useState<string>()
  const [original, setOriginal] = useState<string>()

  useEffect(() => {
    const element = image.current
    if (!element || !size) return
    const queue = queues.get(store.getState) ?? createImageQueue(store)
    queues.set(store.getState, queue)
    let visible = false
    const update = (zoom: number) => {
      if (!visible) {
        setQuality(previous => previous === 'original' ? 'preview' : previous)
        return
      }
      const fit = getComputedStyle(element).objectFit
      const small = canvasThumbnailSize(size)
      if (!element.width || !element.height) return
      const limit = previewZoomLimit(size, element, window.devicePixelRatio, fit)
      if (isDownscaledPreview(preview, size) && zoom > limit) setQuality('original')
      else if (small && zoom <= previewZoomLimit(small, element, window.devicePixelRatio, fit)) setQuality('thumbnail')
      else setQuality('preview')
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
  }, [size, preview, store])

  useEffect(() => {
    const element = image.current
    const small = size && canvasThumbnailSize(size)
    if (!element || !small || !preview || quality !== 'thumbnail') return
    let cancelled = false
    let url: string | undefined
    const show = (blob: Blob | null) => {
      if (!blob || cancelled) return
      thumbnails.set(preview, blob)
      url = URL.createObjectURL(blob)
      setThumbnail(url)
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
      setThumbnail(undefined)
    }
  }, [preview, quality, size])

  useEffect(() => {
    if (!needsOriginal) return
    // Keep zoom-only originals local so panning across a large canvas does not
    // permanently retain every full-size file in the workbench cache.
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const url = useWorkbench.getState().imageCache[path] ?? await api.readImageDataUrl(path)
        if (!cancelled) setOriginal(url)
      } catch {
        // The file may have moved since its preview was cached.
      }
    }, 120)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      setOriginal(undefined)
    }
  }, [needsOriginal, path])

  return <img loading="lazy" {...props} data-original-image={path} ref={image} src={original ?? thumbnail ?? src}
    onLoad={event => {
      const { naturalWidth: width, naturalHeight: height } = event.currentTarget
      if (!original && !thumbnail && !size && preview?.width && preview.height && !/\.gif$/i.test(path)) {
        setSize({ width, height })
      }
      onLoad?.(event)
    }}
    onError={original ? () => setOriginal(undefined) : thumbnail ? () => setThumbnail(undefined) : onError} />
}
