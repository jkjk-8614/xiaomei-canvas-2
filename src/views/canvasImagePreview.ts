type Size = readonly [number, number]
type View = { zoom: number; x: number; y: number }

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

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

export function zoomPreview(view: View, factor: number, maxZoom: number, [dx, dy]: Size, minZoom = .25): View {
  const zoom = clamp(view.zoom * factor, minZoom, maxZoom)
  const offset = 1 - zoom / view.zoom
  return { zoom, x: view.x + offset * dx, y: view.y + offset * dy }
}
