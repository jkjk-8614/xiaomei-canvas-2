import { useEffect } from 'react'
import { CANVAS_PREVIEW_THUMB_EDGE } from '../../../canvasPreviewLoader'
import { useWorkbench } from '../../../store'

export function useCanvasThumbnail(path?: string) {
  const preview = useWorkbench(state => path ? state.canvasPreviewCache[path] : undefined)
  const fallback = useWorkbench(state => path ? state.imageCache[path] : undefined)
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const url = preview?.url ?? fallback
  useEffect(() => {
    if (path && !preview) {
      void ensureCanvasPreview(path, 'image', { maxEdge: CANVAS_PREVIEW_THUMB_EDGE })
    }
  }, [path, preview, ensureCanvasPreview])
  return url
}
