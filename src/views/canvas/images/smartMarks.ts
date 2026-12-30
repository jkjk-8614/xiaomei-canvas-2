import type { CanvasRegion } from '../../../types'

export type MarkPoint = { x: number; y: number }
export type Mark = { box: CanvasRegion; text: string; shape?: 'box' | 'ellipse' | 'text' | 'arrow'; from?: MarkPoint }

export function pointBox(point: MarkPoint, w: number, h: number) {
  const width = Math.min(1, w), height = Math.min(1, h)
  return { x: Math.min(1 - width, Math.max(0, point.x - width / 2)),
    y: Math.min(1 - height, Math.max(0, point.y - height / 2)), width, height }
}

// Preserve the existing rectangular mask protocol with narrow horizontal spans.
export function markMask(mark: Mark, width: number, height: number) {
  const b = mark.box
  if (mark.shape !== 'ellipse') return [b]
  const scale = Math.min(1, 2048 / Math.max(width, height))
  const count = Math.max(1, Math.min(96, Math.floor(b.height * height * scale / 2)))
  const spans: CanvasRegion[] = []
  for (let i = 0; i < count; i++) {
    const dy = 2 * (i + .5) / count - 1
    const span = b.width * Math.sqrt(1 - dy * dy)
    if (span * width * scale < 1) continue
    spans.push({ x: b.x + (b.width - span) / 2, y: b.y + b.height * i / count,
      width: span, height: b.height / count })
  }
  return spans.length ? spans : [b]
}

export function markInstruction(mark: Mark) {
  if (mark.shape === 'text') return '在此处排印文字「' + mark.text + '」，准确保留字形和内容'
  if (mark.shape === 'ellipse') return '仅修改椭圆内的内容：' + mark.text
  if (mark.shape === 'arrow') return '修改箭头指向的目标，不绘制箭头：' + mark.text
  return mark.text
}
