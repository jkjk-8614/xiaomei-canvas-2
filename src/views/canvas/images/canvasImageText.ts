import type { CanvasRegion } from '../../../api'

export const imageTextRecognitionPrompt = '读取图片中清晰可辨的文字。按阅读顺序分组并逐字保留原文。返回 JSON 对象 {"groups":[{"text":"原文","box":[左,上,右,下]}]}。坐标从左上角起，用 0 到 1 表示占原图宽高的比例，无法定位则省略 box。没有可辨文字时返回空数组。只返回 JSON。'

export type ImageTextGroup = { text: string; edited: string; box?: CanvasRegion }

export function readImageTextGroups(reply: string): ImageTextGroup[] {
  const start = reply.indexOf('{')
  const end = reply.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('识字结果的格式无法读取，请重新识别')
  let document: unknown
  try { document = JSON.parse(reply.slice(start, end + 1)) } catch {
    throw new Error('识字结果的格式无法读取，请重新识别')
  }
  const groups = (document as { groups?: unknown } | null)?.groups
  if (!Array.isArray(groups)) throw new Error('识字结果的格式无法读取，请重新识别')
  return groups.flatMap(group => {
    if (typeof group?.text !== 'string' || !group.text.trim()) return []
    const text: string = group.text.trim()
    const coords: unknown = group.box
    if (Array.isArray(coords) && coords.length === 4 && coords.every(n => typeof n === 'number' && n >= 0 && n <= 1)) {
      const [x, y, right, bottom] = coords as number[]
      if (right > x && bottom > y) return [{ text, edited: text, box: { x, y, width: right - x, height: bottom - y } }]
    }
    return [{ text, edited: text }]
  })
}
