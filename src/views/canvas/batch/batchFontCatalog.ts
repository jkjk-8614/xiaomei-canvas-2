import type { LocalFont, LocalFontCategory } from '../../../types'

export type FontCategoryFilter = 'all' | LocalFontCategory
export type FontPreviewSize = 'sm' | 'md' | 'lg'
export type FontSampleMode = 'custom' | 'zh' | 'latin'
export type FontPreviewTone = 'light' | 'dark'

export interface ResolvedLocalFont extends LocalFont {
  supportsZh: boolean
  category: LocalFontCategory
  faceCount: number
}

export interface FontPickerPrefs {
  size: FontPreviewSize
  sampleMode: FontSampleMode
  tone: FontPreviewTone
}

export const APPROVED_FONTS_KEY = 'xiaomei.canvas.confirmed-fonts'
export const FAVORITE_FONTS_KEY = 'xiaomei.canvas.favorite-fonts'
export const RECENT_FONTS_KEY = 'xiaomei.canvas.recent-fonts'
export const FONT_PICKER_PREFS_KEY = 'xiaomei.canvas.font-picker-prefs'

export const MAX_RECENT_FONTS = 6

export const FONT_CATEGORY_OPTIONS: ReadonlyArray<{ value: FontCategoryFilter; label: string; shortLabel: string }> = [
  { value: 'all', label: '全部风格', shortLabel: '全部' },
  { value: 'sans', label: '黑体 · 无衬线', shortLabel: '黑体' },
  { value: 'serif', label: '宋体 · 衬线', shortLabel: '宋体' },
  { value: 'round', label: '圆体 · 亲和', shortLabel: '圆体' },
  { value: 'handwriting', label: '手写 · 书法', shortLabel: '手写' },
  { value: 'display', label: '艺术 · 标题', shortLabel: '艺术' },
  { value: 'mono', label: '像素 · 等宽', shortLabel: '像素' },
  { value: 'other', label: '其他字体', shortLabel: '其他' },
]

export const FONT_CATEGORY_BADGE: Record<LocalFontCategory, string> = {
  sans: '黑体',
  serif: '宋体',
  round: '圆体',
  handwriting: '手写',
  display: '艺术',
  mono: '等宽',
  other: '其他',
}

export const PREVIEW_SIZE_CONFIG: Record<FontPreviewSize, { label: string; rowHeight: number; samplePx: number; stagePx: number }> = {
  sm: { label: '小', rowHeight: 42, samplePx: 14, stagePx: 22 },
  md: { label: '中', rowHeight: 52, samplePx: 19, stagePx: 28 },
  lg: { label: '大', rowHeight: 64, samplePx: 25, stagePx: 34 },
}

export const SAMPLE_MODE_OPTIONS: ReadonlyArray<{ value: FontSampleMode; label: string }> = [
  { value: 'custom', label: '当前文案' },
  { value: 'zh', label: '中文示例' },
  { value: 'latin', label: 'AaBb 123' },
]

export const SECTION_ROW_HEIGHT = 28

const HAN_CHAR_RE = /[\u3400-\u9fff]/
const LATIN_OR_DIGIT_RE = /[A-Za-z0-9]/
const KNOWN_ZH_FAMILIES = [
  'yahei', 'simsun', 'nsimsun', 'simhei', 'kaiti', 'fangsong', 'dengxian', 'youyuan', 'lishu',
  'pingfang', 'hiragino', 'source han', 'noto sans sc', 'noto serif sc', 'noto sans cjk',
  'noto serif cjk', 'puhuiti', 'alibaba', 'alimama', 'harmonyos', 'misans', 'stsong', 'stkaiti',
  'stheit', 'stfangso', 'stxingka', 'stliti', 'stzhongsong', 'fzyao', 'fzshu', 'zcool', 'wenquanyi',
]

function containsAny(text: string, patterns: readonly string[]): boolean {
  return patterns.some(pattern => text.includes(pattern))
}

