import { canvasChatOptions } from '../../../providerCapabilities'
import { type Provider } from '../../../types'
import { type ModelConfig, type NodePatch } from './CanvasNodeTools'
import { type AdvancedData } from './advancedTypes'

export function selectedModel({ providerId, model }: ModelConfig) {
  if (!providerId) throw new Error('请先在 API 设置中添加支持生图的平台')
  if (!model) throw new Error('请选择或填写生图模型名称')
  return { providerId, model }
}

export function selectedTextModel(providers: Provider[], selection?: ModelConfig) {
  const { providerId, model } = canvasChatOptions(providers, selection).selection
  if (!providerId || !model) throw new Error('请在 API 设置中添加对话平台并选择模型')
  return { providerId, model }
}

export function options(label: string, values: string[], value: string | undefined, onChange: (value: string) => void) {
  return <label>{label}<select value={value ?? values[0]} onChange={event => onChange(event.target.value)}>
    {values.map(item => <option key={item}>{item}</option>)}</select></label>
}

export function imageSizes(data: AdvancedData, patch: NodePatch) {
  return options('输出尺寸', ['1024x1024', '1536x1024', '1024x1536', '2048x2048', '2048x1152', '1152x2048', '4096x4096'],
    data.size, size => patch({ size }))
}

export const IMAGE_QUALITY = { auto: '自动', low: '低', medium: '中', high: '高' } as const

export function move<T>(list: T[], index: number, delta: number) {
  const updated = [...list]
  const [entry] = updated.splice(index, 1)
  updated.splice(index + delta, 0, entry)
  return updated
}

export const modelOutputRule = '直接输出可供下游使用的内容。'

export const RENDER_RATIOS = ['1:1', '4:5', '9:16', '16:9', '3:4']
export const CLONE_RATIOS = [
  ['template', '跟随模板'], ['1024x1024', '1:1'], ['768x1024', '3:4'],
  ['768x960', '4:5'], ['576x1024', '9:16'], ['1024x576', '16:9'],
]
export const RENDER_LIMITS = { image: 1, 'image:style': 1, 'image:product': 4 }
export const SQUARE_SIZES = ['1024x1024', '2048x2048', '4096x4096']
