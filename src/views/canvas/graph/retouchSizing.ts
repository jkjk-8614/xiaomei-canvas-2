import { dreaminaOptions } from '../../../providerCapabilities'
import type { Provider, TaskParams } from '../../../types'
import { CANVAS_IMAGE_RESOLUTIONS, sizedRatio } from './canvasNodeData'

export const RETOUCH_RATIO_OPTIONS = [
  ['match_input', '跟随原图'],
  ['1:1', '1:1 · 方图'],
  ['3:4', '3:4 · 竖版'],
  ['4:3', '4:3 · 横版'],
  ['4:5', '4:5 · 竖版'],
  ['5:4', '5:4 · 横版'],
  ['2:3', '2:3 · 竖版'],
  ['3:2', '3:2 · 横版'],
  ['9:16', '9:16 · 竖屏'],
  ['16:9', '16:9 · 横屏'],
  ['21:9', '21:9 · 宽屏'],
] as const

export const RETOUCH_RATIOS: readonly string[] = RETOUCH_RATIO_OPTIONS.map(([value]) => value)
export const RETOUCH_FIXED_RATIOS: readonly string[] = RETOUCH_RATIOS.filter(value => value !== 'match_input')

export interface RetouchImageSize {
  width: number
  height: number
}

export interface RetouchSizingFields {
  retouchRatio?: string
  retouchResolution?: string
  size?: string
}

function parsePixelSize(size?: string): [number, number] | undefined {
  const match = size?.trim().match(/^(\d+)\s*[x×]\s*(\d+)$/i)
  if (!match) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  return width > 0 && height > 0 ? [width, height] : undefined
}

function parseAspectRatio(ratio?: string): number | undefined {
  const match = ratio?.trim().match(/^(\d+(?:\.\d+)?)\s*[:：]\s*(\d+(?:\.\d+)?)$/)
  if (!match) return undefined
  const width = Number(match[1])
  const height = Number(match[2])
  return width > 0 && height > 0 ? width / height : undefined
}

export function resolveRetouchResolution(data: RetouchSizingFields): string {
  if (data.retouchResolution && CANVAS_IMAGE_RESOLUTIONS.includes(data.retouchResolution)) {
    return data.retouchResolution
  }
  const pixels = parsePixelSize(data.size)
  if (pixels) {
    const longEdge = Math.max(pixels[0], pixels[1])
    if (longEdge >= 3000) return '4K'
    if (longEdge >= 1600) return '2K'
    return '1K'
  }
  return '4K'
}

export function resolveRetouchRatio(data: RetouchSizingFields): string {
  const saved = data.retouchRatio?.trim()
  if (saved) return saved
  const pixels = parsePixelSize(data.size)
  if (pixels && pixels[0] !== pixels[1]) {
    const ratio = pixels[0] / pixels[1]
    let best: string | undefined
    let bestDiff = Number.POSITIVE_INFINITY
    for (const candidate of RETOUCH_FIXED_RATIOS) {
      const value = parseAspectRatio(candidate)
      if (!value) continue
      const diff = Math.abs(value - ratio) / value
      if (diff < bestDiff) {
        bestDiff = diff
        best = candidate
      }
    }
    if (best && bestDiff <= 0.03) return best
    return `${pixels[0]}x${pixels[1]}`
  }
  return 'match_input'
}

export function computeRetouchTaskSize(
  ratioKey: string,
  resolution: string,
  sourceSize?: RetouchImageSize,
): string {
  const tier = CANVAS_IMAGE_RESOLUTIONS.includes(resolution) ? resolution : '4K'
  if (ratioKey === 'match_input') {
    const ratio = sourceSize && sourceSize.width > 0 && sourceSize.height > 0
      ? sourceSize.width / sourceSize.height
      : 1
    return sizedRatio(ratio, tier)
  }
  const fixedRatio = parseAspectRatio(ratioKey)
  if (fixedRatio) return sizedRatio(fixedRatio, tier)
  const legacyPixels = parsePixelSize(ratioKey)
  if (legacyPixels) return sizedRatio(legacyPixels[0] / legacyPixels[1], tier)
  return sizedRatio(1, tier)
}

export function formatRetouchSizeHint(
  ratioKey: string,
  resolution: string,
  sourceSize?: RetouchImageSize,
  sourceCount = 0,
): string {
  if (ratioKey === 'match_input') {
    if (sourceCount > 1) return '按各原图比例'
    if (sourceSize && sourceSize.width > 0 && sourceSize.height > 0) {
      const [width, height] = computeRetouchTaskSize(ratioKey, resolution, sourceSize).split('x')
      return `${width} × ${height}`
    }
    return '按原图比例'
  }
  const [width, height] = computeRetouchTaskSize(ratioKey, resolution).split('x')
  return `${width} × ${height}`
}

export function buildRetouchTaskParams(
  size: string,
  resolution: string,
  provider?: Provider,
  model?: string,
  options?: { count?: number; quality?: TaskParams['quality'] },
): TaskParams {
  const dreaminaResolutions = provider?.transport === 'dreamina_canvas' && model
    ? dreaminaOptions(model, true).resolutions
    : []
  return {
    size,
    n: options?.count ?? 1,
    quality: options?.quality,
    ...(dreaminaResolutions.includes(resolution) ? { dreaminaCanvasResolution: resolution } : {}),
  }
}
