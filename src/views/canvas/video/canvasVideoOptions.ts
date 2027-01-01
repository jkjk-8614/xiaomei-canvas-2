import type { Provider } from '../../../types'
import { isRunwayProvider } from '../../../providerCapabilities.ts'
import { yanzuVideoOptions } from '../../../yanzu.ts'

const VIDEO_ASPECTS_6 = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const
const VIDEO_ASPECTS_8 = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '3:2', '2:3'] as const

export const VIDEO_MODES = {
  text: ['文生视频', 'text', '仅用提示词直接生成动态视频'],
  auto: ['全能参考', 'generate', '融合多张参考素材协同生成'],
  image: ['图生视频', 'replace', '以单张参考图驱动动态画面'],
  keyframes: ['首尾帧', 'compare', '分别指定首帧与尾帧控制起止'],
} as const

export type VideoModeKey = keyof typeof VIDEO_MODES

export type VideoAdapterKind =
  | 'api_6789'
  | 'yanzu_standard'
  | 'yanzu_personal'
  | 'runway'
  | 'flow'
  | 'doubao_cli'
  | 'generic_http'

export interface VideoCapabilities {
  adapterKind: VideoAdapterKind
  aspects: readonly string[]
  resolutions: readonly string[]
  defaultResolution: string
  resolutionReasons: Partial<Record<string, string>>
  minDuration: number
  maxDuration: number
  defaultDuration: number
  durations?: readonly number[]
  ticks: readonly number[]
  modes: readonly VideoModeKey[]
  modeReasons: Partial<Record<VideoModeKey, string>>
  showOptions: boolean
  supportsEnhancePrompt: boolean
  supportsLockCamera: boolean
  maxImages: number
  maxVideos: number
  maxAudio: number
  maxTotalReferences: number
  audioRequiresImage: boolean
  promptLimit?: number
  frameRequirementKind: 'none' | 'flow' | 'first_required' | 'last_required' | 'single_or_both' | 'both_only'
  requiresHttpsReference: boolean
  supportsReferenceStorage: boolean
  maxCount: number
  capabilitySummary: string
}

const SEEDANCE_6789_PER_SECOND = 'seedance2.5（满血版-按秒）'

type Video6789Canonical =
  | 'Happywan'
  | 'Magi2'
  | 'minimax-h3'
  | 'muse-video'
  | 'muse-video-2-稳定'
  | typeof SEEDANCE_6789_PER_SECOND

const video6789Models: Record<Video6789Canonical, {
  aspects: readonly string[]
  resolutions: readonly string[]
  defaultResolution: string
  minDuration: number
  maxDuration: number
  defaultDuration: number
  ticks: readonly number[]
  maxImages: number
  promptLimit?: number
}> = {
  Happywan: {
    aspects: VIDEO_ASPECTS_6,
    resolutions: ['480P', '720P', '1080P'],
    defaultResolution: '720P',
    minDuration: 2,
    maxDuration: 45,
    defaultDuration: 10,
    ticks: [2, 10, 20, 30, 45],
    maxImages: 50,
  },
  Magi2: {
    aspects: VIDEO_ASPECTS_6,
    resolutions: ['1080P'],
    defaultResolution: '1080P',
    minDuration: 4,
    maxDuration: 15,
    defaultDuration: 5,
    ticks: [4, 8, 12, 15],
    maxImages: 10,
    promptLimit: 20_000,
  },
  'minimax-h3': {
    aspects: VIDEO_ASPECTS_8,
    resolutions: ['768P', '1080P', '2K', '4K'],
    defaultResolution: '768P',
    minDuration: 5,
    maxDuration: 15,
    defaultDuration: 5,
    ticks: [5, 8, 10, 15],
    maxImages: 9,
  },
  'muse-video-2-稳定': {
    aspects: VIDEO_ASPECTS_8,
    resolutions: ['720P'],
    defaultResolution: '720P',
    minDuration: 4,
    maxDuration: 30,
    defaultDuration: 10,
    ticks: [4, 10, 15, 20, 30],
    maxImages: 20,
  },
  'muse-video': {
    aspects: ['16:9', '9:16'],
    resolutions: ['720P'],
    defaultResolution: '720P',
    minDuration: 1,
    maxDuration: 10,
    defaultDuration: 5,
    ticks: [1, 3, 5, 8, 10],
    maxImages: 8,
    promptLimit: 15_000,
  },
  [SEEDANCE_6789_PER_SECOND]: {
    aspects: ['16:9', '9:16', '1:1'],
    resolutions: ['480P', '720P', '1080P'],
    defaultResolution: '720P',
    minDuration: 5,
    maxDuration: 30,
    defaultDuration: 5,
    ticks: [5, 10, 15, 20, 30],
    maxImages: 30,
  },
}

