import type { CliTransport, DiscoveredModel, Provider, ProviderTransport } from './types'
import { yanzuChannel } from './yanzu.ts'

export type ProviderChannel = 'cli' | 'api' | 'web'

export interface ProviderChannelMeta {
  key: ProviderChannel
  label: string
  shortLabel: string
}

export const PROVIDER_CHANNEL_META: Record<ProviderChannel, ProviderChannelMeta> = {
  cli: { key: 'cli', label: '本机 CLI', shortLabel: 'CLI' },
  api: { key: 'api', label: 'API 平台', shortLabel: 'API' },
  web: { key: 'web', label: '网页平台', shortLabel: '网页' },
}

export const PROVIDER_CHANNEL_ORDER: readonly ProviderChannel[] = ['cli', 'api', 'web']

const LOCAL_CLI_SORT_ORDER: readonly Exclude<CliTransport, 'flow'>[] = [
  'dreamina_canvas',
  'doubao_cli',
  'codex',
  'antigravity',
]

export type MediaOperation = 'speech' | 'transcribe' | 'dubbing' | 'depthApi'
export type MediaModel = {
  id: string; wav?: boolean; voices: string[]; speed: [number, number] | null; instructions: boolean; chinese: boolean
}

function videoService(id: string) {
  switch (shortModelName(id)) {
    case 'video-dub':
    case 'video-dubbing': return 'dubbing'
    case 'video-depth':
    case 'video-depth-anything': return 'depthApi'
  }
}

export function mediaServiceOptions(providers: Provider[], operation: MediaOperation, catalogs: Map<string, MediaModel[]>) {
  return providers.filter(p => providerChannel(p.transport) === 'api' && p.hasKey).map(p => {
    const prefix = p.baseUrl.replace(/\/+$/, '')
    const entries = catalogs.get(p.id) ?? stripPlaceholderModels(p.models).map(id => ({
      id, voices: [], speed: null, instructions: false, chinese: false,
    }))
    const options: MediaModel[] = []
    for (const item of entries) {
      const id = item.id
      if (options.some(m => m.id === id)) continue
      if (prefix === 'https://openrouter.ai/api/v1') {
        if (catalogs.has(p.id) && (operation === 'transcribe' || (operation === 'speech' && item.voices.length))) options.push(item)
      } else if (operation === 'speech') {
        if (/^(tts-1(?:-hd)?(?:-1106)?|gpt-4o-mini-tts(?:-\d{4}-\d\d-\d\d)?)$/.test(id)) {
          const mini = id.startsWith('gpt-4o-mini-tts')
          const voices = ['alloy','echo','fable','nova','onyx','shimmer']
          if (mini) voices.push('ash','ballad','coral','sage','verse','marin','cedar')
          options.push({ id, voices, speed: [0.5, 2], instructions: mini, chinese: true })
        } else if (/^https:\/\/ai\.comfly\.org(?:\/v1)?$/.test(prefix) && /^speech-(?:01|02|2\.6|2\.8)-(hd|turbo)$/.test(id)) {
          options.push({ id, voices: ['male-qn-qingse','female-shaonv','female-yujie','male-qn-jingying','female-chengshu','male-qn-badao','female-tianmei'], speed: [0.5, 2], instructions: false, chinese: true })
        } else if (prefix === 'https://maas.qianwenaiapi.com/compatible-mode/v1' && id === 'qwen3-tts-flash') {
          options.push({ id, voices: ['Cherry','Serena','Ethan','Chelsie','Momo','Vivian','Moon','Maia','Kai','Nofish'], speed: null, instructions: false, chinese: true })
        }
      } else if (operation === 'transcribe' && /^(whisper-1|gpt-4o-(?:mini-)?transcribe(?:-\d{4}-\d\d-\d\d)?)$/.test(id)) {
        options.push(item)
      } else if (videoService(id) === operation) {
        options.push(item)
      }
    }
    options.sort((a,b) => Number(b.chinese) - Number(a.chinese) || a.id.localeCompare(b.id))
    return { id: p.id, name: p.name, options }
  }).filter(p => p.options.length)
}

export function providerChannel(transport: ProviderTransport | undefined): ProviderChannel {
  if (!transport || transport === 'http') return 'api'
  if (transport === 'flow') return 'web'
  return 'cli'
}

