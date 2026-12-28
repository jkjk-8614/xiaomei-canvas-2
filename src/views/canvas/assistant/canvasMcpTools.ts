import { videoBrief } from '../video/canvasVideoAnalysis'
import { canRunWorkflowNode, workflowOrder } from '../workflow/canvasWorkflowRun'
import { addEdge, type Node, type XYPosition } from '@xyflow/react'
import type { Provider } from '../../../types'
import { canvasChatOptions, canvasImageEditProviders, canvasImageOptions, imageModelsForProvider, canvasVideoProviders, supportsNanoBanana3Output } from '../../../providerCapabilities'
import { type PaintParamFields, type ResolvedPaintParams, QUALITY_OPTIONS, buildPaintParamPatch, newCanvasPaintDefaults, paintCapabilities, resolvePaintParams } from '../paint/canvasPaintParams'
import { canConnectCanvasNodes, type CanvasGraph, type ScreenInputEdge } from '../graph/canvasGraph'
import { canvasImageSlots, canvasPortMatches, canvasPorts } from '../graph/canvasNodePorts'

import { type ModelOptions, chatEntries, chatKeys, chatSettings, imageSelection, modelNames, platform,
  specialistOptions, specialistPatch, videoFlags, videoKeys, videoSettings } from './canvasMcpModels'
import { canvasVideoOptions } from '../video/canvasVideoOptions'
import { getImageProviderLimits } from '../video/canvasStoryboardModel'
import { commerceOptions, describeCommerce, planCommerce, type CommerceStep } from './canvasMcpCommerce'
import { normalizeChatOptions } from '../chat/canvasChatUtils'

type VideoStep = PaintOptions & {
  kind:'video_analysis'|'paint'|'smart_storyboard'|'video'|'video_timeline'
  text?:string
  inputs?:{source:string;sourceHandle?:string;targetHandle?:string;seconds?:number;start?:number}[]
}
export interface CanvasRequest {
  requestId: string
  expires: number
  webImage?: {models:string[]; ratios:string[]}
  name: string
  args: PaintOptions & { steps?:CommerceStep[]; videoSteps?:VideoStep[]; execute?:boolean; workflow?:boolean; canvasId: string; selectedOnly?: boolean; includeDispatchModels?: boolean; includeWebImage?:boolean; kind?: string; text?: string; x?: number; y?: number;
    nodeIds?: string[]; imageIndices?: number[]; source?: string; target?: string; sourceHandle?:string; targetHandle?:string; nodeId?: string }
}
export type RequestNodeRun = (nodes: Node[],workflow?:boolean) => 'awaiting_user_confirmation' | 'dispatched'

export interface Context {
  id: string
  title: string
  catalog: readonly { kind: string; title: string; subtitle: string; engineType: string }[]
  graph: CanvasGraph
  images: (node: Node) => string[]
  referenceCount: (node: Node) => number
  providers: Provider[]
  status: (task: string) => string | undefined
  place: () => XYPosition
  commit: (graph: CanvasGraph) => void
  confirm: RequestNodeRun
}

const creatableSpecialists = new Set(['video','ai_render','one_click_clone','product_retouch','reverse_prompt','smart_storyboard','batch_gen','batch_loop','local_fusion','color_restore','product_guard','video_timeline'])
function field(node: Node) {
  switch (node.type) {
    case 'specialistNode': return ['video','ai_render','one_click_clone','product_retouch','reverse_prompt','batch_gen','batch_loop','expert_team'].includes(String(node.data.kind)) ? 'request' : undefined
    case 'promptNode': return 'text'
    case 'chatNode': return 'userPrompt'
    case 'paintNode': case 'generatorNode': return node.data.comfyOutcome ? undefined : 'extraPrompt'
  }
}

export interface PaintOptions extends ModelOptions {
  size?: string
  quality?: string
  outputFormat?: string
  thinking?: string
  dispatchModel?: string
}

const imageKeys = ['quality','size','thinking','outputFormat','dispatchModel'] as const
const settingKeys = [...imageKeys, ...chatKeys, ...videoKeys, 'instruction', 'model','providerId','count','resolution','aspectRatio','copyFrom','analysisModel','analysisProviderId'] as const
function hasSettings(args: PaintOptions) {
  return settingKeys.some(k => args[k] !== undefined)
}

function normalizeSettings(args: PaintOptions, video: boolean) {
  const ratio = args.aspectRatio?.normalize('NFKC').replace(/\s/g,'')
  const ratios: Record<string,string> = {竖版:'9:16',竖屏:'9:16',横版:'16:9',横屏:'16:9',方图:'1:1',正方形:'1:1',方形:'1:1',原比例:'match_input',适配输入:'match_input',跟随原图:'match_input',跟原图一样:'match_input',保持原比例:'match_input'}
  const res = args.resolution?.normalize('NFKC').trim()
  const levels: Record<string,string> = {原图尺寸:'source',自动:'auto',高清:video?'1080P':'2K',超清:'4K',最高分辨率:'max'}
  const qualities: Record<string,string> = {自动:'auto',高:'high',中:'medium',低:'low',最高画质:'high',高画质:'high'}
  return {...args, aspectRatio:ratio && (ratios[ratio] ?? ratio),
    resolution:res && (levels[res] ?? (/^\d+[kp]$/i.test(res) ? res.toUpperCase() : res)),
    quality:args.quality && (qualities[args.quality] ?? args.quality.toLowerCase())}
}