export function is6789VideoBase(base: string): boolean {
  const trimmed = base.trim()
  if (!trimmed) return false
  try {
    const url = new URL(trimmed)
    const host = url.hostname.toLowerCase()
    const path = url.pathname.replace(/^\/+|\/+$/g, '')
    return url.protocol === 'https:'
      && (host === '6789api.top' || host === 'www.6789api.top')
      && !url.username
      && !url.password
      && !url.search
      && !url.hash
      && (path === '' || path === 'v1')
  } catch {
    return false
  }
}

export function canonical6789VideoModel(model: string): Video6789Canonical | undefined {
  const trimmed = model.trim()
  if (trimmed === SEEDANCE_6789_PER_SECOND || trimmed === 'seedance2.5(满血版-按秒)') {
    return SEEDANCE_6789_PER_SECOND
  }
  switch (trimmed.toLowerCase()) {
    case 'happywan': return 'Happywan'
    case 'magi2': return 'Magi2'
    case 'minimax-h3': return 'minimax-h3'
    case 'muse-video-2-稳定': return 'muse-video-2-稳定'
    case 'muse-video': return 'muse-video'
    default: return undefined
  }
}

export function video6789Options(base: string, model: string, mode?: VideoModeKey): VideoCapabilities | undefined {
  if (!is6789VideoBase(base)) return
  const canonical = canonical6789VideoModel(model)
  if (!canonical) return
  const options = video6789Models[canonical]
  const happy = canonical === 'Happywan'
  const seedance = canonical === SEEDANCE_6789_PER_SECOND
  const muse2 = canonical === 'muse-video-2-稳定'
  const supportsFrames = happy || muse2
  const maxVideos = seedance ? 10 : canonical === 'Magi2' || muse2 ? 5 : 0
  const maxAudio = happy ? 10 : maxVideos
  const maxTotalReferences = happy ? 50 : options.maxImages + maxVideos + maxAudio
  const resolutionReasons: Partial<Record<string, string>> = {}
  if (canonical === 'minimax-h3' && mode === 'text') {
    const reason = 'MiniMax H3 生成 2K / 4K 清晰度需添加至少 1 张参考图'
    resolutionReasons['2K'] = reason
    resolutionReasons['4K'] = reason
  }
  const summaryParts = [
    `最多 ${options.maxImages} 张参考图`,
    ...(maxVideos ? [`${maxVideos} 段视频`] : []),
    ...(maxAudio ? [`${maxAudio} 段音频`] : []),
    ...(happy ? ['图音合计最多 50 项，首尾帧单独提交'] : []),
    ...(canonical === 'Magi2' ? ['6789 限 4–15 秒，厂商原生版最长 30 秒'] : []),
    '需 HTTPS 图床直链',
    ...(options.promptLimit ? [`提示词 ≤ ${(options.promptLimit / 1000).toFixed(0)}k 字`] : []),
  ]
  return {
    adapterKind: 'api_6789',
    aspects: options.aspects,
    resolutions: options.resolutions,
    defaultResolution: options.defaultResolution,
    resolutionReasons,
    minDuration: options.minDuration,
    maxDuration: options.maxDuration,
    defaultDuration: options.defaultDuration,
    ticks: options.ticks,
    modes: supportsFrames ? ['text', 'auto', 'image', 'keyframes'] : ['text', 'auto', 'image'],
    modeReasons: supportsFrames ? {} : {
      keyframes: '6789 该型号的创建接口未列出独立首尾帧字段',
    },
    showOptions: true,
    supportsEnhancePrompt: true,
    supportsLockCamera: true,
    maxImages: options.maxImages,
    maxVideos,
    maxAudio,
    maxTotalReferences,
    audioRequiresImage: false,
    promptLimit: options.promptLimit,
    frameRequirementKind: supportsFrames ? 'first_required' : 'none',
    requiresHttpsReference: true,
    supportsReferenceStorage: true,
    maxCount: 1,
    capabilitySummary: summaryParts.join(' · '),
  }
}

