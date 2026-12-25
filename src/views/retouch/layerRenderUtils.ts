import type { LayerColorAdjustments, LayerPlane, LayerTextData } from '../../api'
import { measure } from './layerBounds'

export const DEFAULT_COLOR_ADJUSTMENTS: LayerColorAdjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  hue: 0,
  temperature: 0,
}

export function normalizeAdjustments(adj?: Partial<LayerColorAdjustments>): LayerColorAdjustments {
  return {
    brightness: adj?.brightness ?? 0,
    contrast: adj?.contrast ?? 0,
    saturation: adj?.saturation ?? 0,
    hue: adj?.hue ?? 0,
    temperature: adj?.temperature ?? 0,
  }
}

export function hasColorAdjustments(adj?: LayerColorAdjustments): boolean {
  if (!adj) return false
  return (
    Math.abs(adj.brightness) >= 0.01 ||
    Math.abs(adj.contrast) >= 0.01 ||
    Math.abs(adj.saturation) >= 0.01 ||
    Math.abs(adj.hue) >= 0.01 ||
    Math.abs(adj.temperature) >= 0.01
  )
}

export function countActiveAdjustments(adj?: LayerColorAdjustments): number {
  if (!adj) return 0
  return [adj.brightness, adj.contrast, adj.saturation, adj.hue, adj.temperature].filter(
    value => Math.abs(value) >= 0.01,
  ).length
}

/**
 * 与后端 Rust `apply_color_adjustments` 保持像素级一致的调色运算。
 */
export function applyCanvasColorAdjustments(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  adj?: LayerColorAdjustments,
): void {
  if (!adj || !hasColorAdjustments(adj) || w <= 0 || h <= 0) return
  const imageData = ctx.getImageData(0, 0, w, h)
  const data = imageData.data
  const b = (100 + adj.brightness) / 100
  const c = (100 + adj.contrast) / 100
  const s = (100 + adj.saturation) / 100
  const rad = (adj.hue * Math.PI) / 180
  const cosH = Math.cos(rad)
  const sinH = Math.sin(rad)
  const m00 = 0.213 + cosH * 0.787 - sinH * 0.213
  const m01 = 0.715 - cosH * 0.715 - sinH * 0.715
  const m02 = 0.072 - cosH * 0.072 + sinH * 0.928
  const m10 = 0.213 - cosH * 0.213 + sinH * 0.143
  const m11 = 0.715 + cosH * 0.285 + sinH * 0.14
  const m12 = 0.072 - cosH * 0.072 - sinH * 0.283
  const m20 = 0.213 - cosH * 0.213 - sinH * 0.787
  const m21 = 0.715 - cosH * 0.715 + sinH * 0.715
  const m22 = 0.072 + cosH * 0.928 + sinH * 0.072
  const temp = adj.temperature / 100

  const doB = Math.abs(adj.brightness) >= 0.01
  const doC = Math.abs(adj.contrast) >= 0.01
  const doS = Math.abs(adj.saturation) >= 0.01
  const doH = Math.abs(adj.hue) >= 0.01
  const doT = Math.abs(adj.temperature) >= 0.01

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue
    let r = data[i] / 255
    let g = data[i + 1] / 255
    let bl = data[i + 2] / 255

    if (doB) {
      r *= b
      g *= b
      bl *= b
    }
    if (doC) {
      r = (r - 0.5) * c + 0.5
      g = (g - 0.5) * c + 0.5
      bl = (bl - 0.5) * c + 0.5
    }
    if (doS) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * bl
      r = luma + (r - luma) * s
      g = luma + (g - luma) * s
      bl = luma + (bl - luma) * s
    }
    if (doH) {
      const nr = m00 * r + m01 * g + m02 * bl
      const ng = m10 * r + m11 * g + m12 * bl
      const nb = m20 * r + m21 * g + m22 * bl
      r = nr
      g = ng
      bl = nb
    }
    if (doT) {
      r += temp * 0.14
      g += temp * 0.03
      bl -= temp * 0.14
    }

    data[i] = Math.round(Math.max(0, Math.min(1, r)) * 255)
    data[i + 1] = Math.round(Math.max(0, Math.min(1, g)) * 255)
    data[i + 2] = Math.round(Math.max(0, Math.min(1, bl)) * 255)
  }
  ctx.putImageData(imageData, 0, 0)
}

export const LAYER_FONT_FAMILIES = [
  { label: '默认无衬线', value: '"PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif' },
  { label: '思源黑体 / 微软雅黑', value: '"Microsoft YaHei", "Noto Sans SC", sans-serif' },
  { label: '宋体 / 衬线体', value: '"Songti SC", "SimSun", Georgia, serif' },
  { label: '楷体 / 手写感', value: '"KaiTi", "STKaiti", cursive, serif' },
  { label: '等宽字体', value: 'Consolas, "Cascadia Mono", monospace' },
] as const

