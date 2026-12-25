import { useEffect, useState } from 'react'
import { api, resolveCanvasPreviewUrl, type CanvasLayerJob, type LayerPlane } from '../../api'
import { isCanvasPreviewProtocolUrl } from '../../canvasPreviewLoader'

export const DEFAULT_STAGE_SIZE: [number, number] = [1024, 1024]
export const resetTransform = { x: 0, y: 0, rotation: 0, scale: 1, feather: 0, opacity: 1 }

export function makePlane(
  name: string,
  path: string,
  uid: string = crypto.randomUUID(),
  kind?: LayerPlane['kind'],
): LayerPlane {
  return { ...resetTransform, name, uid, kind, versions: [path], version: 0, hidden: false, locked: false }
}

export function initialPlanes(job: CanvasLayerJob): LayerPlane[] {
  if (job.draft?.length) return job.draft
  return job.layers.flatMap((l, i) =>
    l.path
      ? [
          {
            ...makePlane(l.name, l.path, l.uid ?? String(i), i === 0 ? 'background' : 'image'),
            hidden: !!l.hidden,
          },
        ]
      : [],
  )
}

export function useLayerImages(paths: string[], report: (message: string) => void) {
  const [images, setImages] = useState(new Map<string, HTMLImageElement>())
  const key = JSON.stringify([...new Set(paths.filter(Boolean))].sort())
  useEffect(() => {
    let stopped = false
    const needed: string[] = JSON.parse(key)
    const missing = needed.filter(path => !images.has(path))
    if (!missing.length) return
    const load = async () => {
      while (!stopped && missing.length) {
        const path = missing.shift()!
        try {
          const preview = await api.readCanvasImagePreview(path, 1200)
          const resolved = resolveCanvasPreviewUrl(preview)
          if (!resolved) throw new Error('preview unavailable')
          const img = new Image()
          if (isCanvasPreviewProtocolUrl(resolved.url)) img.crossOrigin = 'anonymous'
          img.src = resolved.url
          await img.decode()
          if (!stopped) {
            setImages(prev => new Map([...prev].filter(([p]) => needed.includes(p))).set(path, img))
          }
        } catch {
          if (!stopped) report('部分图层无法预览，请检查本地文件')
        }
      }
    }
    void load()
    void load()
    return () => {
      stopped = true
    }
    // 仅在待加载路径集合变化时重启并发预览队列。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, report])
  return images
}
