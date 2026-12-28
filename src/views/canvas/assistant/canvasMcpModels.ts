import type { Provider } from '../../../types'
import { canvasChatOptions, canvasImageEditProviders, canvasImageOptions, canvasVideoProviders, imageModelsForProvider, modelDisplayName, providerChannel, providerDisplayName } from '../../../providerCapabilities'
import { pickDefaultImageModel } from '../paint/canvasPaintParams'
import { BATCH_RATIOS } from '../canvasCommerceOptions'
import { canvasVideoOptions, type VideoModeKey } from '../video/canvasVideoOptions'
import { normalizeStoryboardState, STORYBOARD_RATIOS, STORYBOARD_RESOLUTIONS } from '../video/canvasStoryboardModel'
import { normalizeChatOptions } from '../chat/canvasChatUtils'
import { RETOUCH_RATIOS, resolveRetouchRatio, resolveRetouchResolution } from '../graph/retouchSizing'

type Saved = { providerId?: string; model?: string }
type Data = Record<string, unknown>
export interface ModelOptions extends Saved {
  copyFrom?: string
  aspectRatio?: string
  resolution?: string
  count?: number
  duration?: number
  videoMode?: string
  enhancePrompt?: boolean
  lockCamera?: boolean
  watermark?: boolean
  trustedAssets?: boolean
  temperature?: number
  maxTokens?: number
  multiTurn?: boolean
  maxContextTurns?: number
  downstreamMode?: string
  systemPrompt?: string
  instruction?: string
  resetChat?: boolean
  analysisModel?: string
  analysisProviderId?: string
}

const compact = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[\s_./·-]/gu, '')
const platformNames: Record<string, string[]> = {
  dreamina_canvas: ['即梦','即梦画布','即梦CLI','Dreamina'], doubao_cli: ['豆包','豆包CLI'],
  codex: ['GPT CLI','Codex'], antigravity: ['Antigravity','反重力'], flow: ['Flow','谷歌Flow'],
}
export function platform(provider: Provider) {
  return { providerId: provider.id, name: providerDisplayName(provider), channel: providerChannel(provider.transport),
    aliases: platformNames[provider.transport] }
}

export function modelNames(provider: Provider, model: string) {
  const display = modelDisplayName(provider.transport, model)
  const short = model.split('/').at(-1)!.replace(/ · 内置生图$/, '')
  const aliases = new Set([display, short])
  const key = compact(short)
  const sd = /^seedream(\d)(\d)?(lite|pro|flash)?$/.exec(key)
  if (sd) {
    const version = sd[1] + (sd[2] ? '.' + sd[2] : '') + (sd[3] ?? '')
    for (const prefix of ['SD','豆包','即梦','Seedream']) aliases.add(prefix + version)
  }
  const banana = /^(?:gemini)?(?:nano)?banana(\d*|pro)$/.exec(key)
  if (banana) for (const prefix of ['香蕉','纳米香蕉','Nano Banana','Banana','NB']) aliases.add(prefix + banana[1])
  if (key === 'gemini31flashimagepreview' || key === 'gemini31flashimage') aliases.add('香蕉2')
  if (key === 'gemini3proimagepreview' || key === 'gemini3proimage') aliases.add('香蕉Pro')
  const gpt = /^gptimage(\d+)$/.exec(key)
  if (gpt) for (const prefix of ['GPT','GPT生图','GPT图片']) aliases.add(prefix + gpt[1])
  if (key === 'gptimage2') aliases.add('GPT生图')
  if (key.includes('seedance')) aliases.add(short.replace(/seedance/i,'即梦视频'))
  aliases.delete(model)
  return [...aliases]
}

