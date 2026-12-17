import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react'
import { useStore } from '@xyflow/react'
import { api } from '../api'
import { useWorkbench, type CanvasImagePreview } from '../store'
import { isDownscaledPreview, previewZoomLimit } from './canvasImageResolution'

type Props = ComponentPropsWithoutRef<'img'> & {
  path: string
  preview?: CanvasImagePreview
}

export function CanvasZoomImage({ path, preview, src, onLoad, onError, ...props }: Props) {
  const image = useRef<HTMLImageElement>(null)
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [limit, setLimit] = useState(Infinity)
  const needsOriginal = useStore(state => state.transform[2] > limit)
  const [original, setOriginal] = useState<string>()

  useEffect(() => {
    const element = image.current
    if (!element || !size) return
    const measure = () => {
      setLimit(previewZoomLimit(size, element, window.devicePixelRatio, getComputedStyle(element).objectFit))
    }
    const resize = new ResizeObserver(measure)
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        resize.observe(element)
        window.addEventListener('resize', measure)
      } else {
        resize.disconnect()
        window.removeEventListener('resize', measure)
        setLimit(Infinity)
      }
    })
    observer.observe(element)
    return () => {
      observer.disconnect()
      resize.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [size])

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

  return <img {...props} data-original-image={path} ref={image} src={original ?? src}
    onLoad={event => {
      const { naturalWidth: width, naturalHeight: height } = event.currentTarget
      if (!original && !size && isDownscaledPreview(preview, { width, height })) {
        setSize({ width, height })
      }
      onLoad?.(event)
    }}
    onError={original ? () => setOriginal(undefined) : onError} />
}