export function inferFontCategory(family: string, label: string): LocalFontCategory {
  const raw = `${label} ${family}`
  const lower = raw.toLowerCase()

  if (
    containsAny(raw, ['像素', '点阵', '等宽']) ||
    containsAny(lower, ['pixel', 'mono', 'consolas', 'courier', 'fixedsys', 'terminal', 'cascadia', 'jetbrains', 'fira code', 'source code', 'menlo', 'inconsolata'])
  ) {
    return 'mono'
  }
  if (
    containsAny(raw, ['楷', '隶', '草书', '行书', '行楷', '瘦金', '魏碑', '手写', '手书', '毛笔', '书法', '钢笔', '硬笔', '颜体', '柳体', '欧体', '篆', '手绘', '笔刷']) ||
    containsAny(lower, ['brush', 'script', 'hand', 'callig', 'cursive', 'comic', 'marker', 'kaiti', 'lishu', 'xingkai', 'stxingka', 'stkaiti', 'stliti'])
  ) {
    return 'handwriting'
  }
  if (
    containsAny(raw, ['幼圆', '圆体', '圆润', '方圆', '准圆', '粗圆', '细圆', '圆黑', '圆']) ||
    containsAny(lower, ['rounded', 'round', 'maru', 'youyuan', 'yuan'])
  ) {
    return 'round'
  }
  if (
    containsAny(raw, ['仿宋', '宋体', '标宋', '书宋', '报宋', '明体', '明朝', '宋']) ||
    containsAny(lower, ['mincho', 'songti', 'simsun', 'nsimsun', 'fangsong', 'stsong', 'stzhongsong', 'georgia', 'times', 'garamond', 'cambria', 'palatino', 'baskerville', 'didot', 'bodoni', 'slab', 'source han serif', 'noto serif']) ||
    (lower.includes('serif') && !lower.includes('sans'))
  ) {
    return 'serif'
  }
  if (
    containsAny(raw, ['综艺', '琥珀', '彩云', '海报', '标题', '创意', '艺术', '装饰', '立体', '复古', '卡通', '萌', '涂鸦', 'POP', 'pop']) ||
    containsAny(lower, ['3d', 'isometric', 'display', 'poster', 'stencil', 'shadow', 'outline', 'retro', 'decor', 'cartoon', 'impact', 'cooper', 'broadway', 'chiller', 'jokerman'])
  ) {
    return 'display'
  }
  if (
    containsAny(raw, ['雅黑', '黑体', '思源黑', '普惠', '鸿蒙', '苹方', '等线', '兰亭', '旗黑', '健康体', '冬青', '正黑', '黑']) ||
    containsAny(lower, ['sans', 'gothic', 'heiti', 'simhei', 'dengxian', 'yahei', 'pingfang', 'misans', 'harmonyos', 'puhuiti', 'arial', 'helvetica', 'segoe', 'inter', 'roboto', 'calibri', 'verdana', 'tahoma', 'trebuchet', 'futura', 'avenir', 'lato', 'montserrat', 'century', 'candara', 'corbel', 'franklin', 'gill', 'bahnschrift'])
  ) {
    return 'sans'
  }
  return 'other'
}

export function inferSupportsZh(family: string, label: string): boolean {
  if (HAN_CHAR_RE.test(label) || HAN_CHAR_RE.test(family)) return true
  const lower = `${label} ${family}`.toLowerCase()
  return containsAny(lower, KNOWN_ZH_FAMILIES)
}

export function resolveLocalFont(font: LocalFont): ResolvedLocalFont {
  return {
    ...font,
    supportsZh: typeof font.supportsZh === 'boolean' ? font.supportsZh : inferSupportsZh(font.family, font.label),
    category: font.category ?? inferFontCategory(font.family, font.label),
    faceCount: typeof font.faceCount === 'number' && font.faceCount > 0 ? font.faceCount : 1,
  }
}

export function toPersistedLocalFont(font: Pick<LocalFont, 'family' | 'label'>): LocalFont {
  return { family: font.family, label: font.label }
}

export function fontCssFamily(font: Pick<LocalFont, 'family' | 'label'>): string {
  const names = [font.family]
  if (font.label && font.label !== font.family) names.push(font.label)
  return names.map(name => JSON.stringify(name)).join(', ')
}

export function textHasHan(text: string): boolean {
  return HAN_CHAR_RE.test(text)
}

export function buildRowSampleText(
  font: Pick<ResolvedLocalFont, 'supportsZh'>,
  mode: FontSampleMode,
  customText: string,
): string {
  if (mode === 'latin') return 'Sample AaBb 123'
  if (mode === 'zh') return font.supportsZh ? '春山可望 · 好物上新' : 'Sample AaBb 123'
  const cleaned = customText.replace(/\s+/g, ' ').trim()
  if (!cleaned) return font.supportsZh ? '春日好礼 Aa 123' : 'Sample AaBb 123'
  if (font.supportsZh) return cleaned
  if (LATIN_OR_DIGIT_RE.test(cleaned)) {
    const latinOnly = cleaned.replace(/[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]+/g, ' ').replace(/\s+/g, ' ').trim()
    if (latinOnly.length >= 2) return latinOnly
  }
  return 'Sample AaBb 123'
}

export function readStringList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    const parsed: unknown = JSON.parse(raw || '[]')
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string' && item.length > 0) : []
  } catch {
    return []
  }
}

export function writeStringList(key: string, items: string[]): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(items))
    return true
  } catch {
    return false
  }
}

export function pushRecentFont(recent: string[], family: string): string[] {
  return [family, ...recent.filter(item => item !== family)].slice(0, MAX_RECENT_FONTS)
}

export function readFontPickerPrefs(): FontPickerPrefs {
  const defaults: FontPickerPrefs = { size: 'md', sampleMode: 'custom', tone: 'light' }
  try {
    const raw = localStorage.getItem(FONT_PICKER_PREFS_KEY)
    if (!raw) return defaults
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return defaults
    const record = parsed as Record<string, unknown>
    return {
      size: record.size === 'sm' || record.size === 'md' || record.size === 'lg' ? record.size : defaults.size,
      sampleMode:
        record.sampleMode === 'custom' || record.sampleMode === 'zh' || record.sampleMode === 'latin'
          ? record.sampleMode
          : defaults.sampleMode,
      tone: record.tone === 'light' || record.tone === 'dark' ? record.tone : defaults.tone,
    }
  } catch {
    return defaults
  }
}

