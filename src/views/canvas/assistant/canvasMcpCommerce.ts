import type { Node } from '@xyflow/react'
import { canvasChatOptions, canvasImageEditProviders, canvasImageOptions } from '../../../providerCapabilities'
import { canvasResultPositionBeside, canConnectCanvasNodes, type ScreenInputEdge } from '../graph/canvasGraph'
import { canvasPorts } from '../graph/canvasNodePorts'
import { newCanvasPaintDefaults } from '../paint/canvasPaintParams'
import { categories, renderDetails, type DetailSettings } from '../../ecommerce/detailPlanner'
import { customRows, sceneFields, scenes, type Scene } from '../../ecommerce/customDetailPlan'
import { AMAZON_A_PLUS, defaultDetailRatio, BATCH_COPY_MODES, BATCH_LANGUAGES, BATCH_MARKETS, BATCH_MODEL_STYLES, BATCH_COLOR_RHYTHMS,
  BATCH_TYPOGRAPHIES, CLONE_PAIRINGS, RETOUCH_PRESETS, cloneMissing } from '../canvasCommerceOptions'
import type { Context, PaintOptions } from './canvasMcpTools'
import { imageSelection } from './canvasMcpModels'
import { getImageProviderLimits } from '../video/canvasStoryboardModel'

type Input = { source:string; role:string; imageIndices?:number[] }
type Page = { scene?:string; title?:string; subject:string; subtitle?:string; tags?:string; specs?:string; visible?:boolean; reference?:number }
export interface CommerceStep extends PaintOptions {
  task:string
  text?:string
  inputs:Input[]
  pages?:Page[]
  screenCount?:number
  productName?:string
  category?:string
  market?:string
  language?:string
  copyMode?:string
  typography?:string
  colorRhythm?:string
  modelStyle?:string
  order?:string
  pairing?:string
  textMode?:string
  keepMarks?:boolean
  whiteBackground?:boolean
  preset?:string
  giftNote?:string
}

