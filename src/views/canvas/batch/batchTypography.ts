import type { LocalFont, LocalTypography } from '../../../types'
import type { DetailScreen } from '../../ecommerce/detailPlanner'
import type { ReferenceStudy } from '../../ecommerce/detailReferences'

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
  + textPositions.join('、') + '中选一项，有参考时沿用其文字位置。自由策划时首屏上方居中，中段结合镜头切换左右留白，末屏回到全景，商品落在文字对侧。中文标题优先 5 至 9 字，侧栏用 | 分成每行不超过 5 字的意群。副题限一句，中文不超过 14 字。标签只补充新信息，最多两个，无需补充时留空。文案由本地排版，构图为其留白，画面描述不包含文案、字体或要求画字的指令。'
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

function placementFor(position: unknown, study?: ReferenceStudy) {
  const base = positions[textPosition(position)]
  if (!study?.layout || (study.textPosition && study.textPosition !== position)) return base
  return { area: study.layout.area ?? base.area, align: study.layout.align ?? base.align }
}

export function localText(item: TextSource, font: LocalFont | undefined, mode: string, richness: string, study?: ReferenceStudy): LocalTypography | undefined {
  if (!font || !copyEnabled(mode)) return
  const d = item.detail
  const limit = richness === '精简' ? 2 : richness === '丰富' ? 6 : 4
  const params = mode === '每屏只标参数'
  const layout = study?.layout
  let title = params ? '' : item.headline.split('|').map(s => s.trim()).filter(Boolean).join('\n')
  if (layout?.rows === 2 && /^[\u3400-\u9fff]{4,14}$/.test(title)) {
    const mid = Math.floor(title.length / 2)
    title = title.slice(0, mid) + '\n' + title.slice(mid)
  }
  const lines = (value: string) => [...new Set(value.split(/[，、,]/).map(s => s.trim()).filter(Boolean))].slice(0, limit).join('   ')
  const body = params ? lines(d?.specs ?? item.specs ?? '')
    : mode === '每屏可加短标题' ? ''
    : d ? [d.subtitle.trim(), lines(d.tags)].filter(Boolean).join('\n') : item.body?.trim() ?? ''
  if (!title && !body) return
  return { family: font.family, title, body: body.replace(/\r\n?/g, '\n'),
    ...placementFor(d?.textPosition ?? item.textPosition, study),
    titleScale: layout?.titleScale, bodyRatio: layout?.bodyRatio, titleColor: layout?.titleColor,
    bodyColor: layout?.bodyColor, barColor: title && body ? layout?.barColor : undefined }
}

export function backgroundRule(position: unknown, reserve: boolean, study?: ReferenceStudy) {
  const name = textPosition(position)
  const [x, y, width, height] = placementFor(position, study).area.map(n => Math.round(100 * n))
  const placement = study?.layout?.area && y + height <= 50
    ? `从画面顶部至高度 ${y + height + 4}% 为完整背景，商品最高点和局部放大图均在此线下方，必要时下移或缩小商品`
    : study?.layout?.area && y >= 50
      ? `商品最低点不得低于画面高度 ${y - 4}%，下部只保留背景`
    : study?.layout?.area ? '保留参考图的主体朝向，按目标画幅适配，主体与留白区间隔至少画宽的 4%'
    : y < 10 ? '主体最高点在画面高度 36% 以下，视觉重心下移'
    : y > 60 ? '主体最低点不超过画面高度 64%，视觉重心上移'
    : name === '左侧' ? '主体放在右半幅' : '主体放在左半幅'
  return [
    '最终只输出摄影底图。保留商品自身印刷、图案和标识，画面其余部分不生成文字、数字、装饰字、占位符或文字框。忽略其他要求画字的指令。',
    reserve && `在画面${name}留出干净、低纹理、明暗均匀的背景供后期排版，主体避让此区域（左起${x}%，上起${y}%，宽${width}%，高${height}%）。${placement}，商品轮廓、道具、枝叶和强阴影均不得侵入留白，构图冲突时优先保证留白。`,
  ].filter(Boolean).join('')
}
