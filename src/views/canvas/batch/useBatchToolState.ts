import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import type { WorkflowJob } from '../workflow/canvasWorkflowRun'
import { AMAZON_A_PLUS, BATCH_RATIOS, defaultDetailRatio } from '../canvasCommerceOptions'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../../../api'
import { canvasChatOptions, canvasImageOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import type { Task } from '../../../types'
import { CANVAS_IMAGE_RESOLUTIONS as RESOLUTIONS, sizedRatio } from '../graph/canvasNodeData'
import { detailPaths, planWithReferences, summarizeReferencePlan, type StudyCache } from '../../ecommerce/detailReferences'
import { parseDetailPlan, planningBrief, renderDetails, type DetailSettings } from '../../ecommerce/detailPlanner'
import { customRows } from '../../ecommerce/customDetailPlan'
import { backgroundRule, localPlanFields, localText, simpleLocalPlanRule } from './batchTypography'
import type { Screen, ArtworkJob } from '../graph/advancedTypes'
import { batchSources, addNewSkuProducts } from './batchSources'
import { selectedTextModel, modelOutputRule, selectedModel } from '../graph/advancedOptions'
import type { BatchTool } from './BatchTool'

type SourceProps = Parameters<typeof BatchTool>[0]

interface Inputs {
  data: SourceProps['data']
  patch: SourceProps['patch']
  action: SourceProps['action']
}

export function useBatchToolState({ data, patch, action }: Inputs) {

  const providers = useWorkbench(state => state.providers)
  const tasks = useWorkbench(state => state.tasks)
  const tasksById = useWorkbench(state => state.tasksById)
  const refreshTasks = useWorkbench(state => state.refreshTasks)
  const cancelTask = useWorkbench(state => state.cancelTask)
  const chat = canvasChatOptions(providers, data.textModel)
  const productNameId = useId()
  const promptId = useId()
  const visualId = useId()
  const screenCountId = useId()
  const giftNoteId = useId()
  const reanalyzeRefsId = useId()
  const [maskOpen, setMaskOpen] = useState(false)
  const [eraseMask, setEraseMask] = useState(false)
  const [runningBatch, setRunningBatch] = useState(false)
  const [studyCache, setStudyCache] = useState<StudyCache>(() => new Map())
  const [forceAnalysisKey, setForceAnalysisKey] = useState<string | null>(null)
  const [planning, setPlanning] = useState<{ startedAt: number; label: string }>()
  const [templateCandidate, setTemplateCandidate] = useState('')
  const [customIndex, setCustomIndex] = useState<number | null>(null)
  const [replacePlan, setReplacePlan] = useState(false)
  const stopBatch = useRef(false)
  const submittedBatchIds = useRef<string[]>([])
  const sequential = data.batchOrder === '按顺序生成'
  useEffect(() => () => { stopBatch.current = true }, [])

  const rawGenerationType = data.generationType ?? '详情页'
  const generationType = rawGenerationType === 'SKU' ? '批量 SKU' : rawGenerationType
  const isSku = generationType === '批量 SKU'
  const isDetail = generationType === '详情页'
  const market = data.market ?? (isDetail ? '通用' : '亚马逊 · 主图组')
  const isAmazonAPlus = isDetail && market === AMAZON_A_PLUS
  const continuity = isAmazonAPlus
    ? '亚马逊 A+ 各屏将按顺序等宽纵向拼接。统一色板、光线、版心和左右边距，相邻屏底部与顶部用相同底色自然过渡，无外框或白边。主体和文字完整留在各自屏内。'
    : ''
  const copyMode = data.copyMode ?? (isDetail ? '每屏需要文案' : '每屏可加短标题')
  const localFont = data.localFont
  const lettering = (item: Screen) => localText(item, localFont, isSku ? '每屏需要文案' : copyMode, data.styling ?? '中等',
    data.detailStudies?.find(study => study.path === item.detail?.reference))

  const { products, references, gifts, activeSkuTemplate } = useMemo(
    () => batchSources(data.connected, data.slotPaths, data.skuTemplatePath),
    [data.connected, data.slotPaths, data.skuTemplatePath],
  )
  const activeTextModelKey = chat.selection.providerId && chat.selection.model
    ? `${chat.selection.providerId}\0${chat.selection.model}`
    : ''
  const analyzeReferences = data.analyzeReferences ?? true
  const forceAnalysis = Boolean(activeTextModelKey && forceAnalysisKey === activeTextModelKey)
  const refPlan = summarizeReferencePlan({
    references,
    cache: studyCache,
    model: chat.selection,
    forceAnalysis,
  })
  const linkedProducts = data.connected.image ?? []
  const localProducts = data.slotPaths?.image ?? []
  const linkedReferences = data.connected['image:reference'] ?? []
  const localReferences = data.slotPaths?.['image:reference'] ?? []
  const linkedGifts = data.connected['image:gift'] ?? []
  const localGifts = data.slotPaths?.['image:gift'] ?? []

  const linkedStyleRefs = useMemo(() => data.connected['image:style'] ?? [], [data.connected])
  const skuTemplateChoices = useMemo(() => {
    const merged = [...linkedStyleRefs, ...references, ...(data.canvasImages ?? []).map(item => item.path)]
    return [...new Set(merged.filter(Boolean))]
  }, [linkedStyleRefs, references, data.canvasImages])
  const product = products[0]
  const strokes = data.guardMask?.source === product ? data.guardMask?.strokes ?? [] : []
  const hasProtection = strokes.some(stroke => !stroke.erase)

  const customBatchRatio = data.batchRatio === '自定义比例'
  const customBatchRes = data.batchResolution === '自定义尺寸'
  const batchRatioValue = data.batchRatio ?? (isDetail && !data.size ? defaultDetailRatio(market) : '1:1')
  const batchResolutionValue = data.batchResolution ?? '1K'
  const [ratioWidth, ratioHeight] = customBatchRatio
    ? [Math.max(1, data.batchCustomRatioW ?? 1), Math.max(1, data.batchCustomRatioH ?? 1)]
    : batchRatioValue.split(':').map(Number)
  const outputSize = customBatchRes
    ? `${Math.max(256, data.batchCustomWidth ?? 1024)}x${Math.max(256, data.batchCustomHeight ?? 1024)}`
    : data.batchRatio || data.batchResolution || (isDetail && !data.size)
      ? sizedRatio((ratioWidth || 1) / (ratioHeight || 1), RESOLUTIONS.includes(batchResolutionValue) ? batchResolutionValue : '1K')
      : data.size ?? '1024x1024'

  const ratioDisplay = customBatchRatio ? `${ratioWidth}:${ratioHeight}` : batchRatioValue
  const resDisplay = customBatchRes ? outputSize.replace('x', '×') : batchResolutionValue
  const qualityValue = data.quality ?? 'auto'

  function detailOptions(productCount: number, refCount: number): DetailSettings {
    return {
      mainImage: generationType === '主图', studies: data.detailStudies, name: data.productName ?? '', category: data.detailCategory ?? '自动识别',
      count: data.screenCount ?? 7, ratio: customBatchRes ? outputSize : ratioDisplay, language: data.textLanguage ?? '中文',
      copy: copyMode, font: data.typography ?? '自动判断', localType: !!localFont,
      richness: data.styling ?? '中等', extra: data.visual ?? '',
      products: productCount, refs: refCount, pose: '',
      models: data.modelStyle === '无模特' ? 0 : data.modelStyle === '允许使用模特' ? 2 : -1,
      contrast: data.colorRhythm === '统一' ? 0 : -1, alternate: data.colorRhythm === '明暗交替',
    }
  }

  function composeScreens(rows: Screen[], settings: DetailSettings): Screen[] {
    if (!rows.some(row => row.detail)) return rows
    const rendered = renderDetails(rows.map((row, i) => ({
      ...row, id: String(i), title: row.headline, focus: row.focus ?? '',
    })), settings)
    return rows.map((row, i) => ({ ...row, prompt: rendered[i].prompt }))
  }
  const screens = composeScreens(data.screens ?? [], detailOptions(products.length, references.length))
  const customPlan = isDetail && !!screens.length && screens.every(row => row.detail?.scene)
  function startCustom(replace = false) {
    const settings = detailOptions(products.length, references.length)
    const rows = customRows(settings, data.request ?? '', data.upstreamText, references)
    if (!replace && customPlan && rows.length === screens.length &&
      rows.every((row, i) => {
        const original = screens[i].detail?.imported
        return row.detail.imported?.prompt === original?.prompt && row.detail.imported?.reference === original?.reference
      })) {
      setReplacePlan(false)
      patch({ batchOverviewOpen: true }, false)
      return
    }
    if (!replace && screens.length) {
      setReplacePlan(true)
      return
    }
    setReplacePlan(false)
    patch({ screens: composeScreens(rows, { ...settings, count: rows.length }), screenCount: rows.length,
      detailStudies: [], batchOverviewOpen: true })
  }

  function artworkPrompt(item: Screen, productCount: number) {
    const d = item.detail
    if (!d?.manual || !d.imported) return item.prompt
    return [
      data.productName && '商品：' + data.productName,
      productCount && '前 ' + productCount + ' 张为商品图，保持商品外观、结构和标识。',
      (d.reference || d.singleImage) && '第 ' + (productCount + 1) + ' 张为本屏构图与光色参考，不复制文字和品牌。',
      item.prompt,
      data.visual?.trim() && '统一视觉要求：\n' + data.visual.trim(),
    ].filter(Boolean).join('\n')
  }

  function screenSize(row: Screen) {
    const ratio = row.detail?.pageRatio
    if (!ratio || !BATCH_RATIOS.includes(ratio) || !ratio.includes(':')) return outputSize
    const [w, h] = ratio.split(':').map(Number)
    return sizedRatio(w / h, RESOLUTIONS.includes(batchResolutionValue) ? batchResolutionValue : '1K')
  }
  const savedSkuItems = useMemo(() => data.skuItems ?? [], [data.skuItems])
  const skuItems = useMemo(() => isSku && !action.busy ? addNewSkuProducts(savedSkuItems, products, data.skuExcludedPaths, data.productName) : savedSkuItems,
    [isSku, action.busy, savedSkuItems, products, data.skuExcludedPaths, data.productName])
  const activeItems = isSku ? skuItems : screens
  const missingSkuProducts = isSku
    ? products.filter(path => !skuItems.some(item => item.skuImagePath === path))
    : []

  const patchRef = useRef(patch)
  useEffect(() => { patchRef.current = patch }, [patch])

  useEffect(() => {
    if (skuItems !== savedSkuItems) {
      patchRef.current({ skuItems, batchOverviewOpen: true }, false)
    }
  }, [savedSkuItems, skuItems])

  const working = [...screens, ...skuItems].flatMap(entry => {
    const task = entry.taskId ? tasksById[entry.taskId] : undefined
    return task && ['queued', 'running'].includes(task.status) ? [task.id] : []
  })
  const locked = action.busy || !!working.length

  const updateSlotLocal = (slotKey: string, nextPaths: string[]) => {
    patch({ slotPaths: { ...data.slotPaths, [slotKey]: nextPaths } })
  }

  async function refreshInputs() {
    const upstream = await data.onEnsureUpstream?.()
    return {
      ...batchSources(upstream?.connected ?? data.connected, data.slotPaths, data.skuTemplatePath),
      upstreamText: upstream?.upstreamText ?? data.upstreamText,
      replacements: upstream?.replacements,
    }
  }

  async function refreshSkuInputs() {
    const inputs = await refreshInputs()
    const { replacements } = inputs
    const items = skuItems.map(item => {
      const path = item.skuImagePath && replacements?.get(item.skuImagePath)
      return path ? { ...item, skuImagePath: path, taskId: undefined } : item
    })
    const excluded = data.skuExcludedPaths?.map(path => replacements?.get(path) ?? path)
    const updated = addNewSkuProducts(items, inputs.products, excluded, data.productName)
    if (replacements?.size || updated.length !== skuItems.length) {
      patch({ skuItems: updated, skuExcludedPaths: excluded }, false)
    }
    return { ...inputs, skuItems: updated }
  }

  async function productProtection(product?: string) {
    const strokes = data.guardMask?.source === product ? data.guardMask?.strokes ?? [] : []
    if (product && strokes.some(stroke => !stroke.erase)) {
      return api.editCanvasImage({ operation: 'protect', source: product, strokes })
    }
  }

  async function planScreens() {
    const { products, references, upstreamText } = await refreshInputs()
    const request = [data.productName, data.request, upstreamText].filter(Boolean).join('\n').trim()
    if (!request && !products.length) throw new Error('请提供商品资料或连接提示词节点')
    const settings = detailOptions(products.length, references.length)
    const useReferences = analyzeReferences && references.length > 0
    const model = selectedTextModel(providers, data.textModel)
    const userPrompt = [request, market, generationType,
        `图中文字：${copyMode}，语种：${data.textLanguage ?? '中文'}${localFont ? '' : '，字体：' + (data.typography ?? '自动判断（跟首屏）')}。`,
        `画面信息量：${data.styling ?? '中等'}。`,
        data.modelStyle && `人物模特：${data.modelStyle}。`, !useReferences && data.colorRhythm && `色彩节奏：${data.colorRhythm}。`,
        data.visual, continuity].filter(Boolean).join('\n')
    if (useReferences) {
      const shouldForce = forceAnalysis
      const workingCache = new Map(studyCache)
      setForceAnalysisKey(null)
      try {
        const { items, studies } = await planWithReferences({
          products, references, settings, userPrompt, model, chat: api.runMultimodalChat, forceAnalysis: shouldForce,
          cache: workingCache,
          progress: label => setPlanning(current => current && { ...current, label }),
        })
        const rows = items.map(({ title, focus, detail, prompt }) => ({ headline: title, focus, detail, prompt }))
        const planned = composeScreens(rows, { ...settings, studies })
        patch({ screens: planned, detailStudies: studies, batchOverviewOpen: true })
        return planned
      } finally {
        setStudyCache(workingCache)
      }
    }
    const customSettings = { ...settings, refs: 0, studies: [] }
    const reply = await api.runMultimodalChat({
      ...model,
      systemPrompt: planningBrief(customSettings),
      userPrompt, imagePaths: products,
    }, { batchPlanning: true, previewLargeImages: true })
    const rows = parseDetailPlan(reply.reply, customSettings).map(({ title, focus, detail, prompt }) =>
      ({ headline: title, focus, detail, prompt }))
    const planned = composeScreens(rows, { ...settings, studies: [] })
    patch({ screens: planned, detailStudies: [], batchOverviewOpen: true })
    return planned
  }

  async function planSkuCopy(onlyMissing = false) {
    const { products, gifts, activeSkuTemplate, upstreamText, skuItems: targetList } = await refreshSkuInputs()
    if (!targetList.length) throw new Error('请先添加产品图或新建 SKU')
    const reply = await api.runMultimodalChat({
      ...selectedTextModel(providers, data.textModel),
      systemPrompt: `你是资深电商视觉策划，负责为批量 SKU 图生成每款规格的标题与生图提示词。返回恰好 ${targetList.length} 项的 JSON 数组，每项包含 headline 和 prompt 两个字符串。${localFont ? simpleLocalPlanRule : ''}${modelOutputRule}`,
      userPrompt: [
        data.productName && `产品名称：${data.productName}`,
        data.giftNote && `共用赠品说明：${data.giftNote}`,
        upstreamText,
        `需要规划的 SKU 列表：${targetList.map((item, idx) => `${idx + 1}. ${item.headline}`).join('；')}`,
        activeSkuTemplate && '已附带风格参考模板，请保持每款背景、光线与排版节奏高度一致。',
      ].filter(Boolean).join('\n'),
      imagePaths: [...new Set([
        ...targetList.flatMap(item => item.skuImagePath ? [item.skuImagePath] : products.slice(0, 1)),
        ...gifts,
        ...(activeSkuTemplate ? [activeSkuTemplate] : []),
      ])],
    }, { batchPlanning: true, previewLargeImages: true })
    const raw = reply.reply.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')
    const arrayMatch = raw.match(/\[[\s\S]*\]/)
    const json = arrayMatch ? arrayMatch[0] : raw
    let parsed: unknown
    try { parsed = JSON.parse(json) } catch { throw new Error('分析模型未返回可读的 SKU 方案，请重试或手动编辑') }
    if (!Array.isArray(parsed) || !parsed.length) throw new Error('分析结果为空，请重试')
    const updated = targetList.map((item, index) => {
      if (onlyMissing && item.prompt.trim()) return item
      const candidate = parsed[index] as Partial<Screen> | undefined
      return {
        ...item,
        ...(localFont && candidate ? localPlanFields(candidate) : {}),
        headline: typeof candidate?.headline === 'string' && candidate.headline.trim() ? candidate.headline.trim() : item.headline,
        prompt: typeof candidate?.prompt === 'string' && candidate.prompt.trim() ? candidate.prompt.trim() : item.prompt,
      }
    })
    patch({ skuItems: updated, batchOverviewOpen: true })
    return updated
  }

  const workflow = useRef<WorkflowJob | undefined>(undefined)
  useWorkflowRunner(async job=>{
    if (locked) throw Error('批量任务正在运行')
    workflow.current = job
    job.signal.addEventListener('abort',stop,{once:true})
    try {
      await action.run(async ()=>{
        if (isSku) await generateSkus()
        else {
          const planned = screens.length ? screens : await planScreens()
          job.signal.throwIfAborted()
          await generateScreens(planned.map((_,i)=>i), planned)
        }
      },true)
    } finally {
      job.signal.removeEventListener('abort',stop)
      workflow.current = undefined
    }
  })
  async function submitBatch(jobs: ArtworkJob[], submit: ReturnType<typeof artworkSubmitter>, record: (position: number, taskId: string) => Record<string, unknown>) {
    const copy = jobs.flatMap(job => job.localTypography ? [job.localTypography] : [])
    if (copy.length) await api.checkCanvasFonts(copy)
    const ids = [...(data.taskIds ?? [])]
    const batch = jobs.length > 1 ? { id: crypto.randomUUID(), total: jobs.length } : undefined
    submittedBatchIds.current = []
    stopBatch.current = false
    setRunningBatch(true)
    try {
      for (const [position, job] of jobs.entries()) {
        if (stopBatch.current) break
        workflow.current?.signal.throwIfAborted()
        const task = await submit(job, batch)
        if (batch) useWorkbench.getState().trackSubmittedTask(task)
        workflow.current?.track(task)
        submittedBatchIds.current.push(task.id)
        ids.push(task.id)
        patch({ ...record(position, task.id), taskIds: [...ids] }, false)
        if (stopBatch.current && (task.status === 'queued' || task.status === 'running')) {
          await cancelTask(task.id)
          break
        }
        if (sequential) {
          let status = task.status
          while (!stopBatch.current && (status === 'queued' || status === 'running')) {
            await refreshTasks()
            const current = useWorkbench.getState().tasksById[task.id]
            if (!current) throw new Error('无法读取当前任务状态，请在历史记录中查看结果。')
            status = current.status
            if (status === 'queued' || status === 'running') await new Promise(resolve => window.setTimeout(resolve, 700))
          }
          if (workflow.current && status !== 'succeeded') throw Error('第 ' + (position+1) + ' 项未完成，已停止后续提交')
          if (status === 'cancelled') stopBatch.current = true
        }
      }
    } finally {
      await refreshTasks()
      submittedBatchIds.current = []
      setRunningBatch(false)
    }
  }

  function localArtworkJob(item: Screen, goods: string[], extras: string[], upstreamText?: string, protection?: string, availableRefs = references): ArtworkJob {
    const localTypography = lettering(item)
    const useMask = protection && (item.detail?.visible ?? true)
    const bound = !isSku && (item.detail?.reference || item.detail?.singleImage)
      ? detailPaths(item.detail, goods, availableRefs) : goods
    const paths = [...new Set([...bound, ...extras, ...(useMask ? [protection] : [])])]
    const prompt = [
      isSku && data.productName && `商品：${data.productName}`,
      isSku && data.giftNote && `共用赠品说明：${data.giftNote}`,
      !isSku && !item.detail && data.visual,
      !isSku && !item.detail && data.modelStyle && `人物模特：${data.modelStyle}。`,
      !isSku && !item.detail && data.colorRhythm && `色彩节奏：${data.colorRhythm}。`,
      upstreamText && !item.detail?.manual && '上游资料仅供核对商品外观，不印出文字。\n' + upstreamText,
      !item.detail && goods.length && `前 ${goods.length} 张是商品外观依据，保持结构和标识。`,
      extras.length && `随后 ${extras.length} 张为共用赠品素材，自然组合排版。`,
      item.detail?.manual && !item.detail.imported && bound.length > goods.length && `第 ${goods.length + 1} 张为本屏构图与光色参考，不复制文字和品牌。`,
      artworkPrompt(item, goods.length),
      useMask && '末图为保护标记，保持标记处的形状和边缘。',
      (!item.detail || item.detail.manual) && backgroundRule(item.detail?.textPosition ?? item.textPosition,
        !!localTypography || (!isSku && copyMode === '预留文案区域')),
    ].filter(Boolean).join('\n')
    return { paths, prompt, localTypography }
  }

  function artworkSubmitter(model: ReturnType<typeof selectedModel>) {
    return (job: ArtworkJob, artworkBatch: Task['params']['artworkBatch']) => api.createTask({
      kind: job.paths.length ? 'image2image' : 'text2image',
      ...model,
      prompt: continuity ? job.prompt + '\n' + continuity + '仅生成当前一屏，不生成多屏拼图。' : job.prompt,
      referencePaths: job.paths,
      params: { size: job.size ?? outputSize, n: 1, quality: qualityValue, artworkBatch, concurrentBatch: (!sequential && !!artworkBatch) || undefined,
        ...(job.localTypography ? { localTypography: job.localTypography } : {}) },
    })
  }

  async function generateScreens(indexes: number[], source = screens) {
    const { products, references, upstreamText } = await refreshInputs()
    if (!products.length && !references.length) throw new Error('请先接入商品图或参考图')
    if (!indexes.length || indexes.some(index => !source[index]?.prompt.trim())) throw new Error('请先为每个待生成分屏填写提示词')
    const model = selectedModel(canvasImageOptions(providers, data.imageModel).selection)
    const protection = await productProtection(products[0])
    const paths = [...products, ...references, ...(protection ? [protection] : [])]
    const updated = composeScreens(source, detailOptions(products.length, references.length))
    await submitBatch(indexes.map(index => {
      const screen = updated[index]
      if (localFont) {
        return { ...localArtworkJob(screen, products, [], upstreamText, protection, references), size: screenSize(screen) }
      }
      if (screen.detail) {
        const useMask = protection && screen.detail.visible
        const context = screen.detail.manual ? '' : upstreamText
        const prompt = [context && '上游商品资料（仅供核对，不扩展图中文字）\n' + context,
          artworkPrompt(screen, products.length), useMask && '末图为保护标记，保持标记处的形状和边缘。'].filter(Boolean).join('\n')
        const bound = detailPaths(screen.detail, products, references)
        if (!bound.length) throw new Error('本屏未绑定参考图，请添加商品图或选择参考图')
        return { paths: useMask && protection ? [...bound, protection] : bound, prompt, size: screenSize(screen) }
      }
      const prompt = [screen.headline, screen.prompt, data.visual, upstreamText,
        data.modelStyle && `人物模特：${data.modelStyle}。`, data.colorRhythm && `色彩节奏：${data.colorRhythm}。`,
        products.length && `前 ${products.length} 张图是商品外观依据，保持结构和标识。`,
        references.length && `随后 ${references.length} 张参考图仅用于风格和配色。`,
        protection && '最后一张图是商品保护参考。保留标记区域的形状、比例、边缘和细节。'].filter(Boolean).join('\n')
      return { paths, prompt }
    }), artworkSubmitter(model), (position, taskId) => {
      const index = indexes[position]
      updated[index] = { ...updated[index], taskId }
      return { screens: [...updated], batchOverviewOpen: true }
    })
  }

  async function generateSkus(selectedIndexes?: number[]) {
    const { products, gifts, activeSkuTemplate, upstreamText, skuItems: existing } = await refreshSkuInputs()
    const skuItems = workflow.current && existing.some(item=>!item.prompt.trim()) ? await planSkuCopy(true) : existing
    const indexes = selectedIndexes ?? skuItems.map((_, index) => index)
    if (!products.length && !activeSkuTemplate) throw new Error('请先接入产品图或风格参考图')
    if (!indexes.length || indexes.some(index => !skuItems[index]?.prompt.trim())) throw new Error('请先填写 SKU 提示词或点击 AI 分析生成文案')
    const model = selectedModel(canvasImageOptions(providers, data.imageModel).selection)
    const updated = [...skuItems]
    await submitBatch(indexes.map(index => {
      const sku = skuItems[index]
      const itemProduct = sku.skuImagePath ? [sku.skuImagePath] : products.slice(0, 1)
      if (localFont) return localArtworkJob(sku, itemProduct, gifts, upstreamText)
      const paths = [...new Set([...itemProduct, ...gifts, ...(activeSkuTemplate ? [activeSkuTemplate] : [])])]
      const prompt = [
        data.productName && `商品：${data.productName}`,
        `SKU 规格：${sku.headline}`,
        sku.prompt,
        data.giftNote && `共用赠品说明：${data.giftNote}`,
        upstreamText,
        itemProduct.length && '第 1 张图为主体商品原图，严格保留商品外观、结构与文字细节。',
        gifts.length && `随后 ${gifts.length} 张为共用赠品素材，自然组合排版。`,
        activeSkuTemplate && '最后一张为风格参考模板，提取背景、配色、光线与版式结构。',
      ].filter(Boolean).join('\n')
      return { paths, prompt }
    }), artworkSubmitter(model), (position, taskId) => {
      const index = indexes[position]
      updated[index] = { ...updated[index], taskId }
      return { skuItems: [...updated], batchOverviewOpen: true }
    })
  }

  function stop() {
    stopBatch.current = true

    const currentTasksById = useWorkbench.getState().tasksById
    const activeIds = [...new Set([...working, ...submittedBatchIds.current])].filter(id => {
      const task = currentTasksById[id]
      return !task || task.status === 'queued' || task.status === 'running'
    })
    void Promise.all(activeIds.map(cancelTask))
  }

  return {
    isSku, skuItems, missingSkuProducts, products, screens, customPlan, detailOptions, references,
    composeScreens, activeItems, localFont, localArtworkJob, artworkPrompt, gifts, activeSkuTemplate, screenSize,
    qualityValue, locked, planning, setPlanning, planSkuCopy, planScreens, providers, sequential,
    batchRatioValue, batchResolutionValue, customBatchRatio, customBatchRes, linkedProducts,
    localProducts, updateSlotLocal, linkedGifts, localGifts, templateCandidate, setTemplateCandidate,
    skuTemplateChoices, productNameId, giftNoteId, chat, product, hasProtection, setMaskOpen, maskOpen,
    eraseMask, setEraseMask, strokes, linkedReferences, localReferences, promptId, visualId,
    generationType, market, screenCountId, copyMode, analyzeReferences, refPlan, setForceAnalysisKey,
    isDetail, isAmazonAPlus, reanalyzeRefsId, activeTextModelKey, startCustom, replacePlan, setReplacePlan,
    ratioDisplay, resDisplay, generateSkus, generateScreens, runningBatch, working, stop, customIndex,
    outputSize, setCustomIndex, tasks,
  }
}
