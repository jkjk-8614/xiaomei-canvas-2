export type RetouchTool =
  | 'move'
  | 'marquee'
  | 'crop'
  | 'brush'
  | 'eraser'
  | 'eyedropper'
  | 'text'
  | 'rect'
  | 'ellipse'
  | 'fill'
  | 'zoom'
  | 'hand'

export type BlendMode = 'source-over' | 'multiply' | 'screen' | 'overlay' | 'soft-light' | 'difference'

export interface RetouchAdjustments {
  brightness: number
  contrast: number
  saturate: number
  hue: number
  blur: number
}

export const DEFAULT_ADJUSTMENTS: RetouchAdjustments = {
  brightness: 100,
  contrast: 100,
  saturate: 100,
  hue: 0,
  blur: 0,
}

export const BLEND_MODES: { value: BlendMode; label: string }[] = [
  { value: 'source-over', label: '正常' },
  { value: 'multiply', label: '正片叠底' },
  { value: 'screen', label: '滤色' },
  { value: 'overlay', label: '叠加' },
  { value: 'soft-light', label: '柔光' },
  { value: 'difference', label: '差值' },
]

export const QUICK_SWATCHES = [
  '#111827', '#ffffff', '#ef4444', '#f97316', '#f59e0b', '#10b981',
  '#06b6d4', '#2563eb', '#7c3aed', '#ec4899', '#64748b', '#fde68a',
]

export interface RetouchRect {
  x: number
  y: number
  width: number
  height: number
}

export interface RetouchLayer {
  id: string
  name: string
  visible: boolean
  opacity: number
  blendMode: BlendMode
  offsetX: number
  offsetY: number
  canvas: HTMLCanvasElement
}

export interface RetouchDoc {
  name: string
  width: number
  height: number
  layers: RetouchLayer[]
  activeLayerId: string
  adjustments: RetouchAdjustments
}

export function createOffscreenCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  return canvas
}

export function cloneCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = createOffscreenCanvas(source.width, source.height)
  const ctx = copy.getContext('2d')
  if (ctx) ctx.drawImage(source, 0, 0)
  return copy
}

export function cloneDoc(doc: RetouchDoc): RetouchDoc {
  return {
    ...doc,
    adjustments: { ...doc.adjustments },
    layers: doc.layers.map((layer) => ({
      ...layer,
      canvas: cloneCanvas(layer.canvas),
    })),
  }
}

export function createBlankDoc(name: string, width: number, height: number, fill: string): RetouchDoc {
  const id = crypto.randomUUID()
  const canvas = createOffscreenCanvas(width, height)
  if (fill !== 'transparent') {
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.fillStyle = fill
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
  }
  return {
    name: name.trim() || '未命名文档',
    width: canvas.width,
    height: canvas.height,
    activeLayerId: id,
    adjustments: { ...DEFAULT_ADJUSTMENTS },
    layers: [
      {
        id,
        name: '背景图层',
        visible: true,
        opacity: 100,
        blendMode: 'source-over',
        offsetX: 0,
        offsetY: 0,
        canvas,
      },
    ],
  }
}

export function createDocFromImage(name: string, image: HTMLImageElement): RetouchDoc {
  const id = crypto.randomUUID()
  const canvas = createOffscreenCanvas(image.naturalWidth, image.naturalHeight)
  const ctx = canvas.getContext('2d')
  if (ctx) ctx.drawImage(image, 0, 0)
  return {
    name: name.trim() || '修图文档',
    width: image.naturalWidth,
    height: image.naturalHeight,
    activeLayerId: id,
    adjustments: { ...DEFAULT_ADJUSTMENTS },
    layers: [
      {
        id,
        name: '原图图层',
        visible: true,
        opacity: 100,
        blendMode: 'source-over',
        offsetX: 0,
        offsetY: 0,
        canvas,
      },
    ],
  }
}

