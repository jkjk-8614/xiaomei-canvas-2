import { dreaminaOptions, FLOW_IMAGE_RATIOS, imageModelsForProvider, isNanoBanana3ImageModel, isNonImageModelForProvider } from '../../../providerCapabilities'
import type { Provider, TaskParams } from '../../../types'
import { yanzuChannel } from '../../../yanzu.ts'

type PaintResolutionTier = '1K' | '2K' | '4K' | '8K'
export type PaintResolution = 'auto' | PaintResolutionTier | 'custom' | 'source'
export type SmartEditResolution = Exclude<PaintResolution, '8K' | 'custom'>
export type PaintRatioKey =
  | typeof FLOW_IMAGE_RATIOS[number]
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
  flowImage?: TaskParams['flowImage']
  size?: string
  smartEdit?: { sourceSize?: PaintInputSize }
  ratioLabel?: string
  quality?: TaskParams['quality']
  outputFormat?: TaskParams['outputFormat']
  paintResolution?: PaintResolution
  doubaoDispatchModel?: string
  dreaminaCanvasResolution?: string
  paintRatio?: PaintRatioKey
  paintCustomWidth?: number
  paintCustomHeight?: number
  paintRatioW?: number
  paintRatioH?: number
}

const PAINT_DEFAULTS_KEY = 'xiaomei.canvas.paint-defaults'
const PAINT_RESOLUTIONS: readonly PaintResolution[] = ['auto', '1K', '2K', '4K', '8K', 'custom']

export interface ResolvedPaintParams {
  canvasResolution?: string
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
  description?: string
  boxW?: number
  boxH?: number
}

const FLOW_RATIO_LABELS: Record<typeof FLOW_IMAGE_RATIOS[number], string> = {
  '8:1': '宽横幅', '1:8': '摩天大楼', '4:1': '全景', '1:4': '高横幅',
  '21:9': '电影宽屏', '9:16': '故事', '16:9': '宽屏', '2:3': '海报',
  '3:2': '照片', '3:4': '纵向', '4:3': '电视', '4:5': '社交', '5:4': '印刷', '1:1': '头像',
}

const FLOW_RATIO_OPTIONS: PaintRatioOption[] = FLOW_IMAGE_RATIOS.map(key => {
  const [w, h] = key.split(':').map(Number)
  const scale = 17 / Math.max(w, h)
  return { key, label: key, description: FLOW_RATIO_LABELS[key], boxW: Math.max(3, Math.round(w * scale)), boxH: Math.max(3, Math.round(h * scale)) }
})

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

const NANO_BANANA_8K_SIZES = [
  [1, 1, 8192, 8192],
  [1, 4, 4096, 16384],
  [1, 8, 2816, 22528],
  [2, 3, 6656, 9984],
  [3, 2, 9984, 6656],
  [3, 4, 7008, 9344],
  [4, 1, 16384, 4096],
  [4, 3, 9344, 7008],
  [4, 5, 7268, 9088],
  [5, 4, 9088, 7268],
  [8, 1, 22528, 2816],
  [9, 16, 6120, 10880],
  [16, 9, 10880, 6120],
  [21, 9, 12244, 5248],
] as const

export function paintCapabilities(provider?: Provider, modelName = '', allow8K = true, smartEdit = false) {
  const isFlow = provider?.transport === 'flow'
  const isDreaminaCanvas = provider?.transport === 'dreamina_canvas'
  const lower = modelName.trim().toLowerCase()
  const isGptImage = /gpt-image|dall-e/i.test(lower)
  const isAutoModel = lower === 'auto' || lower === ''
  const supportsAutoResolution = (isGptImage || smartEdit) && !isDreaminaCanvas
  const supports8K = allow8K && (!provider || provider.transport === 'http')
    && (isNanoBanana3ImageModel(modelName) || (lower === 'nano-banana-3' && yanzuChannel(provider?.baseUrl) === 'standard'))
  // 仅 GPT Image / DALL-E / auto 模型显示生成质量分段（nano-banana / gemini / seedream / 即梦均不显示质量行）
  const supportsQuality = !isDreaminaCanvas && (isGptImage || isAutoModel)
  const canvasModel = isDreaminaCanvas ? dreaminaOptions(modelName, smartEdit) : undefined
  const ratios = canvasModel?.ratios ? DREAMINA_RATIO_OPTIONS.filter(item => canvasModel.ratios?.includes(item.key) || item.key === 'match_input') : isFlow ? FLOW_RATIO_OPTIONS : isDreaminaCanvas ? DREAMINA_RATIO_OPTIONS : STANDARD_RATIO_OPTIONS
  return { canvasModel, isFlow, isDreaminaCanvas, supportsAutoResolution, supports8K, supportsQuality, ratios }
}

export function parsePaintSize(size?: string): [number, number] {
  const match = size?.trim().match(/^(\d+)\s*[x×]\s*(\d+)$/i)
  return match ? [Number(match[1]), Number(match[2])] : [0, 0]
}