export const commerceOptions = {
  markets:BATCH_MARKETS, languages:BATCH_LANGUAGES, copyModes:BATCH_COPY_MODES, typography:BATCH_TYPOGRAPHIES,
  modelStyle:BATCH_MODEL_STYLES, colorRhythm:BATCH_COLOR_RHYTHMS, categories:Object.keys(categories),
  scenes:Object.keys(scenes), pairing:[...CLONE_PAIRINGS,'逐一配对'], presets:RETOUCH_PRESETS,
}
function option(value:string | undefined, choices:string[], fallback:string) {
  if (value === undefined) return fallback
  if (!choices.includes(value)) throw Error('不支持“' + value + '”，可选 ' + choices.join('、'))
  return value
}
function route(task:string) {
  if (/商品分析|卖点提炼|商品识别|文案策划/.test(task)) return 'chat'
  if (/复刻|换产品不换背景|一款多版|多款同版|逐一配对/.test(task)) return 'one_click_clone'
  if (/SKU|规格图|同款不同色|批量换色/i.test(task)) return '批量 SKU'
  if (/详情|拆屏|A\+|长图/i.test(task)) return '详情页'
  if (/主图|套图|图组/.test(task)) return '主图'
  if (/白底|精修|去瑕疵|去反光|保形保色|保留纹理|自然投影/.test(task)) return 'product_retouch'
  if (/场景|海报|直通车|营销|促销|换背景|换色|特写|细节|卖点|尺寸|参数图|抠图|生图|摄影|构图/.test(task)) return 'paint'
  throw Error('请明确交付物，如详情页、主图、SKU、复刻、精修或海报')
}
function scene(name:string | undefined, fallback:Scene):Scene {
  if (!name) return fallback
  if (Object.hasOwn(scenes,name)) return name as Scene
  if (/首屏|封面|主视觉|白底/.test(name)) return '首屏主视觉图'
  if (/材质|工艺|原料|面料/.test(name)) return '成分/工艺图'
  if (/功能|亮点|卖点|利益点/.test(name)) return '核心卖点图'
  if (/痛点|场景|使用/.test(name)) return '使用场景图'
  if (/步骤|操作/.test(name)) return '操作步骤图'
  if (/参数|尾屏|规格|尺寸/.test(name)) return '产品信息'
  if (/细节|微距|特写/.test(name)) return '细节特写图'
  return fallback
}
function marketFor(s:CommerceStep, detail:boolean) {
  const name = s.market ?? '通用'
  if (/^(淘宝|天猫|淘系)$/.test(name)) return '淘宝 / 天猫'
  if (name === '抖音') return '抖音电商'
  if (/^(Amazon|亚马逊)$/i.test(name)) return detail ? AMAZON_A_PLUS : '亚马逊 · 主图组'
  return BATCH_MARKETS.find(m => m.toLowerCase() === name.toLowerCase()) ?? name
}
function batchPlan(s:CommerceStep, type:string, data:Node['data'], products:string[], refs:string[]) {
  const sku = type === '批量 SKU'
  const pages = s.pages ?? []
  const count = s.screenCount ?? (pages.length || (sku ? products.length : type === '详情页' ? 7 : /套图|图组/.test(s.task) ? 5 : 1))
  if (!Number.isInteger(count) || count < 1 || count > 20 || (pages.length && count !== pages.length))
    throw Error('请提供 1 到 20 屏，分屏列表长度必须与屏数一致')
  const language = option(s.language === '英文' ? '英语' : s.language,BATCH_LANGUAGES,'中文')
  const market = marketFor(s,type === '详情页')
  const copy = option(s.copyMode,BATCH_COPY_MODES,type === '详情页' ? '每屏需要文案' : '每屏可加短标题')
  const modelStyle = option(s.modelStyle,BATCH_MODEL_STYLES,'自动判断')
  const colorRhythm = option(s.colorRhythm,BATCH_COLOR_RHYTHMS,'统一')
  const category = option(s.category,Object.keys(categories),'通用商品')
  const font = option(s.typography,BATCH_TYPOGRAPHIES,'自动判断（跟首屏）')
  const visual = [market + '，' + s.task, s.text, '保持商品比例、结构和标识一致，不虚构参数、价格、优惠或背书。'].filter(Boolean).join('\n')
  const common = { productName:s.productName, market, textLanguage:language, visual, modelStyle, colorRhythm,
    typography:font, copyMode:copy, detailCategory:category, screenCount:count, batchOverviewOpen:true,
    batchOrder:option(s.order,['按顺序生成','同时生成'],'按顺序生成') }
  if (sku) {
    if (products.length !== count && products.length !== 1) throw Error('每款 SKU 需要对应产品图，或提供一张共用原图')
    if (products.length === 1 && count > 1 && !pages.length) throw Error('请明确各款 SKU 的规格或颜色')
    const skuItems = Array.from({length:count},(_,i) => ({
      skuImagePath:products[i] ?? products[0], headline:pages[i]?.title ?? '规格 ' + (i+1),
      prompt:[visual,pages[i]?.subject,copy + '，图中文字使用' + language,'除指定差异外各款保持同一机位、光线、背景和版式。'].filter(Boolean).join('\n'),
    }))
    return {...common, giftNote:s.giftNote, skuItems}
  }
  const settings:DetailSettings = {name:s.productName ?? '', category, count, language, copy, font,
    ratio:s.size ?? s.aspectRatio ?? (type === '详情页' ? defaultDetailRatio(market) : '1:1'), richness:'中等', extra:visual,
    models:modelStyle === '无模特' ? 0 : modelStyle === '允许使用模特' ? 2 : -1, pose:'',
    contrast:colorRhythm === '统一' ? 0 : -1, alternate:colorRhythm === '明暗交替', mainImage:type === '主图',
    products:products.length, refs:refs.length, localType:!!data.localFont}
  const screens = customRows(settings,'').map((row,i) => {
    const p = pages[i]
    const ref = p?.reference ?? (refs.length ? i % refs.length + 1 : 0)
    if (!Number.isInteger(ref) || ref < 0 || ref > refs.length) throw Error('第 ' + (i+1) + ' 屏参考图编号无效')
    const fields = sceneFields(scene(p?.scene,row.detail.scene!))
    return { ...row, headline:p?.title ?? '', focus:p?.scene ?? '', detail:{
      ...row.detail,...fields,subject:p?.subject || fields.subject,subtitle:p?.subtitle ?? '', tags:p?.tags ?? '',
      specs:p?.specs ?? '',visible:p?.visible ?? true, reference:ref ? refs[ref-1] : null,
    }}
  })
  const rendered = renderDetails(screens.map((r,i) => ({...r,id:String(i),title:r.headline})),settings)
  return {...common,screens:screens.map((r,i) => ({...r,prompt:rendered[i].prompt}))}
}

