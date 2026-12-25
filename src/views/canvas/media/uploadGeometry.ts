import { useStoreApi } from '@xyflow/react'
import { CANVAS_PREVIEW_THUMB_EDGE, isFlowRectInViewport, pickCanvasPreviewEdge, type CanvasPreviewPriority } from '../../../canvasPreviewLoader'
import { type CanvasInitialViewportHint } from '../canvasViewport'
import { type CanvasImageRotation } from '../../../api'

export const IMPORTED_IMAGE_EDGE = 520
export const STITCH_RESULT_GAP = 40
export const UPLOAD_IMAGE_MINIMUM = [48, 48] as const
export const LONG_IMAGE_MIN_ASPECT = 1.8
export const IMAGE_OUTPUT_HOVER_REACH = 80
export const IMAGE_OUTPUT_HOVER_HALF_HEIGHT = 56

export function uploadedImagePreviewSize(ratio: number, edge = IMPORTED_IMAGE_EDGE) {
  return {
    width: Math.max(UPLOAD_IMAGE_MINIMUM[0], Math.round(Math.min(edge, edge * ratio))),
    height: Math.max(UPLOAD_IMAGE_MINIMUM[1], Math.round(Math.min(edge, edge / ratio))),
  }
}

export type RotationPreview = { path: string; rotation: CanvasImageRotation }
export const emptyRotation: CanvasImageRotation = { quarterTurns: 0, flipHorizontal: false, flipVertical: false }

export function imageRotationStyle(path: string, aspect: number, preview?: RotationPreview) {
  if (preview?.path !== path) return
  const { quarterTurns, flipHorizontal, flipVertical } = preview.rotation
  const scale = quarterTurns % 2 ? Math.min(aspect, 1 / aspect) : 1
  return { transform: `scale(${scale * (flipHorizontal ? -1 : 1)}, ${scale * (flipVertical ? -1 : 1)}) rotate(${quarterTurns * 90}deg)` }
}

export function nodePreviewRequest(
  storeApi: ReturnType<typeof useStoreApi>,
  id: string,
  fallbackWidth: number,
  fallbackHeight: number,
  selected?: boolean,
  initialHint?: CanvasInitialViewportHint | null,
): { priority: CanvasPreviewPriority; maxEdge: number } {
  const state = storeApi.getState()
  const internal = state.nodeLookup.get(id)
  const width = internal?.measured.width ?? fallbackWidth
  const height = internal?.measured.height ?? fallbackHeight
  const useInitial = Boolean(initialHint && !initialHint.readyRef.current)
  const zoom = useInitial ? initialHint!.zoom : state.transform[2]
  const transform = useInitial && initialHint?.transform ? initialHint.transform : state.transform
  const maxEdge = pickCanvasPreviewEdge({
    displayWidth: width,
    displayHeight: height,
    zoom,
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
    selected,
  })
  if (selected) return { priority: 'high', maxEdge }
  if (!internal) return { priority: 'normal', maxEdge }
  const pos = internal.internals.positionAbsolute
  const viewportWidth = state.width || (typeof window !== 'undefined' ? window.innerWidth : 0)
  const viewportHeight = state.height || (typeof window !== 'undefined' ? window.innerHeight : 0)
  const inView = isFlowRectInViewport(
    { x: pos.x, y: pos.y, width, height },
    transform,
    { width: viewportWidth, height: viewportHeight },
    0,
  )
  return inView ? { priority: 'high', maxEdge } : { priority: 'low', maxEdge: CANVAS_PREVIEW_THUMB_EDGE }
}
