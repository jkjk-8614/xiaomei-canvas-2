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
  seed: '随机编号',
  noise_seed: '随机编号',
  seed_value: '随机编号',
  control_after_generate: '生成后编号变化',
  steps: '细致程度',
  width: '图片宽度',
  height: '图片高度',
  batch_size: '一次出图张数',
  batch_count: '生成轮数',
  text: '画面描述',
  prompt: '画面描述',
  positive: '画面描述',
  negative: '不想出现的内容',
  cfg: '描述贴合度',
  cfg_scale: '描述贴合度',
  denoise: '改动幅度',
  denoise_strength: '改动幅度',
  scale_by: '放大倍数',
  upscale_by: '放大倍数',
  scale: '缩放倍数',
  image_scale: '缩放倍数',
  resolution: '输出清晰度',
  target_resolution: '输出清晰度',
  megapixels: '目标像素',
  sampler_name: '采样方式',
  scheduler: '步进方式',
  upscale_method: '缩放方式',
  upscale_model: '放大模型',
  strength: '效果强度',
  strength_model: '模型强度',
  strength_clip: '描述强度',
  weight: '影响权重',
  tile_size: '分块大小',
  tile_width: '分块宽度',
  tile_height: '分块高度',
  tile_padding: '边缘留白',
  mask_blur: '边缘柔和',
  overlap: '边缘融合',
  shift: '细节偏移',
  ckpt_name: '主模型',
  unet_name: '主模型',
  model_name: '所用模型',
  vae_name: '色彩解码',
  lora_name: '风格微调',
}

const TECHNICAL_IMAGE_TITLES = /^(load\s*image(\s*mask)?|image\s*loader|上传原图)$/i

export function isComfySeedInput(input: string) {
  return input === 'seed' || input === 'noise_seed'
}

export function isComfyPromptInput(input: string, value: ComfyFieldValue) {
  if (typeof value !== 'string') return false
  if (/^(prompt|text|positive|caption|description|instruction)$/i.test(input)) return true
  return false
}

export function isComfyNegativeInput(input: string) {
  return /^(negative|neg_prompt|negative_prompt)$/i.test(input)
}

export function isComfyModelFileInput(input: string, value: ComfyFieldValue) {
  if (typeof value !== 'string') return false
  return /(_name|ckpt|model|vae|lora|clip|unet)$/i.test(input) || /\.(safetensors|ckpt|pt|pth|gguf|bin|onnx)$/i.test(value)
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
    const rawMetaTitle = node._meta?.title?.trim() ?? ''
    const fallbackImageLabel = images.length > 1 ? `要处理的图片 ${imageOrder.get(field.nodeId)}` : '要处理的图片'
    const imageLabel = rawMetaTitle && !TECHNICAL_IMAGE_TITLES.test(rawMetaTitle) ? rawMetaTitle : fallbackImageLabel
    const customLabel = field.label?.trim()
    const normalizedCustom = customLabel === '随机种子'
      ? '随机编号'
      : customLabel === '上传原图'
        ? fallbackImageLabel
        : customLabel
    return [{
      ...field,
      image,
      value: isComfyFieldValue(value) ? value : '',
      node,
      title: rawMetaTitle || node.class_type,
      label: normalizedCustom || (image ? imageLabel : fieldLabels[field.input] ?? field.input),
    }]
  })
}

export type DescribedComfyField = ReturnType<typeof describeComfyFields>[number]

export function partitionComfyFields(fields: DescribedComfyField[]): {
  primary: DescribedComfyField[]
  advanced: DescribedComfyField[]
} {
  const images: DescribedComfyField[] = []
  const prompts: DescribedComfyField[] = []
  const others: DescribedComfyField[] = []
  const seeds: DescribedComfyField[] = []

  for (const field of fields) {
    if (field.image) {
      images.push(field)
    } else if (isComfySeedInput(field.input)) {
      seeds.push(field)
    } else if (isComfyPromptInput(field.input, field.value) && !isComfyNegativeInput(field.input) && !isComfyModelFileInput(field.input, field.value)) {
      prompts.push(field)
    } else {
      others.push(field)
    }
  }

  // 有图片或画面描述时，零基础最常用的放外面，其余专业参数与随机编号折进「更多设置」
  if (images.length > 0 || prompts.length > 0) {
    return {
      primary: [...images, ...prompts],
      advanced: [...others, ...seeds],
    }
  }

  // 纯参数工作流：把非模型文件、非随机编号的前 3 项留在外面，避免主区空荡荡
  const visibleParams = others.filter(item => !isComfyModelFileInput(item.input, item.value))
  if (visibleParams.length > 0) {
    const primary = visibleParams.slice(0, 3)
    const primarySet = new Set(primary)
    return {
      primary,
      advanced: [...others.filter(item => !primarySet.has(item)), ...seeds],
    }
  }

  if (others.length > 0) {
    return {
      primary: others.slice(0, 2),
      advanced: [...others.slice(2), ...seeds],
    }
  }

  return { primary: seeds, advanced: [] }
}

export function generateRandomComfySeed() {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2))
  return (high & 0x1fffff) * 0x100000000 + low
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