export function buildFilterString(adj: RetouchAdjustments): string {
  const parts: string[] = []
  if (adj.brightness !== 100) parts.push(`brightness(${adj.brightness}%)`)
  if (adj.contrast !== 100) parts.push(`contrast(${adj.contrast}%)`)
  if (adj.saturate !== 100) parts.push(`saturate(${adj.saturate}%)`)
  if (adj.hue !== 0) parts.push(`hue-rotate(${adj.hue}deg)`)
  if (adj.blur > 0) parts.push(`blur(${adj.blur}px)`)
  return parts.length ? parts.join(' ') : 'none'
}

export function renderComposite(target: HTMLCanvasElement, doc: RetouchDoc) {
  if (target.width !== doc.width) target.width = doc.width
  if (target.height !== doc.height) target.height = doc.height
  const ctx = target.getContext('2d')
  if (!ctx) return

  const raw = createOffscreenCanvas(doc.width, doc.height)
  const rctx = raw.getContext('2d')
  if (!rctx) return

  // 图层数组索引 0 为最底层，依次向上合成
  for (const layer of doc.layers) {
    if (!layer.visible || layer.opacity <= 0) continue
    rctx.save()
    rctx.globalAlpha = Math.min(1, Math.max(0, layer.opacity / 100))
    rctx.globalCompositeOperation = layer.blendMode
    rctx.drawImage(layer.canvas, layer.offsetX, layer.offsetY)
    rctx.restore()
  }

  ctx.clearRect(0, 0, target.width, target.height)
  ctx.save()
  ctx.filter = buildFilterString(doc.adjustments)
  ctx.drawImage(raw, 0, 0)
  ctx.restore()
}

export function transformDoc(
  doc: RetouchDoc,
  op: 'rotateLeft' | 'rotateRight' | 'flipH' | 'flipV',
): RetouchDoc {
  const swap = op === 'rotateLeft' || op === 'rotateRight'
  const nextWidth = swap ? doc.height : doc.width
  const nextHeight = swap ? doc.width : doc.height
  const nextLayers = doc.layers.map((layer) => {
    // 先把带偏移的图层栅格化到文档画布尺寸再做整图变换，避免偏移错位
    const full = createOffscreenCanvas(doc.width, doc.height)
    const fctx = full.getContext('2d')
    if (fctx) fctx.drawImage(layer.canvas, layer.offsetX, layer.offsetY)

    const out = createOffscreenCanvas(nextWidth, nextHeight)
    const octx = out.getContext('2d')
    if (octx) {
      octx.translate(nextWidth / 2, nextHeight / 2)
      if (op === 'rotateLeft') octx.rotate(-Math.PI / 2)
      else if (op === 'rotateRight') octx.rotate(Math.PI / 2)
      else if (op === 'flipH') octx.scale(-1, 1)
      else if (op === 'flipV') octx.scale(1, -1)
      octx.drawImage(full, -doc.width / 2, -doc.height / 2)
    }
    return { ...layer, offsetX: 0, offsetY: 0, canvas: out }
  })
  return {
    ...doc,
    width: nextWidth,
    height: nextHeight,
    layers: nextLayers,
  }
}

export function cropDoc(doc: RetouchDoc, rect: RetouchRect): RetouchDoc {
  const x = Math.max(0, Math.round(rect.x))
  const y = Math.max(0, Math.round(rect.y))
  const width = Math.max(1, Math.min(doc.width - x, Math.round(rect.width)))
  const height = Math.max(1, Math.min(doc.height - y, Math.round(rect.height)))
  const nextLayers = doc.layers.map((layer) => {
    const out = createOffscreenCanvas(width, height)
    const octx = out.getContext('2d')
    if (octx) {
      octx.drawImage(layer.canvas, layer.offsetX - x, layer.offsetY - y)
    }
    return { ...layer, offsetX: 0, offsetY: 0, canvas: out }
  })
  return {
    ...doc,
    width,
    height,
    layers: nextLayers,
  }
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`
}

export async function loadImageElement(url: string): Promise<HTMLImageElement> {
  const img = new Image()
  img.src = url
  await img.decode()
  if (img.naturalWidth * img.naturalHeight > 50_000_000) {
    throw new Error('请选择不超过 5000 万像素的图片。')
  }
  return img
}
