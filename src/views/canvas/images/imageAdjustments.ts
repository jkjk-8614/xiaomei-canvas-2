import { presets, relightPrompt, type Lighting } from './relighting'

// 节点目录在模块加载时就要读取标签。函数声明可在分包循环依赖中提前调用。
export function adjustmentLabels() {
  return {
    portrait_retouch: '人像精修',
    relight: '重打光',
    portrait_texture: '人像质感调节',
    expression: '情绪调节',
  } as const
}
export const adjustments = adjustmentLabels()
export type AdjustmentKind = keyof typeof adjustments
export function isAdjustment(kind: unknown): kind is AdjustmentKind {
  return typeof kind === 'string' && Object.hasOwn(adjustments, kind)
}

export const choices = {
  portrait_texture: ['自然肌理', '细腻通透', '胶片颗粒', '哑光肤质', '水润光泽'],
  expression: ['浅笑', '开怀', '平静', '惊喜', '沉思', '严肃'],
}
export type AdjustmentSettings = {
  adjustmentChoice?: string
  adjustmentStrength?: number
  lighting?: Lighting
  lightingPreset?: string
}

export function adjustmentPrompt(kind: AdjustmentKind, data: AdjustmentSettings) {
  if (kind === 'portrait_retouch') return ''
  if (kind === 'relight') return relightPrompt(data.lighting ?? presets.三点布光, data.lightingPreset ?? '三点布光')
  const value = choices[kind].find(name => name === data.adjustmentChoice) ?? choices[kind][0]
  return adjustments[kind] + '：' + value + '，调整强度约 ' + (data.adjustmentStrength ?? 40) +
    '%。保持人物身份、年龄、五官比例、真实皮肤纹理、服饰与背景不变。'
}