type Entry = { provider: Provider; models: string[]; defaultModel?: string }
export const chatEntries = (providers: Provider[]) => canvasChatOptions(providers).providers.map(provider => ({ provider, models: provider.models }))
export function selectModel(entries: Entry[], saved: Saved, request: Saved) {
  const name = request.providerId?.trim()
  const exact = entries.filter(e => e.provider.id === name)
  const candidates = exact.length ? exact : entries.filter(({provider:p}) => {
    if (name === undefined) return true
    const { channel, aliases } = platform(p)
    return [p.name, p.transport, ...(aliases ?? []), channel, ...(channel === 'cli' ? ['本地CLI','本机CLI'] : channel === 'web' ? ['网页'] : ['API平台'])]
      .some(v => compact(v) === compact(name))
  })
  const requested = request.model?.trim()
  const matches = candidates.flatMap(({provider, models, defaultModel}) => {
    if (requested === undefined) {
      const model = defaultModel ?? (saved.model && models.includes(saved.model) ? saved.model : models.at(0))
      return model ? [{provider, model, rank:0}] : []
    }
    const key = compact(requested)
    return models.flatMap(model => {
      const rank = model === requested ? 0 : compact(model) === key ? 1 :
        modelNames(provider, model).some(alias => compact(alias) === key) ? 2 :
        key === '香蕉' && compact(model).includes('banana') ? 3 : -1
      return rank < 0 ? [] : [{provider, model, rank}]
    })
  })
  if (!matches.length) throw Error('没有匹配的可用平台或模型，请核对当前节点对应的模型列表')
  const best = Math.min(...matches.map(m => m.rank))
  const found = matches.filter(m => m.rank === best)
  if (found.length !== 1) throw Error('请明确平台和模型：' + found.map(m => providerDisplayName(m.provider) + '/' + m.model).join('、'))
  return found[0]
}

export function imageSelection(providers: Provider[], data: Saved, args: Saved) {
  const { providers: available, selection } = canvasImageOptions(providers, data)
  if (args.model === undefined && args.providerId === undefined)
    return { provider: available.find(p => p.id === selection.providerId), model: selection.model }
  return selectModel(available.map(provider => ({ provider, models:imageModelsForProvider(provider), defaultModel:pickDefaultImageModel(provider,data.model) })), data, args)
}

export const chatKeys = ['temperature','maxTokens','multiTurn','maxContextTurns','downstreamMode','systemPrompt','resetChat'] as const
export const videoKeys = ['duration','videoMode','enhancePrompt','lockCamera','watermark','trustedAssets'] as const

export function chatSettings(providers: Provider[], data: Saved, args: ModelOptions) {
  const patch: Data = {}
  if (args.providerId !== undefined || args.model !== undefined) {
    const {provider, model} = selectModel(chatEntries(providers), data, args)
    patch.providerId = provider.id
    patch.model = model
  }
  if (args.resetChat) Object.assign(patch, normalizeChatOptions({}), {multiTurn:false})
  const normalized = normalizeChatOptions(args)
  for (const k of ['temperature','maxTokens','maxContextTurns'] as const) {
    if (args[k] === undefined) continue
    if (args[k] !== normalized[k]) throw Error('超出对话参数范围：' + k)
    patch[k] = args[k]
  }
  if (args.maxContextTurns !== undefined) patch.multiTurn = true
  if (args.systemPrompt !== undefined) patch.skillId = undefined
  if (args.downstreamMode !== undefined && !['text_only','text_and_image'].includes(args.downstreamMode)) throw Error('下游模式不支持')
  for (const k of ['multiTurn','downstreamMode','systemPrompt'] as const) if (args[k] !== undefined) patch[k] = args[k]
  return patch
}

