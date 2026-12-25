import type { LocalFont, LocalTypography } from '../../../types'
import type { DetailScreen } from '../../ecommerce/detailPlanner'

const positions: Record<string, Pick<LocalTypography, 'area' | 'align'>> = {
  上方居中: { area: [0.06, 0.05, 0.88, 0.28], align: 'center' },
  左上: { area: [0.06, 0.05, 0.8, 0.28], align: 'left' },
  右上: { area: [0.14, 0.05, 0.8, 0.28], align: 'right' },
  左侧: { area: [0.05, 0.22, 0.41, 0.56], align: 'left' },
  右侧: { area: [0.54, 0.22, 0.41, 0.56], align: 'right' },
  左下: { area: [0.06, 0.67, 0.8, 0.28], align: 'left' },
  右下: { area: [0.14, 0.67, 0.8, 0.28], align: 'right' },
  下方居中: { area: [0.06, 0.67, 0.88, 0.28], align: 'center' },
}
export const textPositions = Object.keys(positions)
export const localPlanRule = '只参考构图、留白、色彩和光线，忽略参考图中的文字和字形。每项增加 textPosition 字符串，从'
  + textPositions.join('、') + '中选一项，尽量沿用参考图的文字位置。文案由本地排版，构图为其留白，画面描述不包含文案、字体或要求画字的指令。'
export const simpleLocalPlanRule = localPlanRule + 'headline 是最终可见的短标题，body 是可选的副标题和卖点字符串，specs 是有依据的参数字符串，缺失时填空字符串。prompt 只描述无字底图，写清场景、配色、光线与构图。'

export function textPosition(value: unknown) {
  return typeof value === 'string' && Object.hasOwn(positions, value) ? value : textPositions[0]
}

export function localPlanFields(row: { textPosition?: unknown; body?: unknown; specs?: unknown }) {
  return {
    textPosition: textPosition(row.textPosition),
    body: typeof row.body === 'string' ? row.body.trim() : '',
    specs: typeof row.specs === 'string' ? row.specs.trim() : '',
  }
}

export function copyEnabled(mode: string) {
  return !['无文案纯海报', '预留文案区域', '全部无文字'].includes(mode)
}

type TextSource = {
  headline: string
  detail?: DetailScreen
  body?: string
  specs?: string
  textPosition?: string
}

export function localText(item: TextSource, font: LocalFont | undefined, mode: string, richness: string): LocalTypography | undefined {
  if (!font || !copyEnabled(mode)) return
  const d = item.detail
  const limit = richness === '精简' ? 2 : richness === '丰富' ? 6 : 4
  const params = mode === '每屏只标参数'
  const title = params ? '' : item.headline.split('|').map(s => s.trim()).filter(Boolean).join('\n')
  const lines = (value: string) => [...new Set(value.split(/[，、,]/).map(s => s.trim()).filter(Boolean))].slice(0, limit).join('   ')
  const body = params ? lines(d?.specs ?? item.specs ?? '')
    : mode === '每屏可加短标题' ? ''
    : d ? [d.subtitle.trim(), lines(d.tags)].filter(Boolean).join('\n') : item.body?.trim() ?? ''
  if (!title && !body) return
  return { family: font.family, title, body: body.replace(/\r\n?/g, '\n'), ...positions[textPosition(d?.textPosition ?? item.textPosition)] }
}

export function backgroundRule(position: unknown, reserve: boolean) {
  const name = textPosition(position)
  const [x, y, width, height] = positions[name].area.map(n => Math.round(100 * n))
  return [
    '最终只输出摄影底图。保留商品自身印刷、图案和标识，画面其余部分不生成文字、数字、装饰字、占位符或文字框。忽略其他要求画字的指令。',
    reserve && `在画面${name}留出干净、低纹理、明暗均匀的背景供后期排版，主体避让此区域（左起${x}%，上起${y}%，宽${width}%，高${height}%）。`,
  ].filter(Boolean).join('')
}
