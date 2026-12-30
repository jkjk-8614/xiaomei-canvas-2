export type PortraitCategory = 'face' | 'makeup' | 'body'

export type FaceSubTab = 'skin' | 'eyes' | 'eyebrows' | 'nose' | 'lips' | 'shape'

export type MakeupSubTab = 'presets' | 'lip' | 'blush' | 'eye' | 'contour'

export type BlushStyle = 'apple' | 'underEye' | 'temple'

export type PortraitNumericKey =
  // 皮肤
  | 'skinSmooth'
  | 'skinTexture'
  | 'skinGlow'
  | 'skinRosy'
  | 'skinWhiten'
  // 眼睛
  | 'eyeEnlarge'
  | 'eyeDistance'
  | 'eyeTilt'
  | 'eyeHeight'
  | 'eyeBrighten'
  | 'darkCircleRemove'
  // 眉毛
  | 'browHeight'
  | 'browDistance'
  | 'browThickness'
  | 'browArch'
  | 'browDarken'
  // 鼻子
  | 'noseSlim'
  | 'noseWing'
  | 'noseLength'
  | 'noseTip'
  | 'noseHighlight'
  // 嘴唇
  | 'mouthSize'
  | 'mouthWidth'
  | 'mouthSmile'
  | 'lipThickness'
  | 'philtrum'
  | 'teethWhiten'
  // 脸型
  | 'faceSlim'
  | 'faceSmall'
  | 'cheekboneSlim'
  | 'jawSlim'
  | 'chinLength'
  | 'foreheadHeight'
  // 妆容强度
  | 'lipStrength'
  | 'lipGloss'
  | 'blushStrength'
  | 'eyeShadowStrength'
  | 'eyelinerStrength'
  | 'contourShadow'
  | 'contourHighlight'
  // 身材塑形
  | 'bodySlim'
  | 'legLengthen'
  | 'waistSlim'
  | 'headSmall'
  | 'armSlim'
  | 'shoulderAdjust'

export type PortraitParams = Record<PortraitNumericKey, number> & {
  lipColor: string
  blushColor: string
  blushStyle: BlushStyle
  eyeShadowColor: string
  makeupPreset: string
}

export interface PortraitSliderMeta {
  key: PortraitNumericKey
  label: string
  min: number
  max: number
  defaultValue: number
  requiresFace?: boolean
}

export interface PortraitSwatch {
  id: string
  label: string
  color: string
}

export interface MakeupPreset {
  id: string
  label: string
  accent: string
  patch: Partial<PortraitParams>
}

export const PORTRAIT_CATEGORIES: ReadonlyArray<{ id: PortraitCategory; label: string }> = [
  { id: 'face', label: '脸部精修' },
  { id: 'makeup', label: '妆容' },
  { id: 'body', label: '身材塑形' },
]

export const FACE_SUB_TABS: ReadonlyArray<{ id: FaceSubTab; label: string }> = [
  { id: 'skin', label: '皮肤' },
  { id: 'eyes', label: '眼睛' },
  { id: 'eyebrows', label: '眉毛' },
  { id: 'nose', label: '鼻子' },
  { id: 'lips', label: '嘴唇' },
  { id: 'shape', label: '脸型' },
]

export const MAKEUP_SUB_TABS: ReadonlyArray<{ id: MakeupSubTab; label: string }> = [
  { id: 'presets', label: '一键' },
  { id: 'lip', label: '口红' },
  { id: 'blush', label: '腮红' },
  { id: 'eye', label: '眼妆' },
  { id: 'contour', label: '修容' },
]

export const BLUSH_STYLES: ReadonlyArray<{ id: BlushStyle; label: string }> = [
  { id: 'apple', label: '苹果肌' },
  { id: 'underEye', label: '眼下微醺' },
  { id: 'temple', label: '侧颊修颜' },
]

export const LIP_SWATCHES: ReadonlyArray<PortraitSwatch> = [
  { id: 'rose-bean', label: '豆沙玫瑰', color: '#c85564' },
  { id: 'velvet-red', label: '复古正红', color: '#b82534' },
  { id: 'tomato', label: '烂番茄', color: '#c84231' },
  { id: 'peach-milk', label: '蜜桃奶杏', color: '#d97b6c' },
  { id: 'berry', label: '微醺梅子', color: '#973157' },
  { id: 'caramel', label: '焦糖红棕', color: '#9d4337' },
]