function paintProviders(providers: Provider[], data: Node['data']) {
  const edit = data.smartEdit as {mask?: unknown[]; strokes?: unknown[]} | undefined
  if (!edit && !data.canvasExpansion) return providers
  const pool = canvasImageEditProviders(providers, {includeDreamina:!!edit && !edit.mask?.length && !edit.strokes?.length})
  return data.canvasExpansion ? pool.filter(p => p.transport === 'http') : pool
}

function paintChoices(provider: Provider | undefined, model: string, data: Node['data'] = {}) {
  const smart = !!data.smartEdit
  const native = !smart && !data.canvasExpansion
  const caps = paintCapabilities(provider, model, native, smart)
  const resolutions = caps.canvasModel?.resolutions ?? (caps.isFlow
    ? model === 'Nano Banana 3' ? ['1K','2K'] : ['1K']
    : [...(smart ? ['source'] : []), ...(caps.supportsAutoResolution ? ['auto'] : []), '1K','2K','4K', ...(caps.supports8K ? ['8K'] : [])])
  return { resolutions, ratios: caps.ratios.map(r => r.key), customSize: !caps.isFlow && !caps.isDreaminaCanvas,
    qualities: caps.supportsQuality ? QUALITY_OPTIONS.map(o => o.value) : [], minCount:caps.canvasModel?.count?.min ?? 1,
    maxCount: smart ? 1 : Math.min(caps.isFlow ? 4 : 8, caps.canvasModel?.count?.max ?? 8),
    referenceLimit: caps.canvasModel?.maxReferences ?? getImageProviderLimits(provider,model).maxReferences,
    vipResolutions:caps.canvasModel?.vip,
    outputFormats:native && supportsNanoBanana3Output(provider,model) ? ['default','transparent_png','layered_svg'] : undefined,
    thinking:caps.isFlow && model === 'Nano Banana 3' ? ['low','medium','high'] : undefined,
    dispatch:provider?.transport === 'doubao_cli' || undefined }
}

