import type { Provider, TaskParams } from '../types'

export type PaintResolution = 'auto' | '1K' | '2K' | '4K' | 'custom'
export type PaintRatioKey =
  | '1:1'
  | '2:3'
  | '3:2'
  | '3:4'
  | '4:3'
  | '9:16'
  | '16:9'
  | '21:9'
  | '9:21'
  | 'match_input'
  | 'custom'

export interface PaintInputSize {
  width: number
  height: number
}

export interface PaintParamFields {
  size?: string
  ratioLabel?: string
  quality?: TaskParams['quality']
  paintResolution?: PaintResolution
  paintRatio?: PaintRatioKey
  paintCustomWidth?: number
  paintCustomHeight?: number
  paintRatioW?: number
  paintRatioH?: number
}

export interface ResolvedPaintParams {
  resolution: PaintResolution
  ratio: PaintRatioKey
  quality: NonNullable<TaskParams['quality']>
  customWidth: number
  customHeight: number
  ratioW: number
  ratioH: number
  width: number
  height: number
  size: string
}

export interface PaintRatioOption {
  key: PaintRatioKey
  label: string
  boxW?: number
  boxH?: number
}

export const STANDARD_RATIO_OPTIONS: PaintRatioOption[] = [
  { key: '1:1', label: '1:1', boxW: 13, boxH: 13 },
  { key: '2:3', label: '2:3', boxW: 10, boxH: 15 },
  { key: '3:2', label: '3:2', boxW: 15, boxH: 10 },
  { key: '3:4', label: '3:4', boxW: 11, boxH: 14 },
  { key: '4:3', label: '4:3', boxW: 14, boxH: 11 },
  { key: '9:16', label: '9:16', boxW: 9, boxH: 16 },
  { key: '16:9', label: '16:9', boxW: 16, boxH: 9 },
  { key: '21:9', label: '21:9', boxW: 17, boxH: 8 },
  { key: 'match_input', label: '适配输入' },
  { key: 'custom', label: '自定义' },
]

export const DREAMINA_RATIO_OPTIONS: PaintRatioOption[] = [
  ...STANDARD_RATIO_OPTIONS.slice(0, 8),
  { key: '9:21', label: '9:21', boxW: 8, boxH: 17 },
  ...STANDARD_RATIO_OPTIONS.slice(8),
]

export const QUALITY_OPTIONS: { value: NonNullable<TaskParams['quality']>; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'high', label: '高' },
  { value: 'medium', label: '中' },
  { value: 'low', label: '低' },
]

export const QUALITY_LABEL_MAP: Record<NonNullable<TaskParams['quality']>, string> = {
  auto: '自动',
  high: '高',
  medium: '中',
  low: '低',
}

export function paintCapabilities(provider?: Provider, modelName = '') {
  const isDreamina = provider?.transport === 'dreamina'
  const lower = modelName.trim().toLowerCase()
  const isGptImage = /gpt-image|dall-e/i.test(lower)
  const isAutoModel = lower === 'auto' || lower === ''
  const supportsAutoResolution = isGptImage && !isDreamina
  // 仅 GPT Image / DALL-E / auto 模型显示生成质量分段（nano-banana / gemini / seedream / 即梦均不显示质量行）
  const supportsQuality = !isDreamina && (isGptImage || isAutoModel)
  const ratios = isDreamina ? DREAMINA_RATIO_OPTIONS : STANDARD_RATIO_OPTIONS
  return { isDreamina, supportsAutoResolution, supportsQuality, ratios }
}

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.round(value)))
}

function align16(value: number): number {
  return Math.max(256, Math.min(4096, Math.round(value / 16) * 16))
}

function parseRatioTuple(
  ratio: PaintRatioKey,
  ratioW: number,
  ratioH: number,
  inputSize?: PaintInputSize,
): [number, number] {
  if (ratio === 'custom') {
    return [clampInt(ratioW, 1, 99, 1), clampInt(ratioH, 1, 99, 1)]
  }
  if (ratio === 'match_input') {
    if (inputSize && inputSize.width > 0 && inputSize.height > 0) {
      return [inputSize.width, inputSize.height]
    }
    return [1, 1]
  }
  const [w, h] = ratio.split(':').map(Number)
  if (w > 0 && h > 0) return [w, h]
  return [1, 1]
}

