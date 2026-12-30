type Size = readonly [number, number]
type View = { zoom: number; x: number; y: number }

export function cropLayout([width, height]: Size, [availableWidth, availableHeight]: Size, gallery: boolean) {
  if (Math.min(width, height, availableWidth, availableHeight) <= 0) return
  const fitWidth = Math.max(120, availableWidth - 28)
  const fitHeight = Math.min(gallery ? 840 : 750, Math.max(120, availableHeight - 28))
  const baseWidth = Math.min(1120, fitWidth, fitHeight * (width / height))
  // 保留至少四倍适配尺寸，长图可放至适宽或原始像素的四倍。
  return { baseWidth, maxZoom: Math.max(4, fitWidth / baseWidth, width * 4 / baseWidth) }
}

export function previewLayout([width, height]: Size, [availableWidth, availableHeight]: Size, centered: boolean) {
  if (Math.min(width, height, availableWidth, availableHeight) <= 0) return
  const aspect = width / height
  const baseWidth = Math.min(width, 1120, availableWidth, Math.min(750, availableHeight + 10) * aspect)
  const fittedHeight = availableWidth / aspect
  const fitWidth = height > availableHeight && availableWidth > baseWidth && fittedHeight > availableHeight
    ? { zoom: availableWidth / baseWidth, x: 0, y: centered ? (fittedHeight - availableHeight) / 2 : 0 }
    : undefined
  // 100% 是整图适配尺寸。即使长图被大幅缩小，也能放到原始像素的四倍。
  const maxZoom = Math.max(width * 4 / baseWidth, fitWidth?.zoom ?? 0)
  return { baseWidth, maxZoom, fitWidth }
}

export function previewAnchor(picture: HTMLElement | null, x: number, y: number, centered: boolean): Size {
  const rect = picture?.getBoundingClientRect()
  if (!rect) return [0, 0]
  // 单图贴顶，图库居中。指针落在长图两侧的留白时保持横向位置。
  return [
    x < rect.left || x > rect.right ? 0 : x - rect.left - rect.width / 2,
    clamp(y, rect.top, rect.bottom) - rect.top - (centered ? rect.height / 2 : 0),
  ]
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export type ScrollZoomAnchor = {
  u: number
  v: number
  vx: number
  vy: number
}

export function captureScrollZoomAnchor(
  container: HTMLElement | null,
  target: HTMLElement | null,
  clientX: number,
  clientY: number,
): ScrollZoomAnchor | null {
  if (!container || !target) return null
  const cRect = container.getBoundingClientRect()
  const tRect = target.getBoundingClientRect()
  if (tRect.width <= 0 || tRect.height <= 0) return null
  const refX = clamp(clientX, tRect.left, tRect.right)
  const refY = clamp(clientY, tRect.top, tRect.bottom)
  return {
    u: (refX - tRect.left) / tRect.width,
    v: (refY - tRect.top) / tRect.height,
    vx: refX - cRect.left,
    vy: refY - cRect.top,
  }
}

export function applyScrollZoomAnchor(
  container: HTMLElement | null,
  target: HTMLElement | null,
  anchor: ScrollZoomAnchor | null,
) {
  if (!container || !target || !anchor) return
  const cRect = container.getBoundingClientRect()
  const tRect = target.getBoundingClientRect()
  if (tRect.width <= 0 || tRect.height <= 0) return
  const dx = tRect.left + anchor.u * tRect.width - (cRect.left + anchor.vx)
  const dy = tRect.top + anchor.v * tRect.height - (cRect.top + anchor.vy)
  if (Math.abs(dx) > 0.25) container.scrollLeft += dx
  if (Math.abs(dy) > 0.25) container.scrollTop += dy
}

export function zoomAroundOrigin(
  view: View,
  nextZoom: number,
  pointerOffsetX: number,
  pointerOffsetY: number,
): View {
  if (!view.zoom || nextZoom === view.zoom) return { ...view, zoom: nextZoom }
  const factor = 1 - nextZoom / view.zoom
  return {
    zoom: nextZoom,
    x: view.x + (pointerOffsetX - view.x) * factor,
    y: view.y + (pointerOffsetY - view.y) * factor,
  }
}

export function zoomPreview(view: View, factor: number, maxZoom: number, [dx, dy]: Size, minZoom = .25): View {
  const zoom = clamp(view.zoom * factor, minZoom, maxZoom)
  const offset = 1 - zoom / view.zoom
  return { zoom, x: view.x + offset * dx, y: view.y + offset * dy }
}
