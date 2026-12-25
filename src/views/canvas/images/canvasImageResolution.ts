type Size = { width: number; height: number }

export function canvasThumbnailSize(size: Size) {
  const edge = Math.max(size.width, size.height)
  if (edge <= 384 || Math.min(size.width, size.height) <= 0) return
  const scale = 320 / edge
  return { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) }
}

export function isDownscaledPreview(original: Partial<Size> | undefined, preview: Size) {
  return Boolean(original?.width && original.height && preview.width && preview.height &&
    (preview.width < original.width || preview.height < original.height))
}

// React Flow scales nodes after layout. Compare the fitted image, including any
// part outside the viewport, with the pixels actually decoded from the preview.
export function previewZoomLimit(preview: Size, box: Size, pixelRatio: number, fit: string) {
  if (!box.width || !box.height) return Infinity
  const scaleX = box.width / preview.width
  const scaleY = box.height / preview.height
  const scale = fit === 'contain' ? Math.min(scaleX, scaleY) : Math.max(scaleX, scaleY)
  return 1 / (scale * pixelRatio)
}

// Round up to reusable cache levels. Rust also caps the output by pixel count.
export function canvasDetailEdge(preview: Size, zoom: number, limit: number) {
  const required = Math.max(preview.width, preview.height) * zoom / limit
  return Math.min(32768, 2 ** Math.ceil(Math.log2(required)))
}