export const BLUSH_SWATCHES: ReadonlyArray<PortraitSwatch> = [
  { id: 'peach', label: '元气蜜桃', color: '#ee817c' },
  { id: 'mist-pink', label: '柔雾甜粉', color: '#e588a4' },
  { id: 'apricot', label: '日晒奶杏', color: '#df8c6c' },
  { id: 'rose-wine', label: '微醺玫瑰', color: '#c96279' },
]

export const EYESHADOW_SWATCHES: ReadonlyArray<PortraitSwatch> = [
  { id: 'earth', label: '暖大地棕', color: '#946552' },
  { id: 'peach-pink', label: '温柔桃粉', color: '#c27b7f' },
  { id: 'champagne', label: '香槟浅棕', color: '#b48a6b' },
  { id: 'smoke', label: '冷雾烟灰', color: '#6b6772' },
]

export const FACE_SLIDERS: Record<FaceSubTab, ReadonlyArray<PortraitSliderMeta>> = {
  skin: [
    { key: 'skinSmooth', label: '质感磨皮', min: 0, max: 100, defaultValue: 0 },
    { key: 'skinTexture', label: '皮肤纹理', min: 0, max: 100, defaultValue: 0 },
    { key: 'skinGlow', label: '皮肤透亮', min: 0, max: 100, defaultValue: 0 },
    { key: 'skinRosy', label: '皮肤红润', min: 0, max: 100, defaultValue: 0 },
    { key: 'skinWhiten', label: '皮肤美白', min: 0, max: 100, defaultValue: 0 },
  ],
  eyes: [
    { key: 'eyeEnlarge', label: '大眼', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'eyeDistance', label: '眼距', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'eyeTilt', label: '眼尾', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'eyeHeight', label: '眼高', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'eyeBrighten', label: '亮眼', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'darkCircleRemove', label: '去黑眼圈', min: 0, max: 100, defaultValue: 0, requiresFace: true },
  ],
  eyebrows: [
    { key: 'browHeight', label: '眉高', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'browDistance', label: '眉距', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'browThickness', label: '眉粗', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'browArch', label: '眉峰', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'browDarken', label: '浓眉', min: 0, max: 100, defaultValue: 0, requiresFace: true },
  ],
  nose: [
    { key: 'noseSlim', label: '瘦鼻', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'noseWing', label: '缩鼻翼', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'noseLength', label: '鼻长', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'noseTip', label: '鼻尖', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'noseHighlight', label: '鼻梁高光', min: 0, max: 100, defaultValue: 0, requiresFace: true },
  ],
  lips: [
    { key: 'mouthSize', label: '嘴型大小', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'mouthWidth', label: '嘴宽', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'mouthSmile', label: '微笑', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'lipThickness', label: '唇厚', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'philtrum', label: '人中', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'teethWhiten', label: '美牙', min: 0, max: 100, defaultValue: 0, requiresFace: true },
  ],
  shape: [
    { key: 'faceSlim', label: '瘦脸', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'faceSmall', label: '小脸', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'cheekboneSlim', label: '瘦颧骨', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'jawSlim', label: '下颌收窄', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'chinLength', label: '下巴长度', min: -100, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'foreheadHeight', label: '发际线', min: -100, max: 100, defaultValue: 0, requiresFace: true },
  ],
}

export const MAKEUP_SLIDERS: Record<Exclude<MakeupSubTab, 'presets'>, ReadonlyArray<PortraitSliderMeta>> = {
  lip: [
    { key: 'lipStrength', label: '口红浓度', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'lipGloss', label: '唇部水光', min: 0, max: 100, defaultValue: 0, requiresFace: true },
  ],
  blush: [
    { key: 'blushStrength', label: '腮红浓度', min: 0, max: 100, defaultValue: 0, requiresFace: true },
  ],
  eye: [
    { key: 'eyeShadowStrength', label: '眼影浓度', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'eyelinerStrength', label: '眼线加深', min: 0, max: 100, defaultValue: 0, requiresFace: true },
  ],
  contour: [
    { key: 'contourShadow', label: '侧影修容', min: 0, max: 100, defaultValue: 0, requiresFace: true },
    { key: 'contourHighlight', label: '立体高光', min: 0, max: 100, defaultValue: 0, requiresFace: true },
  ],
}

export const BODY_SLIDERS: ReadonlyArray<PortraitSliderMeta> = [
  { key: 'bodySlim', label: '全身瘦身', min: 0, max: 100, defaultValue: 0 },
  { key: 'legLengthen', label: '拉长美腿', min: 0, max: 100, defaultValue: 0 },
  { key: 'waistSlim', label: '瘦腰', min: 0, max: 100, defaultValue: 0 },
  { key: 'headSmall', label: '小头', min: 0, max: 100, defaultValue: 0 },
  { key: 'armSlim', label: '瘦手臂', min: 0, max: 100, defaultValue: 0 },
  { key: 'shoulderAdjust', label: '美肩', min: -100, max: 100, defaultValue: 0 },
]