function buildGenericHttpCapabilities(model: string, on6789Base: boolean): VideoCapabilities {
  const lower = model.toLowerCase()
  const baseModeReason = on6789Base
    ? '该 6789 模型走通用视频接口，暂不支持独立首尾帧'
    : '通用视频 API 按参考图列表提交，暂不支持独立首尾帧'
  const base: Omit<VideoCapabilities, 'aspects' | 'resolutions' | 'defaultResolution' | 'minDuration' | 'maxDuration' | 'defaultDuration' | 'ticks' | 'capabilitySummary'> = {
    adapterKind: 'generic_http',
    resolutionReasons: {},
    modes: ['text', 'auto', 'image'],
    modeReasons: { keyframes: baseModeReason },
    showOptions: true,
    supportsEnhancePrompt: true,
    supportsLockCamera: true,
    maxImages: 30,
    maxVideos: 0,
    maxAudio: 0,
    maxTotalReferences: 30,
    audioRequiresImage: false,
    frameRequirementKind: 'none',
    requiresHttpsReference: false,
    supportsReferenceStorage: true,
    maxCount: 1,
  }

  if (lower.includes('minimax') || lower.includes('hailuo')) {
    return {
      ...base,
      aspects: VIDEO_ASPECTS_6,
      resolutions: ['768P', '1080P'],
      defaultResolution: '768P',
      minDuration: 4,
      maxDuration: 10,
      defaultDuration: 6,
      ticks: [4, 6, 8, 10],
      capabilitySummary: '通用 HTTP 协议 · 支持图片参考（最多 30 张）',
    }
  }
  if (lower.includes('seedance')) {
    // 仅无后缀满血版和线路1限 15 秒，保留其他线路和按秒版的时长。
    const limitedFullVersion = /^seedance2\.5\(满血版\)(?:线路1)?$/.test(lower.normalize('NFKC').replace(/\s/g, ''))
    const is25 = lower.includes('2.5') || lower.includes('2_5') || lower.includes('2.6')
    return {
      ...base,
      aspects: VIDEO_ASPECTS_6,
      resolutions: ['480P', '720P', '1080P'],
      defaultResolution: '720P',
      minDuration: limitedFullVersion ? 1 : 4,
      maxDuration: limitedFullVersion ? 15 : is25 ? 30 : 15,
      defaultDuration: 5,
      ticks: limitedFullVersion ? [1, 5, 10, 15] : is25 ? [4, 10, 15, 20, 30] : [4, 6, 10, 15],
      capabilitySummary: '通用 HTTP 协议 · 支持多图参考（最多 30 张）',
    }
  }
  if (lower.includes('veo') || lower.includes('sora')) {
    return {
      ...base,
      aspects: ['16:9', '9:16', '1:1'],
      resolutions: ['720P', '1080P'],
      defaultResolution: '720P',
      minDuration: 4,
      maxDuration: 15,
      defaultDuration: 8,
      ticks: [4, 8, 12, 15],
      capabilitySummary: '通用 HTTP 协议 · 支持图片参考（最多 30 张）',
    }
  }
  if (lower.includes('kling') || lower.includes('vidu') || lower.includes('wan') || lower.includes('happywan')) {
    return {
      ...base,
      aspects: VIDEO_ASPECTS_6,
      resolutions: ['480P', '720P', '1080P'],
      defaultResolution: '720P',
      minDuration: 3,
      maxDuration: 15,
      defaultDuration: 5,
      ticks: [3, 5, 10, 15],
      capabilitySummary: '通用 HTTP 协议 · 支持图片参考（最多 30 张）',
    }
  }
  return {
    ...base,
    aspects: VIDEO_ASPECTS_6,
    resolutions: ['480P', '720P', '1080P'],
    defaultResolution: '720P',
    minDuration: 2,
    maxDuration: 15,
    defaultDuration: 5,
    ticks: [2, 5, 10, 15],
    capabilitySummary: '通用 HTTP 协议 · 支持图片参考（最多 30 张）',
  }
}

