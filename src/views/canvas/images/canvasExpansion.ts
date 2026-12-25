export const ratios = ['Auto', '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9'] as const
export const resolutions = ['Auto', '1K', '2K', '4K'] as const
export const edges = [
  [-1, -1, '左上角'], [0, -1, '上边'], [1, -1, '右上角'], [1, 0, '右边'],
  [1, 1, '右下角'], [0, 1, '下边'], [-1, 1, '左下角'], [-1, 0, '左边'],
] as const
export type Ratio = typeof ratios[number]
export type Resolution = typeof resolutions[number]
export type Edge = typeof edges[number]
export type Size = readonly [number, number]
export type Frame = { width: number; height: number; x: number; y: number }

export function aspectRatio(ratio: Ratio) {
  if (ratio === 'Auto') return undefined
  const [width, height] = ratio.split(':').map(Number)
  return width / height
}

export function presetFrame([sourceWidth, sourceHeight]: Size, multiple: number, ratio: Ratio): Frame {
  let width = sourceWidth * multiple
  let height = sourceHeight * multiple
  const aspect = aspectRatio(ratio)
  if (aspect) {
    width = Math.max(width, height * aspect)
    height = Math.max(height, width / aspect)
  }
  return { width, height, x: (width - sourceWidth) / 2, y: (height - sourceHeight) / 2 }
}

function expandAxis(length: number, sourceStart: number, sourceLength: number, side: number, delta: number, alt: boolean) {
  if (!side) return { length, sourceStart }
  if (alt) {
    const inset = Math.min(sourceStart, length - sourceStart - sourceLength)
    const extra = Math.max(-inset, side * delta)
    return { length: length + 2 * extra, sourceStart: sourceStart + extra }
  }
  if (side < 0) {
    const movement = Math.min(sourceStart, delta)
    return { length: length - movement, sourceStart: sourceStart - movement }
  }
  return { length: Math.max(sourceStart + sourceLength, length + delta), sourceStart }
}

function minimumLength(length: number, sourceStart: number, sourceLength: number, side: number, symmetric: boolean) {
  if (symmetric || !side) {
    return 2 * Math.max(length / 2 - sourceStart, sourceStart + sourceLength - length / 2)
  }
  return side < 0 ? length - sourceStart : sourceStart + sourceLength
}

function sourceOffset(sourceStart: number, change: number, side: number, symmetric: boolean) {
  if (symmetric || !side) return sourceStart + change / 2
  return side < 0 ? sourceStart + change : sourceStart
}

export function changeFrame(frame: Frame, size: Size, dx: number, dy: number, edge?: Edge, alt = false, aspect?: number): Frame {
  if (!edge) return { ...frame, x: Math.max(0, Math.min(frame.width - size[0], frame.x + dx)),
    y: Math.max(0, Math.min(frame.height - size[1], frame.y + dy)) }
  const x = expandAxis(frame.width, frame.x, size[0], edge[0], dx, alt)
  const y = expandAxis(frame.height, frame.y, size[1], edge[1], dy, alt)
  if (aspect) {
    const driveByWidth = edge[0] !== 0 && (!edge[1] || Math.abs(dx) >= Math.abs(dy) * aspect)
    const minWidth = minimumLength(frame.width, frame.x, size[0], edge[0], alt)
    const minHeight = minimumLength(frame.height, frame.y, size[1], edge[1], alt)
    const width = Math.max(minWidth, minHeight * aspect, driveByWidth ? x.length : y.length * aspect)
    const height = width / aspect
    return {
      width, height,
      x: sourceOffset(frame.x, width - frame.width, edge[0], alt),
      y: sourceOffset(frame.y, height - frame.height, edge[1], alt),
    }
  }
  return { width: x.length, height: y.length, x: x.sourceStart, y: y.sourceStart }
}

export function centerSource(frame: Frame, [width, height]: Size): Frame {
  return { ...frame, x: (frame.width - width) / 2, y: (frame.height - height) / 2 }
}

export function expansionOutput(frame: Frame, [width, height]: Size, resolution: Resolution) {
  // Round the whole frame once so moving the source never changes the output dimensions.
  const w = Math.round(frame.width)
  const h = Math.round(frame.height)
  const left = Math.max(0, Math.min(w - width, Math.round(frame.x)))
  const top = Math.max(0, Math.min(h - height, Math.round(frame.y)))
  const margins = { left, top, right: w - width - left, bottom: h - height - top }
  const edge = ({ Auto: undefined, '1K': 1024, '2K': 2048, '4K': 3840 } as const)[resolution]
  const scale = edge ? edge / Math.max(w, h) : 1
  const outputWidth = Math.max(1, Math.round(w * scale))
  const outputHeight = Math.max(1, Math.round(h * scale))
  const size = `${outputWidth}x${outputHeight}`
  const ratio = ratios.find(value => Math.abs((aspectRatio(value) ?? 0) / (w / h) - 1) < .01)
    ?? (w >= h ? `${(w / h).toFixed(2)}:1` : `1:${(h / w).toFixed(2)}`)
  const error = w * h > 64_000_000 ? '扩图范围超过 6400 万像素，请缩小范围'
    : w === width && h === height ? '请拖动边框扩大图片范围' : ''
  return { margins, resolution: edge, size, ratio, error }
}

export type ExpansionView = { scale: number; x: number; y: number }

export function fitExpansion(frame: Frame, [width, height]: Size): ExpansionView {
  const scale = Math.min(width * .86 / frame.width, height * .76 / frame.height)
  return { scale, x: 0, y: 0 }
}

export function zoomExpansion(view: ExpansionView, factor: number, x = 0, y = 0): ExpansionView {
  const scale = Math.max(.001, Math.min(16, view.scale * factor))
  return { scale, x: x + (view.x - x) * scale / view.scale, y: y + (view.y - y) * scale / view.scale }
}

// Keep the source stationary on screen when only the outside frame changes.
export function resizeView(view: ExpansionView, start: Frame, next: Frame): ExpansionView {
  return {
    scale: view.scale,
    x: view.x + ((next.width - start.width) / 2 + start.x - next.x) * view.scale,
    y: view.y + ((next.height - start.height) / 2 + start.y - next.y) * view.scale,
  }
}