export const MAKEUP_PRESETS: ReadonlyArray<MakeupPreset> = [
  {
    id: 'none',
    label: '原图无妆',
    accent: '#d4d4d8',
    patch: {
      makeupPreset: 'none',
      lipStrength: 0,
      lipGloss: 0,
      blushStrength: 0,
      eyeShadowStrength: 0,
      eyelinerStrength: 0,
      contourShadow: 0,
      contourHighlight: 0,
    },
  },
  {
    id: 'clear-nude',
    label: '清透裸妆',
    accent: '#dfa093',
    patch: {
      makeupPreset: 'clear-nude',
      lipColor: '#d97b6c',
      lipStrength: 28,
      lipGloss: 24,
      blushColor: '#ee817c',
      blushStyle: 'apple',
      blushStrength: 22,
      eyeShadowColor: '#b48a6b',
      eyeShadowStrength: 18,
      eyelinerStrength: 16,
      contourShadow: 14,
      contourHighlight: 22,
    },
  },
  {
    id: 'vitality-peach',
    label: '元气蜜桃',
    accent: '#ef8682',
    patch: {
      makeupPreset: 'vitality-peach',
      lipColor: '#c85564',
      lipStrength: 42,
      lipGloss: 36,
      blushColor: '#ee817c',
      blushStyle: 'underEye',
      blushStrength: 38,
      eyeShadowColor: '#c27b7f',
      eyeShadowStrength: 28,
      eyelinerStrength: 22,
      contourShadow: 12,
      contourHighlight: 26,
    },
  },
  {
    id: 'red-brown',
    label: '气质红棕',
    accent: '#a2463a',
    patch: {
      makeupPreset: 'red-brown',
      lipColor: '#9d4337',
      lipStrength: 56,
      lipGloss: 18,
      blushColor: '#df8c6c',
      blushStyle: 'temple',
      blushStrength: 30,
      eyeShadowColor: '#946552',
      eyeShadowStrength: 40,
      eyelinerStrength: 34,
      contourShadow: 30,
      contourHighlight: 28,
    },
  },
  {
    id: 'hong-kong',
    label: '氛围港风',
    accent: '#b42b3b',
    patch: {
      makeupPreset: 'hong-kong',
      lipColor: '#b82534',
      lipStrength: 62,
      lipGloss: 14,
      blushColor: '#c96279',
      blushStyle: 'temple',
      blushStrength: 26,
      eyeShadowColor: '#6b6772',
      eyeShadowStrength: 36,
      eyelinerStrength: 42,
      contourShadow: 36,
      contourHighlight: 32,
    },
  },
]

const ALL_SLIDER_METAS: ReadonlyArray<PortraitSliderMeta> = [
  ...Object.values(FACE_SLIDERS).flat(),
  ...Object.values(MAKEUP_SLIDERS).flat(),
  ...BODY_SLIDERS,
]

export function createDefaultPortraitParams(): PortraitParams {
  const numeric = Object.fromEntries(
    ALL_SLIDER_METAS.map(meta => [meta.key, meta.defaultValue]),
  ) as Record<PortraitNumericKey, number>
  return {
    ...numeric,
    lipColor: LIP_SWATCHES[0].color,
    blushColor: BLUSH_SWATCHES[0].color,
    blushStyle: 'apple',
    eyeShadowColor: EYESHADOW_SWATCHES[0].color,
    makeupPreset: 'none',
  }
}

export const DEFAULT_PORTRAIT_PARAMS: Readonly<PortraitParams> = createDefaultPortraitParams()

export function clampSliderValue(key: PortraitNumericKey, value: number): number {
  const meta = ALL_SLIDER_METAS.find(item => item.key === key)
  if (!meta || !Number.isFinite(value)) return 0
  return Math.max(meta.min, Math.min(meta.max, Math.round(value)))
}

export function isPortraitModified(params: PortraitParams): boolean {
  for (const meta of ALL_SLIDER_METAS) {
    if (params[meta.key] !== meta.defaultValue) return true
  }
  return false
}

export type PortraitResetScope =
  | { category: 'face'; subTab: FaceSubTab }
  | { category: 'makeup'; subTab: MakeupSubTab }
  | { category: 'body' }