export function describeCommerce(data:Node['data']) {
  if (data.kind === 'batch_gen') {
    const sku = data.generationType === '批量 SKU' || data.generationType === 'SKU'
    const rows = (sku ? data.skuItems : data.screens) as {headline:string;detail?:{scene?:string;subject?:string}}[] | undefined
    return {task:data.generationType ?? '详情页', productName:data.productName, market:data.market, language:data.textLanguage,
      copyMode:data.copyMode, screenCount:data.screenCount, order:data.batchOrder, modelStyle:data.modelStyle,
      colorRhythm:data.colorRhythm, pages:rows?.map(r=>({title:r.headline,scene:r.detail?.scene,subject:r.detail?.subject}))}
  }
  if (data.kind === 'one_click_clone') return {pairing:data.pairing,textMode:data.textMode,keepMarks:data.keepMarks}
  if (data.kind === 'product_retouch') return {preset:data.preset,whiteBackground:data.whiteBackground}
}

type Configure = (node:Node, options:PaintOptions) => Node
export function planCommerce(steps:CommerceStep[] | undefined,ctx:Context,configure:Configure) {
  if (!Array.isArray(steps) || !steps.length || steps.length > 20) throw Error('请提供 1 到 20 个电商步骤')
  const created:Node[] = []
  const edges:ScreenInputEdge[] = [...ctx.graph.edges]
  const links:{source:string;target:string;targetHandle:string;imageIndices?:number[]}[] = []
  for (const step of steps) {
    if (!step.task?.trim() || !Array.isArray(step.inputs) || !step.inputs.length) throw Error('请指定任务和商品图来源')
    const task = route(step.task)
    if (step.pages?.some(p=>!p.subject?.trim())) throw Error('请填写每一屏的具体内容或规格')
    const batch = ['详情页','主图','批量 SKU'].includes(task)
    const kind = batch ? 'batch_gen' : task
    const sku = task === '批量 SKU'
    const clone = kind === 'one_click_clone'
    const paint = kind === 'paint'
    const chat = kind === 'chat'
    const retouch = kind === 'product_retouch'
    const entry = ctx.catalog.find(e=>e.kind === kind)
    if (!paint && !chat && !entry) throw Error('当前画布不支持该电商节点')
    if (!batch && (step.pages || step.screenCount)) throw Error('仅主图、详情页、SKU 支持分屏')
    if (batch && step.count !== undefined) throw Error('批量节点请用 screenCount 指定屏数')
    const pairing = clone ? option(step.pairing,commerceOptions.pairing,commerceOptions.pairing.find(p=>step.task.includes(p)) ?? '一款多版') : undefined
    const base = {id:crypto.randomUUID(),position:{x:0,y:0},selected:true}
    const pool = retouch ? canvasImageEditProviders(ctx.providers,{includeDreamina:true}) : ctx.providers
    const selection = chat ? canvasChatOptions(pool).selection : canvasImageOptions(pool).selection
    if (!selection.providerId || !selection.model) throw Error('未配置适用于该节点的模型')
    const data:Node['data'] = {...entry,request:step.text ?? '',note:'',imageModel:selection}
    if (batch) Object.assign(data,{generationType:task,batchRatio:task === '详情页' ? defaultDetailRatio(marketFor(step, true)) : '1:1'})
    if (clone) Object.assign(data,{pairing,keepMarks:step.keepMarks ?? true,
      textMode:option(step.textMode,['保持原文','识别并修改','替换文案','智能适配'],'保持原文')})
    if (retouch) Object.assign(data,{preset:option(step.preset,RETOUCH_PRESETS,RETOUCH_PRESETS[0]),whiteBackground:step.whiteBackground ?? step.task.includes('白底')})
    let node:Node = chat ? {...base,type:'chatNode',data:{...selection,title:step.task,
      userPrompt:[step.task,step.productName,step.market,step.text,step.language].filter(Boolean).join('，'),
      systemPrompt:'只依据商品图和提供的资料整理外观、卖点和使用场景。区分可见事实与待核实信息，不猜测参数、功效或价格。',
      outputText:'',downstreamMode:'text_only'}}
      : paint ? {...base,type:'paintNode',data:{title:step.task,n:1,
      ...newCanvasPaintDefaults(canvasImageOptions(pool).providers.find(p=>p.id===selection.providerId)),...selection,
      extraPrompt:[step.productName,step.task,step.market,step.text,step.language && '图中文字使用'+step.language,step.copyMode,
        '保持原商品结构、比例与标识，仅修改指定部分。'].filter(Boolean).join('\n')}}
      : {...base,type:'specialistNode',data}
    const ports = canvasPorts(node)
    const inputs = new Map<string,string[]>()
    const all = [...ctx.graph.nodes,...created]
    let anchor:Node | undefined
    for (const input of step.inputs) {
      const src = /^\$\d+$/.test(input.source) ? created[Number(input.source.slice(1))-1] : ctx.graph.nodes.find(n=>n.id===input.source)
      if (!src) throw Error('找不到来源节点或引用了尚未完成的步骤')
      const role = input.role
      const slots:Record<string,string> = {product:'image',style:sku?'image:style':'image:reference',
        template:'image:template',gift:'image:gift',other:'image:other',copy:'prompt'}
      if (!Object.hasOwn(slots,role)) throw Error('未知素材角色')
      const targetHandle = chat ? 'chat-input' : paint ? 'paint-input' : slots[role]
      const sourceHandle = role === 'copy' ? (canvasPorts(src).outputs.includes('prompt') ? 'prompt' : 'mixed') : 'image'
      const link = {source:src.id,target:node.id,sourceHandle,targetHandle}
      if (role === 'copy' && src.type === 'chatNode' && src.data.downstreamMode !== 'text_only' && paint) throw Error('请先设置文案节点为仅传文本，避免重复传图')
      if (!ports.inputs.includes(targetHandle) || !canvasPorts(src).outputs.includes(sourceHandle) || !canConnectCanvasNodes(link,edges))
        throw Error('无法连接该素材角色：'+role)
      if (role === 'product' && !anchor) anchor = src
      const paths = role === 'copy' ? [] : ctx.images(src)
      const gallery = ['uploadNode','assetNode','group'].includes(src.type ?? '')
      const indices = input.imageIndices ?? (chat && gallery && paths.length > 1 ? paths.map((_,i)=>i+1) : undefined)
      if (indices && (!gallery || !indices.length || indices.some(i=>!Number.isInteger(i)||i<1||i>paths.length))) throw Error('图片序号越界或来源不是合集')
      const picked = indices ? indices.map(i=>paths[i-1]) : paths
      if (!picked.length && gallery) throw Error('来源没有图片')
      const prev = inputs.get(targetHandle) ?? []
      if (new Set([...prev,...picked]).size !== prev.length+picked.length) throw Error('同一入口重复选图')
      inputs.set(targetHandle,[...prev,...picked])
      for (const path of indices ? picked : [undefined]) {
        edges.push({...link,id:crypto.randomUUID(),type:'removable',commerceInput:true,...(path && {screenInputPath:path})})
      }
      links.push({...link,imageIndices:indices})
    }
    if (!anchor) throw Error('请指定商品图 product，不能将风格样本当作商品')
    const products = inputs.get('image') ?? []
    const refs = inputs.get(sku?'image:style':'image:reference') ?? []
    const templates = inputs.get('image:template') ?? []
    const others = inputs.get('image:other') ?? []
    const gifts = inputs.get('image:gift') ?? []
    if (clone) {
      const message = cloneMissing(products,templates,others,pairing)
      if (message) throw Error(message)
      if (pairing !== '逐一配对' && products.length > 1) throw Error('复刻只接一张主商品，其余商品用多款同版的 other 入口')
      if (step.textMode === '替换文案' && !step.text?.trim()) throw Error('请提供替换文案')
    }
    if (sku && (!products.length || refs.length > 1)) throw Error('SKU 需要已就绪的产品图，风格参考最多一张')
    node.position = canvasResultPositionBeside(anchor,all,{width:batch?1120:550,height:batch?910:680},120)
    node = configure(node,step)
    if (paint && inputs.has('paint-input')) {
      const roles = step.inputs.filter(i=>i.role!=='copy').map(i=>({product:'商品外观依据',style:'仅借鉴风格',template:'仅参考版式',gift:'赠品',other:'次要商品'}[i.role]))
      if (roles.length>1) node.data.extraPrompt += '\n依次参考各组素材：' + roles.join('、')
    }
    if (batch) Object.assign(node.data,batchPlan(step,task,node.data,products,refs))
    if (chat) { created.push(node); continue }
    const selected = imageSelection(pool,paint?node.data:(node.data.imageModel ?? {}) as PaintOptions,{})
    const limit = getImageProviderLimits(selected.provider,selected.model).maxReferences
    const used = paint ? (inputs.get('paint-input')?.length ?? 0) : clone ? 2+others.length : retouch ? 1 :
      sku ? 1+gifts.length+refs.length : products.length+Math.min(refs.length,1)
    if (used > limit) throw Error('当前模型单张生成参考图上限为 '+limit+' 张')
    created.push(node)
  }
  return {created,links,graph:{nodes:[...ctx.graph.nodes.map(n=>n.selected?{...n,selected:false}:n),...created],edges}}
}