export function computePaintDimensions(
  resolution: PaintResolution,
  ratio: PaintRatioKey,
  customWidth: number,
  customHeight: number,
  ratioW: number,
  ratioH: number,
  inputSize?: PaintInputSize,
): { width: number; height: number; size: string } {
  if (resolution === 'custom') {
    const w = clampInt(customWidth, 256, 4096, 2048)
    const h = clampInt(customHeight, 256, 4096, 2048)
    return { width: w, height: h, size: `${w}x${h}` }
  }

  const [rw, rh] = parseRatioTuple(ratio, ratioW, ratioH, inputSize)
  if (rw === rh) {
    const square = resolution === '4K' ? 4096 : resolution === '2K' ? 2048 : 1024
    return { width: square, height: square, size: `${square}x${square}` }
  }

  // 非 1:1 比例：按 1K(约1248²) / 2K(长边2048) / 4K(约2880²) 面积档位并向 16px 对齐
  const baseAreaEdge = resolution === '4K' ? 2864 : resolution === '2K' ? 1764 : 1242
  const scale = Math.sqrt((baseAreaEdge * baseAreaEdge) / (rw * rh))
  let width = align16(rw * scale)
  let height = align16(rh * scale)
  if (resolution === '2K') {
    const longEdge = Math.max(width, height)
    if (longEdge > 2048) {
      const down = 2048 / longEdge
      width = align16(width * down)
      height = align16(height * down)
    }
  }
  if (width > 4096 || height > 4096) {
    const down = 4096 / Math.max(width, height)
    width = align16(width * down)
    height = align16(height * down)
  }
  return { width, height, size: `${width}x${height}` }
}

export function formatResolutionSubLabel(
  tier: '1K' | '2K' | '4K',
  ratio: PaintRatioKey,
  ratioW: number,
  ratioH: number,
  inputSize?: PaintInputSize,
): string {
  const dims = computePaintDimensions(tier, ratio, 2048, 2048, ratioW, ratioH, inputSize)
  return `${dims.width} × ${dims.height}`
}

function inferFromLegacySize(size?: string): {
  resolution: PaintResolution
  ratio: PaintRatioKey
  customWidth: number
  customHeight: number
} {
  const match = size?.trim().match(/^(\d+)\s*[x×]\s*(\d+)$/i)
  if (!match) {
    return { resolution: '1K', ratio: '1:1', customWidth: 2048, customHeight: 2048 }
  }
  const w = clampInt(Number(match[1]), 256, 4096, 1024)
  const h = clampInt(Number(match[2]), 256, 4096, 1024)
  const maxEdge = Math.max(w, h)
  const resolution: PaintResolution =
    maxEdge >= 2800 ? '4K' : maxEdge >= 1700 ? '2K' : '1K'

  const ratioVal = w / h
  let best: PaintRatioKey = '1:1'
  let bestDiff = Number.POSITIVE_INFINITY
  for (const opt of DREAMINA_RATIO_OPTIONS) {
    if (opt.key === 'match_input' || opt.key === 'custom') continue
    const [rw, rh] = opt.key.split(':').map(Number)
    const diff = Math.abs(rw / rh - ratioVal)
    if (diff < bestDiff) {
      bestDiff = diff
      best = opt.key
    }
  }
  if (bestDiff > 0.08) {
    return { resolution: 'custom', ratio: '1:1', customWidth: w, customHeight: h }
  }
  return { resolution, ratio: best, customWidth: w, customHeight: h }
}