export function is8KPaintSize(size?: string): boolean {
  const [width, height] = parsePaintSize(size)
  return width * height >= 8192 * 4096
}

function closestNanoBanana8KSize(ratio: number) {
  return NANO_BANANA_8K_SIZES.reduce((best, option) =>
    Math.abs(option[0] / option[1] - ratio) < Math.abs(best[0] / best[1] - ratio) ? option : best,
  )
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

export function smartEditDimensions(resolution: SmartEditResolution, { width, height }: PaintInputSize) {
  if (resolution === 'auto') return { width, height, size: 'auto' }
  if (resolution === 'source') return { width, height, size: `${width}x${height}` }
  const longEdge = resolution === '4K' ? 3840 : resolution === '2K' ? 2048 : 1024
  const scale = Math.min(longEdge / Math.max(width, height), Math.sqrt(8_294_400 / (width * height)))
  const snap = (value: number) => Math.max(16, Math.floor(value * scale / 16) * 16)
  const w = snap(width), h = snap(height)
  return { width: w, height: h, size: `${w}x${h}` }
}

export function computePaintDimensions(
  resolution: PaintResolution,
  ratio: PaintRatioKey,
  customWidth: number,
  customHeight: number,
  ratioW: number,
  ratioH: number,
  inputSize?: PaintInputSize,
  smartEdit = false,
): { width: number; height: number; size: string } {
  if (resolution === 'custom') {
    const w = clampInt(customWidth, 256, 4096, 2048)
    const h = clampInt(customHeight, 256, 4096, 2048)
    return { width: w, height: h, size: `${w}x${h}` }
  }

  if (smartEdit && inputSize && resolution === 'source') return smartEditDimensions(resolution, inputSize)
  if (smartEdit && ratio === 'match_input' && inputSize && resolution !== '8K') {
    return smartEditDimensions(resolution, inputSize)
  }
  if (smartEdit && resolution === 'auto') return { width: 0, height: 0, size: 'auto' }

  const [rw, rh] = parseRatioTuple(ratio, ratioW, ratioH, inputSize)
  // Avoid clipping the long edge before scaling Flow's extreme ratios.
  if (resolution === '2K' && (ratio === '8:1' || ratio === '1:8')) {
    const width = rw * 256
    const height = rh * 256
    return { width, height, size: `${width}x${height}` }
  }
  if (resolution === '8K') {
    const [, , width, height] = closestNanoBanana8KSize(rw / rh)
    return { width, height, size: `${width}x${height}` }
  }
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
  tier: PaintResolutionTier,
  ratio: PaintRatioKey,
  ratioW: number,
  ratioH: number,
  inputSize?: PaintInputSize,
  smartEdit = false,
): string {
  const dims = computePaintDimensions(tier, ratio, 2048, 2048, ratioW, ratioH, inputSize, smartEdit)
  return `${dims.width} × ${dims.height}`
}

function inferFromLegacySize(size?: string): {
  resolution: PaintResolution
  ratio: PaintRatioKey
  customWidth: number
  customHeight: number
  ratioW?: number
  ratioH?: number
} {
  const [width, height] = parsePaintSize(size)
  if (!width || !height) {
    return { resolution: '1K', ratio: '1:1', customWidth: 2048, customHeight: 2048 }
  }
  const w = clampInt(width, 256, 4096, 1024)
  const h = clampInt(height, 256, 4096, 1024)
  if (is8KPaintSize(size)) {
    const [ratioW, ratioH] = closestNanoBanana8KSize(width / height)
    const ratio = STANDARD_RATIO_OPTIONS.find(item => item.key === `${ratioW}:${ratioH}`)?.key ?? 'custom'
    return { resolution: '8K', ratio, customWidth: w, customHeight: h, ratioW, ratioH }
  }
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
  allow8K = true,
): ResolvedPaintParams {
  const caps = paintCapabilities(provider, modelName, allow8K, Boolean(fields.smartEdit))
  const inferred = inferFromLegacySize(fields.size)

  let resolution: PaintResolution = fields.paintResolution ?? (fields.smartEdit && fields.size === 'auto' ? 'auto' : inferred.resolution)
  const canvasResolution = fields.dreaminaCanvasResolution && caps.canvasModel?.resolutions.includes(fields.dreaminaCanvasResolution)
    ? fields.dreaminaCanvasResolution : caps.canvasModel?.defaultResolution
  if (caps.isDreaminaCanvas) resolution = canvasResolution === '1K' || canvasResolution === '4K' ? canvasResolution : '2K'
  if (caps.isFlow) resolution = modelName === 'Nano Banana 3' ? fields.flowImage?.resolution ?? '2K' : '1K'
  if (resolution === 'auto' && !caps.supportsAutoResolution) {
    resolution = '1K'
  }
  if (resolution === '8K' && !caps.supports8K) {
    resolution = '4K'
  }
  if (resolution === 'source' && !fields.smartEdit) resolution = inferred.resolution

  let ratio: PaintRatioKey = fields.paintRatio ?? (fields.smartEdit ? 'match_input' : inferred.ratio)
  if (fields.ratioLabel === '适配输入' && !fields.paintRatio) {
    ratio = 'match_input'
  }
  if (caps.isFlow && (!fields.paintRatio || ratio === 'match_input' || ratio === 'custom')) {
    const [width, height] = ratio === 'match_input' && inputSize
      ? [inputSize.width, inputSize.height] : parsePaintSize(fields.size)
    if (width && height) {
      ratio = FLOW_IMAGE_RATIOS.find(key => {
        const [w, h] = key.split(':').map(Number)
        return Math.abs(width * h / (height * w) - 1) < 0.025
      }) ?? '1:1'
    }
  }
  if (!caps.ratios.some((item) => item.key === ratio)) {
    ratio = '1:1'
  }

  const customWidth = clampInt(fields.paintCustomWidth ?? inferred.customWidth, 256, 4096, 2048)
  const customHeight = clampInt(fields.paintCustomHeight ?? inferred.customHeight, 256, 4096, 2048)
  const ratioW = clampInt(fields.paintRatioW ?? inferred.ratioW ?? 1, 1, 99, 1)
  const ratioH = clampInt(fields.paintRatioH ?? inferred.ratioH ?? 1, 1, 99, 1)
  const quality: NonNullable<TaskParams['quality']> = fields.quality ?? 'auto'

  const savedInputSize = inferred.ratioW && inferred.ratioH
    ? { width: inferred.ratioW, height: inferred.ratioH } : undefined
  const dims = computePaintDimensions(resolution, ratio, customWidth, customHeight, ratioW, ratioH,
    fields.smartEdit?.sourceSize ?? inputSize ?? savedInputSize, Boolean(fields.smartEdit))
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
    ...(canvasResolution ? { canvasResolution } : {}),
  }
}