function applyPaintOptions(node: Node, providers: Provider[], args: PaintOptions & {text?:string}, web?: CanvasRequest['webImage']) {
  const paint = field(node) === 'extraPrompt'
  const square = paint && !args.size && /^\s*(?:生成|制作|输出)?\s*(?:一张|1张)?\s*1\s*[:：]\s*1\s*(?:正方形|方形|方图)/u.test(args.text ?? '')
  if (!hasSettings(args) && !square) return node
  const data = node.data
  if (!paint) throw Error('该节点不支持生图设置')
  if (args.providerId === 'doubao_web' || (data.doubaoImage && args.providerId === undefined)) {
    if (data.smartEdit || data.canvasExpansion || args.outputFormat || args.thinking || args.dispatchModel || args.copyFrom)
      throw Error('豆包网页不支持这些生成设置')
    const previous = data.doubaoImage as {model:string;ratio:string} | undefined
    if (args.size || args.resolution || args.quality || args.count !== undefined && args.count !== 1)
      throw Error('豆包网页节点仅支持设置模型和比例')
    const ratio = args.aspectRatio ?? (square ? '1:1' : previous?.ratio ?? '自动')
    const model = args.model?.replace(/^(?:sd|豆包|seedream)[- ]?(\d+\.\d+)/i,'Seedream $1') ?? previous?.model
    if (!model || !web?.models.includes(model) || !web.ratios.includes(ratio))
      throw Error('请用 includeWebImage 查询豆包网页可用模型与比例，指定 providerId=doubao_web 和模型')
    return {...node,data:{...data,doubaoImage:{model,ratio}}}
  }
  const { provider, model } = imageSelection(paintProviders(providers,data), data, args)
  if ((data.smartEdit || data.canvasExpansion) && !provider) throw Error('该编辑节点没有可用平台')
  const choices = paintChoices(provider, model, data)
  const fields: PaintParamFields = { ...data }
  const input = fields.smartEdit?.sourceSize
  const current = resolvePaintParams(fields, provider, model,input,!data.smartEdit && !data.canvasExpansion)
  const next: Partial<ResolvedPaintParams> = {}
  if (args.count !== undefined && (!Number.isInteger(args.count) || args.count < choices.minCount || args.count > choices.maxCount))
    throw Error('生成数量须为 ' + choices.minCount + ' 至 ' + choices.maxCount + ' 的整数')
  if (args.outputFormat !== undefined) {
    if (!choices.outputFormats?.includes(args.outputFormat)) throw Error('当前模型不支持该输出格式')
    fields.outputFormat = args.outputFormat === 'default' ? undefined : args.outputFormat as PaintParamFields['outputFormat']
  }
  if (args.thinking !== undefined) {
    if (!choices.thinking?.includes(args.thinking)) throw Error('当前模型不支持该思考强度')
    fields.flowImage = {resolution:fields.flowImage?.resolution ?? '2K', thinking:args.thinking as 'low'|'medium'|'high'}
  }
  if (args.dispatchModel !== undefined) {
    if (!choices.dispatch) throw Error('仅豆包 CLI 支持调度模型')
    fields.doubaoDispatchModel = args.dispatchModel === 'auto' ? undefined : args.dispatchModel
  }
  if (args.quality !== undefined) {
    const quality = choices.qualities.find(q => q === args.quality)
    if (!quality) throw Error('当前模型不支持该质量设置')
    next.quality = quality
  }
  if (args.size !== undefined) {
    if (!choices.customSize || args.resolution !== undefined || args.aspectRatio !== undefined)
      throw Error('当前模型不支持自定义尺寸，或尺寸与比例、分辨率冲突')
    const dims = /^(\d{3,4})\s*[xX×]\s*(\d{3,4})$/.exec(args.size.trim())
    if (!dims || dims.slice(1).some(n => +n < 256 || +n > 4096)) throw Error('自定义尺寸每边须为 256 至 4096 像素')
    next.resolution = 'custom'
    next.customWidth = +dims[1]
    next.customHeight = +dims[2]
  }
  if (args.aspectRatio !== undefined || square) {
    const key = (args.aspectRatio ?? '1:1').replace('：', ':').replace(/\s/g, '')
    const ratio = choices.ratios.find(r => r === key && r !== 'custom')
    const custom = /^([1-9]\d?):([1-9]\d?)$/.exec(key)
    if (ratio) next.ratio = ratio
    else if (custom && choices.ratios.includes('custom')) {
      next.ratio = 'custom'
      next.ratioW = +custom[1]
      next.ratioH = +custom[2]
    } else throw Error('当前模型不支持该成图比例')
    if (current.resolution === 'custom') {
      const edge = Math.max(current.customWidth, current.customHeight)
      next.resolution = edge >= 2800 ? '4K' : edge >= 1700 ? '2K' : '1K'
    }
  }
  if (args.resolution !== undefined) {
    const value = args.resolution === 'max' ? choices.resolutions.at(-1) : choices.resolutions.find(r => r.toLowerCase() === args.resolution?.toLowerCase())
    if (!value) throw Error('当前模型支持的分辨率为 ' + choices.resolutions.join('、'))
    if (provider?.transport === 'dreamina_canvas') fields.dreaminaCanvasResolution = value
    else if (provider?.transport === 'flow' && model === 'Nano Banana 3') {
      fields.flowImage = { resolution: value === '1K' ? '1K' : '2K', thinking: fields.flowImage?.thinking ?? 'medium' }
    } else next.resolution = value as ResolvedPaintParams['resolution']
  }
  if (args.quality === undefined && !choices.qualities.length) fields.quality = undefined
  if (fields.smartEdit && next.resolution === 'source' && !input) throw Error('无法确定原图尺寸')
  if (fields.smartEdit && next.ratio && next.ratio !== 'match_input' && ['source','auto'].includes(next.resolution ?? current.resolution)) {
    if (next.resolution) throw Error('智能修图的原图尺寸或自动分辨率不能同时指定比例')
    next.resolution = '2K'
  }
  const params = buildPaintParamPatch(next, resolvePaintParams(fields, provider, model,input,!data.smartEdit && !data.canvasExpansion),input,!!fields.smartEdit)
  return { ...node, data: { ...fields, ...params, doubaoImage:undefined, providerId: provider?.id ?? '', model,
    n: args.count ?? Math.max(choices.minCount, Math.min(Number(data.n || 1), choices.maxCount)) } }
}