export function resolvePaintParams(
  fields: PaintParamFields,
  provider?: Provider,
  modelName = '',
  inputSize?: PaintInputSize,
): ResolvedPaintParams {
  const caps = paintCapabilities(provider, modelName)
  const inferred = inferFromLegacySize(fields.size)

  let resolution: PaintResolution = fields.paintResolution ?? inferred.resolution
  if (resolution === 'auto' && !caps.supportsAutoResolution) {
    resolution = '1K'
  }

  let ratio: PaintRatioKey = fields.paintRatio ?? inferred.ratio
  if (fields.ratioLabel === '适配输入' && !fields.paintRatio) {
    ratio = 'match_input'
  }
  if (!caps.ratios.some((item) => item.key === ratio)) {
    ratio = '1:1'
  }

  const customWidth = clampInt(fields.paintCustomWidth ?? inferred.customWidth, 256, 4096, 2048)
  const customHeight = clampInt(fields.paintCustomHeight ?? inferred.customHeight, 256, 4096, 2048)
  const ratioW = clampInt(fields.paintRatioW ?? 1, 1, 99, 1)
  const ratioH = clampInt(fields.paintRatioH ?? 1, 1, 99, 1)
  const quality: NonNullable<TaskParams['quality']> = fields.quality ?? 'auto'

  const dims = computePaintDimensions(resolution, ratio, customWidth, customHeight, ratioW, ratioH, inputSize)
  return {
    resolution,
    ratio,
    quality,
    customWidth,
    customHeight,
    ratioW,
    ratioH,
    width: dims.width,
    height: dims.height,
    size: dims.size,
  }
}

export function formatPaintParamSummary(
  resolved: ResolvedPaintParams,
  supportsQuality: boolean,
  inputSize?: PaintInputSize,
): string {
  const qualityPart = supportsQuality ? ` · ${QUALITY_LABEL_MAP[resolved.quality]}` : ''
  if (resolved.resolution === 'custom') {
    return `自定义 · ${resolved.width} × ${resolved.height}${qualityPart}`
  }
  const resText = resolved.resolution === 'auto' ? '自动' : resolved.resolution
  if (resolved.ratio === 'match_input') {
    if (inputSize && inputSize.width > 0 && inputSize.height > 0) {
      return `${inputSize.width}:${inputSize.height} · ${resText}${qualityPart}`
    }
    return `适配输入 · ${resText}${qualityPart}`
  }
  if (resolved.ratio === 'custom') {
    return `自定义 · ${resolved.ratioW}:${resolved.ratioH} · ${resText}${qualityPart}`
  }
  return `${resolved.ratio} · ${resText}${qualityPart}`
}

export function buildPaintParamPatch(
  next: Partial<ResolvedPaintParams>,
  current: ResolvedPaintParams,
  inputSize?: PaintInputSize,
): Record<string, unknown> {
  const resolution = next.resolution ?? current.resolution
  const ratio = next.ratio ?? current.ratio
  const customWidth = clampInt(next.customWidth ?? current.customWidth, 256, 4096, current.customWidth)
  const customHeight = clampInt(next.customHeight ?? current.customHeight, 256, 4096, current.customHeight)
  const ratioW = clampInt(next.ratioW ?? current.ratioW, 1, 99, current.ratioW)
  const ratioH = clampInt(next.ratioH ?? current.ratioH, 1, 99, current.ratioH)
  const quality = next.quality ?? current.quality
  const dims = computePaintDimensions(resolution, ratio, customWidth, customHeight, ratioW, ratioH, inputSize)

  const ratioLabel = resolution === 'custom'
    ? '自定义'
    : ratio === 'match_input'
      ? (inputSize && inputSize.width > 0 && inputSize.height > 0 ? `${inputSize.width}:${inputSize.height}` : '适配输入')
      : ratio === 'custom'
        ? `${ratioW}:${ratioH}`
        : ratio

  return {
    paintResolution: resolution,
    paintRatio: ratio,
    paintCustomWidth: customWidth,
    paintCustomHeight: customHeight,
    paintRatioW: ratioW,
    paintRatioH: ratioH,
    quality,
    size: dims.size,
    ratioLabel,
  }
}

export function pickDefaultImageModel(provider?: Provider, savedModel?: string): string {
  if (!provider) return savedModel || ''
  if (savedModel && provider.models.includes(savedModel)) return savedModel
  const imageModels = provider.models.filter((m) => provider.modelKinds?.[m] === 'image')
  if (imageModels.length > 0) return imageModels[0]
  return provider.models[0] || savedModel || ''
}