export function resetScopeLabel(scope: PortraitResetScope): string {
  if (scope.category === 'body') return '身材塑形'
  if (scope.category === 'face') {
    return FACE_SUB_TABS.find(item => item.id === scope.subTab)?.label ?? '脸部'
  }
  if (scope.subTab === 'presets') return '妆容'
  return MAKEUP_SUB_TABS.find(item => item.id === scope.subTab)?.label ?? '妆容'
}

export function scopeKeys(scope: PortraitResetScope): ReadonlyArray<PortraitNumericKey> {
  if (scope.category === 'body') return BODY_SLIDERS.map(item => item.key)
  if (scope.category === 'face') return FACE_SLIDERS[scope.subTab].map(item => item.key)
  if (scope.subTab === 'presets') return Object.values(MAKEUP_SLIDERS).flat().map(item => item.key)
  return MAKEUP_SLIDERS[scope.subTab].map(item => item.key)
}

export function isScopeModified(params: PortraitParams, scope: PortraitResetScope): boolean {
  return scopeKeys(scope).some(key => params[key] !== DEFAULT_PORTRAIT_PARAMS[key])
}

export function resetPortraitScope(params: PortraitParams, scope: PortraitResetScope): PortraitParams {
  const next = { ...params }
  for (const key of scopeKeys(scope)) {
    next[key] = DEFAULT_PORTRAIT_PARAMS[key]
  }
  if (scope.category === 'makeup') {
    if (scope.subTab === 'presets') {
      next.lipColor = DEFAULT_PORTRAIT_PARAMS.lipColor
      next.blushColor = DEFAULT_PORTRAIT_PARAMS.blushColor
      next.blushStyle = DEFAULT_PORTRAIT_PARAMS.blushStyle
      next.eyeShadowColor = DEFAULT_PORTRAIT_PARAMS.eyeShadowColor
      next.makeupPreset = 'none'
    } else if (!isScopeModified(next, { category: 'makeup', subTab: 'presets' })) {
      next.makeupPreset = 'none'
    } else {
      next.makeupPreset = ''
    }
  }
  return next
}

export function applyMakeupPreset(params: PortraitParams, presetId: string): PortraitParams {
  const preset = MAKEUP_PRESETS.find(item => item.id === presetId)
  if (!preset) return params
  return { ...params, ...preset.patch }
}

export function samePortraitParams(a: PortraitParams, b: PortraitParams): boolean {
  if (
    a.lipColor !== b.lipColor ||
    a.blushColor !== b.blushColor ||
    a.blushStyle !== b.blushStyle ||
    a.eyeShadowColor !== b.eyeShadowColor ||
    a.makeupPreset !== b.makeupPreset
  ) {
    return false
  }
  for (const meta of ALL_SLIDER_METAS) {
    if (a[meta.key] !== b[meta.key]) return false
  }
  return true
}

export interface PortraitHistoryState {
  past: PortraitParams[]
  present: PortraitParams
  future: PortraitParams[]
}

const MAX_HISTORY_STEPS = 80

export function createPortraitHistory(initial = createDefaultPortraitParams()): PortraitHistoryState {
  return { past: [], present: initial, future: [] }
}

export function commitPortraitHistory(
  history: PortraitHistoryState,
  next: PortraitParams,
): PortraitHistoryState {
  if (samePortraitParams(history.present, next)) return history
  const past = [...history.past, history.present]
  if (past.length > MAX_HISTORY_STEPS) past.splice(0, past.length - MAX_HISTORY_STEPS)
  return { past, present: next, future: [] }
}

export function undoPortraitHistory(history: PortraitHistoryState): PortraitHistoryState {
  if (!history.past.length) return history
  const previous = history.past[history.past.length - 1]
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future].slice(0, MAX_HISTORY_STEPS),
  }
}

export function redoPortraitHistory(history: PortraitHistoryState): PortraitHistoryState {
  if (!history.future.length) return history
  const [next, ...rest] = history.future
  return {
    past: [...history.past, history.present].slice(-MAX_HISTORY_STEPS),
    present: next,
    future: rest,
  }
}

export function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  if (clean.length !== 6) return [0.78, 0.33, 0.39]
  const r = parseInt(clean.slice(0, 2), 16)
  const g = parseInt(clean.slice(2, 4), 16)
  const b = parseInt(clean.slice(4, 6), 16)
  if (![r, g, b].every(Number.isFinite)) return [0.78, 0.33, 0.39]
  return [r / 255, g / 255, b / 255]
}
