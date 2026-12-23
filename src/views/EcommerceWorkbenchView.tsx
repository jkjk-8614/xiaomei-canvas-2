import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api, type CanvasMaskStroke, type CanvasRegion } from '../api'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import { ProviderSelectOptions } from '../components/ProviderSelectOptions'
import {
  IconBag,
  IconCanvas,
  IconCheck,
  IconCube,
  IconDoc,
  IconDownload,
  IconFolder,
  IconImage,
  IconImageTool,
  IconLayers,
  IconPlus,
  IconSparkle,
  IconTasks,
  IconTrash,
  IconX,
} from '../components/NavIcons'
import { detailPaths, referenceLabel, planWithReferences, summarizeReferencePlan, type ReferenceStudy, type StudyCache } from './detailReferences'
import { DetailReferenceFields } from './DetailReferenceFields'
import { categories, layouts, parseDetailPlan, planningBrief, renderDetails, type DetailSettings, type DetailScreen } from './detailPlanner'
import { pickDefaultImageModel } from './canvasPaintParams'
import { canvasChatOptions, canvasImageOptions, imageModelsForProvider } from '../providerCapabilities'
import { useWorkbench } from '../store'
import type { CanvasProject, EcommercePreset, Task, TaskStatus } from '../types'
import {
  AssetPickerModal,
  CropRegionEditor,
  EcommerceImageSlot,
  MaskPaintEditor,
} from './ecommerceHelpers'
import {
  ASPECT_RATIOS,
  DETAIL_FONT_STYLES,
  ECOMMERCE_WORKFLOWS,
  PLATFORM_SCENES,
  QUALITIES,
  RESOLUTIONS,
  parsePlannedPrompts,
  resolveImageSize,
  type EcommerceWorkflowId,
  type ImageResolution,
  type PlannedPromptItem,
} from './ecommerceModel'
import './EcommerceWorkbenchView.css'

const STATUS_LABELS: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

interface LocalInpaintResult {
  id: string
  path: string
  prompt: string
  model: string
  createdAt: number
}

function workflowIcon(id: EcommerceWorkflowId) {
  switch (id) {
    case 'main_image':
      return <IconCanvas size={16} />
    case 'detail_page':
      return <IconDoc size={16} />
    case 'custom_batch':
      return <IconLayers size={16} />
    case 'batch_copy':
      return <IconImageTool tool="copy" size={16} />
    case 'batch_sku':
      return <IconCube size={16} />
    case 'local_crop':
      return <IconImageTool tool="crop" size={16} />
    case 'local_inpaint':
      return <IconImageTool tool="brush" size={16} />
  }
}