export function writeFontPickerPrefs(prefs: FontPickerPrefs): void {
  try {
    localStorage.setItem(FONT_PICKER_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // 忽略受限环境下的本地写入异常
  }
}

export interface FontFilterCriteria {
  query: string
  zhOnly: boolean
  category: FontCategoryFilter
  onlyFavorites: boolean
  onlyApproved: boolean
  favorites: ReadonlySet<string>
  approved: ReadonlySet<string>
}

export function matchesFontQuery(font: Pick<LocalFont, 'family' | 'label'>, query: string): boolean {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const haystack = `${font.label} ${font.family}`.toLowerCase()
  return tokens.every(token => haystack.includes(token))
}

export function filterFonts(fonts: readonly ResolvedLocalFont[], criteria: FontFilterCriteria): ResolvedLocalFont[] {
  return fonts.filter(font => {
    if (criteria.zhOnly && !font.supportsZh) return false
    if (criteria.category !== 'all' && font.category !== criteria.category) return false
    if (criteria.onlyFavorites && !criteria.favorites.has(font.family)) return false
    if (criteria.onlyApproved && !criteria.approved.has(font.family)) return false
    return matchesFontQuery(font, criteria.query)
  })
}

export type FontVirtualRow =
  | { kind: 'section'; key: string; title: string; count: number }
  | { kind: 'font'; key: string; font: ResolvedLocalFont; group: 'recent' | 'all'; optionIndex: number }

export function buildFontVirtualRows(
  filtered: readonly ResolvedLocalFont[],
  recentFamilies: readonly string[],
  showRecentGroup: boolean,
): { rows: FontVirtualRow[]; optionIndices: number[] } {
  const rows: FontVirtualRow[] = []
  const optionIndices: number[] = []
  let optionCount = 0

  if (showRecentGroup && recentFamilies.length > 0 && filtered.length > 0) {
    const byFamily = new Map(filtered.map(font => [font.family, font]))
    const recents = recentFamilies
      .map(family => byFamily.get(family))
      .filter((font): font is ResolvedLocalFont => Boolean(font))
      .slice(0, MAX_RECENT_FONTS)

    if (recents.length > 0) {
      rows.push({ kind: 'section', key: 'section-recent', title: '最近使用', count: recents.length })
      for (const font of recents) {
        optionIndices.push(rows.length)
        rows.push({ kind: 'font', key: `recent::${font.family}`, font, group: 'recent', optionIndex: optionCount++ })
      }
      rows.push({
        kind: 'section',
        key: 'section-all',
        title: '全部字体',
        count: filtered.length,
      })
    }
  }

  for (const font of filtered) {
    optionIndices.push(rows.length)
    rows.push({ kind: 'font', key: `all::${font.family}`, font, group: 'all', optionIndex: optionCount++ })
  }

  return { rows, optionIndices }
}

export interface VirtualLayout {
  offsets: number[]
  heights: number[]
  totalHeight: number
}

export function computeVirtualLayout(rows: readonly FontVirtualRow[], fontRowHeight: number): VirtualLayout {
  const offsets: number[] = new Array(rows.length)
  const heights: number[] = new Array(rows.length)
  let top = 0
  for (let i = 0; i < rows.length; i += 1) {
    const height = rows[i].kind === 'section' ? SECTION_ROW_HEIGHT : fontRowHeight
    offsets[i] = top
    heights[i] = height
    top += height
  }
  return { offsets, heights, totalHeight: top }
}

export function findVisibleRange(
  layout: VirtualLayout,
  scrollTop: number,
  viewportHeight: number,
  overscan = 6,
): { start: number; end: number } {
  const count = layout.offsets.length
  if (count === 0) return { start: 0, end: 0 }

  let lo = 0
  let hi = count - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (layout.offsets[mid] + layout.heights[mid] <= scrollTop) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  const start = Math.max(0, lo - overscan)
  const bottom = scrollTop + Math.max(viewportHeight, 240)
  let end = lo
  while (end < count && layout.offsets[end] < bottom) {
    end += 1
  }
  return { start, end: Math.min(count, end + overscan) }
}

export function splitHighlightSegments(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!tokens.length || !text) return [{ text, hit: false }]

  const lower = text.toLowerCase()
  const mask = new Uint8Array(text.length)
  for (const token of tokens) {
    let from = 0
    while (from < lower.length) {
      const idx = lower.indexOf(token, from)
      if (idx === -1) break
      for (let i = idx; i < idx + token.length; i += 1) mask[i] = 1
      from = idx + token.length
    }
  }

  const segments: Array<{ text: string; hit: boolean }> = []
  let start = 0
  let current = mask[0] === 1
  for (let i = 1; i <= text.length; i += 1) {
    const next = i < text.length ? mask[i] === 1 : !current
    if (next !== current) {
      segments.push({ text: text.slice(start, i), hit: current })
      start = i
      current = next
    }
  }
  return segments
}
