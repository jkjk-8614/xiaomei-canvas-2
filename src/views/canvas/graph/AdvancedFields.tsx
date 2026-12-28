import { type TaskParams } from '../../../types'
import { type NodePatch } from './CanvasNodeTools'
import { type AdvancedData } from './advancedTypes'
import { IMAGE_QUALITY } from './advancedOptions'

export function QualityField({ value, patch }: { value?: TaskParams['quality']; patch: NodePatch }) {
  return <label>生成质量<select value={value ?? ''} onChange={event => patch({ quality: event.target.value || undefined })}>
    <option value="">平台默认</option>
    {Object.entries(IMAGE_QUALITY).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
  </select></label>
}

export function RequestField({ data, patch, label, placeholder }: { data: AdvancedData; patch: NodePatch; label: React.ReactNode; placeholder?: string }) {
  return <label>{label}<textarea rows={3} value={data.request ?? ''} placeholder={placeholder}
    onChange={event => patch({ request: event.target.value })} /></label>
}