export function EcommerceWorkbenchView() {
  const {
    providers,
    skills,
    tasks,
    canvasPreviewCache,
    imageCache,
    ensureCanvasPreview,
    ensureImageUrl,
    refreshTasks,
    cancelTask,
    retryTask,
    runMultimodalChat,
    pushToast,
    setTab,
  } = useWorkbench()

  const imageProviders = useMemo(() => canvasImageOptions(providers).providers, [providers])
  const chatProviders = useMemo(() => canvasChatOptions(providers).providers, [providers])

  const [workflow, setWorkflow] = useState<EcommerceWorkflowId>('main_image')
  const [sharedSkillId, setSharedSkillId] = useState<string>('')
  const [showSkillModal, setShowSkillModal] = useState(false)

  // 共用生图与策划模型参数
  const [imageProviderId, setImageProviderId] = useState('')
  const [imageModel, setImageModel] = useState('')
  const [chatProviderId, setChatProviderId] = useState('')
  const [chatModel, setChatModel] = useState('')
  const [commonRatio, setCommonRatio] = useState<string>('1:1')
  const [detailRatio, setDetailRatio] = useState('9:16')
  const [aspectRatio, setAspectRatio] = workflow === 'detail_page'
    ? [detailRatio, setDetailRatio] as const : [commonRatio, setCommonRatio] as const
  const [resolution, setResolution] = useState<ImageResolution>('2K')
  const [quality, setQuality] = useState<'auto' | 'low' | 'medium' | 'high'>('auto')
  const [batchPerItem, setBatchPerItem] = useState<number>(1)

  const [commerceHandoff] = useState<{ productName?: string; sellingPoints?: string; report?: string } | null>(() => {
    try {
      const raw = sessionStorage.getItem('xm_commerce_handoff')
      if (!raw) return null
      sessionStorage.removeItem('xm_commerce_handoff')
      return JSON.parse(raw) as { productName?: string; sellingPoints?: string; report?: string }
    } catch {
      return null
    }
  })

  // 1. 一键主图状态
  const [mainProducts, setMainProducts] = useState<string[]>([])
  const [mainRefs, setMainRefs] = useState<string[]>([])
  const [mainPlatform, setMainPlatform] = useState<string>(PLATFORM_SCENES[0])
  const [mainLang, setMainLang] = useState('中文')
  const [mainPromptCount, setMainPromptCount] = useState(5)
  const [mainAutoExtract, setMainAutoExtract] = useState(true)
  const [mainName, setMainName] = useState(() => commerceHandoff?.productName ?? '')
  const [mainRequirement, setMainRequirement] = useState(() => commerceHandoff?.report?.slice(0, 1200) ?? '')
  const [mainSellingPoints, setMainSellingPoints] = useState(() => commerceHandoff?.sellingPoints ?? '')
  const [mainPlan, setMainPlan] = useState<PlannedPromptItem[]>([])

  // 2. 一键详情页状态
  const [detailProducts, setDetailProducts] = useState<string[]>([])
  const [detailRefs, setDetailRefs] = useState<string[]>([])
  const [detailLang, setDetailLang] = useState('中文')
  const [detailCopyMode, setDetailCopyMode] = useState('需要文案')
  const [detailRichness, setDetailRichness] = useState('中等')
  const [detailFontStyle, setDetailFontStyle] = useState<string>(DETAIL_FONT_STYLES[0])
  const [detailModelMode, setDetailModelMode] = useState<'无模特' | '允许使用模特'>('无模特')
  const [detailModelPose, setDetailModelPose] = useState('')
  const [detailModelCount, setDetailModelCount] = useState(2)
  const [detailCategory, setDetailCategory] = useState('自动识别')
  const [detailReversalCount, setDetailReversalCount] = useState(-1)
  const [detailExtra, setDetailExtra] = useState('')
  const [detailSegmentCount, setDetailSegmentCount] = useState(11)
  const [detailName, setDetailName] = useState('')
  const [detailSellingPoints, setDetailSellingPoints] = useState('')
  const [studyCache, setStudyCache] = useState<StudyCache>(() => new Map())
  const [forceAnalysisKey, setForceAnalysisKey] = useState<string | null>(null)
  const reanalyzeRefsId = useId()
  const [studies, setStudies] = useState<ReferenceStudy[]>([])
  const [planStage, setPlanStage] = useState('')
  const [detailRows, setDetailPlan] = useState<PlannedPromptItem[]>([])
  const detailSettings: DetailSettings = {
    studies, category: detailCategory, name: detailName, count: detailSegmentCount, language: detailLang.trim() || '中文',
    copy: detailCopyMode, font: detailFontStyle, richness: detailRichness,
    models: detailModelMode === '无模特' ? 0 : detailModelCount, pose: detailModelPose,
    contrast: detailReversalCount, ratio: aspectRatio, extra: detailExtra,
    products: detailProducts.length, refs: detailRefs.length,
  }
  const detailPlan = renderDetails(detailRows, detailSettings)
  function editScreen(id: string, patch: Partial<DetailScreen>) {
    setDetailPlan(rows => rows.map(row => row.id === id && row.detail
      ? { ...row, detail: { ...row.detail, ...patch } } : row))
  }

  // 3. 自定分批
  const [customRefs, setCustomRefs] = useState<string[]>([])
  const [customLines, setCustomLines] = useState(
    '产品白底主图，柔和自然阴影\n居家生活场景构图，突出核心卖点\n材质细节微距特写，专业商业棚拍光影',
  )

  // 4. 批量复制
  const [copyRefs, setCopyRefs] = useState<string[]>([])
  const [copyProducts, setCopyProducts] = useState<string[]>([])
  const [copyMode, setCopyMode] = useState<'copy' | 'resize'>('copy')
  const [copyPrompt, setCopyPrompt] = useState(
    '参考构图与视觉排版，将场景中的主体替换为指定商品，保持商品外形、色彩和材质稳定一致。',
  )

  // 5. 批量 SKU
  const [skuProducts, setSkuProducts] = useState<string[]>([])
  const [skuTemplate, setSkuTemplate] = useState<string[]>([])
  const [skuRule, setSkuRule] = useState(
    '沿用模板的陈列方式、视角与文字版位，将主体替换为对应款式的商品，并同步标注规格信息。',
  )
  const [skuAttributes, setSkuAttributes] = useState('')

  // 6. 局部裁切
  const [cropScene, setCropScene] = useState<string[]>([])
  const [cropProducts, setCropProducts] = useState<string[]>([])
  const [cropRegion, setCropRegion] = useState<CanvasRegion>({
    x: 0.18,
    y: 0.18,
    width: 0.64,
    height: 0.64,
  })
  const [cropPrompt, setCropPrompt] = useState(
    '在选定区域内自然融入商品图中的产品，使场景光线、透视角度、投影和比例协调一致。',
  )

  // 7. 局部重绘
  const [inpaintTarget, setInpaintTarget] = useState<string[]>([])
  const [inpaintStrokes, setInpaintStrokes] = useState<CanvasMaskStroke[]>([])
  const [inpaintPrompt, setInpaintPrompt] = useState(
    '仅重绘遮罩覆盖区域的内容，严格保留未涂抹区域的原有像素与构图。',
  )
  const [inpaintResults, setInpaintResults] = useState<LocalInpaintResult[]>([])

  // 任务追踪与弹窗状态
  const [trackedTaskIds, setTrackedTaskIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [presets, setPresets] = useState<EcommercePreset[]>([])
  const [showPresetModal, setShowPresetModal] = useState<'save' | 'load' | null>(null)
  const [presetName, setPresetName] = useState('')
  const [pickerState, setPickerState] = useState<{
    max?: number
    current: string[]
    onApply: (paths: string[]) => void
  } | null>(null)
  const [previewPath, setPreviewPath] = useState<string | null>(null)
  const [canvasTargets, setCanvasTargets] = useState<CanvasProject[] | null>(null)
  const [targetCanvasId, setTargetCanvasId] = useState('')
  const [pendingCanvasPayload, setPendingCanvasPayload] = useState<{
    report: string
    images: string[]
  } | null>(null)

  const markdownInputRef = useRef<HTMLInputElement>(null)
  const skillDialogRef = useRef<HTMLDialogElement>(null)
  const presetDialogRef = useRef<HTMLDialogElement>(null)
  const canvasDialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  const activeImageProvider = useMemo(() => {
    const picked = imageProviders.find((p) => p.id === imageProviderId)
    return picked ?? imageProviders.find((p) => p.hasKey || p.transport !== 'http') ?? imageProviders[0]
  }, [imageProviders, imageProviderId])

  const imageModels = useMemo(() => activeImageProvider ? imageModelsForProvider(activeImageProvider) : [], [activeImageProvider])

  const activeImageModel = pickDefaultImageModel(activeImageProvider, imageModel)

  const activeChatProvider = useMemo(() => {
    const picked = chatProviders.find((p) => p.id === chatProviderId)
    return picked ?? chatProviders.find((p) => p.hasKey || p.transport !== 'http') ?? chatProviders[0]
  }, [chatProviders, chatProviderId])

  const chatModels = useMemo(() => activeChatProvider?.models ?? [], [activeChatProvider])

  const activeChatModel = canvasChatOptions(providers, { providerId: activeChatProvider?.id, model: chatModel }).selection.model
  const activeChatModelKey = activeChatProvider?.id && activeChatModel ? `${activeChatProvider.id}\0${activeChatModel}` : ''
  const forceAnalysis = Boolean(activeChatModelKey && forceAnalysisKey === activeChatModelKey)
  const detailRefPlan = summarizeReferencePlan({
    references: detailRefs,
    cache: studyCache,
    model: { providerId: activeChatProvider?.id, model: activeChatModel },
    forceAnalysis,
  })

  const activeSkill = useMemo(
    () => skills.find((s) => s.id === sharedSkillId) ?? null,
    [skills, sharedSkillId],
  )

  const currentMeta = useMemo(
    () => ECOMMERCE_WORKFLOWS.find((w) => w.id === workflow) ?? ECOMMERCE_WORKFLOWS[0],
    [workflow],
  )

  useEffect(() => {
    void api
      .getAppPreferences()
      .then((prefs) => {
        if (prefs.activeSkillId) setSharedSkillId(prefs.activeSkillId)
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    const el = skillDialogRef.current
    if (!el) return
    if (showSkillModal && !el.open) el.showModal()
    if (!showSkillModal && el.open) el.close()
  }, [showSkillModal])

  useEffect(() => {
    const el = presetDialogRef.current
    if (!el) return
    if (showPresetModal && !el.open) el.showModal()
    if (!showPresetModal && el.open) el.close()
  }, [showPresetModal])

  useEffect(() => {
    const el = canvasDialogRef.current
    if (!el) return
    if (canvasTargets && !el.open) el.showModal()
    if (!canvasTargets && el.open) el.close()
  }, [canvasTargets])

  const trackedTasks = useMemo(() => {
    const map = new Map(tasks.map((t) => [t.id, t]))
    return trackedTaskIds.map((id) => map.get(id)).filter((t): t is Task => Boolean(t))
  }, [tasks, trackedTaskIds])

  useEffect(() => {
    for (const task of trackedTasks) {
      for (const p of task.resultPaths) void ensureCanvasPreview(p)
    }
    for (const item of inpaintResults) {
      void ensureCanvasPreview(item.path)
    }
  }, [trackedTasks, inpaintResults, ensureCanvasPreview])

  useEffect(() => {
    if (previewPath) void ensureImageUrl(previewPath)
  }, [previewPath, ensureImageUrl])

  async function selectSharedSkill(id: string) {
    setSharedSkillId(id)
    setShowSkillModal(false)
    await api.saveAppPreferences({ activeSkillId: id }).catch(() => {})
  }

  async function openPresets(mode: 'save' | 'load') {
    setError('')
    try {
      const list = await api.listEcommercePresets(workflow)
      setPresets(list)
    } catch {
      setPresets([])
    }
    if (mode === 'save') {
      setPresetName(`${currentMeta.title}预设 ${new Date().toLocaleDateString('zh-CN')}`)
    }
    setShowPresetModal(mode)
  }

  function snapshotPresetPayload(): string {
    if (workflow === 'main_image') {
      return JSON.stringify({
        mainPlatform,
        mainLang,
        mainPromptCount,
        mainAutoExtract,
        mainName,
        mainRequirement,
        mainSellingPoints,
        aspectRatio,
        resolution,
        quality,
      })
    }
    return JSON.stringify({
      detailCategory,
      detailLang,
      detailCopyMode,
      detailRichness,
      detailFontStyle,
      detailModelMode,
      detailModelPose,
      detailModelCount,
      detailReversalCount,
      detailExtra,
      detailSegmentCount,
      detailName,
      detailSellingPoints,
      aspectRatio,
      resolution,
      quality,
    })
  }

  function applyPreset(preset: EcommercePreset) {
    try {
      const data = JSON.parse(preset.payloadJson) as Record<string, unknown>
      if (typeof data.aspectRatio === 'string') setAspectRatio(data.aspectRatio)
      if (data.resolution === '1K' || data.resolution === '2K' || data.resolution === '4K') {
        setResolution(data.resolution)
      }
      if (
        data.quality === 'auto' ||
        data.quality === 'low' ||
        data.quality === 'medium' ||
        data.quality === 'high'
      ) {
        setQuality(data.quality)
      }
      if (workflow === 'main_image') {
        if (typeof data.mainPlatform === 'string') setMainPlatform(data.mainPlatform)
        if (typeof data.mainLang === 'string') setMainLang(data.mainLang)
        if (typeof data.mainPromptCount === 'number') setMainPromptCount(data.mainPromptCount)
        if (typeof data.mainAutoExtract === 'boolean') setMainAutoExtract(data.mainAutoExtract)
        if (typeof data.mainName === 'string') setMainName(data.mainName)
        if (typeof data.mainRequirement === 'string') setMainRequirement(data.mainRequirement)
        if (typeof data.mainSellingPoints === 'string') setMainSellingPoints(data.mainSellingPoints)
      } else if (workflow === 'detail_page') {
        setDetailCategory(typeof data.detailCategory === 'string' && Object.hasOwn(categories, data.detailCategory) ? data.detailCategory : '自动识别')
        if (typeof data.detailLang === 'string') setDetailLang(data.detailLang)
        if (typeof data.detailCopyMode === 'string') setDetailCopyMode(data.detailCopyMode)
        if (typeof data.detailRichness === 'string') setDetailRichness(data.detailRichness)
        if (typeof data.detailFontStyle === 'string') setDetailFontStyle(data.detailFontStyle)
        if (data.detailModelMode === '无模特' || data.detailModelMode === '允许使用模特') {
          setDetailModelMode(data.detailModelMode)
        }
        if (typeof data.detailModelPose === 'string') setDetailModelPose(data.detailModelPose)
        if (typeof data.detailModelCount === 'number') setDetailModelCount(data.detailModelCount)
        if (typeof data.detailReversalCount === 'number') {
          setDetailReversalCount(data.detailReversalCount)
        }
        if (typeof data.detailExtra === 'string') setDetailExtra(data.detailExtra)
        if (typeof data.detailSegmentCount === 'number') {
          setDetailSegmentCount(Math.max(1, Math.min(20, Math.trunc(data.detailSegmentCount))))
        }
        if (typeof data.detailName === 'string') setDetailName(data.detailName)
        if (typeof data.detailSellingPoints === 'string') {
          setDetailSellingPoints(data.detailSellingPoints)
        }
      }
      setShowPresetModal(null)
      pushToast({ title: '已加载预设', body: preset.name, tone: 'success' })
    } catch {
      setError('预设数据解析失败')
    }
  }

  async function saveCurrentPreset() {
    if (!presetName.trim()) {
      setError('请输入预设名称')
      return
    }
    try {
      const saved = await api.saveEcommercePreset({
        workflow,
        name: presetName.trim(),
        payloadJson: snapshotPresetPayload(),
      })
      setPresets((curr) => [saved, ...curr.filter((item) => item.id !== saved.id)])
      setShowPresetModal(null)
      pushToast({ title: '已保存预设', body: saved.name, tone: 'success' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleMarkdownImport(file: File) {
    try {
      const text = await file.text()
      const firstHeading = text.match(/^#\s+(.+)$/m)?.[1]?.trim()
      if (workflow === 'main_image') {
        if (firstHeading && !mainName.trim()) setMainName(firstHeading)
        setMainSellingPoints((curr) => (curr.trim() ? `${curr.trim()}\n\n${text.trim()}` : text.trim()))
      } else {
        if (firstHeading && !detailName.trim()) setDetailName(firstHeading)
        setDetailSellingPoints((curr) => (curr.trim() ? `${curr.trim()}\n\n${text.trim()}` : text.trim()))
      }
      pushToast({ title: '已导入 Markdown 资料', body: file.name, tone: 'success' })
    } catch (err) {
      setError(`读取 Markdown 失败：${String(err)}`)
    }
  }

  async function runPlanGeneration(mode: 'main_image' | 'detail_page') {
    setError('')
    if (!activeChatProvider || !activeChatModel) {
      setError('请先在「API 设置」中配置可用的对话模型平台')
      return
    }
    const products = mode === 'main_image' ? mainProducts : detailProducts
    const refs = mode === 'main_image' ? mainRefs : detailRefs
    const count = mode === 'main_image' ? mainPromptCount : detailSegmentCount
    if (products.length === 0 && !(mode === 'main_image' ? mainName.trim() || mainSellingPoints.trim() : detailName.trim() || detailSellingPoints.trim())) {
      setError('请至少上传产品图或填写产品名称 / 卖点资料')
      return
    }

    setBusy(true)
    try {
      const skillPrefix = activeSkill ? `【共享 Skill 指令】\n${activeSkill.systemPrompt}\n\n` : ''
      const systemPrompt =
        mode === 'main_image'
          ? `${skillPrefix}你是资深电商视觉策划师。请围绕商品外观和核心卖点，输出 ${count} 组可直接用于商业 AI 生图的主图提示词方案。请严格输出 JSON 数组，每个元素包含 title（屏标题）、focus（核心卖点/构图重点）、prompt（完整可直接生图的精细视觉提示词，语言使用${mainLang}）。`
          : skillPrefix + planningBrief({
              ...detailSettings, products: Math.min(6, detailProducts.length),
              refs: Math.min(detailRefs.length, Math.max(0, 6 - detailProducts.length)),
            })

      const userPrompt =
        mode === 'main_image'
          ? [
              `目标平台场景：${mainPlatform}`,
              `输出语言：${mainLang}`,
              `产品名称：${mainName || '请结合商品参考图识别'}`,
              `产品卖点：${mainSellingPoints || '请根据商品特征提炼核心卖点'}`,
              mainRequirement.trim() && `用户补充要求：${mainRequirement.trim()}`,
              mainAutoExtract ? '允许根据商品图自动补充材质、工艺与适用场景细节。' : '',
            ]
              .filter(Boolean)
              .join('\n')
          : [
              `产品名称：${detailName || '请结合商品图识别'}`,
              `核心卖点与规格：${detailSellingPoints || '只描述图中可见特征与有依据的用途'}`,
              `文案设置：${detailCopyMode}`,
              `画面丰富度：${detailRichness}`,
              `字体风格：${detailFontStyle}`,
              `模特策略：${detailModelMode}${detailModelMode === '允许使用模特' ? `（使用约 ${detailModelCount} 屏${detailModelPose ? `，姿态要求：${detailModelPose}` : ''}）` : ''}`,
              detailExtra.trim() && `补充要求：${detailExtra.trim()}`,
            ]
              .filter(Boolean)
              .join('\n')

      if (mode === 'detail_page' && refs.length) {
        const shouldForce = forceAnalysis
        const workingCache = new Map(studyCache)
        setForceAnalysisKey(null)
        try {
          const result = await planWithReferences({
            forceAnalysis: shouldForce, previewLimit: 6,
            products, references: refs, settings: detailSettings, userPrompt, prefix: skillPrefix,
            model: { providerId: activeChatProvider.id, model: activeChatModel },
            chat: runMultimodalChat, cache: workingCache, progress: setPlanStage,
          })
          setStudies(result.studies)
          setDetailPlan(result.items)
          pushToast({ title: '参考图策划完成', body: `已分析 ${refs.length} 张参考图，生成 ${result.items.length} 屏，可逐屏换绑`, tone: 'success' })
          return
        } finally {
          setStudyCache(workingCache)
        }
      }
      const res = await runMultimodalChat({
        providerId: activeChatProvider.id,
        model: activeChatModel,
        systemPrompt,
        userPrompt,
        imagePaths: [...products, ...refs].slice(0, 6),
      }, { batchPlanning: true })
      if (!res || !res.reply.trim()) {
        setError('模型未返回有效策划方案，请检查平台配置后重试')
        return
      }
      const parsed = mode === 'main_image'
        ? parsePlannedPrompts(res.reply, '主图')
        : parseDetailPlan(res.reply, { ...detailSettings, studies: [] })
      if (mode === 'main_image') setMainPlan(parsed)
      else { setStudies([]); setDetailPlan(parsed) }
      pushToast({
        title: mode === 'main_image' ? '主图提示词已生成' : '详情页分段提示词已生成',
        body: `共规划 ${parsed.length} 组，可逐条微调后提交生图`,
        tone: 'success',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPlanStage('')
      setBusy(false)
    }
  }

  async function enqueueImageTask(prompt: string, refs: string[], count = batchPerItem, extraParams?: Record<string, unknown>) {
    if (!activeImageProvider || !activeImageModel) {
      throw new Error('请先在「API 设置」中配置可用的图片模型平台')
    }
    const size = resolveImageSize(aspectRatio, resolution)
    const created = await api.createTask({
      kind: refs.length > 0 ? 'image2image' : 'text2image',
      providerId: activeImageProvider.id,
      model: activeImageModel,
      prompt,
      params: {
        size,
        n: count,
        quality,
        ...(extraParams ?? {}),
      },
      referencePaths: refs,
    })
    setTrackedTaskIds((curr) => [created.id, ...curr.filter((id) => id !== created.id)])
    return created
  }

  async function runPlannedItem(mode: 'main_image' | 'detail_page', item: PlannedPromptItem) {
    setError('')
    setBusy(true)
    try {
      const refs = mode === 'main_image' ? [...mainProducts, ...mainRefs] : detailPaths(item.detail, detailProducts, detailRefs)
      const task = await enqueueImageTask(item.prompt, refs, 1)
      const updater = (list: PlannedPromptItem[]) =>
        list.map((entry) => (entry.id === item.id ? { ...entry, taskId: task.id } : entry))
      if (mode === 'main_image') setMainPlan(updater)
      else setDetailPlan(updater)
      await refreshTasks()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function runAllPlannedItems(mode: 'main_image' | 'detail_page') {
    const list = mode === 'main_image' ? mainPlan : detailPlan
    if (list.length === 0) return
    setError('')
    setBusy(true)
    try {
      const paths = list.map(item => mode === 'main_image'
        ? [...mainProducts, ...mainRefs] : detailPaths(item.detail, detailProducts, detailRefs))
      const next: PlannedPromptItem[] = []
      for (const [index, item] of list.entries()) {
        if (!item.prompt.trim()) {
          next.push(item)
          continue
        }
        const task = await enqueueImageTask(item.prompt, paths[index], 1)
        next.push({ ...item, taskId: task.id })
      }
      if (mode === 'main_image') setMainPlan(next)
      else setDetailPlan(next)
      await refreshTasks()
      pushToast({ title: '已提交批量生图', body: `共排队 ${list.length} 个任务`, tone: 'success' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const validCustomLines = useMemo(
    () => customLines.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    [customLines],
  )

  const skuAttrLines = useMemo(
    () => skuAttributes.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    [skuAttributes],
  )

  async function submitBatchOrLocalWorkflow() {
    setError('')
    if (!activeImageProvider || !activeImageModel) {
      setError('请先在「API 设置」中配置可用的图片模型平台')
      return
    }
    setBusy(true)
    try {
      if (workflow === 'custom_batch') {
        if (validCustomLines.length === 0) {
          setError('请至少输入一行有效提示词')
          return
        }
        for (const line of validCustomLines) {
          await enqueueImageTask(line, customRefs, batchPerItem)
        }
        await refreshTasks()
        pushToast({ title: '自定分批已排队', body: `已提交 ${validCustomLines.length} 个生图任务`, tone: 'success' })
        return
      }

      if (workflow === 'batch_copy') {
        if (copyRefs.length === 0) {
          setError('请先添加至少 1 张参考图')
          return
        }
        const modeInstruction =
          copyMode === 'resize'
            ? `保持原参考图的核心构图、产品特征与文字清晰度，适配新的目标比例 ${aspectRatio}。`
            : copyPrompt.trim() || '复刻参考图版式与光影，自然替换商品主体。'
        for (const refPath of copyRefs) {
          await enqueueImageTask(modeInstruction, [refPath, ...copyProducts], batchPerItem)
        }
        await refreshTasks()
        pushToast({ title: '批量复制任务已提交', body: `共提交 ${copyRefs.length} 个任务`, tone: 'success' })
        return
      }

      if (workflow === 'batch_sku') {
        if (skuProducts.length === 0) {
          setError('请先添加至少 1 张 SKU 产品图')
          return
        }
        for (let idx = 0; idx < skuProducts.length; idx += 1) {
          const prod = skuProducts[idx]
          const attr = skuAttrLines[idx] ?? `SKU 规格 ${idx + 1}`
          const prompt = `${skuRule.trim() || '保持模板版式并替换产品主体。'}\n当前 SKU 属性：${attr}`
          const refs = skuTemplate.length > 0 ? [skuTemplate[0], prod] : [prod]
          await enqueueImageTask(prompt, refs, batchPerItem)
        }
        await refreshTasks()
        pushToast({ title: '批量 SKU 任务已提交', body: `共提交 ${skuProducts.length} 个 SKU 任务`, tone: 'success' })
        return
      }

      if (workflow === 'local_crop') {
        if (cropScene.length === 0) {
          setError('请先选择 1 张场景图')
          return
        }
        const prompt = `${cropPrompt.trim() || '在框选区域自然融合产品。'}\n目标区域坐标：左 ${Math.round(cropRegion.x * 100)}%、上 ${Math.round(cropRegion.y * 100)}%、宽 ${Math.round(cropRegion.width * 100)}%、高 ${Math.round(cropRegion.height * 100)}%。`
        await enqueueImageTask(prompt, [cropScene[0], ...cropProducts], batchPerItem, {
          canvasSmartEdit: { regions: [cropRegion] },
        })
        await refreshTasks()
        pushToast({ title: '局部裁切任务已排队', body: '完成后将显示在右侧生成结果区', tone: 'success' })
        return
      }

      if (workflow === 'local_inpaint') {
        if (inpaintTarget.length === 0) {
          setError('请先选择 1 张待编辑图片')
          return
        }
        if (inpaintStrokes.length === 0) {
          setError('请先在预览图上涂抹需要重绘的区域')
          return
        }
        const outputPath = await api.eraseCanvasRegion({
          source: inpaintTarget[0],
          strokes: inpaintStrokes,
          providerId: activeImageProvider.id,
          model: activeImageModel,
          prompt: inpaintPrompt.trim(),
        })
        setInpaintResults((curr) => [
          {
            id: `${Date.now()}`,
            path: outputPath,
            prompt: inpaintPrompt.trim() || '局部重绘',
            model: activeImageModel,
            createdAt: Math.floor(Date.now() / 1000),
          },
          ...curr,
        ])
        pushToast({ title: '局部重绘已完成', body: '结果已生成并保留未涂抹区域像素', tone: 'success' })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function requestSendToCanvas(report: string, images: string[]) {
    setError('')
    try {
      const workspace = await api.getCanvasWorkspace()
      const activeFolderIds = new Set(
        workspace.folders.filter((f) => f.deletedAt === null).map((f) => f.id),
      )
      const list = workspace.canvases.filter(
        (c) => c.deletedAt === null && activeFolderIds.has(c.folderId),
      )
      setPendingCanvasPayload({ report, images })
      setCanvasTargets(list)
      setTargetCanvasId(list[0]?.id ?? '')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function confirmSendToCanvas() {
    if (!pendingCanvasPayload) return
    setBusy(true)
    try {
      let canvasId = targetCanvasId
      if (!canvasId) {
        const created = await api.createCanvas({ title: `${currentMeta.title}方案` })
        canvasId = created.id
      }
      const updated = await api.sendCommerceToCanvas(
        canvasId,
        pendingCanvasPayload.report,
        pendingCanvasPayload.images,
      )
      setCanvasTargets(null)
      setPendingCanvasPayload(null)
      useWorkbench.setState({ requestedCanvas: updated, tab: 'canvas' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const isPlanWorkflow = workflow === 'main_image' || workflow === 'detail_page'
  const activePlan = workflow === 'main_image' ? mainPlan : detailPlan

  const submitButtonLabel = useMemo(() => {
    switch (workflow) {
      case 'main_image':
        return busy ? '正在策划主图提示词…' : '生成主图提示词'
      case 'detail_page':
        return busy ? planStage || '正在策划分段提示词…' : '生成分段提示词'
      case 'custom_batch':
        return busy ? '提交中…' : `开始 ${validCustomLines.length} 个任务`
      case 'batch_copy':
        return busy ? '提交中…' : `开始 ${copyRefs.length} 个任务`
      case 'batch_sku':
        return busy ? '提交中…' : `开始 ${skuProducts.length} 个任务`
      case 'local_crop':
        return busy ? '提交中…' : '裁切并生成'
      case 'local_inpaint':
        return busy ? '局部重绘中…' : '开始局部重绘'
    }
  }, [workflow, busy, planStage, validCustomLines.length, copyRefs.length, skuProducts.length])

  function renderGenerationParams(stepNumber: string, extraCountLabel?: string) {
    return (
      <details className="ec-step" open>
        <summary>
          <span className="ec-step-title">
            <span className="ec-step-num">{stepNumber}</span>
            <span className="ec-step-text">
              <strong>生成参数</strong>
              <small>模型均来自已配置的 API 平台列表</small>
            </span>
          </span>
          <span className="ec-step-meta">
            {aspectRatio} · {resolution}
          </span>
        </summary>
        <div className="ec-step-body">
          <div className="ec-param-grid">
            <label className="field">
              <span>API 平台</span>
              <select
                value={activeImageProvider?.id ?? ''}
                onChange={(e) => {
                  setImageProviderId(e.target.value)
                  setImageModel('')
                }}
              >
                {imageProviders.length === 0 && <option value="">请配置生图平台</option>}
                <ProviderSelectOptions providers={imageProviders} />
              </select>
            </label>
            <label className="field">
              <span>图片模型</span>
              <select value={activeImageModel} onChange={(e) => setImageModel(e.target.value)}>
                {imageModels.length === 0 && <option value="">暂无可用模型</option>}
                {imageModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>画面比例</span>
              <select value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value)}>
                {ASPECT_RATIOS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>清晰度</span>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value as ImageResolution)}
              >
                {RESOLUTIONS.map((res) => (
                  <option key={res} value={res}>
                    {res}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>生成质量</span>
              <select
                value={quality}
                onChange={(e) => setQuality(e.target.value as typeof quality)}
              >
                {QUALITIES.map((q) => (
                  <option key={q.value} value={q.value}>
                    {q.label}
                  </option>
                ))}
              </select>
            </label>
            {extraCountLabel && (
              <label className="field">
                <span>{extraCountLabel}</span>
                <input
                  type="number"
                  min={1}
                  max={workflow === 'detail_page' ? 20 : workflow === 'main_image' ? 10 : 4}
                  value={
                    workflow === 'main_image'
                      ? mainPromptCount
                      : workflow === 'detail_page'
                        ? detailSegmentCount
                        : batchPerItem
                  }
                  onChange={(e) => {
                    const num = Math.max(1, Number(e.target.value) || 1)
                    if (workflow === 'main_image') setMainPromptCount(Math.min(10, num))
                    else if (workflow === 'detail_page') setDetailSegmentCount(Math.min(20, Math.floor(num)))
                    else setBatchPerItem(Math.min(4, num))
                  }}
                />
              </label>
            )}
          </div>
          {isPlanWorkflow && (
            <div className="ec-param-grid">
              <label className="field">
                <span>分析策划 API</span>
                <select
                  value={activeChatProvider?.id ?? ''}
                  onChange={(e) => {
                    setChatProviderId(e.target.value)
                    setChatModel('')
                  }}
                >
                  {chatProviders.length === 0 && <option value="">请配置对话平台</option>}
                  <ProviderSelectOptions providers={chatProviders} />
                </select>
              </label>
              <label className="field">
                <span>策划对话模型</span>
                <select value={activeChatModel} onChange={(e) => setChatModel(e.target.value)}>
                  {chatModels.length === 0 && <option value="">暂无对话模型</option>}
                  {chatModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
      </details>
    )
  }

  return (
    <div className="ec-workbench">
      <header className="ec-topbar">
        <div className="ec-topbar-title">
          <h1>电商工作台</h1>
          <p className="muted">
            先规划分段提示词，再进行套图、SKU 与局部编辑；模型均来自已配置的 API。
          </p>
        </div>
        <div className="ec-topbar-badges">
          <button
            type="button"
            className="ec-pill-btn"
            onClick={() => setShowSkillModal(true)}
          >
            <IconSparkle size={14} />
            <span>共享 Skill</span>
            <span className="ec-skill-tag">{activeSkill ? activeSkill.name : '通用助手'}</span>
          </button>
          <button
            type="button"
            className="ec-pill-btn"
            onClick={() => setTab('settings')}
            title="前往 API 设置管理平台与模型"
          >
            <span className={`ec-status-dot ${imageModels.length > 0 ? '' : 'warn'}`} />
            <span>
              {activeImageProvider
                ? `${activeImageProvider.name} · ${imageModels.length} 个图片模型`
                : '未配置图片模型 · 点击设置'}
            </span>
          </button>
        </div>
      </header>

      <div className="ec-body">
        <nav className="ec-nav-col" aria-label="电商工作流">
          {(['主流程', '批量生产', '局部处理'] as const).map((group) => (
            <div key={group}>
              <div className="ec-nav-group-label">{group}</div>
              {ECOMMERCE_WORKFLOWS.filter((w) => w.group === group).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`ec-nav-btn ${workflow === item.id ? 'active' : ''}`}
                  aria-current={workflow === item.id ? 'page' : undefined}
                  onClick={() => {
                    setWorkflow(item.id)
                    setError('')
                  }}
                >
                  {workflowIcon(item.id)}
                  <span>{item.title}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <section className="ec-form-col" aria-label={`${currentMeta.title}参数设置`}>
          <div className="ec-wf-banner">
            <span className="ec-wf-icon">{workflowIcon(currentMeta.id)}</span>
            <div>
              <h2>{currentMeta.title}</h2>
              <p className="muted">{currentMeta.subtitle}</p>
            </div>
          </div>

          <input
            ref={markdownInputRef}
            type="file"
            hidden
            accept=".md,.markdown,.txt"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void handleMarkdownImport(file)
            }}
          />

          <div className="ec-form-scroll">
            {workflow === 'main_image' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>素材与参考</strong>
                        <small>产品图锁定外观，参考图控制视觉方向</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      产品图 {mainProducts.length} · 参考图 {mainRefs.length}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <div className="ec-skill-bar">
                      <span>共享 Skill：{activeSkill?.name ?? '通用助手'}</span>
                      <div className="row">
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setShowSkillModal(true)}
                        >
                          选择 Skill
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => markdownInputRef.current?.click()}
                        >
                          导入 Markdown
                        </button>
                      </div>
                    </div>
                    <EcommerceImageSlot
                      label="产品图"
                      hint="用于锁定产品外观与结构"
                      paths={mainProducts}
                      onChange={setMainProducts}
                      onPickLibrary={() =>
                        setPickerState({ current: mainProducts, onApply: setMainProducts })
                      }
                    />
                    <EcommerceImageSlot
                      label="参考图"
                      hint="用于参考风格、配色与版式"
                      paths={mainRefs}
                      onChange={setMainRefs}
                      onPickLibrary={() =>
                        setPickerState({ current: mainRefs, onApply: setMainRefs })
                      }
                    />
                    <div className="ec-preset-row">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => void openPresets('save')}
                      >
                        <IconImageTool tool="save" size={14} /> 保存预设
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => void openPresets('load')}
                      >
                        <IconFolder size={14} /> 加载预设
                      </button>
                    </div>
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>主图策略</strong>
                        <small>确定平台、语言和策划方向</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {mainPlatform} · {mainLang}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <div className="ec-param-grid">
                      <label className="field">
                        <span>工作流场景</span>
                        <select
                          value={mainPlatform}
                          onChange={(e) => setMainPlatform(e.target.value)}
                        >
                          {PLATFORM_SCENES.map((scene) => (
                            <option key={scene} value={scene}>
                              {scene}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>输出语言</span>
                        <input
                          value={mainLang}
                          onChange={(e) => setMainLang(e.target.value)}
                          placeholder="中文"
                        />
                      </label>
                    </div>
                  </div>
                </details>

                {renderGenerationParams('03', '提示词数量')}

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">04</span>
                      <span className="ec-step-text">
                        <strong>内容输入</strong>
                        <small>填写商品名称、核心卖点与要求</small>
                      </span>
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <label className="row" style={{ cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={mainAutoExtract}
                        onChange={(e) => setMainAutoExtract(e.target.checked)}
                      />
                      <span>结合商品图自动提取材质、结构与视觉卖点</span>
                    </label>
                    <label className="field">
                      <span>产品名称</span>
                      <input
                        value={mainName}
                        onChange={(e) => setMainName(e.target.value)}
                        placeholder="例如：高透水晶摆台相框"
                      />
                    </label>
                    <label className="field">
                      <span>用户要求</span>
                      <textarea
                        rows={2}
                        value={mainRequirement}
                        onChange={(e) => setMainRequirement(e.target.value)}
                        placeholder="例如：突出礼盒送礼氛围，第 1 张做高点击率首图"
                      />
                    </label>
                    <label className="field">
                      <span>产品卖点</span>
                      <textarea
                        rows={3}
                        value={mainSellingPoints}
                        onChange={(e) => setMainSellingPoints(e.target.value)}
                        placeholder="每行一条核心卖点、参数或适用人群"
                      />
                    </label>
                  </div>
                </details>
              </>
            )}

            {workflow === 'detail_page' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>素材与参考</strong>
                        <small>先加入产品图，再用参考图定调视觉风格</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      产品图 {detailProducts.length} · 参考图 {detailRefs.length}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <div className="ec-skill-bar">
                      <span>共享 Skill：{activeSkill?.name ?? '通用助手'}</span>
                      <div className="row">
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => setShowSkillModal(true)}
                        >
                          选择 Skill
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => markdownInputRef.current?.click()}
                        >
                          导入 Markdown
                        </button>
                      </div>
                    </div>
                    <EcommerceImageSlot
                      label="产品图"
                      hint="产品主体与原有模特来源"
                      paths={detailProducts}
                      onChange={setDetailProducts}
                      onPickLibrary={() =>
                        setPickerState({ current: detailProducts, onApply: setDetailProducts })
                      }
                    />
                    <EcommerceImageSlot
                      label="参考图"
                      hint={detailRefPlan.totalRefs ? detailRefPlan.headline : '设计风格、配色与版式参考'}
                      paths={detailRefs}
                      onChange={setDetailRefs}
                      onPickLibrary={() =>
                        setPickerState({ current: detailRefs, onApply: setDetailRefs })
                      }
                    />
                    {detailRefPlan.totalRefs > 0 && (
                      <div
                        className={`ec-ref-plan${detailRefPlan.hasCache ? ' is-cached' : ''}${detailRefPlan.effectiveForce ? ' is-force' : ''}`}
                        title={detailRefPlan.detail}
                      >
                        {detailRefPlan.hasCache ? (
                          <div className="ec-ref-plan-row">
                            <label htmlFor={reanalyzeRefsId} className="ec-ref-toggle">
                              <input
                                id={reanalyzeRefsId}
                                type="checkbox"
                                disabled={busy}
                                checked={detailRefPlan.effectiveForce}
                                onChange={e => setForceAnalysisKey(e.target.checked ? activeChatModelKey : null)}
                              />
                              <span>重新分析全部参考图</span>
                            </label>
                            {detailRefPlan.reanalyzeNote && <small className="ec-ref-meta">{detailRefPlan.reanalyzeNote}</small>}
                          </div>
                        ) : (
                          <small className="ec-ref-note">{detailRefPlan.detail}</small>
                        )}
                      </div>
                    )}
                    <div className="ec-preset-row">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => void openPresets('save')}
                      >
                        <IconImageTool tool="save" size={14} /> 保存预设
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => void openPresets('load')}
                      >
                        <IconFolder size={14} /> 加载预设
                      </button>
                    </div>
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>设计方向</strong>
                        <small>控制文案、丰富度、字体和模特使用方式</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {detailLang} · {detailCopyMode}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <div className="ec-param-grid">
                      <label className="field">
                        <span>输出语言</span>
                        <input
                          value={detailLang}
                          onChange={(e) => setDetailLang(e.target.value)}
                        />
                      </label>
                      <label className="field">
                        <span>文案设置</span>
                        <select
                          value={detailCopyMode}
                          onChange={(e) => setDetailCopyMode(e.target.value)}
                        >
                          <option value="需要文案">需要文案</option>
                          <option value="预留文案区域">预留文案区域</option>
                          <option value="无文案纯海报">无文案纯海报</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>画面丰富度</span>
                        <select
                          value={detailRichness}
                          onChange={(e) => setDetailRichness(e.target.value)}
                        >
                          <option value="精简">精简</option>
                          <option value="中等">中等</option>
                          <option value="丰富">丰富</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>字体风格</span>
                        <select
                          value={detailFontStyle}
                          onChange={(e) => setDetailFontStyle(e.target.value)}
                        >
                          {DETAIL_FONT_STYLES.map((style) => (
                            <option key={style} value={style}>
                              {style}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="field">
                        <span>模特设置</span>
                        <select
                          value={detailModelMode}
                          onChange={(e) =>
                            setDetailModelMode(e.target.value as '无模特' | '允许使用模特')
                          }
                        >
                          <option value="无模特">无模特</option>
                          <option value="允许使用模特">允许使用模特</option>
                        </select>
                      </label>
                      <label className="field">
                        <span>{detailRefs.length ? '明暗跟随参考图' : '深色转折屏'}</span>
                        <select disabled={!!detailRefs.length} value={detailRefs.length ? -1 : detailReversalCount} onChange={e => setDetailReversalCount(Number(e.target.value))}>
                          <option value={-1}>自动安排</option>
                          {[0, 1, 2, 3, 4].map(n => <option key={n} value={n}>{n} 屏</option>)}
                        </select>
                      </label>
                      <label className="field">
                        <span>商品品类</span>
                        <select value={detailCategory} onChange={e => setDetailCategory(e.target.value)}>
                          {['自动识别', ...Object.keys(categories)].map(name => <option key={name}>{name}</option>)}
                        </select>
                      </label>
                    </div>
                    {detailModelMode === '允许使用模特' && (
                      <div className="ec-param-grid">
                        <label className="field">
                          <span>模特使用屏数 (1-6)</span>
                          <input
                            type="number"
                            min={1}
                            max={6}
                            value={detailModelCount}
                            onChange={(e) =>
                              setDetailModelCount(
                                Math.max(1, Math.min(6, Number(e.target.value) || 1)),
                              )
                            }
                          />
                        </label>
                        <label className="field">
                          <span>模特姿态要求</span>
                          <input
                            value={detailModelPose}
                            onChange={(e) => setDetailModelPose(e.target.value)}
                            placeholder="自然手持展示"
                          />
                        </label>
                      </div>
                    )}
                    <label className="field">
                      <span>补充要求</span>
                      <textarea
                        rows={2}
                        value={detailExtra}
                        onChange={(e) => setDetailExtra(e.target.value)}
                        placeholder="色系偏好、构图留白、重点放大部件等"
                      />
                    </label>
                  </div>
                </details>

                {renderGenerationParams('03', '分段数量')}

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">04</span>
                      <span className="ec-step-text">
                        <strong>商品资料</strong>
                        <small>用于拆分详情页卖点逻辑</small>
                      </span>
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <label className="field">
                      <span>产品名称</span>
                      <input
                        value={detailName}
                        onChange={(e) => setDetailName(e.target.value)}
                        placeholder="商品名称与核心型号"
                      />
                    </label>
                    <label className="field">
                      <span>核心卖点与规格</span>
                      <textarea
                        rows={3}
                        value={detailSellingPoints}
                        onChange={(e) => setDetailSellingPoints(e.target.value)}
                        placeholder="尺寸、材质、使用场景、痛点解决方案、包装配件"
                      />
                    </label>
                  </div>
                </details>
              </>
            )}

            {workflow === 'custom_batch' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>统一参考图</strong>
                        <small>所有提示词共同使用，可选</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">{customRefs.length} 张</span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="统一参考图"
                      hint="最多 4 张，供全部批量任务共用"
                      paths={customRefs}
                      max={4}
                      onChange={setCustomRefs}
                      onPickLibrary={() =>
                        setPickerState({ max: 4, current: customRefs, onApply: setCustomRefs })
                      }
                    />
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>提示词列表</strong>
                        <small>每行建立一个独立生图任务</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">{validCustomLines.length} 条</span>
                  </summary>
                  <div className="ec-step-body">
                    <label className="field">
                      <span>每行一个提示词</span>
                      <textarea
                        rows={6}
                        value={customLines}
                        onChange={(e) => setCustomLines(e.target.value)}
                      />
                    </label>
                    <small className="muted">空行会自动忽略；建议先用 1–2 行测试模型兼容性。</small>
                  </div>
                </details>

                {renderGenerationParams('03', '每条生成数量')}
              </>
            )}

            {workflow === 'batch_copy' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>素材输入</strong>
                        <small>参考图建立任务，产品图作为统一替换源</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {copyRefs.length} 参考 · {copyProducts.length} 产品
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="参考图"
                      hint="每张参考图对应一个独立任务"
                      paths={copyRefs}
                      max={20}
                      onChange={setCopyRefs}
                      onPickLibrary={() =>
                        setPickerState({ max: 20, current: copyRefs, onApply: setCopyRefs })
                      }
                    />
                    <EcommerceImageSlot
                      label="产品图"
                      hint="所有任务共同使用，可选"
                      paths={copyProducts}
                      max={4}
                      onChange={setCopyProducts}
                      onPickLibrary={() =>
                        setPickerState({ max: 4, current: copyProducts, onApply: setCopyProducts })
                      }
                    />
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>处理方式</strong>
                        <small>选择批量复制或统一改尺寸</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {copyMode === 'copy' ? '批量复制' : '批量改尺寸'}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <div className="segmented">
                      <button
                        type="button"
                        className={copyMode === 'copy' ? 'active' : ''}
                        onClick={() => setCopyMode('copy')}
                      >
                        批量复制
                      </button>
                      <button
                        type="button"
                        className={copyMode === 'resize' ? 'active' : ''}
                        onClick={() => setCopyMode('resize')}
                      >
                        批量改尺寸
                      </button>
                    </div>
                    <label className="field">
                      <span>{copyMode === 'copy' ? '复制要求' : '改尺寸说明'}</span>
                      <textarea
                        rows={4}
                        value={copyPrompt}
                        onChange={(e) => setCopyPrompt(e.target.value)}
                      />
                    </label>
                  </div>
                </details>

                {renderGenerationParams('03', '每张生成数量')}
              </>
            )}

            {workflow === 'batch_sku' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>SKU 素材</strong>
                        <small>每张产品图按序生成一个 SKU 图</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {skuProducts.length} 产品 · {skuTemplate.length} 模板
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="产品图"
                      hint="按顺序与下方 SKU 属性行一一对应"
                      paths={skuProducts}
                      max={20}
                      onChange={setSkuProducts}
                      onPickLibrary={() =>
                        setPickerState({ max: 20, current: skuProducts, onApply: setSkuProducts })
                      }
                    />
                    <EcommerceImageSlot
                      label="SKU 模板"
                      hint="统一背景、构图与规格角标模板"
                      paths={skuTemplate}
                      max={1}
                      onChange={setSkuTemplate}
                      onPickLibrary={() =>
                        setPickerState({ max: 1, current: skuTemplate, onApply: setSkuTemplate })
                      }
                    />
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>替换规则</strong>
                        <small>设置 SKU 替换要求与逐行规格属性</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">{skuAttrLines.length} 行属性</span>
                  </summary>
                  <div className="ec-step-body">
                    <label className="field">
                      <span>SKU 替换规则</span>
                      <textarea
                        rows={3}
                        value={skuRule}
                        onChange={(e) => setSkuRule(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>SKU 属性（每行对应一张产品图）</span>
                      <textarea
                        rows={4}
                        value={skuAttributes}
                        onChange={(e) => setSkuAttributes(e.target.value)}
                        placeholder={'例如：\n象牙白 · 6寸摆台\n胡桃木 · 7寸摆台\n浅原木 · 8寸摆台'}
                      />
                    </label>
                  </div>
                </details>

                {renderGenerationParams('03', '每个 SKU 生成数量')}
              </>
            )}

            {workflow === 'local_crop' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>素材输入</strong>
                        <small>先选择场景图，再加入需要融入的产品</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {cropScene.length} 场景 · {cropProducts.length} 产品
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="场景图"
                      hint="选择需要局部替换或重构图的原图"
                      paths={cropScene}
                      max={1}
                      onChange={setCropScene}
                      onPickLibrary={() =>
                        setPickerState({ max: 1, current: cropScene, onApply: setCropScene })
                      }
                    />
                    <EcommerceImageSlot
                      label="产品图"
                      hint="用于替换或融入场景的产品素材，可选"
                      paths={cropProducts}
                      max={4}
                      onChange={setCropProducts}
                      onPickLibrary={() =>
                        setPickerState({ max: 4, current: cropProducts, onApply: setCropProducts })
                      }
                    />
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>裁切区域</strong>
                        <small>在图中拖动框选目标区域</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {cropScene.length ? `${Math.round(cropRegion.width * 100)}% × ${Math.round(cropRegion.height * 100)}%` : '待选择场景'}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <CropRegionEditor
                      imagePath={cropScene[0]}
                      region={cropRegion}
                      onChange={setCropRegion}
                    />
                    <label className="field">
                      <span>局部构图要求</span>
                      <textarea
                        rows={3}
                        value={cropPrompt}
                        onChange={(e) => setCropPrompt(e.target.value)}
                      />
                    </label>
                  </div>
                </details>

                {renderGenerationParams('03', '生成数量')}
              </>
            )}

            {workflow === 'local_inpaint' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>待编辑图片</strong>
                        <small>上传需要局部重绘的原图</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">{inpaintTarget.length}/1 张</span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="待编辑图片"
                      hint="涂抹需要重绘的区域"
                      paths={inpaintTarget}
                      max={1}
                      onChange={(next) => {
                        setInpaintTarget(next)
                        setInpaintStrokes([])
                      }}
                      onPickLibrary={() =>
                        setPickerState({
                          max: 1,
                          current: inpaintTarget,
                          onApply: (next) => {
                            setInpaintTarget(next)
                            setInpaintStrokes([])
                          },
                        })
                      }
                    />
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>局部编辑</strong>
                        <small>涂抹遮罩并填写重绘要求</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {inpaintStrokes.length > 0 ? `已绘 ${inpaintStrokes.length} 笔` : '未绘制遮罩'}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <MaskPaintEditor
                      imagePath={inpaintTarget[0]}
                      strokes={inpaintStrokes}
                      onChange={setInpaintStrokes}
                    />
                    <label className="field">
                      <span>重绘要求</span>
                      <textarea
                        rows={3}
                        value={inpaintPrompt}
                        onChange={(e) => setInpaintPrompt(e.target.value)}
                      />
                    </label>
                  </div>
                </details>

                {renderGenerationParams('03')}
              </>
            )}
          </div>

          <div className="ec-form-footer">
            {error && (
              <p className="error-line" role="alert" style={{ margin: 0 }}>
                {error}
              </p>
            )}
            <button
              type="button"
              className="btn dark-run ec-submit-btn"
              disabled={busy}
              onClick={() => {
                if (workflow === 'main_image' || workflow === 'detail_page') {
                  void runPlanGeneration(workflow)
                } else {
                  void submitBatchOrLocalWorkflow()
                }
              }}
            >
              <IconSparkle size={15} />
              <span>{submitButtonLabel}</span>
            </button>
          </div>
        </section>

        <section className="ec-results-col" aria-label="策划与生成结果">
          <header className="ec-results-head">
            <div>
              <h2>
                {workflow === 'main_image'
                  ? '主图提示词'
                  : workflow === 'detail_page'
                    ? '详情页分段提示词'
                    : '生成结果'}
              </h2>
            </div>

            <div className="row">
              <span className="ec-count-pill">
                {isPlanWorkflow
                  ? `${activePlan.length} ${workflow === 'main_image' ? '组' : '段'}`
                  : `${trackedTasks.length + inpaintResults.length} 项`}
              </span>

              {isPlanWorkflow ? (
                <>
                  <button
                    type="button"
                    className="btn small"
                    disabled={busy}
                    onClick={() => {
                      const nextItem: PlannedPromptItem = {
                        id: `${Date.now()}`,
                        title:
                          workflow === 'main_image'
                            ? `主图 ${activePlan.length + 1}`
                            : `第 ${activePlan.length + 1} 屏`,
                        focus: '',
                        prompt: '',
                      }
                      if (workflow === 'main_image') setMainPlan((c) => [...c, nextItem])
                      else {
                        const template = detailRows.find(row => row.detail)?.detail
                        if (template) nextItem.detail = {
                          category: template.category, art: template.art, layout: '情境',
                          ...(template.reference !== undefined ? { reference: null, studio: template.studio } : {}),
                          subject: '', subtitle: '', tags: '', specs: '', visible: true,
                        }
                        setDetailPlan(c => [...c, nextItem])
                      }
                    }}
                  >
                    <IconPlus size={14} /> 新增
                  </button>
                  <button
                    type="button"
                    className="btn small primary"
                    disabled={busy || activePlan.length === 0}
                    onClick={() => void runAllPlannedItems(workflow)}
                  >
                    全部生图
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={activePlan.length === 0}
                    onClick={() => {
                      const report = activePlan
                        .map(
                          (item, i) =>
                            `### ${i + 1}. ${item.title}\n${item.focus ? `卖点：${item.focus}\n` : ''}${item.prompt}`,
                        )
                        .join('\n\n')
                      const imgs = activePlan
                        .flatMap((item) => tasks.find((t) => t.id === item.taskId)?.resultPaths ?? [])
                      void requestSendToCanvas(report, imgs)
                    }}
                  >
                    发送到画布
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={busy || activePlan.length === 0}
                    onClick={() => {
                      if (workflow === 'main_image') setMainPlan([])
                      else setDetailPlan([])
                    }}
                  >
                    <IconTrash size={14} /> 清空
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn small"
                  disabled={trackedTasks.length === 0 && inpaintResults.length === 0}
                  onClick={() => {
                    setTrackedTaskIds([])
                    setInpaintResults([])
                  }}
                >
                  <IconTrash size={14} /> 清空
                </button>
              )}
            </div>
          </header>

          <div className="ec-results-body">
            {isPlanWorkflow ? (
              activePlan.length === 0 ? (
                <div className="ec-empty-panel">
                  <IconTasks size={28} />
                  <strong>
                    {workflow === 'main_image' ? '还没有主图提示词' : '还没有详情页分段提示词'}
                  </strong>
                  <span>先智能分析产品，再生成可编辑的提示词；确认后再进行生图。</span>
                </div>
              ) : (
                <div className="ec-plan-list">
                  {activePlan.map((item, idx) => {
                    const linkedTask = item.taskId
                      ? tasks.find((t) => t.id === item.taskId)
                      : undefined
                    return (
                      <article key={item.id} className="ec-plan-card">
                        <div className="ec-plan-head">
                          <span className="ec-step-num">{String(idx + 1).padStart(2, '0')}</span>
                          <input
                            value={item.title}
                            aria-label="分屏标题"
                            disabled={busy || item.detail?.manual}
                            onChange={(e) => {
                              const val = e.target.value
                              const update = (list: PlannedPromptItem[]) =>
                                list.map((x) => (x.id === item.id ? { ...x, title: val } : x))
                              if (workflow === 'main_image') setMainPlan(update)
                              else setDetailPlan(update)
                            }}
                          />
                          <button
                            type="button"
                            className="btn small primary"
                            disabled={busy || !item.prompt.trim()}
                            onClick={() => void runPlannedItem(workflow, item)}
                          >
                            立即生图
                          </button>
                          <button
                            type="button"
                            className="btn small"
                            disabled={busy}
                            aria-label="删除此条"
                            onClick={() => {
                              const remove = (list: PlannedPromptItem[]) =>
                                list.filter((x) => x.id !== item.id)
                              if (workflow === 'main_image') setMainPlan(remove)
                              else setDetailPlan(remove)
                            }}
                          >
                            <IconTrash size={14} />
                          </button>
                        </div>

                        {item.detail && (
                          <DetailEditor studies={studies} paths={detailRefs} item={item} screen={item.detail} busy={busy}
                            change={patch => editScreen(item.id, patch)}
                            changeFocus={focus => setDetailPlan(rows => rows.map(row =>
                              row.id === item.id ? { ...row, focus } : row))}
                          />
                        )}
                        {!item.detail && item.focus && <div className="muted">策划重点：{item.focus}</div>}

                        <textarea
                          rows={4}
                          value={item.prompt}
                          disabled={busy}
                          aria-label="完整生图提示词"
                          placeholder="输入或编辑生图提示词…"
                          onChange={(e) => {
                            const val = e.target.value
                            const update = (list: PlannedPromptItem[]) =>
                              list.map((x) => (x.id === item.id ? { ...x, prompt: val, detail: x.detail && { ...x.detail, manual: true } } : x))
                            if (workflow === 'main_image') setMainPlan(update)
                            else setDetailPlan(update)
                          }}
                        />

                        {linkedTask && (
                          <div className="row between">
                            <span className={`badge status-${linkedTask.status}`}>
                              {STATUS_LABELS[linkedTask.status]}
                            </span>
                            {linkedTask.error && <span className="error-line">{linkedTask.error}</span>}
                            {linkedTask.resultPaths.length > 0 && (
                              <div className="thumb-row">
                                {linkedTask.resultPaths.map((p) => {
                                  const thumb = canvasPreviewCache[p]?.url ?? imageCache[p]
                                  return (
                                    <button
                                      key={p}
                                      type="button"
                                      className="history-thumbnail"
                                      onClick={() => setPreviewPath(p)}
                                    >
                                      {thumb ? (
                                        <img src={thumb} alt={item.title} className="thumb" />
                                      ) : (
                                        <IconImage size={20} />
                                      )}
                                    </button>
                                  )
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </article>
                    )
                  })}
                </div>
              )
            ) : trackedTasks.length === 0 && inpaintResults.length === 0 ? (
              <div className="ec-empty-panel">
                <IconBag size={28} />
                <strong>还没有任务</strong>
                <span>上传素材并设置参数后开始生成，实时进度与结果将显示在这里。</span>
              </div>
            ) : (
              <div className="ec-queue-grid">
                {inpaintResults.map((res) => {
                  const thumb = canvasPreviewCache[res.path]?.url ?? imageCache[res.path]
                  return (
                    <article key={res.id} className="ec-task-card">
                      <div className="row between">
                        <span className="badge status-succeeded">重绘完成</span>
                        <span className="muted">{res.model}</span>
                      </div>
                      <button
                        type="button"
                        className="ec-task-thumb"
                        onClick={() => setPreviewPath(res.path)}
                      >
                        {thumb ? <img src={thumb} alt="重绘结果" /> : <IconImage size={26} />}
                      </button>
                      <p className="prompt-line">{res.prompt}</p>
                      <div className="row">
                        <button
                          type="button"
                          className="btn small primary"
                          onClick={() => void requestSendToCanvas(res.prompt, [res.path])}
                        >
                          送到画布
                        </button>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => void api.saveCanvasFiles([res.path])}
                        >
                          <IconDownload size={13} /> 下载
                        </button>
                      </div>
                    </article>
                  )
                })}

                {trackedTasks.map((task) => {
                  const first = task.resultPaths[0]
                  const thumb = first ? (canvasPreviewCache[first]?.url ?? imageCache[first]) : ''
                  return (
                    <article key={task.id} className="ec-task-card">
                      <div className="row between">
                        <span className={`badge status-${task.status}`}>
                          {STATUS_LABELS[task.status]}
                        </span>
                        <span className="muted">{task.model}</span>
                      </div>
                      {first ? (
                        <button
                          type="button"
                          className="ec-task-thumb"
                          onClick={() => setPreviewPath(first)}
                        >
                          {thumb ? <img src={thumb} alt="生成结果" /> : <IconImage size={26} />}
                        </button>
                      ) : (
                        <div className="ec-task-thumb">
                          <IconImage size={26} />
                        </div>
                      )}
                      <p className="prompt-line">{task.prompt}</p>
                      {task.error && <p className="error-line">{task.error}</p>}
                      <div className="row">
                        {(task.status === 'queued' || task.status === 'running') && (
                          <button
                            type="button"
                            className="btn small"
                            onClick={() => void cancelTask(task.id)}
                          >
                            取消
                          </button>
                        )}
                        {(task.status === 'failed' || task.status === 'cancelled') && (
                          <button
                            type="button"
                            className="btn small primary"
                            onClick={() => void retryTask(task.id)}
                          >
                            重试
                          </button>
                        )}
                        {task.resultPaths.length > 0 && (
                          <>
                            <button
                              type="button"
                              className="btn small primary"
                              onClick={() =>
                                void requestSendToCanvas(task.prompt, task.resultPaths)
                              }
                            >
                              送到画布
                            </button>
                            <button
                              type="button"
                              className="btn small"
                              onClick={() => void api.saveCanvasFiles(task.resultPaths)}
                            >
                              <IconDownload size={13} /> 下载
                            </button>
                          </>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 素材库选择弹窗 */}
      {pickerState && (
        <AssetPickerModal
          key={pickerState.current.join('|')}
          open
          max={pickerState.max}
          initialSelected={pickerState.current}
          onConfirm={(paths) => pickerState.onApply(paths)}
          onClose={() => setPickerState(null)}
        />
      )}

      {/* 共享 Skill 选择弹窗 */}
      <dialog
        ref={skillDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="ec-skill-modal-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setShowSkillModal(false)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="ec-skill-modal-title">选择共享 Skill</h2>
          <button type="button" className="btn small" onClick={() => setShowSkillModal(false)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          <button
            type="button"
            className={`ec-nav-btn ${!sharedSkillId ? 'active' : ''}`}
            onClick={() => void selectSharedSkill('')}
          >
            <IconCheck size={14} /> 通用助手（默认）
          </button>
          {skills.map((skill) => (
            <button
              key={skill.id}
              type="button"
              className={`ec-nav-btn ${sharedSkillId === skill.id ? 'active' : ''}`}
              onClick={() => void selectSharedSkill(skill.id)}
            >
              <IconSparkle size={14} />
              <span>{skill.name}</span>
            </button>
          ))}
        </div>
      </dialog>

      {/* 保存 / 加载预设弹窗 */}
      <dialog
        ref={presetDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="ec-preset-modal-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setShowPresetModal(null)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="ec-preset-modal-title">
            {showPresetModal === 'save' ? '保存当前参数为预设' : '加载已保存预设'}
          </h2>
          <button type="button" className="btn small" onClick={() => setShowPresetModal(null)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          {showPresetModal === 'save' ? (
            <>
              <label className="field">
                <span>预设名称</span>
                <input
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="例如：水晶相框淘宝主图策略"
                />
              </label>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn" onClick={() => setShowPresetModal(null)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void saveCurrentPreset()}
                >
                  保存预设
                </button>
              </div>
            </>
          ) : presets.length === 0 ? (
            <p className="muted">当前工作流还没有保存过预设。</p>
          ) : (
            <ul className="nx-task-list">
              {presets.map((preset) => (
                <li key={preset.id} className="task-item row between">
                  <div>
                    <strong>{preset.name}</strong>
                    <div className="muted">
                      {new Date(preset.updatedAt * 1000).toLocaleString('zh-CN')}
                    </div>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => applyPreset(preset)}
                    >
                      加载
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={async () => {
                        await api.deleteEcommercePreset(preset.id).catch(() => {})
                        setPresets((curr) => curr.filter((x) => x.id !== preset.id))
                      }}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </dialog>

      {/* 选择目标画布弹窗 */}
      <dialog
        ref={canvasDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="ec-canvas-target-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setCanvasTargets(null)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="ec-canvas-target-title">发送到小美画布</h2>
          <button type="button" className="btn small" onClick={() => setCanvasTargets(null)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          <label className="field">
            <span>选择目标画布</span>
            <select value={targetCanvasId} onChange={(e) => setTargetCanvasId(e.target.value)}>
              <option value="">新建画布</option>
              {(canvasTargets ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setCanvasTargets(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void confirmSendToCanvas()}
            >
              发送并打开画布
            </button>
          </div>
        </div>
      </dialog>

      {/* 大图预览灯箱 */}
      {previewPath && (
        <div
          className="lightbox"
          onClick={() => setPreviewPath(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setPreviewPath(null)
          }}
        >
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img
              src={imageCache[previewPath] ?? canvasPreviewCache[previewPath]?.url ?? ''}
              alt="大图预览"
            />
            <div className="row between">
              <span className="mono muted">{previewPath}</span>
              <button type="button" className="btn small" onClick={() => setPreviewPath(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function DetailEditor({ item, screen, busy, change, changeFocus, studies, paths }: {
  studies: ReferenceStudy[]
  paths: string[]
  item: PlannedPromptItem
  screen: DetailScreen
  busy: boolean
  change: (patch: Partial<DetailScreen>) => void
  changeFocus: (focus: string) => void
}) {
  return (
    <details className="ec-detail-editor">
      <summary>
        {screen.category} · {screen.layout} · {screen.visible ? '商品入镜' : '环境画面'}
        {screen.reference !== undefined && ' · ' + referenceLabel(screen, paths)}
        {screen.manual ? ' · 手动提示词' : ' · 编辑文案与镜头'}
      </summary>
      {screen.reference === undefined && <p className="muted">{screen.art}</p>}
      {screen.manual ? (
        <button className="btn small" type="button" disabled={busy} onClick={() => change({ manual: false })}>
          放弃手动提示词，恢复自动组合
        </button>
      ) : (
        <fieldset disabled={busy} className="ec-param-grid">
          <DetailReferenceFields screen={screen} studies={studies} paths={paths} change={change} disabled={busy} />
          <label className="field">
            <span>{screen.reference || screen.arrangement ? '备用版式' : '版式'}</span>
            <select disabled={!!screen.reference || !!screen.arrangement} value={screen.layout}
              onChange={e => change({ layout: e.target.value as DetailScreen['layout'] })}>
              {(screen.visible ? Object.keys(layouts) : ['情境', '对页', '分区']).map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>商品出镜</span>
            <select value={screen.visible ? 'show' : 'hide'}
              onChange={e => change(e.target.value === 'show'
                ? { visible: true, arrangement: '', subject: '' } : { visible: false, arrangement: '', layout: '情境', subject: '使用环境的空镜' })}>
              <option value="show">展示商品</option>
              <option value="hide">只拍环境（重置镜头）</option>
            </select>
          </label>
          <label className="field">
            <span>副标题</span>
            <input value={screen.subtitle} onChange={e => change({ subtitle: e.target.value })} />
          </label>
          <label className="field">
            <span>卖点（顿号分隔）</span>
            <input value={screen.tags} onChange={e => change({ tags: e.target.value })} />
          </label>
          <label className="field">
            <span>主体与视角</span>
            <input value={screen.subject} onChange={e => change({ subject: e.target.value })} />
          </label>
          <label className="field">
            <span>策划重点（不上图）</span>
            <input value={item.focus} onChange={e => changeFocus(e.target.value)} />
          </label>
        </fieldset>
      )}
      <small className="muted">标题用 | 换行。直接修改完整提示词会暂停本屏自动组合。请核实规格、成分和功效。</small>
    </details>
  )
}