export function createDefaultTextData(content = '双击编辑文字'): LayerTextData {
  return {
    content,
    fontSize: 64,
    color: '#ffffff',
    fontWeight: 700,
    fontFamily: LAYER_FONT_FAMILIES[0].value,
    align: 'center',
    lineHeight: 1.2,
    letterSpacing: 0,
    boxRect: [0.15, 0.35, 0.7, 0.28],
    strokeColor: '#000000',
    strokeWidth: 0,
  }
}

function measureTrackedLine(ctx: CanvasRenderingContext2D, line: string, letterSpacing: number): number {
  if (!line) return 0
  if (Math.abs(letterSpacing) < 0.05) return ctx.measureText(line).width
  let total = 0
  const chars = [...line]
  for (let i = 0; i < chars.length; i++) {
    total += ctx.measureText(chars[i]).width
    if (i < chars.length - 1) total += letterSpacing
  }
  return total
}

function drawTrackedLine(
  ctx: CanvasRenderingContext2D,
  line: string,
  x: number,
  y: number,
  align: 'left' | 'center' | 'right',
  letterSpacing: number,
  strokeWidth: number,
): void {
  if (!line) return
  if (Math.abs(letterSpacing) < 0.05) {
    ctx.textAlign = align
    if (strokeWidth > 0) ctx.strokeText(line, x, y)
    ctx.fillText(line, x, y)
    return
  }
  const width = measureTrackedLine(ctx, line, letterSpacing)
  let cursor = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x
  ctx.textAlign = 'left'
  for (const ch of [...line]) {
    if (strokeWidth > 0) ctx.strokeText(ch, cursor, y)
    ctx.fillText(ch, cursor, y)
    cursor += ctx.measureText(ch).width + letterSpacing
  }
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  content: string,
  maxWidth: number,
  letterSpacing: number,
): string[] {
  const paragraphs = content.replace(/\r\n/g, '\n').split('\n')
  const lines: string[] = []
  for (const para of paragraphs) {
    if (!para) {
      lines.push('')
      continue
    }
    if (maxWidth <= 0 || measureTrackedLine(ctx, para, letterSpacing) <= maxWidth) {
      lines.push(para)
      continue
    }
    let current = ''
    for (const ch of [...para]) {
      const candidate = current + ch
      if (current && measureTrackedLine(ctx, candidate, letterSpacing) > maxWidth) {
        lines.push(current)
        current = ch
      } else {
        current = candidate
      }
    }
    if (current) lines.push(current)
  }
  return lines.length ? lines : ['']
}

/**
 * 将可编辑文字图层渲染到透明离屏 Canvas（尺寸按 `[w, h]` 等比缩放字号）。
 */
export function renderTextLayerCanvas(
  textData: LayerTextData,
  w: number,
  h: number,
  designSize: [number, number],
): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w))
  canvas.height = Math.max(1, Math.round(h))
  const ctx = canvas.getContext('2d')!
  const scaleX = canvas.width / Math.max(1, designSize[0])
  const scaleY = canvas.height / Math.max(1, designSize[1])
  const scale = (scaleX + scaleY) / 2
  const fontSize = Math.max(8, textData.fontSize * scale)
  const weight = textData.fontWeight || 700
  const family = textData.fontFamily || LAYER_FONT_FAMILIES[0].value
  const lineHeightPx = fontSize * Math.max(0.85, textData.lineHeight || 1.2)
  const letterSpacingPx = (textData.letterSpacing || 0) * scale
  const strokePx = Math.max(0, (textData.strokeWidth || 0) * scale)

  const [bx, by, bw, bh] = textData.boxRect ?? [0.1, 0.1, 0.8, 0.2]
  const boxX = bx * canvas.width
  const boxY = by * canvas.height
  const boxW = Math.max(fontSize * 1.5, bw * canvas.width)
  const boxH = Math.max(lineHeightPx, bh * canvas.height)

  ctx.save()
  ctx.font = `${weight} ${fontSize}px ${family}`
  ctx.textBaseline = 'top'
  ctx.fillStyle = textData.color || '#ffffff'
  if (strokePx > 0) {
    ctx.strokeStyle = textData.strokeColor || '#000000'
    ctx.lineWidth = strokePx * 2
    ctx.lineJoin = 'round'
  }

  const lines = wrapTextLines(ctx, textData.content || '', boxW, letterSpacingPx)
  const totalHeight = lines.length * lineHeightPx
  const startY = boxY + Math.max(0, (boxH - totalHeight) / 2)
  const anchorX =
    textData.align === 'center'
      ? boxX + boxW / 2
      : textData.align === 'right'
        ? boxX + boxW
        : boxX

  lines.forEach((line, index) => {
    const y = startY + index * lineHeightPx
    drawTrackedLine(ctx, line, anchorX, y, textData.align || 'left', letterSpacingPx, strokePx)
  })
  ctx.restore()
  return canvas
}