export function videoSettings(providers: Provider[], data: Data, args: ModelOptions) {
  const saved = data.imageModel as Saved | undefined
  const entries = canvasVideoProviders(providers)
  const active = entries.find(e => e.provider.id === saved?.providerId) ?? entries.at(0)
  if (!active) throw Error('请先配置视频模型')
  const { provider, model } = args.model !== undefined || args.providerId !== undefined
    ? selectModel(entries, saved ?? {}, args)
    : {provider:active.provider, model:saved?.model && active.models.includes(saved.model) ? saved.model : active.models[0]}
  const flow = provider.transport === 'flow'
  const duration = args.duration ?? Number(data.videoDuration ?? (flow ? 8 : 5))
  const {caps, yanzu} = canvasVideoOptions(provider, model, duration, args.videoMode as VideoModeKey | undefined)
  const seconds = yanzu?.duration
    ?? (caps.durations ? caps.durations.findLast(s => s <= duration) ?? caps.durations[0]
      : Math.min(caps.maxDuration, Math.max(caps.minDuration, duration)))
  if (args.duration !== undefined && (!Number.isInteger(duration) || seconds !== duration)) throw Error('当前视频模型不支持该时长')
  const [w,h] = String(data.videoRatio ?? '').split(':').map(Number)
  const ratio = args.aspectRatio ?? String(data.videoAspect ?? (h > w ? '9:16' : '16:9'))
  const mode = args.videoMode ?? String(data.videoMode === 'reference' ? 'auto' : data.videoMode ?? '')
  const videoMode = caps.modes.find(m => m === mode)
  const effectiveCaps = canvasVideoOptions(provider, model, seconds, videoMode ?? caps.modes[0]).caps
  const res = args.resolution === 'max'
    ? (flow ? '720P' : effectiveCaps.resolutions.filter(r => !effectiveCaps.resolutionReasons[r]).at(-1) ?? effectiveCaps.defaultResolution)
    : args.resolution ?? String(data.videoResolution ?? '')
  const videoResolution = effectiveCaps.resolutions.find(r => compact(r) === compact(res) && !effectiveCaps.resolutionReasons[r])
  const videoAspect = effectiveCaps.aspects.find(r => r === ratio)
  if ((!videoMode && args.videoMode !== undefined) || (!videoResolution && args.resolution !== undefined)
    || (!videoAspect && args.aspectRatio !== undefined)) throw Error('当前视频模型不支持该模式、分辨率或比例')
  const count = args.count ?? (flow ? Number(data.flowCount ?? 1) : 1)
  if (!Number.isInteger(count) || count < 1 || count > (flow ? 4 : 1)) throw Error('视频数量超出范围')
  const patch: Data = { imageModel:{providerId:provider.id, model}, videoDuration:seconds, flowCount:count,
    videoResolution:videoResolution ?? effectiveCaps.defaultResolution, videoAspect:videoAspect ?? effectiveCaps.aspects[0],
    videoMode:videoMode ?? (flow ? 'auto' : effectiveCaps.modes[0]) }
  if (args.analysisModel !== undefined || args.analysisProviderId !== undefined)
    patch.textModel = chatSettings(providers,{}, {providerId:args.analysisProviderId,model:args.analysisModel})
  for (const [key,field] of Object.entries(videoFlags)) {
    const value = args[key as keyof ModelOptions]
    if (value === undefined) continue
    if (!caps.showOptions) throw Error('当前视频模型不支持该生成选项')
    patch[field] = value
  }
  return patch
}

export const videoFlags = {enhancePrompt:'videoEnhancePrompt',lockCamera:'videoLockCamera',watermark:'videoWatermark',trustedAssets:'videoTrustedAssets'}

const imageKinds = ['ai_render','one_click_clone','product_retouch','batch_gen','smart_storyboard','local_fusion']
const analysisKinds = ['reverse_prompt','video_breakdown','expert_team','one_click_clone','batch_gen','smart_storyboard']
const cloneSizes = {'1:1':'1024x1024','3:4':'768x1024','4:5':'768x960','9:16':'576x1024','16:9':'1024x576'}

export function specialistOptions(data: Data) {
  const kind = String(data.kind)
  const image = imageKinds.includes(kind) && (kind !== 'local_fusion' || data.fusionMode === '双图细节修复')
  const analysis = analysisKinds.includes(kind)
  if (!image && !analysis) return
  const state = kind === 'smart_storyboard' ? normalizeStoryboardState(data.story) : data
  return { image, analysis, imageModel: image ? state.imageModel : undefined, textModel: analysis ? state.textModel : undefined,
    quality: image ? state.quality : undefined,
    ...(kind === 'smart_storyboard' && {aspectRatio:state.ratio, resolution:state.resolution}),
    ...(kind === 'batch_gen' && {aspectRatio:data.batchRatio, resolution:data.batchResolution,
      customWidth:data.batchCustomWidth, customHeight:data.batchCustomHeight, ratioW:data.batchCustomRatioW, ratioH:data.batchCustomRatioH}),
    ...(kind === 'ai_render' && {aspectRatio:(data.followRenderSource ?? !data.size) ? 'match_input' : data.renderRatio ?? '1:1', resolution:data.renderResolution, count:data.count ?? 1}),
    ...(kind === 'one_click_clone' && {resolution:data.renderResolution, size:data.templateSize === false ? data.size : 'match_input'}),
    ...(kind === 'product_retouch' && {aspectRatio:resolveRetouchRatio(data), resolution:resolveRetouchResolution(data)}),
    ...(kind === 'local_fusion' && {size:data.size}) }
}