export function formatPaintParamSummary(
  resolved: ResolvedPaintParams,
  supportsQuality: boolean,
  inputSize?: PaintInputSize,
): string {
  const qualityPart = supportsQuality ? ` · ${QUALITY_LABEL_MAP[resolved.quality]}` : ''
  if (resolved.resolution === 'source') return `原图尺寸${qualityPart}`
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
  smartEdit = false,
) {
  const resolution = next.resolution ?? current.resolution
  const ratio = smartEdit && (resolution === 'auto' || resolution === 'source') ? 'match_input' : next.ratio ?? current.ratio
  const customWidth = clampInt(next.customWidth ?? current.customWidth, 256, 4096, current.customWidth)
  const customHeight = clampInt(next.customHeight ?? current.customHeight, 256, 4096, current.customHeight)
  const ratioW = clampInt(next.ratioW ?? current.ratioW, 1, 99, current.ratioW)
  const ratioH = clampInt(next.ratioH ?? current.ratioH, 1, 99, current.ratioH)
  const quality = next.quality ?? current.quality
  const dims = computePaintDimensions(resolution, ratio, customWidth, customHeight, ratioW, ratioH, inputSize, smartEdit)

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

export function saveCanvasPaintDefaults({
  paintResolution, paintRatio, paintCustomWidth, paintCustomHeight, paintRatioW, paintRatioH,
}: PaintParamFields): void {
  try {
    window.localStorage.setItem(PAINT_DEFAULTS_KEY, JSON.stringify({
      paintResolution, paintRatio, paintCustomWidth, paintCustomHeight, paintRatioW, paintRatioH,
    }))
  } catch {
    // The node still keeps its own settings if local storage is unavailable.
  }
}

export function newCanvasPaintDefaults(provider?: Provider) {
  const model = pickDefaultImageModel(provider)
  const selection = { providerId: provider?.id ?? '', model }
  try {
    const saved = window.localStorage.getItem(PAINT_DEFAULTS_KEY)
    if (saved) {
      const fields: PaintParamFields = JSON.parse(saved)
      if (fields.paintResolution && PAINT_RESOLUTIONS.includes(fields.paintResolution)) {
        return { ...selection, ...buildPaintParamPatch({}, resolvePaintParams(fields, provider, model)) }
      }
    }
  } catch {
    // Use the default size if the preference cannot be read.
  }
  return { ...selection, size: '1024x1024' }
}

export function pickDefaultImageModel(provider?: Provider, savedModel?: string): string {
  const trimmed = savedModel?.trim() || ''
  if (!provider) return trimmed
  const imageModels = imageModelsForProvider(provider)
  if (trimmed && imageModels.includes(trimmed)) return trimmed
  if (imageModels.length > 0) return imageModels[0]
  if (provider.models.length === 0 && trimmed && !isNonImageModelForProvider(provider, trimmed)) {
    return trimmed
  }
  return ''
}