export function providerDisplayName(provider: Pick<Provider, 'name' | 'transport'>): string {
  return provider.transport === 'flow' ? 'Flow' : provider.name
}

export interface ProviderChannelGroup {
  channel: ProviderChannel
  label: string
  shortLabel: string
  providers: Provider[]
}

export function groupProvidersByChannel(providers: readonly Provider[]): ProviderChannelGroup[] {
  const buckets: Record<ProviderChannel, Provider[]> = {
    cli: [],
    api: [],
    web: [],
  }
  for (const provider of providers) {
    buckets[providerChannel(provider.transport)].push(provider)
  }
  buckets.cli.sort((a, b) => {
    const aIdx = LOCAL_CLI_SORT_ORDER.indexOf(a.transport as Exclude<CliTransport, 'flow'>)
    const bIdx = LOCAL_CLI_SORT_ORDER.indexOf(b.transport as Exclude<CliTransport, 'flow'>)
    const safeA = aIdx === -1 ? LOCAL_CLI_SORT_ORDER.length : aIdx
    const safeB = bIdx === -1 ? LOCAL_CLI_SORT_ORDER.length : bIdx
    return safeA - safeB
  })
  return PROVIDER_CHANNEL_ORDER
    .filter(channel => buckets[channel].length > 0)
    .map(channel => ({
      channel,
      label: PROVIDER_CHANNEL_META[channel].label,
      shortLabel: PROVIDER_CHANNEL_META[channel].shortLabel,
      providers: buckets[channel],
    }))
}

const catalogKey = 'xiaomei.dreaminaCanvas.images'
let catalog: Map<string, DiscoveredModel['specs']> | undefined

export function rememberDreaminaCatalog(rows: DiscoveredModel[]) {
  catalog = new Map(rows.map(row => [row.id, row.specs]))
  try { localStorage.setItem(catalogKey, JSON.stringify([...catalog])) } catch { /* Keep in memory. */ }
}

function dreaminaSpecs(id: string) {
  if (!catalog) {
    try { catalog = new Map(JSON.parse(localStorage.getItem(catalogKey) || '[]')) }
    catch { catalog = new Map() }
  }
  return catalog.get(id)
}

export function dreaminaOptions(id: string, editing = false) {
  const modes = dreaminaSpecs(id)?.modes
  const mode = modes?.find(m => m.name === (editing ? 'i2i' : 't2i')) ?? modes?.[0]
  const resolution = mode?.flags?.find(f => f.flag === '--resolution')
  return {
    ratios: mode?.flags?.find(f => f.flag === '--ratio')?.values,
    resolutions: resolution?.values ?? [],
    defaultResolution: resolution?.defaultValue,
    vip: mode?.vipResolutions ?? [],
    count: mode?.flags?.find(f => f.flag === '--count'),
    maxReferences: modes?.find(m => m.name === 'i2i')?.references?.max,
  }
}

export function modelDisplayName(transport: Provider['transport'] | undefined, id: string) {
  if (transport === 'dreamina_canvas' && dreaminaSpecs(id)?.displayName) return dreaminaSpecs(id)?.displayName ?? id
  if (transport === 'dreamina_canvas' && id.startsWith('seedream_')) {
    return 'Seedream ' + id.slice(9).replaceAll('_', ' ').replace(/pro|lite|flash/gi, word => word[0].toUpperCase() + word.slice(1))
  }
  return id
}

export function isRunwayProvider(provider: Provider) {
  return provider.transport === 'http' && /^https:\/\/api\.dev\.runwayml\.com(?:\/v1)?\/?$/.test(provider.baseUrl)
}

const VIDEO_MODEL_WORDS = new Set([
  'video', 'i2v', 't2v', 's2v', 'v2v', 'gen3', 'gen4', 'pika', 'luma',
  'vidu', 'sora', 'veo', 'kling', 'hailuo', 'pixverse', 'mochi', 'happyhorse',
  'inkling', 'runway', 'happywan', 'magi2', 'omnihuman',
])

const VIDEO_MODEL_SUBSTRINGS = [
  'seedance', 'cogvideo', 'runway', 'wan2.', 'wan-2', 'wan2_',
  'wan3.', 'wan-3', 'wan3_', 'wanx-video', 'hunyuan-video', 'jimeng-video',
  'minimax-video', 'minimax-h3', 'muse-video', 'ray-2', 'magi-2', 'h3-highspeed', 'lib-video',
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
  'speech', 'audio', 'suno', 'udio', 'bge', 'music', 'voice',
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
    || /(?:^|[^a-z0-9])gen-[34]/.test(short)
    || VIDEO_MODEL_SUBSTRINGS.some(sub => short.includes(sub))
}

