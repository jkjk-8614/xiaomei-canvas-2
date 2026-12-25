export type ComfyGraph = Record<string, {
  class_type: string
  inputs: Record<string, unknown>
  _meta?: { title?: string }
}>

export interface ComfyWorkflow {
  id: string
  title: string
  graph: ComfyGraph
  formFields?: ComfyFormField[] | null
}

export interface ComfyFormField {
  nodeId: string
  input: string
  label?: string | null
}

export type ComfyFieldValue = string | number | boolean

const fieldLabels: Record<string, string> = {
  seed: '随机种子', noise_seed: '随机种子', steps: '步数', width: '宽度', height: '高度', batch_size: '批量大小',
  text: '文本', prompt: '提示词', cfg: '提示词强度', denoise: '重绘强度',
}

export function describeComfyFields(workflow: ComfyWorkflow) {
  const fields = workflow.formFields ?? Object.entries(workflow.graph).flatMap(([nodeId, node]) => {
    const inputs = Object.entries(node.inputs).filter(([, value]) => isComfyFieldValue(value)).map(([key]) => key)
    if (node.class_type === 'LoadImage' && !inputs.includes('image')) inputs.unshift('image')
    return inputs.map(input => ({ nodeId, input, label: null }))
  })
  const images = fields.filter(item => item.input === 'image' && workflow.graph[item.nodeId]?.class_type === 'LoadImage')
  const imageOrder = new Map(images.map((item, index) => [item.nodeId, index + 1]))
  return fields.flatMap(field => {
    const node = workflow.graph[field.nodeId]
    if (!node) return []
    const image = node.class_type === 'LoadImage' && field.input === 'image'
    const value = node.inputs[field.input]
    if (!image && !isComfyFieldValue(value)) return []
    const imageLabel = node._meta?.title || (images.length > 1 ? `上传原图 ${imageOrder.get(field.nodeId)}` : '上传原图')
    return [{
      ...field, image, value: isComfyFieldValue(value) ? value : '', node,
      title: node._meta?.title || node.class_type,
      label: field.label || (image ? imageLabel : fieldLabels[field.input] ?? field.input),
    }]
  })
}

function isComfyFieldValue(value: unknown): value is ComfyFieldValue {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

export interface ComfyImage {
  filename: string
  subfolder: string
  type: 'output' | 'temp'
}

export type ComfyRunStatus =
  | { state: 'waiting' }
  | { state: 'failed'; message: string }
  | { state: 'finished'; images: ComfyImage[] }

export const COMFY_RESULT_SIZE = 520
export const COMFY_FAILURE_SIZE = 440

export interface ComfyRun {
  id: string
  url: string
  deadline: number
}

export type ComfyOutcome = { startedAt: number } & (
  | { phase: 'submitting' }
  | { phase: 'waiting'; run: ComfyRun }
  | { phase: 'paused'; run: ComfyRun; message: string }
  | { phase: 'failed'; message: string }
  | { phase: 'finished'; paths: string[] }
)