export function handleCanvasRequest({ name, args, expires, webImage }: CanvasRequest, ctx: Context) {
  if (args.canvasId !== ctx.id || expires < Date.now()) throw Error('画布不匹配或请求已过期')
  const { nodes, edges } = ctx.graph
  const lookup = (id?: string) => {
    const node = nodes.find(n => n.id === id)
    if (!node) throw Error('找不到节点')
    return node
  }
  const gallery = (node: Node) => ['uploadNode', 'assetNode', 'group'].includes(node.type ?? '') ? ctx.images(node) : []
  const statusOf = (node: Node) => {
    const { running, lastTaskId, paintSubmissionError } = node.data
    if (running) return 'running'
    if (node.data.kind==='video' && node.data.videoStatus) return node.data.videoStatus==='PENDING' ? 'queued' : String(node.data.videoStatus).toLowerCase()
    if (node.data.videoAnalysis) return (node.data.chatRun as {status?:string})?.status
    if (node.data.kind==='video_timeline' && node.data.resultPath) return 'succeeded'
    if (paintSubmissionError) return 'submission_failed'
    return typeof lastTaskId === 'string' ? ctx.status(lastTaskId) : undefined
  }
  const batchable = (node: Node) => field(node) === 'extraPrompt' &&
    !node.data.smartEdit && !node.data.canvasExpansion && !node.data.doubaoImage
  const describePaint = (node: Node) => {
    const { provider, model } = imageSelection(paintProviders(ctx.providers,node.data), node.data, {})
    const edit = !!node.data.smartEdit || !!node.data.canvasExpansion
    const resolved = resolvePaintParams(node.data, provider, model,(node.data as PaintParamFields).smartEdit?.sourceSize,!edit)
    const options = paintChoices(provider, model,node.data)
    return { providerId: provider?.id, model, referenceCount:edit ? 1 : ctx.referenceCount(node), referenceLimit:options.referenceLimit,
      editOptions:edit ? options : undefined,
      outputFormat:options.outputFormats ? node.data.outputFormat ?? 'default' : undefined,
      thinking:options.thinking ? (node.data as PaintParamFields).flowImage?.thinking ?? 'medium' : undefined,
      dispatchModel:options.dispatch ? node.data.doubaoDispatchModel ?? 'auto' : undefined,
      count: node.data.n ?? 1,
      quality: paintCapabilities(provider, model).supportsQuality ? resolved.quality : undefined,
      resolution: resolved.canvasResolution ?? resolved.resolution,
      aspectRatio: resolved.resolution === 'custom' ? undefined : resolved.ratio === 'custom'
        ? resolved.ratioW + ':' + resolved.ratioH : resolved.ratio,
      size: !edit && resolved.resolution !== 'custom' && resolved.ratio === 'match_input' ? undefined : resolved.size }
  }
  const checkReferences = (node: Node) => {
    if (!batchable(node)) return
    const settings = describePaint(node)
    if (settings.referenceCount > settings.referenceLimit) throw Error('参考图数量超过画布限制，最多 ' + settings.referenceLimit + ' 张')
  }
  const describe = (node: Node) => {
    const key = field(node)
    const { title, label, outputText } = node.data
    const ports = canvasPorts(node)
    const kind = node.data.videoAnalysis ? 'video_analysis' : typeof node.data.kind === 'string' ? node.data.kind : undefined
    const slots = canvasImageSlots(ports.inputs.includes('image:gift') ? 'batch_gen_sku' : kind)
    return { kind, inputRoles: slots.length ? Object.fromEntries(slots.filter(([id]) => ports.inputs.includes(id))) : undefined,
      canEditText: !!key, canRun: canRunWorkflowNode(node), canBatchRun: canRunWorkflowNode(node),
      id: node.id, type: node.type, title: String(title ?? label ?? '').slice(0,200),
      ...(ports.outputs.includes('video') && {videoReady:!!(node.data.resultPath || node.data.path || node.data.importedMedia),videoError:node.data.videoError}),
      ...(kind==='video_timeline' && {width:node.data.width,height:node.data.height,subtitle:node.data.timelineSubtitle}),
      imageCount: gallery(node).length || undefined,
      position: node.position, parentId: node.parentId, selected: !!node.selected,
      text: key ? String(node.data[key] ?? '').slice(0,16000) : undefined,
      ...(key === 'text' && {textModel:canvasChatOptions(ctx.providers, node.data.textModel as ModelOptions).selection, instruction:node.data.request}),
      ...(key === 'userPrompt' && { ...canvasChatOptions(ctx.providers,node.data).selection,
        ...normalizeChatOptions(node.data), multiTurn:!!node.data.multiTurn, downstreamMode:node.data.downstreamMode ?? 'text_and_image' }),
      ...(kind === 'video' && { textModel:node.data.textModel, ...((node.data.imageModel ?? {}) as ModelOptions), aspectRatio:node.data.videoAspect,
        resolution:node.data.videoResolution, duration:node.data.videoDuration, videoMode:node.data.videoMode, count:node.data.flowCount,
        ...Object.fromEntries(Object.entries(videoFlags).map(([k,v]) => [k,node.data[v]])) }),
      ...(node.type === 'specialistNode' && { settings:specialistOptions(node.data), commerce:describeCommerce(node.data) }),
      ...(key === 'extraPrompt' && (node.data.doubaoImage ? {doubaoImage:node.data.doubaoImage} : describePaint(node))),
      output: typeof outputText === 'string' ? outputText.slice(0,8000) : undefined,
      status: statusOf(node), ...ports }
  }
  const requestArgs = args
  const configure = (node: Node, args:PaintOptions & {text?:string} = requestArgs) => {
    const key = field(node)
    const video = node.data.kind === 'video'
    if (!hasSettings(args) && !batchable(node) && !(video && name === 'create_node')) return node
    if (hasSettings(args) && ['queued','running'].includes(statusOf(node) ?? '')) throw Error('请等待节点结束运行后再修改参数')
    let options = normalizeSettings(args,video)
    if (args.copyFrom !== undefined) {
      const source = lookup(args.copyFrom)
      if (!batchable(source) || !batchable(node)) throw Error('仅可复用普通生图节点的设置')
      const s = describePaint(source)
      if (!s.providerId || !s.model || (source.data.model && source.data.model !== s.model) ||
        (source.data.providerId && source.data.providerId !== s.providerId)) throw Error('原节点模型不可用，无法复用')
      const copied: PaintOptions = {providerId:s.providerId,model:s.model,count:Number(s.count),quality:s.quality,
        outputFormat:s.outputFormat as string | undefined,thinking:s.thinking,dispatchModel:s.dispatchModel as string | undefined}
      if (options.model !== undefined && options.providerId === undefined) delete copied.providerId
      if (options.model !== undefined || options.providerId !== undefined) {
        const target = imageSelection(ctx.providers,node.data,options)
        const allowed = paintChoices(target.provider,target.model)
        if (!allowed.qualities.length) delete copied.quality
        if (!allowed.outputFormats) delete copied.outputFormat
        if (!allowed.thinking) delete copied.thinking
        if (!allowed.dispatch) delete copied.dispatchModel
      }
      if (s.resolution === 'custom') {
        if (!options.aspectRatio && !options.resolution) copied.size = s.size
      } else if (!options.size) {
        copied.resolution = s.resolution
        copied.aspectRatio = s.aspectRatio
      }
      options = normalizeSettings({...copied,...args},false)
    }
    const specialist = node.type === 'specialistNode' && !video
    const prompt = key === 'text'
    if ((options.instruction !== undefined && !prompt) ||
        (chatKeys.some(k => options[k] !== undefined && !(prompt && k === 'systemPrompt')) && key !== 'userPrompt') ||
        (videoKeys.some(k => options[k] !== undefined) && !video) ||
        (!specialist && !video && (options.analysisModel !== undefined || options.analysisProviderId !== undefined)) ||
        (!batchable(node) && [options.outputFormat,options.thinking].some(v => v !== undefined)) ||
        (!batchable(node) && !node.data.smartEdit && options.dispatchModel !== undefined) ||
        ((video || prompt || key === 'userPrompt') && imageKeys.some(k => options[k] !== undefined)) ||
        ((prompt || key === 'userPrompt') && [options.count,options.resolution,options.aspectRatio].some(v => v !== undefined)))
      throw Error('参数与节点类型不匹配')
    if (prompt) {
      const settings = chatSettings(ctx.providers, (node.data.textModel ?? {}) as ModelOptions,
        {providerId:options.providerId,model:options.model})
      return {...node,data:{...node.data,...(!!settings.model && {textModel:settings}),
        ...(options.systemPrompt !== undefined && {systemPrompt:options.systemPrompt}),
        ...(options.instruction !== undefined && {request:options.instruction})}}
    }
    if (specialist) return {...node,data:{...node.data,...specialistPatch(ctx.providers,node.data,options)}}
    if (key === 'userPrompt') return {...node,data:{...node.data,...chatSettings(ctx.providers,node.data,options)}}
    if (video) return {...node,data:{...node.data,...videoSettings(ctx.providers,node.data,options)}}
    return applyPaintOptions(node,ctx.providers,options,webImage)
  }
  const ordered = (graph:CanvasGraph,ids:string[]) => {
    const batch=workflowOrder(graph,ids,n=>!!(n.data.outputText || n.data.resultPath || ctx.images(n).length))
    if (!batch.length) throw Error('工作流没有可执行的节点')
    if (batch.some(n=>['queued','running'].includes(statusOf(n) ?? ''))) throw Error('包含正在运行的节点，请勿重复提交')
    batch.forEach(checkReferences)
    return batch
  }
  if (name === 'plan_video') {
    const steps=args.videoSteps
    if (!steps?.length || steps.length>20) throw Error('请提供 1 到 20 个视频工作流步骤')
    const origin=ctx.place()
    const staged:Context={...ctx,commit(graph){staged.graph=graph},confirm(){throw Error('编排时禁止执行')}}
    const ids:string[]=[]
    const links:unknown[]=[]
    const apply=(name:string,fields:Partial<CanvasRequest['args']>):unknown=>
      handleCanvasRequest({name,requestId:'video',expires,webImage,args:{...fields,canvasId:ctx.id}},staged)
    const depths=new Map<string,number>()
    const rows=new Map<number,number>()
    for (const step of steps) {
      const {kind,inputs=[],text='',...options}=step
      if (!['video_analysis','paint','smart_storyboard','video','video_timeline'].includes(kind)) throw Error('无效的视频步骤')
      const sources=inputs.map(input=>{
        const key=input.source
        const id=/^\$[1-9]\d*$/.test(key) ? ids[Number(key.slice(1))-1] : key
        const source=staged.graph.nodes.find(n=>n.id===id)
        if (!source) throw Error('视频步骤引用了不存在或尚未创建的节点')
        return source
      })
      const depth=Math.max(0,...sources.map(n=>(depths.get(n.id)??-1)+1))
      const row=rows.get(depth)??0
      rows.set(depth,row+1)
      const timeline=kind==='video_timeline'
      if (timeline && !sources.length) throw Error('时间线需要至少一个画面')
      const {aspectRatio,resolution,...rest}=options
      const created=apply('create_node',{...(timeline?rest:options),kind,text,x:origin.x+depth*720,y:origin.y+row*740}) as {id:string}
      const node=staged.graph.nodes.find(n=>n.id===created.id)!
      const clips:{seconds?:number;start?:number}[]=[]
      const ports:string[]=[]
      for (const [index,source] of sources.entries()) {
        const {sourceHandle,targetHandle,seconds,start}=inputs[index]
        const link=apply('connect_nodes',{source:source.id,target:node.id,sourceHandle,targetHandle}) as {sourceHandle:string}
        ports.push(link.sourceHandle)
        links.push(link)
        if ((seconds!==undefined || start!==undefined) && (!timeline || !['video','image'].includes(link.sourceHandle))) throw Error('剪辑参数仅适用于时间线画面')
        if (timeline && link.sourceHandle!=='audio') {
          if (start!==undefined && (link.sourceHandle!=='video' || start<0 || !Number.isFinite(start))) throw Error('视频入点无效')
          if (seconds!==undefined && (!(seconds>=0.1) || seconds>600)) throw Error('每段画面时长须在 0.1–600 秒之间')
          clips.push({seconds:seconds ?? (source.data.videoDuration as number|undefined),start})
        }
      }
      if (kind==='video_analysis' && !ports.includes('video')) throw Error('视频分析需要连接视频素材')
      if (kind==='video') {
        const selection=node.data.imageModel as {providerId:string;model:string}
        const provider=ctx.providers.find(p=>p.id===selection.providerId)!
        const media=ports.filter(p=>['image','video','audio'].includes(p))
        let mode=node.data.videoMode as string | undefined
        if (media.length && options.videoMode===undefined && mode==='text') {
          const baseCaps=canvasVideoOptions(provider,selection.model,Number(node.data.videoDuration)).caps
          const hasNonImage=media.some(p=>p!=='image')
          const inferred=(hasNonImage || media.length>1)
            ? (baseCaps.modes.includes('auto') ? 'auto' : undefined)
            : (baseCaps.modes.includes('image') ? 'image' : baseCaps.modes.includes('auto') ? 'auto' : undefined)
          if (inferred) {
            mode=inferred
            const nextCaps=canvasVideoOptions(provider,selection.model,Number(node.data.videoDuration),inferred).caps
            node.data={...node.data,videoMode:inferred,
              videoResolution:nextCaps.resolutions.find(r=>r===node.data.videoResolution && !nextCaps.resolutionReasons[r]) ?? nextCaps.defaultResolution}
          }
        }
        const caps=canvasVideoOptions(provider,selection.model,Number(node.data.videoDuration),mode as 'text'|'auto'|'image'|'keyframes'|undefined).caps
        const imageCount=ports.filter(p=>p==='image').length
        const videoCount=ports.filter(p=>p==='video').length
        const audioCount=ports.filter(p=>p==='audio').length
        if (mode==='text' && media.length) throw Error('文生视频不能接入媒体，请选图生或全能参考')
        if (mode==='image' && imageCount>1) throw Error('图生视频只接一张首图，多图请使用首尾帧或全能参考')
        if (mode==='image' && !imageCount && !sources.some(s=>s.type==='chatNode' && s.data.downstreamMode==='text_and_image')) throw Error('图生视频需要首图')
        if (mode==='keyframes') {
          if (!imageCount || imageCount>2) throw Error('首尾帧模式需要接入一到两张图片')
          if (videoCount || audioCount) throw Error('首尾帧模式不能混入参考视频或音频')
          if (caps.frameRequirementKind==='both_only' && imageCount<2) throw Error('当前模型首尾帧模式需要同时接入首帧和尾帧两张图片')
          if (caps.frameRequirementKind==='last_required' && imageCount<2) throw Error('当前模型单图不支持仅首帧，请接入首尾两张图或改用全能参考')
        }
        if (videoCount || audioCount) {
          if (mode!=='auto' || (videoCount && !caps.maxVideos) || (audioCount && !caps.maxAudio))
            throw Error('当前模式或模型不支持该参考素材，请先分析视频再用文字或商品图生成')
          if (caps.audioRequiresImage && audioCount && !imageCount)
            throw Error('当前视频模型使用音频参考时需要同时接入至少 1 张参考图')
        }
        if (imageCount>caps.maxImages || videoCount>caps.maxVideos || audioCount>caps.maxAudio || media.length>caps.maxTotalReferences)
          throw Error('接入的视频参考素材数量超出当前模型上限')
      }
      if (timeline) {
        if (!clips.length) throw Error('时间线缺少画面')
        const first=sources.find(n=>n.data.kind==='video')
        const normalized=normalizeSettings({aspectRatio,resolution},true)
        const inherited=String(first?.data.videoAspect ?? '9:16')
        const fallbackRatio=(() => {
          if (['16:9','9:16','1:1'].includes(inherited)) return inherited
          const [w,h]=inherited.split(':').map(Number)
          if (w && h) return w>h ? '16:9' : h>w ? '9:16' : '1:1'
          return '9:16'
        })()
        const ratio=normalized.aspectRatio ?? fallbackRatio
        const side=Number(String(normalized.resolution??'1080p').toLowerCase().replace(/p$/,''))
        if (!['16:9','9:16','1:1'].includes(String(ratio)) || ![720,1080].includes(side)) throw Error('时间线支持横版、竖版、方形及 720p、1080p')
        node.data={...node.data,width:ratio==='16:9'?side*16/9:side,height:ratio==='9:16'?side*16/9:side,timelineSubtitle:text,plannedClips:clips}
      }
      ids.push(node.id)
      depths.set(node.id,depth)
    }
    const batch=ordered(staged.graph,ids)
    const result=ids.map(id=>describe(staged.graph.nodes.find(n=>n.id===id)!))
    ctx.commit(staged.graph)
    return {nodes:result,links,nodeIds:batch.map(n=>n.id),status:args.execute?ctx.confirm(batch,true):'planned'}
  }
  if (name === 'plan_commerce') {
    const {created,links,graph} = planCommerce(args.steps,ctx,configure)
    const result = created.map(describe)
    const batch=args.execute ? ordered(graph,created.map(n=>n.id)) : undefined
    ctx.commit(graph)
    return {nodes:result,links,status:batch ? ctx.confirm(batch,true) : 'planned'}
  }
  if (name === 'get_canvas') {
    const list = nodes.filter(n => !args.selectedOnly || n.selected)
    const ids = new Set(list.map(n => n.id))
    return { canvasId: ctx.id, title: ctx.title,
      commerceOptions, webImage,
      imageEditProviders:canvasImageEditProviders(ctx.providers,{includeDreamina:true}).map(p => ({providerId:p.id,mask:p.transport !== 'dreamina_canvas',expansion:p.transport === 'http'})),
      imageProviders: canvasImageOptions(ctx.providers).providers.map(provider => ({
        ...platform(provider),
        models: imageModelsForProvider(provider).map(model => ({ model, aliases:modelNames(provider,model), ...paintChoices(provider, model) })),
      })),
      chatProviders:chatEntries(ctx.providers).map(({provider,models}) => ({...platform(provider), models})),
      videoProviders:canvasVideoProviders(ctx.providers).map(({provider,models}) => ({...platform(provider),
        models:models.map(model => {
          const {caps,yanzu} = canvasVideoOptions(provider,model)
          return {model, aliases:modelNames(provider,model), ...caps, ticks:undefined, durations:yanzu?.durations, maxCount:provider.transport === 'flow' ? 4 : 1}
        })})),
      catalog: ctx.catalog.map(({ kind, title, subtitle, engineType }) => ({
        kind, title, purpose: subtitle, type: engineType,
        createAs: creatableSpecialists.has(kind) ? kind : engineType === 'promptNode' ? 'prompt' : engineType === 'chatNode' ? 'chat' : engineType === 'paintNode' ? 'paint' : undefined,
      })),
      capabilities: { plan_commerce:['商品分析','详情页','主图','批量 SKU','一键复刻','产品精修','营销图'], plan_video:['video_analysis','paint','smart_storyboard','video','video_timeline'], create: ['prompt', 'chat', 'video_analysis','paint', ...ctx.catalog.filter(n=>creatableSpecialists.has(n.kind)).map(n=>n.kind)], move: true, connect: '自动匹配兼容端口',
        imageIndices: '合集或分组到普通生图，按来源从1编号，一次传齐，省略接整组',
        run_nodes: '传 workflow=true 可混合专用节点和普通节点，一次确认，按依赖执行。' },
      nodes: list.map(describe),
      edges: edges.filter(e => ids.has(e.source) || ids.has(e.target))
        .map(({ source, target, sourceHandle, targetHandle, screenInputPath }: ScreenInputEdge) => ({
          source, target, sourceHandle, targetHandle,
          imageIndex: screenInputPath ? gallery(lookup(source)).indexOf(screenInputPath) + 1 || null : undefined,
        })) }
  }
  if (name === 'connect_nodes') {
    const source = lookup(args.source), target = lookup(args.target)
    const indices = args.imageIndices
    if (indices !== undefined) {
      if ((args.sourceHandle && args.sourceHandle!=='image') || (args.targetHandle && args.targetHandle!=='paint-input')) throw Error('指定图片序号仅支持普通生图端口')
      const paths = gallery(source)
      const link = { source: source.id, target: target.id, sourceHandle: 'image', targetHandle: 'paint-input' }
      if (!paths.length || target.type !== 'paintNode' || target.data.comfyOutcome || !canConnectCanvasNodes(link, edges))
        throw Error('仅支持图片合集或分组连接到普通生图节点')
      if (!Array.isArray(indices) || !indices.length || indices.some(i => !Number.isSafeInteger(i) || i < 1 || i > paths.length)
          || new Set(indices.map(i => paths[i - 1])).size !== indices.length) throw Error('图片编号越界或重复')
      const selected: ScreenInputEdge[] = indices.map(i => ({
        ...link, id: crypto.randomUUID(), type: 'removable', screenInputPath: paths[i - 1],
      }))
      const keep = edges.filter(e => e.source !== source.id || e.target !== target.id || e.targetHandle === 'archive')
      ctx.commit({ nodes, edges: [...keep, ...selected] })
      return { ...link, imageIndices: indices }
    }
    for (const sourceHandle of canvasPorts(source).outputs) {
      for (const targetHandle of canvasPorts(target).inputs) {
        if ((args.sourceHandle && sourceHandle!==args.sourceHandle) || (args.targetHandle && targetHandle!==args.targetHandle)) continue
        const link = { source: source.id, target: target.id, sourceHandle, targetHandle }
        if (!canvasPortMatches(sourceHandle, targetHandle) || !canConnectCanvasNodes(link, edges)) continue
        const next = addEdge({ ...link, type: 'removable' }, edges)
        if (next.length === edges.length) throw Error('连线已存在')
        ctx.commit({ nodes, edges: next })
        return link
      }
    }
    throw Error('端口不兼容或连线会形成循环')
  }
  const { x, y, text } = args
  if (text !== undefined && (typeof text !== 'string' || text.length > 16000)) throw Error('文字过长或格式不正确')
  if ([x,y].some(v => v !== undefined && (!Number.isFinite(v) || Math.abs(v) > 1000000))) throw Error('坐标无效')
  if (name === 'create_node') {
    const center = ctx.place()
    const base = { id: crypto.randomUUID(), position: { x: x ?? center.x, y: y ?? center.y }, selected: true }
    let node: Node
    switch (args.kind) {
      case 'prompt': node = { ...base, type: 'promptNode', data: { text } }; break
      case 'video_analysis':
      case 'chat': {
        const { providerId, model } = canvasChatOptions(ctx.providers).selection
        node = { ...base, type: 'chatNode', data: { title: args.kind==='video_analysis' ? '视频分析' : '智能对话', userPrompt: args.kind==='video_analysis' ? text || videoBrief : text, systemPrompt: '',
          outputText: '', downstreamMode: 'text_and_image', providerId: providerId ?? '', model,
          ...(args.kind==='video_analysis' && {videoAnalysis:true,downstreamMode:'text_only'}) } }
        break
      }
      case 'paint': node = { ...base, type: 'paintNode', data: { title: '生图', n: 1, extraPrompt: text,
        ...newCanvasPaintDefaults(canvasImageOptions(ctx.providers).providers[0]) } }; break
      default: {
        const entry = ctx.catalog.find(n=>n.kind===args.kind && n.engineType==='specialistNode')
        if (!entry || !creatableSpecialists.has(entry.kind)) throw Error('节点类型不支持')
        const content = entry.kind==='smart_storyboard' ? {story:{rawDraft:text}} : {request:text}
        node = {...base,type:'specialistNode',data:{...entry,...content}}
      }
    }
    node = configure(node)
    ctx.commit({ nodes: [...nodes.map(n => n.selected ? { ...n, selected: false } : n), node], edges })
    return describe(node)
  }
  if (name === 'run_nodes') {
    const ids = args.nodeIds
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) throw Error('请选择不重复的生图节点')
    const batch = ids.map(lookup)
    const plan=ordered(ctx.graph,ids)
    if (args.workflow || !batch.every(batchable) || plan.length!==ids.length || edges.some(e=>ids.includes(e.target) && ids.includes(e.source))) {
      return {status:ctx.confirm(plan,true),nodeIds:plan.map(n=>n.id)}
    }
    const targets = new Set(ids)
    const visited = new Set<string>()
    const upstream = [...ids]
    while (upstream.length) {
      const target = upstream.pop()
      for (const edge of edges) {
        if (edge.target !== target || visited.has(edge.source)) continue
        if (targets.has(edge.source)) return {status:ctx.confirm(plan,true),nodeIds:plan.map(n=>n.id)}
        visited.add(edge.source)
        upstream.push(edge.source)
      }
    }
    return { status: ctx.confirm(batch), nodeIds: ids }
  }
  if (name === 'run_node') {
    const node = lookup(args.nodeId)
    const plan=ordered(ctx.graph,[node.id])
    if (node.type==='specialistNode' || node.type==='promptNode' || plan.length>1) return {status:ctx.confirm(plan,true)}
    checkReferences(node)
    return { status: ctx.confirm([node]) }
  }
  if (name !== 'update_node' || (args.nodeIds !== undefined && args.nodeId !== undefined) ||
      (x === undefined && y === undefined && text === undefined && !hasSettings(args))) throw Error('操作或节点类型不支持')
  const ids = args.nodeIds ?? (args.nodeId ? [args.nodeId] : [])
  if (!Array.isArray(ids) || !ids.length || ids.length !== new Set(ids).size) throw Error('请选择不重复的目标节点')
  if (ids.length > 1 && [x,y,text].some(v => v !== undefined)) throw Error('批量修改只支持模型和参数')
  const changes = new Map(ids.map(id => {
    const node = lookup(id)
    const key = field(node)
    if (!key && text !== undefined) throw Error('节点不支持修改文字')
    const updated = configure({ ...node, position: { x: x ?? node.position.x, y: y ?? node.position.y },
      data: key && text !== undefined ? { ...node.data, [key]: text } : node.data })
    if (hasSettings(args)) checkReferences(updated)
    return [id,updated]
  }))
  const result = [...changes.values()].map(describe)
  ctx.commit({nodes:nodes.map(n => changes.get(n.id) ?? n),edges})
  return args.nodeIds ? {nodes:result} : result[0]
}