export function isLikelyImageModelName(id: string): boolean {
  const short = shortModelName(id)
  if (!short || isLikelyVideoModelName(short)) return false
  const words = modelWords(short)
  if (words.some(w => OTHER_NON_IMAGE_WORDS.has(w))) return false
  return words.some(w => IMAGE_MODEL_WORDS.has(w) || /^imagen[34]$/.test(w))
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

// Match local_cli/agent_image.rs. Tool choices are distinct from the chat model IDs.
const toolSuffix = ' · 内置生图'
function usesImageTool(provider: Provider) {
  return provider.transport === 'codex' || provider.transport === 'antigravity'
}

export function isNonImageModelForProvider(provider: Provider, model: string): boolean {
  if (usesImageTool(provider)) return !imageModelsForProvider(provider).includes(model)
  if (provider.transport === 'flow' && FLOW_VIDEO_MODELS.includes(model)) return true
  const kind = provider.modelKinds?.[model]
  if (kind === 'image') return false
  if (kind !== undefined) return true
  return isLikelyNonImageModelName(model)
}

const imageModelsCache = new WeakMap<Provider, string[]>()

function computeImageModelsForProvider(provider: Provider): string[] {
  const cleaned = stripPlaceholderModels(provider.models)
    .filter(model => provider.transport !== 'flow' || !FLOW_VIDEO_MODELS.includes(model))
  if (!cleaned.length) return []
  if (usesImageTool(provider)) {
    return cleaned.filter(id => {
      const kind = provider.modelKinds?.[id]
      return kind !== 'video' && kind !== 'other'
    }).map(id => id.endsWith(toolSuffix) ? id : id + toolSuffix)
  }
  const explicitImages = cleaned.filter(model => {
    const kind = provider.modelKinds?.[model]
    if (kind === 'image') return true
    if (kind !== undefined) return false
    return isLikelyImageModelName(model)
  })
  if (explicitImages.length > 0) return explicitImages
  return cleaned.filter(model => !isNonImageModelForProvider(provider, model))
}

export function imageModelsForProvider(provider: Provider): string[] {
  const cached = imageModelsCache.get(provider)
  if (cached) return cached
  const computed = computeImageModelsForProvider(provider)
  imageModelsCache.set(provider, computed)
  return computed
}

function computeCanvasImageOptions(providers: Provider[], saved: { providerId?: string; model?: string }) {
  const available = providers.filter(supportsImageTasks).flatMap(provider => {
    const cleaned = stripPlaceholderModels(provider.models)
    const baseModels = imageModelsForProvider(provider)
    if (provider.transport === 'dreamina_canvas' && !baseModels.length) return []
    const savedModel = saved.providerId === provider.id ? saved.model?.trim() : undefined
    const models = !cleaned.length && savedModel && !isNonImageModelForProvider(provider, savedModel)
      ? [savedModel] : baseModels
    if ((cleaned.length || usesImageTool(provider)) && !models.length) return []
    return [{ ...provider, models }]
  })
  const provider = available.find(item => item.id === saved.providerId)
    ?? available.find(item => item.models.some(model => item.modelKinds?.[model] === 'image' || isLikelyImageModelName(model)))
    ?? available.find(item => item.models.length > 0)
    ?? available[0]
  const models = provider?.models ?? []
  const chosen = provider?.id === saved.providerId ? saved.model?.trim() ?? '' : ''
  const model = models.includes(chosen) ? chosen : models[0] ?? ''
  // An unconfigured platform can be set up from the picker, but cannot run a task.
  const pending = providers.find(item => item.transport === 'dreamina_canvas' && !item.models.length)
  const pickerProviders = pending ? [...available, pending] : available
  return { providers: available, pickerProviders, selection: { providerId: provider?.id, model } }
}

const defaultCanvasImageOptionsCache = new WeakMap<Provider[], ReturnType<typeof computeCanvasImageOptions>>()

export function canvasImageOptions(providers: Provider[], saved: { providerId?: string; model?: string } = {}) {
  if (!saved.providerId && !saved.model) {
    const cached = defaultCanvasImageOptionsCache.get(providers)
    if (cached) return cached
    const computed = computeCanvasImageOptions(providers, saved)
    defaultCanvasImageOptionsCache.set(providers, computed)
    return computed
  }
  return computeCanvasImageOptions(providers, saved)
}

export const FLOW_IMAGE_RATIOS = [
  '8:1', '1:8', '4:1', '1:4', '21:9', '9:16', '16:9', '2:3',
  '3:2', '3:4', '4:3', '4:5', '5:4', '1:1',
] as const

export function videoModelsForProvider(provider: Provider): string[] {
  if (usesImageTool(provider) || provider.transport === 'dreamina_canvas') return []
  if (provider.transport === 'flow') return [...FLOW_VIDEO_MODELS]
  if (isRunwayProvider(provider)) {
    if (!provider.models.length) return ['gen4.5', 'seedance2_5']
  }
  return stripPlaceholderModels(provider.models).filter(model => {
    if (videoService(model)) return false
    const kind = provider.modelKinds?.[model]
    if (kind !== undefined) return kind === 'video'
    return isLikelyVideoModelName(model)
      && !modelWords(shortModelName(model)).some(word => OTHER_NON_IMAGE_WORDS.has(word))
  })
}

export function canvasVideoProviders(providers: Provider[]) {
  return providers
    .map(provider => ({ provider, models: videoModelsForProvider(provider) }))
    .filter(({ models }) => models.length > 0)
}

export function supportsImageTasks(provider: Provider) {
  if (yanzuChannel(provider.baseUrl) === 'personal') return false
  return usesImageTool(provider) || (provider.transport === 'http' && !isRunwayProvider(provider)) || provider.transport === 'dreamina_canvas' || provider.transport === 'flow' || provider.transport === 'doubao_cli'
}

const canvasImageEditProvidersCache = new WeakMap<Provider[], { default?: Provider[]; withDreamina?: Provider[] }>()

export function canvasImageEditProviders(providers: Provider[], { includeDreamina = false } = {}) {
  let bucket = canvasImageEditProvidersCache.get(providers)
  const cached = includeDreamina ? bucket?.withDreamina : bucket?.default
  if (cached) return cached
  const computed = providers
    .filter(provider => supportsImageTasks(provider) && (
      provider.transport === 'http' ? provider.hasKey : includeDreamina && provider.transport === 'dreamina_canvas'
    ))
    .map(provider => ({ ...provider, models: imageModelsForProvider(provider) }))
    .filter(provider => provider.models.length > 0)
  if (!bucket) {
    bucket = {}
    canvasImageEditProvidersCache.set(providers, bucket)
  }
  if (includeDreamina) bucket.withDreamina = computed
  else bucket.default = computed
  return computed
}

export const PLACEHOLDER_MODEL = '默认模型'

export function stripPlaceholderModels(models: string[]): string[] {
  const unique = [...new Set(models.map((m) => m.trim()).filter(Boolean))]
  return unique.some((m) => m !== PLACEHOLDER_MODEL)
    ? unique.filter((m) => m !== PLACEHOLDER_MODEL)
    : unique
}

export function supportsChat(provider: Provider) {
  if (yanzuChannel(provider.baseUrl) === 'personal') return false
  return provider.transport !== 'dreamina_canvas' && provider.transport !== 'flow' && !isRunwayProvider(provider)
}

function computeCanvasChatOptions(providers: Provider[], saved: { providerId?: string; model?: string }) {
  const available = providers.filter(supportsChat).flatMap(provider => {
    const cleaned = stripPlaceholderModels(provider.models)
    const kind = (model: string) => provider.modelKinds?.[model]
    const compatible = (model: string) => {
      if (usesImageTool(provider) && model.endsWith(toolSuffix)) return false
      const explicit = kind(model)
      return explicit === 'chat' || (explicit === undefined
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

const defaultCanvasChatOptionsCache = new WeakMap<Provider[], ReturnType<typeof computeCanvasChatOptions>>()

export function canvasChatOptions(providers: Provider[], saved: { providerId?: string; model?: string } = {}) {
  if (!saved.providerId && !saved.model) {
    const cached = defaultCanvasChatOptionsCache.get(providers)
    if (cached) return cached
    const computed = computeCanvasChatOptions(providers, saved)
    defaultCanvasChatOptionsCache.set(providers, computed)
    return computed
  }
  return computeCanvasChatOptions(providers, saved)
}