function buildRunwayCapabilities(model: string): VideoCapabilities {
  const lower = model.toLowerCase()
  const happy = lower === 'happywan' || lower === 'happywan_prime'
  const flash = lower === 'seedance2_5_flash' || lower === 'seedance2_fast' || lower === 'seedance2_mini'
  const seedance = lower === 'seedance2' || lower === 'seedance2_5' || lower === 'seedance2_6'
  const veo = lower === 'veo3.1' || lower === 'veo3.1_fast'
  const gen4Turbo = lower === 'gen4_turbo'
  if (veo) {
    return {
      adapterKind: 'runway',
      aspects: ['16:9', '9:16'],
      resolutions: ['720P', '1080P'],
      defaultResolution: '720P',
      resolutionReasons: {},
      minDuration: 4,
      maxDuration: 8,
      defaultDuration: 6,
      durations: [4, 6, 8],
      ticks: [4, 6, 8],
      modes: ['text', 'image', 'keyframes'],
      modeReasons: {
        auto: `Runway ${model} 暂不支持多素材全能参考`,
      },
      showOptions: true,
      supportsEnhancePrompt: true,
      supportsLockCamera: true,
      promptLimit: 1000,
      maxImages: 2,
      maxVideos: 0,
      maxAudio: 0,
      maxTotalReferences: 2,
      audioRequiresImage: false,
      frameRequirementKind: 'first_required',
      requiresHttpsReference: false,
      supportsReferenceStorage: true,
      maxCount: 1,
      capabilitySummary: `Runway ${model} · 支持文生、图生与首尾帧（4 / 6 / 8 秒）`,
    }
  }
  if (gen4Turbo) {
    return {
      adapterKind: 'runway',
      aspects: ['16:9', '9:16'],
      resolutions: ['720P'],
      defaultResolution: '720P',
      resolutionReasons: {},
      minDuration: 5,
      maxDuration: 10,
      defaultDuration: 5,
      durations: [5, 10],
      ticks: [5, 10],
      modes: ['image'],
      modeReasons: {
        text: 'Runway gen4_turbo 仅支持图生视频，请添加首帧参考图',
        auto: 'Runway gen4_turbo 仅支持单图生视频，不支持多素材参考',
        keyframes: 'Runway gen4_turbo 仅支持首帧图生视频，不支持尾帧',
      },
      showOptions: true,
      supportsEnhancePrompt: true,
      supportsLockCamera: true,
      promptLimit: 1000,
      maxImages: 1,
      maxVideos: 0,
      maxAudio: 0,
      maxTotalReferences: 1,
      audioRequiresImage: false,
      frameRequirementKind: 'none',
      requiresHttpsReference: false,
      supportsReferenceStorage: true,
      maxCount: 1,
      capabilitySummary: 'Runway gen4_turbo · 支持单图生视频（5 / 10 秒）',
    }
  }
  if (!happy && !flash && !seedance) {
    return {
      adapterKind: 'runway',
      aspects: ['16:9', '9:16'],
      resolutions: ['720P'],
      defaultResolution: '720P',
      resolutionReasons: {},
      minDuration: 2,
      maxDuration: 10,
      defaultDuration: 5,
      ticks: [2, 4, 6, 8, 10],
      modes: ['text', 'image'],
      modeReasons: {
        auto: 'Runway 当前型号 仅支持单图生视频，不支持多素材参考',
        keyframes: 'Runway 当前型号 暂不支持独立首尾帧',
      },
      showOptions: true,
      supportsEnhancePrompt: true,
      supportsLockCamera: true,
      promptLimit: 1000,
      maxImages: 1,
      maxVideos: 0,
      maxAudio: 0,
      maxTotalReferences: 1,
      audioRequiresImage: false,
      frameRequirementKind: 'none',
      requiresHttpsReference: false,
      supportsReferenceStorage: true,
      maxCount: 1,
      capabilitySummary: 'Runway 当前型号 · 支持文生与单图生视频',
    }
  }
  return {
    adapterKind: 'runway',
    aspects: ['16:9', '9:16'],
    resolutions: flash ? ['480P', '720P'] : lower === 'seedance2_6' ? ['720P', '1080P', '4K']
      : lower === 'happywan' ? ['480P', '720P', '1080P'] : ['480P', '720P', '1080P', '4K'],
    defaultResolution: '720P',
    resolutionReasons: {},
    minDuration: happy ? 2 : 4,
    maxDuration: happy ? 45 : 30,
    defaultDuration: 5,
    ticks: happy ? [2, 10, 20, 30, 45] : [4, 10, 15, 20, 30],
    modes: ['text', 'auto', 'image', 'keyframes'],
    modeReasons: {},
    showOptions: true,
    supportsEnhancePrompt: true,
    supportsLockCamera: true,
    promptLimit: happy ? 25000 : 15000,
    maxImages: happy ? 50 : flash ? 10 : 30,
    maxVideos: flash ? 5 : 10,
    maxAudio: flash ? 5 : 10,
    maxTotalReferences: happy ? 70 : flash ? 20 : 50,
    audioRequiresImage: false,
    frameRequirementKind: happy ? 'single_or_both' : 'first_required',
    requiresHttpsReference: false,
    supportsReferenceStorage: true,
    maxCount: 1,
    capabilitySummary: 'Runway ' + model + ' · 支持多模态参考与首尾帧',
  }
}