export function specialistPatch(providers: Provider[], data: Data, args: ModelOptions & {size?: string;quality?: string}) {
  const info = specialistOptions(data)
  if (!info) throw Error('该节点没有可设置的生成模型')
  const kind = data.kind
  const story = kind === 'smart_storyboard' ? normalizeStoryboardState(data.story) : undefined
  const patch: Data = {}
  if (args.model !== undefined || args.providerId !== undefined) {
    if (info.image) {
      const pool = kind === 'product_retouch' ? canvasImageEditProviders(providers,{includeDreamina:true}) : providers
      const {provider, model} = imageSelection(pool, (info.imageModel ?? {}) as Saved, args)
      if (!provider) throw Error('没有可用模型')
      patch.imageModel = {providerId:provider.id, model}
    } else patch.textModel = chatSettings(providers, {}, {model:args.model, providerId:args.providerId})
  }
  if (args.analysisModel !== undefined || args.analysisProviderId !== undefined) {
    if (!info.analysis) throw Error('该节点不支持分析模型')
    patch.textModel = chatSettings(providers, {}, {model:args.analysisModel,providerId:args.analysisProviderId})
  }
  if (!info.image && [args.resolution,args.aspectRatio,args.size,args.quality,args.count].some(v => v !== undefined)) throw Error('该节点不支持生图参数')
  if (args.quality !== undefined) {
    if (!['auto','low','medium','high'].includes(args.quality)) throw Error('质量无效')
    patch.quality = args.quality
  }
  if (args.count !== undefined) {
    if (kind !== 'ai_render' || !Number.isInteger(args.count) || args.count < 1 || args.count > 4) throw Error('该节点不支持指定张数')
    patch.count = args.count
  }
  const ratio = args.aspectRatio
  const res = args.resolution
  if (res !== undefined) {
    if (!STORYBOARD_RESOLUTIONS.some(r => r === res)) throw Error('该节点仅支持 1K、2K、4K')
    if (story) patch.resolution = res
    else if (kind === 'batch_gen') patch.batchResolution = res
    else if (kind === 'product_retouch') {
      patch.retouchResolution = res
      patch.retouchRatio = resolveRetouchRatio(data)
      patch.size = undefined
    }
    else if (kind === 'ai_render' || kind === 'one_click_clone') patch.renderResolution = res
    else throw Error('请指定像素尺寸')
  }
  if (ratio !== undefined) {
    if (story && STORYBOARD_RATIOS.some(r => r === ratio)) patch.ratio = ratio
    else if (kind === 'batch_gen' && /^[1-9]\d?:[1-9]\d?$/.test(ratio)) {
      patch.batchRatio = BATCH_RATIOS.includes(ratio) ? ratio : '自定义比例'
      ;[patch.batchCustomRatioW,patch.batchCustomRatioH] = ratio.split(':').map(Number)
      if (!res && data.batchResolution === '自定义尺寸') patch.batchResolution = '1K'
    } else if (kind === 'ai_render' && ['match_input','1:1','4:5','9:16','16:9','3:4'].includes(ratio)) {
      patch.followRenderSource = ratio === 'match_input'
      if (!patch.followRenderSource) patch.renderRatio = ratio
    } else if (kind === 'one_click_clone' && (ratio === 'match_input' || Object.hasOwn(cloneSizes,ratio))) {
      patch.templateSize = ratio === 'match_input'
      if (!patch.templateSize) patch.size = cloneSizes[ratio as keyof typeof cloneSizes]
    } else if (kind === 'product_retouch' && RETOUCH_RATIOS.includes(ratio)) {
      patch.retouchRatio = ratio
      patch.retouchResolution = (patch.retouchResolution as string | undefined) ?? resolveRetouchResolution(data)
      patch.size = undefined
    } else throw Error('该节点不支持指定比例')
  }
  if (args.size !== undefined) {
    const size = args.size.replace(/[X×]/,'x')
    const dims = size.split('x').map(Number)
    if (ratio || res || !/^\d{3,4}x\d{3,4}$/.test(size) || dims.some(n => n < 256 || n > 4096)) throw Error('尺寸无效或冲突')
    if (kind === 'batch_gen') Object.assign(patch,{batchResolution:'自定义尺寸',batchCustomWidth:dims[0],batchCustomHeight:dims[1]})
    else if (kind === 'local_fusion' && ['1024x1024','1536x1024','1024x1536','2048x2048','2048x1152','1152x2048','4096x4096'].includes(size)) patch.size = size
    else throw Error('该节点不支持此尺寸')
  }
  if (story) {
    const image = (patch.imageModel ?? story.imageModel ?? {}) as Saved
    const {provider, model} = imageSelection(providers,image,{})
    if (provider?.transport === 'flow' && res && res !== '1K' && !(model === 'Nano Banana 3' && res === '2K')) throw Error('Flow 不支持该分辨率')
    return {story:{...story,...patch}}
  }
  return patch
}
