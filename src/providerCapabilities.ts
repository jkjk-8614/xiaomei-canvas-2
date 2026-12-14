import type { Provider } from './types'

export function isRunwayProvider(provider: Provider) {
  return provider.transport === 'http' && /^https:\/\/api\.dev\.runwayml\.com(?:\/v1)?\/?$/.test(provider.baseUrl)
}

const VIDEO_MODEL_WORDS = new Set([
  'video', 'i2v', 't2v', 's2v', 'v2v', 'gen3', 'gen4', 'pika', 'luma',
  'vidu', 'sora', 'veo', 'kling', 'hailuo', 'pixverse', 'mochi', 'happyhorse',
  'inkling', 'runway',
])

const VIDEO_MODEL_SUBSTRINGS = [
  'seedance', 'cogvideo', 'runway', 'gen-3', 'gen-4', 'gen4.', 'wan2.', 'wan-2', 'wan2_',
  'wanx-video', 'hunyuan-video', 'jimeng-video', 'minimax-video', 'muse-video', 'ray-2',
]

const IMAGE_MODEL_WORDS = new Set([
  'image', 'images', 'img', 'flux', 'imagen', 'mj', 'midjourney', 'sdxl', 'sd3',
  'kolors', 'ideogram', 'recraft', 'kontext', 'cogview', 'wanx', 'hidream', 'bagel',
  'dalle', 'jimeng',
])

const IMAGE_MODEL_SUBSTRINGS = [
  'dall-e', 'stable-diffusion', 'seedream', 'nano-banana', 'banana', 'sd-3',
  'gpt-image', 'qwen-image', 'z-image', 'ernie-irag',
]

const OTHER_NON_IMAGE_WORDS = new Set([
  'embedding', 'embeddings', 'embed', 'rerank', 'reranker', 'moderation',
  'tts', 'whisper', 'transcribe', 'transcription', 'realtime', 'asr',
  'speech', 'audio', 'suno', 'udio', 'bge',
])

const CHAT_MODEL_WORDS = new Set([
  'gpt', 'chatgpt', 'claude', 'gemini', 'deepseek', 'qwen', 'qwq', 'llama',
  'mistral', 'mixtral', 'grok', 'glm', 'kimi', 'moonshot', 'doubao',
  'o1', 'o3', 'o4', 'gemma', 'phi', 'yi', 'baichuan', 'hunyuan', 'ernie',
  'minimax', 'abab', 'sonar', 'step', 'internlm', 'nemotron', 'nova', 'command',
])

const CHAT_MODEL_PREFIXES = [
  'gpt-', 'chatgpt-', 'claude', 'gemini', 'deepseek', 'qwen', 'llama', 'mistral',
  'grok', 'glm-', 'kimi', 'doubao', 'o1', 'o3', 'o4',
]

function shortModelName(id: string): string {
  const full = id.trim().toLowerCase()
  const slash = full.lastIndexOf('/')
  return slash >= 0 ? full.slice(slash + 1) : full
}

export function isNanoBanana3ImageModel(model: string): boolean {
  return shortModelName(model) === 'gemini-nano-banana-3'
}

export function supportsNanoBanana3Output(provider: Provider | undefined, model: string): boolean {
  return provider?.transport === 'http' && isNanoBanana3ImageModel(model)
}

function modelWords(short: string): string[] {
  return short.split(/[^a-z0-9]+/).filter(Boolean)
}

function isLikelyVideoModelName(id: string): boolean {
  const short = shortModelName(id)
  if (!short) return false
  const words = modelWords(short)
  return words.some(w => VIDEO_MODEL_WORDS.has(w))
    || VIDEO_MODEL_SUBSTRINGS.some(sub => short.includes(sub))
}

export function isLikelyImageModelName(id: string): boolean {
  const short = shortModelName(id)
  if (!short || isLikelyVideoModelName(short)) return false
  const words = modelWords(short)
  if (words.some(w => OTHER_NON_IMAGE_WORDS.has(w))) return false
  return words.some(w => IMAGE_MODEL_WORDS.has(w))
    || IMAGE_MODEL_SUBSTRINGS.some(sub => short.includes(sub))
}

function isLikelyNonImageModelName(id: string): boolean {
  const short = shortModelName(id)
  if (!short) return false
  if (isLikelyVideoModelName(short)) return true
  const words = modelWords(short)
  if (words.some(w => OTHER_NON_IMAGE_WORDS.has(w))) return true
  if (isLikelyImageModelName(short)) return false
  return words.some(w => CHAT_MODEL_WORDS.has(w))
    || CHAT_MODEL_PREFIXES.some(prefix => short.startsWith(prefix))
}

const FLOW_VIDEO_MODELS = ['Omni 1.2 Flash']

export function isNonImageModelForProvider(provider: Provider, model: string): boolean {
  if (provider.transport === 'flow' && FLOW_VIDEO_MODELS.includes(model)) return true
  const kind = provider.modelKinds?.[model]
  if (kind === 'image') return false
  if (kind === 'chat' || kind === 'video') return true
  return isLikelyNonImageModelName(model)
}

export function imageModelsForProvider(provider: Provider): string[] {
  const cleaned = stripPlaceholderModels(provider.models)
    .filter(model => provider.transport !== 'flow' || !FLOW_VIDEO_MODELS.includes(model))
  if (!cleaned.length) return []
  const explicitImages = cleaned.filter(model => {
    const kind = provider.modelKinds?.[model]
    if (kind === 'image') return true
    if (kind === 'chat' || kind === 'video') return false
    return isLikelyImageModelName(model)
  })
  if (explicitImages.length > 0) return explicitImages
  return cleaned.filter(model => !isNonImageModelForProvider(provider, model))
}