export function canvasVideoOptions(
  active: Provider | undefined,
  model: string,
  requestedDuration?: number,
  mode?: VideoModeKey,
) {
  const duration = Number.isFinite(requestedDuration) ? Math.round(requestedDuration!) : undefined
  const activeRunway = active ? isRunwayProvider(active) : false
  const doubao = active?.transport === 'doubao_cli'
  const flow = active?.transport === 'flow'
  const yanzu = yanzuVideoOptions(active?.baseUrl ?? '', model, duration ?? 5)
  const video6789 = video6789Options(active?.baseUrl ?? '', model, mode)

  let caps: VideoCapabilities
  if (yanzu) {
    const mediaParts = [`图 ≤ ${yanzu.maxImages}`]
    if (yanzu.maxVideos > 0) mediaParts.push(`视频 ≤ ${yanzu.maxVideos}`)
    if (yanzu.maxAudio > 0) mediaParts.push(`音频 ≤ ${yanzu.maxAudio}`)
    const storageText = yanzu.personal ? '本地直传素材' : '需 HTTPS 图床直链'
    const allDurations = yanzu.durations
    const desiredTicks = allDurations.filter((s, i, all) => {
      if (i === 0 || i === all.length - 1) return true
      if (all.length <= 12) return s % 3 === 0 || s === 5
      return s % (all.length > 25 ? 10 : 5) === 0
    })
    caps = {
      adapterKind: yanzu.personal ? 'yanzu_personal' : 'yanzu_standard',
      aspects: yanzu.aspects,
      resolutions: yanzu.resolutions,
      defaultResolution: yanzu.defaultResolution,
      resolutionReasons: {},
      minDuration: allDurations[0],
      maxDuration: allDurations.at(-1)!,
      defaultDuration: allDurations.includes(5) ? 5 : allDurations[0],
      durations: allDurations,
      ticks: desiredTicks,
      modes: yanzu.frames ? ['text', 'auto', 'image', 'keyframes'] : ['text', 'auto', 'image'],
      modeReasons: yanzu.noFramesReason ? { keyframes: yanzu.noFramesReason } : {},
      showOptions: true,
      supportsEnhancePrompt: true,
      supportsLockCamera: true,
      maxImages: yanzu.maxImages,
      maxVideos: yanzu.maxVideos,
      maxAudio: yanzu.maxAudio,
      maxTotalReferences: yanzu.maxTotalReferences,
      audioRequiresImage: yanzu.audioRequiresImage,
      frameRequirementKind: !yanzu.frames ? 'none' : model === 'M-MiniMax-H3' ? 'last_required'
        : yanzu.personal ? 'single_or_both' : 'first_required',
      requiresHttpsReference: !yanzu.personal,
      supportsReferenceStorage: !yanzu.personal,
      maxCount: 1,
      capabilitySummary: `${mediaParts.join(' · ')} · ${storageText}`,
    }
  } else if (flow) {
    caps = {
      adapterKind: 'flow',
      aspects: ['16:9', '9:16'],
      resolutions: ['360P', '720P'],
      defaultResolution: '720P',
      resolutionReasons: {},
      minDuration: 3,
      maxDuration: 15,
      defaultDuration: 8,
      ticks: [3, 6, 9, 12, 15],
      modes: ['auto', 'keyframes'],
      modeReasons: {
        text: 'Flow 在「素材参考」模式下直接留空素材即可文生视频',
        image: 'Flow 请通过「素材参考」或「首尾帧」传入图片',
      },
      showOptions: true,
      supportsEnhancePrompt: true,
      supportsLockCamera: true,
      maxImages: 10,
      maxVideos: 0,
      maxAudio: 0,
      maxTotalReferences: 10,
      audioRequiresImage: false,
      frameRequirementKind: 'flow',
      requiresHttpsReference: false,
      supportsReferenceStorage: false,
      maxCount: 4,
      capabilitySummary: 'Google Flow · 支持素材参考与首尾帧 · 每次 1–4 条',
    }
  } else if (doubao) {
    caps = {
      adapterKind: 'doubao_cli',
      aspects: ['16:9', '9:16', '1:1'],
      resolutions: ['720P'],
      defaultResolution: '720P',
      resolutionReasons: {},
      minDuration: 4,
      maxDuration: 15,
      defaultDuration: 5,
      ticks: [4, 6, 9, 12, 15],
      modes: ['text', 'image'],
      modeReasons: {
        auto: '豆包 CLI 仅支持最多 1 张参考图，请使用图生视频',
        keyframes: '豆包 CLI 暂不支持独立首尾帧',
      },
      showOptions: true,
      supportsEnhancePrompt: true,
      supportsLockCamera: true,
      maxImages: 1,
      maxVideos: 0,
      maxAudio: 0,
      maxTotalReferences: 1,
      audioRequiresImage: false,
      frameRequirementKind: 'none',
      requiresHttpsReference: false,
      supportsReferenceStorage: false,
      maxCount: 1,
      capabilitySummary: '豆包 CLI · 每次 1 条 · 仅请求使用免费额度',
    }
  } else if (video6789) {
    caps = video6789
  } else if (activeRunway) {
    caps = buildRunwayCapabilities(model)
  } else {
    caps = buildGenericHttpCapabilities(model, is6789VideoBase(active?.baseUrl ?? ''))
  }

  const target = video6789 && canonical6789VideoModel(model) === 'muse-video-2-稳定'
    ? Math.round(duration ?? caps.defaultDuration)
    : duration ?? caps.defaultDuration
  const seconds = caps.durations
    ? caps.durations.findLast(s => s <= target) ?? caps.durations[0]
    : Math.min(caps.maxDuration, Math.max(caps.minDuration, target))
  return { caps, yanzu, video6789, duration: seconds }
}

export function resolveVideoResolution(caps: VideoCapabilities, saved?: string): string {
  if (saved && caps.resolutions.includes(saved) && !caps.resolutionReasons[saved]) {
    return saved
  }
  if (!caps.resolutionReasons[caps.defaultResolution] && caps.resolutions.includes(caps.defaultResolution)) {
    return caps.defaultResolution
  }
  return caps.resolutions.find(item => !caps.resolutionReasons[item]) ?? caps.resolutions[0]
}

export function formatVideoModelSpec(provider: Provider, model: string): string {
  const { caps } = canvasVideoOptions(provider, model)
  const parts = [`${caps.minDuration}–${caps.maxDuration}s`]
  const topRes = caps.resolutions.at(-1)
  if (topRes) parts.push(topRes)
  if (caps.modes.includes('keyframes')) parts.push('首尾帧')
  else if (caps.maxImages > 1) parts.push(`${caps.maxImages}图`)
  return parts.join(' · ')
}