export function measureCanvasAlpha(canvas: HTMLCanvasElement): [number, number, number, number] {
  const w = canvas.width
  const h = canvas.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  const pixels = ctx.getImageData(0, 0, w, h).data
  let left = w
  let right = 0
  let top = h
  let bottom = 0
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (pixels[(y * w + x) * 4 + 3] < 10) continue
      left = Math.min(left, x)
      right = Math.max(right, x + 1)
      top = Math.min(top, y)
      bottom = y + 1
    }
  }
  return right > left ? [left, top, right - left, bottom - top] : [0, 0, w, h]
}

export function sampleDominantLayerColor(image?: HTMLImageElement): string {
  if (!image || !image.naturalWidth || !image.naturalHeight) return '#ffffff'
  const w = Math.min(128, image.naturalWidth)
  const h = Math.min(128, image.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(image, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data
  let rSum = 0
  let gSum = 0
  let bSum = 0
  let count = 0
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 140) continue
    rSum += data[i]
    gSum += data[i + 1]
    bSum += data[i + 2]
    count++
  }
  if (!count) return '#ffffff'
  const hex = (n: number) => Math.round(n / count).toString(16).padStart(2, '0')
  return `#${hex(rSum)}${hex(gSum)}${hex(bSum)}`
}

export const LAYER_TEXT_OCR_PROMPT =
  '识别这张透明背景图层中的主体文字内容和排版样式。只输出 JSON 对象：{"text":"完整文字(多行用\\n分隔)","color":"#RRGGBB","align":"left|center|right","weight":700,"box":[左,上,右,下]}。其中 box 是 0 到 1 的相对坐标。若没有可辨识文字，返回 {"text":""}。不要输出多余解释。'

export function parseRecognizedTextLayer(
  reply: string,
  sourceImage: HTMLImageElement | undefined,
  designSize: [number, number],
  sourceImagePath?: string,
): LayerTextData {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')
  if (start < 0 || end <= start) {
    throw new Error('未能解析文字识别结果，请重试')
  }
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(reply.slice(start, end + 1)) as Record<string, unknown>
  } catch {
    throw new Error('未能解析文字识别结果，请重试')
  }
  const text = typeof parsed.text === 'string' ? parsed.text.trim() : ''
  if (!text) {
    throw new Error('当前图层未识别到清晰可编辑文字')
  }

  let boxRect: [number, number, number, number] = [0.1, 0.3, 0.8, 0.25]
  if (sourceImage && sourceImage.naturalWidth > 0 && sourceImage.naturalHeight > 0) {
    const [left, top, bw, bh] = measure(sourceImage)
    boxRect = [
      left / sourceImage.naturalWidth,
      top / sourceImage.naturalHeight,
      Math.max(0.05, bw / sourceImage.naturalWidth),
      Math.max(0.04, bh / sourceImage.naturalHeight),
    ]
  }
  const rawBox = parsed.box
  if (
    Array.isArray(rawBox) &&
    rawBox.length === 4 &&
    rawBox.every(n => typeof n === 'number' && n >= 0 && n <= 1) &&
    rawBox[2] > rawBox[0] &&
    rawBox[3] > rawBox[1]
  ) {
    // 优先采用非透明像素的精确几何外框，仅当原图无法测量时用模型 box
    if (!sourceImage) {
      boxRect = [rawBox[0], rawBox[1], rawBox[2] - rawBox[0], rawBox[3] - rawBox[1]]
    }
  }

  const lines = text.split('\n').filter(Boolean)
  const lineCount = Math.max(1, lines.length)
  const estHeight = (boxRect[3] * designSize[1]) / (lineCount * 1.18)
  const maxChars = Math.max(1, ...lines.map(line => line.length))
  const estWidth = (boxRect[2] * designSize[0]) / Math.max(1, maxChars * 0.72)
  const fontSize = Math.round(Math.max(16, Math.min(260, Math.min(estHeight, estWidth * 1.35))))

  const rawColor = typeof parsed.color === 'string' ? parsed.color.trim() : ''
  const color = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : sampleDominantLayerColor(sourceImage)
  const rawAlign = parsed.align
  const align: 'left' | 'center' | 'right' =
    rawAlign === 'center' || rawAlign === 'right' ? rawAlign : 'left'
  const rawWeight = typeof parsed.weight === 'number' ? parsed.weight : 700
  const fontWeight = rawWeight >= 650 ? 700 : rawWeight >= 450 ? 500 : 400

  return {
    content: text,
    fontSize,
    color,
    fontWeight,
    fontFamily: LAYER_FONT_FAMILIES[0].value,
    align,
    lineHeight: 1.18,
    letterSpacing: 0,
    boxRect,
    strokeColor: '#000000',
    strokeWidth: 0,
    sourceImagePath,
  }
}

export function layerTypeLabel(plane: LayerPlane, isBackground: boolean): string {
  if (plane.kind === 'text' || plane.textData) return '文字图层'
  if (plane.kind === 'background' || isBackground) return '背景图层'
  return '图片图层'
}