export function canvasImageOptions(providers: Provider[], saved: { providerId?: string; model?: string } = {}) {
  const available = providers.filter(supportsImageTasks).flatMap(provider => {
    const cleaned = stripPlaceholderModels(provider.models)
    const models = imageModelsForProvider(provider)
    const savedModel = saved.providerId === provider.id ? saved.model?.trim() : undefined
    const hasRealModel = models.some(m => m !== PLACEHOLDER_MODEL)
    if (
      cleaned.length === 0
      && savedModel
      && !(hasRealModel && savedModel === PLACEHOLDER_MODEL)
      && !isNonImageModelForProvider(provider, savedModel)
      && !models.includes(savedModel)
    ) {
      models.push(savedModel)
    }
    if (cleaned.length && !models.length) return []
    return [{ ...provider, models }]
  })
  const provider = available.find(item => item.id === saved.providerId)
    ?? available.find(item => item.models.some(model => item.modelKinds?.[model] === 'image' || isLikelyImageModelName(model)))
    ?? available.find(item => item.models.length > 0)
    ?? available[0]
  const models = provider?.models ?? []
  const chosen = provider?.id === saved.providerId ? saved.model?.trim() ?? '' : ''
  const model = models.includes(chosen)
    ? chosen
    : models[0] ?? (chosen && provider && !isNonImageModelForProvider(provider, chosen) ? chosen : '')
  return { providers: available, selection: { providerId: provider?.id, model } }
}

export const FLOW_IMAGE_RATIOS = [
  '8:1', '1:8', '4:1', '1:4', '21:9', '9:16', '16:9', '2:3',
  '3:2', '3:4', '4:3', '4:5', '5:4', '1:1',
] as const

export function videoModelsForProvider(provider: Provider): string[] {
  if (provider.transport === 'flow') return [...FLOW_VIDEO_MODELS]
  if (isRunwayProvider(provider)) {
    if (!provider.models.length) return ['gen4.5', 'seedance2_5']
  }
  if (provider.transport === 'dreamina') {
    const tagged = provider.models.filter(model =>
      provider.modelKinds?.[model] === 'video' || /seedance|video/i.test(model))
    return tagged.length ? tagged : ['seedance2.0_vip', 'seedance2.0', 'seedance2.0fast', 'seedance2.0mini']
  }
  return provider.models.filter(model =>
    provider.modelKinds?.[model] === 'video' || (!provider.modelKinds?.[model] && isLikelyVideoModelName(model)))
}

export function canvasVideoProviders(providers: Provider[]) {
  return providers
    .map(provider => ({ provider, models: videoModelsForProvider(provider) }))
    .filter(({ models }) => models.length > 0)
}

export function supportsImageTasks(provider: Provider) {
  return (provider.transport === 'http' && !isRunwayProvider(provider)) || provider.transport === 'dreamina' || provider.transport === 'flow'
}

export function canvasImageEditProviders(providers: Provider[], { includeDreamina = false } = {}) {
  return providers
    .filter(provider => supportsImageTasks(provider) && (
      provider.transport === 'http' ? provider.hasKey : includeDreamina && provider.transport === 'dreamina'
    ))
    .map(provider => ({ ...provider, models: imageModelsForProvider(provider) }))
    .filter(provider => provider.models.length > 0)
}

export const PLACEHOLDER_MODEL = '默认模型'

export function stripPlaceholderModels(models: string[]): string[] {
  const unique = [...new Set(models.map((m) => m.trim()).filter(Boolean))]
  return unique.some((m) => m !== PLACEHOLDER_MODEL)
    ? unique.filter((m) => m !== PLACEHOLDER_MODEL)
    : unique
}

export function supportsChat(provider: Provider) {
  return provider.transport !== 'dreamina' && provider.transport !== 'flow' && !isRunwayProvider(provider)
}

export function canvasChatOptions(providers: Provider[], saved: { providerId?: string; model?: string } = {}) {
  const available = providers.filter(supportsChat).flatMap(provider => {
    const cleaned = stripPlaceholderModels(provider.models)
    const kind = (model: string) => provider.modelKinds?.[model]
    const compatible = (model: string) => {
      const explicit = kind(model)
      return explicit === 'chat' || (explicit !== 'image' && explicit !== 'video'
        && !isLikelyImageModelName(model) && !isLikelyVideoModelName(model)
        && !modelWords(shortModelName(model)).some(word => OTHER_NON_IMAGE_WORDS.has(word)))
    }
    const models = cleaned.filter(compatible)
    const savedModel = saved.providerId === provider.id ? saved.model?.trim() : undefined
    if (!cleaned.length && savedModel && compatible(savedModel)) {
      models.push(savedModel)
    }
    if (cleaned.length && !models.length) return []
    const preferred = models.filter(model => kind(model) === 'chat')
    return [{ ...provider, models: [...preferred, ...models.filter(model => kind(model) !== 'chat')] }]
  })
  const provider = available.find(item => item.id === saved.providerId)
    ?? available.find(item => item.models.some(model => item.modelKinds?.[model] === 'chat'))
    ?? available.find(item => item.models.length > 0)
    ?? available[0]
  const models = provider?.models ?? []
  const chosen = provider?.id === saved.providerId ? saved.model?.trim() ?? '' : ''
  const model = models.includes(chosen) ? chosen : models[0] ?? ''
  return { providers: available, selection: { providerId: provider?.id, model } }
}
