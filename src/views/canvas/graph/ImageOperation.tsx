import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import { type WorkflowJob } from '../workflow/canvasWorkflowRun'
import { CLONE_PAIRINGS, RETOUCH_PRESETS, cloneMissing } from '../canvasCommerceOptions'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { api, type CanvasMaskStroke } from '../../../api'
import { IconImage, IconImageTool, IconPlus, IconTrash, IconX } from '../../../components/NavIcons'
import { canvasChatOptions, canvasImageEditProviders, canvasImageOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { type TaskInput } from '../../../types'
import { canvasImageSlots, fileName } from './canvasNodePorts'
import {
  CameraTool, ImageSlots, ModelFields, NodeChoices, NodeDialog, NodeError, NodeImage, RegionPicker,
  type NodePatch,
} from './CanvasNodeTools'
import {
  CANVAS_IMAGE_RESOLUTIONS as RESOLUTIONS, GUARD_MODES, sameCanvasRegion, sizedRatio, useCanvasMaskControls,
  useNodeAction, type CanvasFusionCrop, type CloneRunState,
} from './canvasNodeData'
import { CanvasGuardSurface } from '../paint/CanvasGuardMask'
import { CanvasGuardSettings } from '../paint/CanvasGuardSettings'
import { CanvasFusionSettings } from '../paint/CanvasFusionSettings'
import { CanvasCloneSlots } from '../paint/CanvasCloneSlots'
import { CanvasCloneCopy } from '../paint/CanvasCloneCopy'
import { CloneRunDetails } from '../paint/CanvasCloneRun'
import { type AdvancedData, type FusionRun, type RenderResultPrompt } from './advancedTypes'
import { RENDER_RATIOS, selectedModel, RENDER_LIMITS, IMAGE_QUALITY, imageSizes, CLONE_RATIOS, options } from './advancedOptions'
import { RequestField, QualityField } from './AdvancedFields'
import { RetouchPresetEditor } from './RetouchPresetEditor'
import { retouchSourcePaths } from './retouchSourcePaths'
import {
  RETOUCH_RATIO_OPTIONS, buildRetouchTaskParams, computeRetouchTaskSize, formatRetouchSizeHint,
  resolveRetouchRatio, resolveRetouchResolution, type RetouchImageSize,
} from './retouchSizing'

export function ImageOperation({ id, data, patch, guardFull = false }: { id: string; data: AdvancedData; patch: NodePatch; guardFull?: boolean }) {
  const configuredProviders = useWorkbench(state => state.providers)
  const retouch = data.kind === 'product_retouch'
  const imageOptions = canvasImageOptions(
    retouch ? canvasImageEditProviders(configuredProviders, { includeDreamina: true }) : configuredProviders,
    data.imageModel,
  )
  const tasksById = useWorkbench(state => state.tasksById)
  const refresh = useWorkbench(state => state.refreshTasks)
  const action = useNodeAction()
  const cloneDetailsId = useId()
  const [cloneDetails, setCloneDetails] = useState<{ state: CloneRunState['state']; open: boolean }>()
  const fusionRun = useRef<FusionRun | undefined>(undefined)
  const [fusionStatus, setFusionStatus] = useState<'running' | 'cancelling' | 'cancelled' | ''>('')
  useEffect(() => () => {
    const run = fusionRun.current
    if (!run) return
    run.disposed = true
    void (run.stop ??= run.prepared.then(api.cancelCanvasFusion)).catch(() => {})
  }, [])
  const [guardTool, setGuardTool] = useState<'涂抹商品' | '橡皮擦' | '框选商品'>('涂抹商品')
  const [guardExpanded, setGuardExpanded] = useState(false)
  const guardDialog = useRef<HTMLDialogElement>(null)
  const guardControls = useCanvasMaskControls(4)
  const [guardImageSize, setGuardImageSize] = useState<{ path: string; width: number; height: number }>()
  const guardAngleId = useId()
  const guardFitId = useId()
  const guardMarksId = useId()
  const guardSizeToggleId = useId()
  const retouchPresetId = useId()
  const retouchRatioId = useId()
  const retouchRatioHintId = useId()
  const [customRetouch, setCustomRetouch] = useState(false)
  const [retouchIndex, setRetouchIndex] = useState(0)
  const [retouchSourceSize, setRetouchSourceSize] = useState<{ path: string; width: number; height: number }>()
  const paths = (slot: string) => data.connected[slot]?.length ? data.connected[slot] : data.slotPaths?.[slot] ?? []
  const scene = data.kind === 'local_fusion'
  const guard = data.kind === 'product_guard'
  const camera = data.kind === 'camera_control'
  const render = data.kind === 'ai_render'
  const renderRatios = data.renderRatio && !RENDER_RATIOS.includes(data.renderRatio)
    ? [...RENDER_RATIOS, data.renderRatio] : RENDER_RATIOS
  const clone = data.kind === 'one_click_clone'
  const cloneResolution = data.renderResolution ?? '4K'
  const retouchName = data.preset ?? RETOUCH_PRESETS[0]
  const retouchPlan = data.retouchOverride ?? data.retouchPresets?.find(preset => preset.name === retouchName)
  const retouchRatio = retouch ? resolveRetouchRatio(data) : 'match_input'
  const retouchResolution = retouch ? resolveRetouchResolution(data) : '4K'
  const selectedClonePaths = (slot: 'image' | 'image:template' | 'image:other') =>
    [...new Set(paths(slot))].filter(path => !data.cloneExcluded?.[slot]?.includes(path))
  const templates = clone ? selectedClonePaths('image:template') : []
  const compositeClone = clone && data.pairing === '多款同版'
  const otherProducts = compositeClone ? selectedClonePaths('image:other') : []
  const recognizesText = clone && data.textMode === '识别并修改'
  const recognition = canvasChatOptions(configuredProviders, data.textModel)
  const fusion = scene && data.fusionMode !== '双图细节修复'
  const allSceneImages = scene ? [...new Set([...paths('image'), ...paths('image:patch')])] : []
  const sources = retouch ? retouchSourcePaths(data) : clone ? selectedClonePaths('image') : paths('image')
  const batchRetouch = retouch && sources.length > 1
  const editRetouchInputs = batchRetouch || data.retouchInputs !== undefined
  const productIndex = sources.length ? Math.min(retouchIndex, sources.length - 1) : 0
  const activeRetouchPath = retouch ? sources[productIndex] : undefined
  const cachedRetouchPreview = useWorkbench(state => activeRetouchPath ? state.canvasPreviewCache[activeRetouchPath] : undefined)
  const currentRetouchSize: RetouchImageSize | undefined = activeRetouchPath
    ? (cachedRetouchPreview?.width && cachedRetouchPreview?.height
      ? { width: cachedRetouchPreview.width, height: cachedRetouchPreview.height }
      : retouchSourceSize?.path === activeRetouchPath
        ? { width: retouchSourceSize.width, height: retouchSourceSize.height }
        : undefined)
    : undefined
  const retouchSizeHint = retouch
    ? formatRetouchSizeHint(retouchRatio, retouchResolution, currentRetouchSize, sources.length)
    : ''
  const cloneHint = clone ? cloneMissing(sources, templates, otherProducts, data.pairing) : ''
  const main = fusion
    ? (data.fusionSource && sources.includes(data.fusionSource) ? data.fusionSource : sources[0])
    : scene
      ? (data.repairSceneSource && allSceneImages.includes(data.repairSceneSource) ? data.repairSceneSource : sources[0])
      : sources[0]
  const secondary = clone
    ? templates[0]
    : scene && !fusion
      ? (data.repairProductSource && allSceneImages.includes(data.repairProductSource)
        ? data.repairProductSource
        : paths('image:patch')[0] ?? allSceneImages.find(path => path !== main))
      : paths('image:patch')[0]
  const region = data.regionSource === main ? data.region : undefined
  const validRegion = region && region.width > 0 && region.height > 0 && region.x < 1 && region.y < 1
  const disabledPatches = data.disabledFusionPatches ?? []
  const legacyFeather = data.featherPixels === undefined && data.feather !== undefined
  const localCrop = main && validRegion && data.croppedSource === main && data.croppedPath
    ? { source: main, preview: data.croppedPath, region } satisfies CanvasFusionCrop : undefined
  const cropChoices = fusion ? [...new Map([...(localCrop ? [localCrop] : []), ...Object.values(data.fusionCropLinks ?? {})]
    .filter(crop => crop.source === main).map(crop => [crop.preview, crop])).values()] : []
  const fusionPatches = fusion ? [...new Set(paths('image:patch'))].map((path, index) => {
    const saved = data.fusionRegions?.[path]
    const manualRegion = saved?.source === main ? saved?.region : undefined
    const mode = data.fusionAlignment?.[path] ?? (manualRegion ? 'manual' : 'auto')
    const cropSelection = data.fusionCropSelection?.[path] ?? ''
    const linked = data.fusionCropLinks?.[path]
    const crop = cropSelection ? cropChoices.find(item => item.preview === cropSelection)
      : linked?.source === main ? linked : index === 0 ? localCrop : undefined
    const legacyRegion = data.fusionAlignment?.[path] === undefined && saved?.source !== main && index === 0 && validRegion ? region : undefined
    const resolvedRegion = mode === 'manual' ? manualRegion : mode === 'crop' ? crop?.region : crop?.region ?? legacyRegion
    const mask = saved?.source === main && sameCanvasRegion(saved?.maskRegion ?? saved?.region, resolvedRegion) ? saved?.mask : undefined
    return { path, region: resolvedRegion, manualRegion, mode, cropSelection,
      adjustment: data.fusionAdjustments?.[path], ...(mask ? { mask } : {}) }
  }) : []
  const enabledPatches = fusionPatches.filter(patch => !disabledPatches.includes(patch.path))
  const guardStrokes = data.guardMask?.source === main ? data.guardMask?.strokes : undefined
  const mask = useMemo(() => guardStrokes ?? (validRegion
    ? [{ erase: false, size: 0, points: [], region }] : []), [guardStrokes, region, validRegion])
  const currentIds = data.activeTaskIds?.length ? data.activeTaskIds : data.lastTaskId ? [data.lastTaskId] : []
  const currentTasks = currentIds.flatMap(id => tasksById[id] ?? [])
  const waiting = (data.retouchRun ?? currentTasks).filter(task => task.status === 'queued' || task.status === 'running' || task.status === 'submitting').length
  const cloneRun = data.cloneRun
  const pending = cloneRun?.pending ?? waiting > 0
  const cloneShowTasks = cloneRun && cloneRun.state !== 'succeeded'
  const cloneShowDetails = cloneShowTasks && (cloneDetails?.state === cloneRun.state ? cloneDetails.open : !cloneRun.pending)
  const retouchSubmitting = data.retouchRun?.some(item => item.status === 'submitting')
  const retouchFinished = data.retouchRun?.filter(item => item.status === 'succeeded').length ?? 0
  const retouchFailures = data.retouchRun?.filter(item => item.status === 'failed' || item.status === 'cancelled') ?? []
  const retouchError = retouchFailures[0]?.error
  const retouchSummary = retouchFailures.length
    ? `完成 ${retouchFinished} 张，${retouchFailures.length} 张失败${retouchError ? `：${retouchError}` : ''}`
    : `已精修 ${retouchFinished} 张，请对照检查结构和文字`
  const retouchStatus = retouchSubmitting ? '正在提交精修任务…' : pending ? `精修中 · ${waiting} 张待完成` : retouchSummary
  const slots: [string, string][] = scene
    ? fusion ? [['image', '原图'], ['image:patch', '局部修改图']] : [['image', '场景图'], ['image:patch', '产品参考图']]
    : canvasImageSlots(data.kind)
  const generated = currentTasks.flatMap(task => task.resultPaths)
  const result = fusion || guard ? data.resultPath && (!guard || data.resultSource === main) ? [data.resultPath] : [] : generated

  const workflow = useRef<WorkflowJob | undefined>(undefined)
  async function resolveRetouchTaskSize(sourcePath?: string) {
    if (retouchRatio !== 'match_input' || !sourcePath) {
      return computeRetouchTaskSize(retouchRatio, retouchResolution)
    }
    const cached = useWorkbench.getState().canvasPreviewCache[sourcePath]
    if (cached?.width && cached?.height) {
      return computeRetouchTaskSize('match_input', retouchResolution, { width: cached.width, height: cached.height })
    }
    if (retouchSourceSize?.path === sourcePath && retouchSourceSize.width > 0 && retouchSourceSize.height > 0) {
      return computeRetouchTaskSize('match_input', retouchResolution, retouchSourceSize)
    }
    const [width, height] = await api.canvasImageSize(sourcePath).catch(() => [0, 0])
    return computeRetouchTaskSize(
      'match_input',
      retouchResolution,
      width > 0 && height > 0 ? { width, height } : undefined,
    )
  }
  async function queue(references: string[][], makePrompt: (paths: string[]) => string, renderPrompt?: RenderResultPrompt) {
    if (pending) return
    const model = selectedModel(imageOptions.selection)
    const activeProvider = imageOptions.providers.find(provider => provider.id === model.providerId)
    const taskInput = (referencePaths: string[], size: string): TaskInput => ({
      kind: 'image2image', ...model, referencePaths, prompt: makePrompt(referencePaths),
      params: retouch
        ? buildRetouchTaskParams(size, retouchResolution, activeProvider, model.model, { count: data.count ?? 1, quality: data.quality })
        : { size, n: data.count ?? 1, quality: data.quality },
    })
    if (clone && data.onRunClone) {
      setCloneDetails(undefined)
      // Saved ratio options use pixel pairs, independent of the requested output tier.
      const [width, height] = (data.size ?? '1024x1024').split('x').map(Number)
      const size = sizedRatio(width > 0 && height > 0 ? width / height : 1, cloneResolution)
      await data.onRunClone(references.map(referencePaths => ({
        input: taskInput(referencePaths, size),
        followTemplate: data.templateSize !== false,
        resolution: cloneResolution,
      })),workflow.current)
      return
    }
    const ids: string[] = []
    try {
      if (data.onRetouchQueued) {
        const sizes = await Promise.all(references.map(paths => resolveRetouchTaskSize(paths[0])))
        const inputs = references.map((paths, index) => taskInput(paths, sizes[index]))
        const record = data.onRetouchQueued(inputs)
        if (!record) throw Error('无法创建精修结果节点')
        let failure: unknown
        for (const [index, input] of inputs.entries()) {
          try {
            workflow.current?.signal.throwIfAborted()
            const task = await api.createTask(input)
            workflow.current?.track(task)
            record(index, { lastTaskId: task.id })
          } catch (error) {
            failure = error
            record(index, { retouchSubmissionError: error instanceof Error ? error.message : String(error) })
          }
        }
        if (workflow.current && failure) throw failure
        return
      }
      for (const referencePaths of references) {
        let size = data.size ?? '1024x1024'
        if (retouch) {
          size = await resolveRetouchTaskSize(referencePaths[0])
        } else if (render && (!data.size || data.renderRatio || data.renderResolution || data.followRenderSource !== undefined)) {
          const [width, height] = data.followRenderSource !== false
            ? await api.canvasImageSize(referencePaths[0]) : (data.renderRatio ?? '1:1').split(':').map(Number)
          size = sizedRatio(width / height, data.renderResolution ?? '2K')
        }
        workflow.current?.signal.throwIfAborted()
        const task = await api.createTask(taskInput(referencePaths, size))
        workflow.current?.track(task)
        if (renderPrompt && data.onRenderQueued) {
          data.onRenderQueued(task, renderPrompt)
          continue
        }
        ids.push(task.id)
        patch({ lastTaskId: task.id, activeTaskIds: [...ids], taskIds: [...(data.taskIds ?? []), ...ids] }, false)
      }
    } finally {
      await refresh()
    }
  }

  async function run() {
    if (cloneHint) throw new Error(cloneHint)
    if (!main) throw new Error(`请先连接或选择${slots[0][1]}`)
    if ((scene || clone) && !secondary) throw new Error(`请先连接或选择${slots[1][1]}`)
    if (guard) {
      if (!guardStrokes?.length && !validRegion) throw new Error('请先标记需要保护的商品区域')
      const resultPath = await api.editCanvasImage(guardStrokes?.length
        ? { operation: 'protect', source: main, strokes: guardStrokes }
        : { operation: 'crop', source: main, region: region! })
      patch({ resultPath, resultSource: main }, false)
      return
    }
    if (fusion) {
      const missingCrop = enabledPatches.find(item => item.mode === 'crop' && !item.region)
      if (missingCrop) throw new Error(`「${fileName(missingCrop.path)}」没有可用的裁剪坐标，请指定裁片或填写位置。`)
      const request: FusionRun = { prepared: api.prepareCanvasFusion() }
      fusionRun.current = request
      setFusionStatus('running')
      const cancelled = async () => {
        const stopped = await request.stop?.catch(() => false)
        if (stopped && !request.disposed) setFusionStatus('cancelled')
        return stopped || request.disposed
      }
      try {
        const jobId = await request.prepared
        if (await cancelled()) return
        const patches = enabledPatches.map(({ path, region, adjustment, mask }) => ({ path, region, adjustment, ...(mask ? { mask } : {}) }))
        const resultPath = await api.editCanvasImage({ operation: 'fusion_patches', source: main, patches,
          featherPixels: data.featherPixels ?? (data.feather === undefined ? 12 : undefined),
          feather: data.feather === undefined ? undefined : data.feather / 100, overlap: data.fusionOverlap,
          ...(data.fusionBlendMode && { blendMode: data.fusionBlendMode }) }, jobId)
        if (await cancelled()) return
        if (data.onFusionResult) data.onFusionResult(resultPath, main)
        else patch({ resultPath, resultSource: main }, false)
      } catch (error) {
        if (!await cancelled()) throw error
      } finally {
        fusionRun.current = undefined
        if (!request.disposed) setFusionStatus(current => current === 'cancelled' ? current : '')
      }
      return
    }
    const references = [main]
    let instruction: string
    if (render) {
      const style = paths('image:style').slice(0, 1)
      const products = paths('image:product').slice(0, 4)
      references.push(...style, ...products)
      instruction = [
        '以第一张白模图固定相机、构图和主体轮廓，输出真实电商摄影效果。',
        style.length ? '第 2 张图只用于参考配色、质感和照明。' : '',
        products.length ? `第 ${style.length + 2} 张起为商品参考，保持商品款式、颜色和细节。` : '',
      ].filter(Boolean).join('\n')
    } else if (clone) {
      references.push(secondary)
      if (data.textMode === '替换文案' && !data.request?.trim()) throw new Error('请输入要替换的文案')
      instruction = [
        '用图 1 的商品替换图 2 的商品，沿用图 2 的布局、字体层级和场景。',
        data.textMode === '智能适配' ? '沿用模板中有文字的位置和层级，按商品内容调整文案。' :
          data.textMode !== '识别并修改' && data.keepMarks === false ? '保留模板的留白和布局，去除模板原有文案与图标。' :
          '严格保留模板中原有的文字区域。模板没有文字时，除非用户明确提供新文案，否则保持无字，不得添加标题或字母。',
        data.keepMarks !== false ? '保留模板中的图标和装饰。' : '',
      ].filter(Boolean).join('\n')
    } else if (retouch) {
      instruction = [
        `以参考图为商品原图。按「${retouchName}」精修光影、材质和清晰度，保留形状、颜色、标识和文字。`,
        retouchPlan?.material && `产品与材质：${retouchPlan.material}`,
        retouchPlan?.preserve && `必须保留：${retouchPlan.preserve}`,
        data.whiteBackground ? '将背景改成干净的纯白。' : '保留原背景。',
      ].filter(Boolean).join('\n')
    } else {
      references.push(secondary)
      const area = validRegion ? `优先处理图 1 中左 ${Math.round(region.x * 100)}%、上 ${Math.round(region.y * 100)}%、宽 ${Math.round(region.width * 100)}%、高 ${Math.round(region.height * 100)}% 的区域。` : ''
      instruction = `用图 2 的商品细节修复图 1，保留场景总体构图、光线和未涉及部分。${area}`
    }
    const prompt = [instruction, data.upstreamText, retouch ? retouchPlan?.request ?? data.request : data.request].filter(Boolean).join('\n')
    if (clone) {
      const paired = data.pairing === '逐一配对'
      const details = paired ? [] : sources.slice(1)
      const pairs = templates.map((template, index) => [paired ? sources[index] : sources[0], template, ...details, ...otherProducts])
      const referenceRoles = [
        details.length ? '图 3 起的同款细节图只用来补充图 1 的材质、结构和标识。' : '',
        ...otherProducts.map((path, index) =>
          `图 ${details.length + index + 3} 是${data.cloneProductRoles?.[path] === 'gift' ? '赠品' : '次要产品'}，和主产品按真实比例同图展示。`),
      ].filter(Boolean).join('\n')
      const withRoles = [prompt, referenceRoles].filter(Boolean).join('\n')
      await queue(pairs, paths => {
        if (!recognizesText) return data.textMode === '替换文案' ? `${withRoles}\n仅使用用户提供的替换文案。` : withRoles
        const copy = data.recognizedCopy?.[paths[1]]
        if (typeof copy === 'string') return `${withRoles}\n${copy.trim()
          ? `仅使用以下确认文案，沿用对应的文字位置和层级：\n${copy.trim()}` : '此模板的确认文案为空。输出画面不含任何文字。'}`
        if (copy?.noText) return `${withRoles}\n此模板未识别到可见文字，保持无字版式。`
        const edits = copy?.lines.filter(line => line.original.trim() && line.replacement.trim() && line.original.trim() !== line.replacement.trim())
        if (!edits?.length) return withRoles
        const replacements = edits.map(line => `将「${line.original.trim()}」替换为「${line.replacement.trim()}」。`).join('\n')
        return `${withRoles}\n仅修改以下文字，沿用原位置和层级，其余原文照原样保留。\n${replacements}`
      })
      return
    }
    await queue(retouch ? sources.map(path => [path]) : [references], () => prompt, render ? {
      base: [instruction, data.upstreamText].filter(Boolean).join('\n'),
      request: data.request ?? '',
    } : undefined)
  }

  const imageSlots = clone ? <CanvasCloneSlots id={id} connected={data.connected} local={data.slotPaths} excluded={data.cloneExcluded}
    roles={data.cloneProductRoles} composite={compositeClone} disabled={pending || action.busy} canDrag={data.canDragImage} patch={patch} />
    : <ImageSlots slots={slots} connected={data.connected} local={data.slotPaths} patch={patch} canDrag={data.canDragImage}
    layout={render ? 'render' : scene ? 'fusion' : 'compact'}
    onPickCanvasImages={render || scene ? data.pickCanvasImages : undefined}
    previewPaths={fusion ? { image: main } : scene ? { image: main, 'image:patch': secondary } : undefined}
    limits={render ? RENDER_LIMITS : fusion ? { image: 20, 'image:patch': 20 } : Object.fromEntries(slots.map(([key]) => [key, 1]))} />
  function chooseRetouchImage() {
    const selected = sources[productIndex]
    const apply = (picked: string[]) => {
      const [path] = picked
      if (!path) return
      if (editRetouchInputs) patch({ retouchInputs: sources.length ? sources.map((item, index) => index === productIndex ? path : item) : [path] })
      else data.onRetouchSourceChange?.(path)
    }
    if (data.pickCanvasImages) data.pickCanvasImages(selected ? [selected] : [], 1, apply)
    else void action.run(async () => apply(await api.pickImageFiles(false)))
  }
  const modelFields = <ModelFields label="生图" providers={imageOptions.providers} value={imageOptions.selection}
    layout={render ? 'rows' : undefined}
    labels={clone ? ['生图平台', '图片模型'] : retouch ? ['API 平台', '图像编辑模型'] : undefined}
    onChange={imageModel => patch({ imageModel })} />
  const missing = clone ? cloneHint : fusion && (!main || !secondary) ? '将原图和局部修改图连接到左侧输入口'
    : !main ? `请先连接或添加${slots[0][1]}` : (scene || clone) && !secondary
    ? `请先连接或添加${slots[1][1]}` : fusion && !enabledPatches.length ? '请至少启用一个融合区域'
      : guard && !guardStrokes?.some(stroke => !stroke.erase) && !validRegion ? '请先标记要保护的商品区域' : ''
  const submit = <>
    {!guard && !retouch && missing && <small className="canvas-input-hint">{(fusion || render) && <IconImageTool tool="info" size={13} />}
      {render ? '请先连接白模' : missing}</small>}
    {render && !missing && <small className="canvas-render-input-count">
      <IconImageTool tool="info" size={12} />本次输入 {1 + Math.min(paths('image:style').length, 1) + Math.min(paths('image:product').length, 4)} 张
    </small>}
    {retouch && !!data.retouchRun?.length && <small className={`canvas-retouch-status${!pending && retouchFailures.length ? ' has-failed' : ''}`} role="status">
      {retouchStatus}
    </small>}
    <button type="button" className="primary canvas-operation-run" disabled={action.busy || pending || !!missing}
      onClick={() => void action.run(run)}>
      {(render || clone || retouch) && <IconImageTool tool="generate" size={14} />}
      {action.busy || pending ? guard ? '正在生成参考图…' : fusion ? '正在融合…'
        : retouch ? retouchSubmitting ? '正在提交…' : '精修中…' : '处理中…'
        : guard ? '生成保护参考图' : fusion ? '开始融合'
        : scene ? '开始修复' : retouch ? batchRetouch ? `批量精修 ${sources.length} 张` : '开始精修'
          : clone ? '一键复刻' : '开始渲染'}
      {clone && !missing && !action.busy && !pending && <span className="canvas-clone-run-count">{templates.length} 张</span>}
    </button>
  </>
  const outcome = <>
    <NodeError error={action.error || currentTasks.find(task => task.status === 'failed')?.error || undefined} />
    {result.map((path, i) => <NodeImage key={path} path={path} label={`输出图片 ${i + 1}`} canDrag={data.canDragImage} />)}
    {result.length > 0 && <button type="button" disabled={action.busy}
      onClick={() => void action.run(async () => { await api.saveCanvasFiles(result) })}>下载结果</button>}
  </>

  function cancelFusion() {
    const request = fusionRun.current
    if (!request || request.stop) return
    setFusionStatus('cancelling')
    request.stop = request.prepared.then(api.cancelCanvasFusion)
    void request.stop.catch(() => {
      if (fusionRun.current === request && !request.disposed) {
        request.stop = undefined
        setFusionStatus('running')
      }
    })
  }

  useWorkflowRunner(camera ? undefined : async job=>{
    if (pending || action.busy) throw Error('节点正在运行')
    if (retouch && customRetouch) throw Error('请先完成精修预设编辑')
    workflow.current = job
    try { await action.run(run,true) } finally { workflow.current = undefined }
  })
  if (camera) return <CameraTool path={main} camera={data.camera} view={data.cameraView} patch={patch}
    onPickReference={() => pickSingleImageSlot('image')} />

  if (render) return <>
    <div className="canvas-operation-split canvas-render-layout">
      <div className="canvas-node-tools canvas-render-inputs">
        {imageSlots}
        <RequestField data={data} patch={patch} label="渲染要求" placeholder="例如：棚拍白底、柔和侧光、保留产品结构" />
      </div>
      <section className="canvas-node-tools canvas-operation-settings" aria-label="生成设置">
        <div className="canvas-tool-row"><strong>生成设置</strong><small className="muted">可随时调整</small></div>
        {modelFields}
        <div className="canvas-render-ratio">
          <label className="canvas-tool-check"><input type="checkbox" checked={data.followRenderSource ?? !data.size}
            onChange={event => patch({ followRenderSource: event.target.checked })} />比例跟随白模</label>
          <select aria-label="渲染画幅" value={data.renderRatio ?? '1:1'} disabled={data.followRenderSource ?? !data.size}
            onChange={event => patch({ renderRatio: event.target.value, followRenderSource: false })}>
            {renderRatios.map(ratio => <option key={ratio}>{ratio}</option>)}
          </select>
        </div>
        <div className="canvas-settings-row"><span>分辨率</span>
          <NodeChoices label="分辨率" values={RESOLUTIONS} value={data.renderResolution ?? (data.size ? '1K' : '2K')}
            onChange={renderResolution => patch({ renderResolution, followRenderSource: data.followRenderSource ?? !data.size })} /></div>
        <div className="canvas-settings-row"><span>生成质量</span>
          <NodeChoices label="生成质量" values={Object.keys(IMAGE_QUALITY)} value={data.quality ?? 'auto'}
            display={quality => IMAGE_QUALITY[quality as keyof typeof IMAGE_QUALITY]}
            onChange={quality => patch({ quality })} /></div>
        <div className="canvas-settings-row"><span>生成张数</span>
          <NodeChoices label="生成张数" values={['1', '2', '3', '4']} value={String(data.count ?? 1)}
            onChange={count => patch({ count: Number(count) })} /></div>
        <div className="canvas-node-tools canvas-settings-submit">{submit}</div>
      </section>
    </div>
    {data.renderResultTaskId === data.lastTaskId && data.renderResultTaskId ? <NodeError error={action.error} /> : outcome}
  </>

  function pickSingleImageSlot(slot: string) {
    const apply = (paths: string[]) => patch({ slotPaths: { ...data.slotPaths, [slot]: paths } })
    if (data.connected[slot]?.length) return
    if (data.pickCanvasImages) data.pickCanvasImages(paths(slot), 1, apply)
    else void action.run(async () => {
      const [path] = await api.pickImageFiles(false)
      if (path) apply([path])
    })
  }

  if (retouch && customRetouch) return <RetouchPresetEditor
    preset={retouchPlan ?? {
      name: retouchName,
      material: retouchName.split(' · ')[0],
      request: data.request ?? '自然提升材质和边缘的清晰度，调整光线和反光，保留商品原有色彩。',
      preserve: '',
    }}
    onCancel={() => setCustomRetouch(false)}
    onApply={(preset, save) => {
      const retouchPresets = save ? [...(data.retouchPresets ?? []).filter(item => item.name !== preset.name), preset] : data.retouchPresets
      patch({ preset: preset.name, retouchOverride: save ? null : preset, retouchPresets })
      setCustomRetouch(false)
    }} />

  if (guard) {
    const includeSize = data.guardIncludeSize ?? !!data.physicalSize
    const guardMode = data.guardMode ?? '光影融合'
    const updateMask = (strokes: CanvasMaskStroke[]) => patch({
      guardMask: { source: main, strokes }, region: null, resultPath: null, resultSource: null,
    })
    const sourceSize = guardImageSize?.path === main ? guardImageSize : undefined
    const guardModeDesc = guardMode === '仅换背景'
      ? '锁定原图轮廓与光照，仅替换场景背景'
      : guardMode === '换拍摄角度'
        ? '按指定角度重绘商品视角，保留外观细节'
        : '自动融合场景受光、色温与阴影'
    const guardStatusText = action.busy
      ? '正在生成保护参考图…'
      : !main || result.length
        ? '最终成图在下游「绘画」节点生成'
        : missing
          ? '请在左侧涂抹或框选要保留的区域'
          : '保护区已标记 · 下游「绘画」节点生成成图'
    const guardError = action.error || currentTasks.find(task => task.status === 'failed')?.error || undefined
    return <>
      <div className="canvas-operation-split canvas-guard-layout" inert={action.busy}>
        <div className="canvas-guard-workspace">
          {main ? <>
            <div className="canvas-guard-source-bar">
              <div className="canvas-guard-source-meta">
                <NodeImage path={main} label="商品原图" onLoad={(width, height) => setGuardImageSize({ path: main, width, height })} />
                <div className="canvas-guard-source-text">
                  <strong title={main}>{fileName(main)}</strong>
                  {sourceSize && <small>{sourceSize.width} × {sourceSize.height}</small>}
                </div>
              </div>
              <div className="canvas-guard-source-actions">
                {!data.connected.image?.length && (
                  <button type="button" className="canvas-guard-ghost-btn" onClick={() => pickSingleImageSlot('image')}>
                    <IconImageTool tool="replace" size={12} />更换
                  </button>
                )}
                <button type="button" className="canvas-guard-icon-btn" aria-label="放大编辑" title="放大编辑"
                  aria-haspopup="dialog" onClick={() => {
                    guardDialog.current?.showModal()
                    setGuardExpanded(true)
                  }}>
                  <IconImageTool tool="expand" size={13} />
                </button>
              </div>
            </div>
            <div className="canvas-guard-editor">
              <CanvasGuardSurface key={main} path={main} strokes={mask} onChange={updateMask} controls={guardControls}
                inline erase={guardTool === '橡皮擦'} productTool={guardTool} onToolChange={setGuardTool} />
            </div>
          </> : (
            <div className="canvas-guard-dropzone">
              <span className="canvas-guard-drop-icon" aria-hidden="true"><IconImage size={20} /></span>
              <strong>添加商品原图</strong>
              <small>连接左侧图片节点，或直接选择商品图</small>
              <div className="canvas-guard-drop-actions">
                <button type="button" className="canvas-guard-pick-btn" onClick={() => pickSingleImageSlot('image')}>
                  <IconPlus size={13} />选择图片
                </button>
                {!!data.canvasImages?.length && (
                  <select className="canvas-guard-pick-select" aria-label="从画布选择商品原图" value="" onChange={event => {
                    if (event.target.value) patch({ slotPaths: { ...data.slotPaths, image: [event.target.value] } })
                  }}>
                    <option value="">从画布选择…</option>
                    {data.canvasImages.map(({ path, label }) => <option key={path} value={path}>{label}</option>)}
                  </select>
                )}
              </div>
            </div>
          )}
        </div>
        {guardFull ? <CanvasGuardSettings settings={data.guardSettings} mode={data.guardMode} keepMarks={data.keepMarks}
          angle={data.guardAngle} includeSize={includeSize} physicalSize={data.physicalSize} patch={patch} pickImages={data.pickCanvasImages} />
          : <div className="canvas-guard-options">
            <div className="canvas-guard-group">
              <span className="canvas-guard-label">出图方式</span>
              <NodeChoices label="出图方式" values={GUARD_MODES} value={guardMode} onChange={nextMode => patch({ guardMode: nextMode })} />
              <p className="canvas-guard-mode-desc">{guardModeDesc}</p>
            </div>
            {guardMode === '仅换背景' ? (
              <label className="canvas-guard-switch-row" htmlFor={guardFitId}>
                <span>
                  <strong>适配出图画幅</strong>
                  <small>等比居中，跟随下游画幅</small>
                </span>
                <input id={guardFitId} type="checkbox" role="switch" {...({ switch: '' } as Record<string, string>)}
                  checked={data.guardSettings?.fitCanvasRatio ?? false}
                  onChange={event => patch({ guardSettings: { ...data.guardSettings, fitCanvasRatio: event.target.checked } })} />
              </label>
            ) : (
              <div className="canvas-guard-field">
                <div className="canvas-guard-field-head">
                  <label htmlFor={guardAngleId} className="canvas-guard-label">拍摄角度</label>
                  {guardMode === '光影融合' && <small className="canvas-guard-optional">可选</small>}
                </div>
                <div className="canvas-guard-input-wrap">
                  <input id={guardAngleId} value={data.guardAngle ?? ''} placeholder="自由发挥，如 45° 侧前方"
                    onChange={event => patch({ guardAngle: event.target.value })} />
                  {!!data.guardAngle && (
                    <button type="button" className="canvas-guard-input-clear" aria-label="清空拍摄角度"
                      onClick={() => patch({ guardAngle: '' })}>
                      <IconX size={11} />
                    </button>
                  )}
                </div>
              </div>
            )}
            <div className="canvas-guard-divider" role="separator" />
            <div className="canvas-guard-switches">
              <label className="canvas-guard-switch-row" htmlFor={guardMarksId}>
                <span>
                  <strong>保护文字和花纹</strong>
                  <small>保留标识、文字与装饰细节</small>
                </span>
                <input id={guardMarksId} type="checkbox" role="switch" {...({ switch: '' } as Record<string, string>)}
                  checked={data.keepMarks ?? true}
                  onChange={event => patch({ keepMarks: event.target.checked })} />
              </label>
              <label className="canvas-guard-switch-row" htmlFor={guardSizeToggleId}>
                <span>
                  <strong>商品实物尺寸</strong>
                  <small>为下游提供长宽高比例参考</small>
                </span>
                <input id={guardSizeToggleId} type="checkbox" role="switch" {...({ switch: '' } as Record<string, string>)}
                  checked={includeSize}
                  onChange={event => patch({ guardIncludeSize: event.target.checked })} />
              </label>
              {includeSize && (
                <input className="canvas-guard-size-input" aria-label="商品实物尺寸" value={data.physicalSize ?? ''}
                  placeholder="例如 12 × 8 × 4 cm"
                  onChange={event => patch({ physicalSize: event.target.value })} />
              )}
            </div>
          </div>}
      </div>
      <dialog ref={guardDialog} aria-label="标记产品保护区域" className="canvas-node-edit-dialog canvas-guard-dialog nodrag nopan nowheel"
        onClick={event => { if (event.target === event.currentTarget) guardDialog.current?.close() }}
        onKeyDown={event => event.stopPropagation()} onClose={() => setGuardExpanded(false)}>
        {guardExpanded && main && (
          <div className="canvas-guard-dialog-body">
            <header className="canvas-guard-dialog-head">
              <div className="canvas-guard-dialog-title">
                <strong>标记保护区域</strong>
                <small>{fileName(main)}{sourceSize ? ` · ${sourceSize.width} × ${sourceSize.height}` : ''}</small>
              </div>
              <button type="button" autoFocus onClick={() => guardDialog.current?.close()}>完成</button>
            </header>
            <div className="canvas-guard-editor is-expanded">
              <CanvasGuardSurface key={main} path={main} strokes={mask} onChange={updateMask} controls={guardControls}
                inline={false} erase={guardTool === '橡皮擦'} productTool={guardTool} onToolChange={setGuardTool} />
            </div>
          </div>
        )}
      </dialog>
      {guardError && <div className="canvas-guard-feedback"><NodeError error={guardError} /></div>}
      {result.length > 0 && (
        <div className="canvas-guard-result-bar">
          <NodeImage path={result[0]} label="保护参考图" canDrag={data.canDragImage} />
          <div className="canvas-guard-result-meta">
            <strong>保护参考图已生成</strong>
            <small>可拖至画布或直接连至下游节点</small>
          </div>
          <button type="button" className="canvas-guard-ghost-btn" disabled={action.busy}
            onClick={() => void action.run(async () => { await api.saveCanvasFiles(result) })}>
            <IconImageTool tool="download" size={12} />下载
          </button>
        </div>
      )}
      <div className="canvas-operation-footer">
        <span className="canvas-guard-status">{guardStatusText}</span>
        {submit}
      </div>
    </>
  }

  if (scene) return <>
    <div className="canvas-fusion-body nowheel" inert={action.busy || pending}>
      <NodeChoices label="修复方式" values={['双图细节修复', '局部图融合']} value={data.fusionMode ?? '局部图融合'}
        onChange={fusionMode => patch({ fusionMode })} />
      {imageSlots}
      {(!main || !secondary) && <small className="canvas-fusion-help">{fusion ? '在原图上用「局部修复」裁出副本，交给 AI 修改后再连回来。'
        : '连接场景图和商品参考图，根据参考恢复商品细节。'}</small>}
      {fusion && main && <CanvasFusionSettings source={main} selection={sources.includes(data.fusionSource ?? '') ? data.fusionSource : undefined}
        sources={[...new Set(sources)]} patches={fusionPatches} cropChoices={cropChoices} disabledPaths={disabledPatches}
        feather={data.featherPixels ?? data.feather ?? 12} legacyFeather={legacyFeather} overlap={data.fusionOverlap ?? 'ordered'}
        blendMode={data.fusionBlendMode ?? 'feather'}
        onSource={fusionSource => patch({ fusionSource, resultPath: null, resultSource: null })}
        onRegion={(path, region) => {
          const current = data.fusionRegions?.[path]
          const keepMask = current?.source === main && sameCanvasRegion(current?.maskRegion ?? current?.region, region)
          patch({ fusionAlignment: { ...data.fusionAlignment, [path]: region ? 'manual' : 'auto' },
            ...(region && { fusionRegions: { ...data.fusionRegions, [path]: {
              source: main, region, mask: keepMask ? current?.mask : undefined, maskRegion: keepMask ? region : undefined,
            } } }) })
        }}
        onAlignment={(path, mode) => patch({ fusionAlignment: { ...data.fusionAlignment, [path]: mode } })}
        onCrop={(path, selected) => patch({ fusionCropSelection: { ...data.fusionCropSelection, [path]: selected } })}
        onToggle={(path, enabled) => patch({ disabledFusionPatches: enabled ? disabledPatches.filter(value => value !== path) : [...disabledPatches, path] })}
        onFeather={value => patch(legacyFeather ? { feather: value } : { featherPixels: value })}
        onAdjustment={(path, adjustment) => patch({ fusionAdjustments: { ...data.fusionAdjustments, [path]: { stretch: false, ...adjustment } } })}
        onMask={(path, mask) => {
          const region = fusionPatches.find(item => item.path === path)?.region
          const saved = data.fusionRegions?.[path]
          if (region) patch({ fusionRegions: { ...data.fusionRegions, [path]: {
            source: main, region: saved?.source === main ? saved?.region : undefined, mask, maskRegion: region,
          } } })
        }}
        onOverlap={fusionOverlap => patch({ fusionOverlap })} onBlendMode={fusionBlendMode => patch({ fusionBlendMode })} />}
      {fusion && main && <NodeDialog title="标记图片区域" button={validRegion ? '编辑选区' : '选择区域'}>
        <RegionPicker key={main} path={main} value={region} pixels={fusion} onChange={region => patch({ region, regionSource: main, croppedPath: null })} />
      </NodeDialog>}
      {fusion && validRegion && main && <>
        <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
          const croppedPath = await api.editCanvasImage({ operation: 'crop', source: main, region })
          patch({ croppedPath, croppedSource: main }, false)
        })}>生成局部裁剪图</button>
        {data.croppedPath && data.croppedSource === main && <div className="canvas-tool-row">
          <NodeImage path={data.croppedPath} label="待修改局部" />
          <button type="button" disabled={action.busy} onClick={() => void action.run(async () => { await api.saveCanvasFiles([data.croppedPath!]) })}>下载局部图</button>
        </div>}
      </>}
      {!fusion && <>
        <div className="canvas-repair-source-row">
          <select aria-label="场景图来源" disabled={!allSceneImages.length} value={data.repairSceneSource ?? ''}
            onChange={event => patch({ repairSceneSource: event.target.value || undefined })}>
            <option value="">自动 · 场景图</option>
            {allSceneImages.map(path => <option key={path} value={path}>{fileName(path)}</option>)}
          </select>
          <select aria-label="产品参考图来源" disabled={!allSceneImages.length} value={data.repairProductSource ?? ''}
            onChange={event => patch({ repairProductSource: event.target.value || undefined })}>
            <option value="">自动 · 产品参考图</option>
            {allSceneImages.map(path => <option key={path} value={path}>{fileName(path)}</option>)}
          </select>
        </div>
        <div className="canvas-tool-row canvas-repair-region-bar">
          {main ? <NodeDialog title="标记图片区域" button={validRegion ? '编辑两侧区域' : '选择两侧区域'}>
            <RegionPicker key={main} path={main} value={region} pixels={false} onChange={nextRegion => patch({ region: nextRegion, regionSource: main })} />
          </NodeDialog> : <button type="button" disabled>选择两侧区域</button>}
          <button type="button" disabled={!validRegion} onClick={() => patch({ region: null })}>清除选区</button>
        </div>
        {modelFields}
        <details className="canvas-repair-advanced">
          <summary>高级设置</summary>
          <div className="canvas-node-tools">
            <RequestField data={data} patch={patch} label="补充要求" />
            <div className="canvas-tool-fields">{imageSizes(data, patch)}<QualityField value={data.quality} patch={patch} /></div>
          </div>
        </details>
      </>}
      {(!fusion || !data.fusionResultNodeId) && result.map((path, i) => <NodeImage key={path} path={path}
        label={`输出图片 ${i + 1}`} canDrag={data.canDragImage} />)}
      {(!fusion || !data.fusionResultNodeId) && result.length > 0 && <button type="button"
        onClick={() => void action.run(async () => { await api.saveCanvasFiles(result) })}>下载结果</button>}
    </div>
    <div className={`canvas-fusion-footer${fusionStatus === 'running' || fusionStatus === 'cancelling' ? ' is-running' : ''}`}>
      <NodeError error={action.error || currentTasks.find(task => task.status === 'failed')?.error || undefined} />
      {fusion && !missing && !action.error && <small role="status"><IconImageTool tool="info" size={13} />
        {fusionStatus === 'cancelling' ? '正在取消融合…' : fusionStatus === 'cancelled' ? '已取消融合'
          : action.busy ? '正在本地融合' : result.length ? '已输出完整图片，可继续局部修复' : '可以开始融合'}</small>}
      {submit}
      {(fusionStatus === 'running' || fusionStatus === 'cancelling') && <button type="button" disabled={fusionStatus === 'cancelling'}
        onClick={cancelFusion}>取消融合</button>}
    </div>
  </>

  return <>
    {retouch ? <div className="canvas-retouch-gallery">
      <div className="canvas-tool-row canvas-retouch-gallery-head">
        <span className="canvas-retouch-section-title">
          <strong>商品原图</strong>
          {batchRetouch && <span className="canvas-retouch-count-pill">{productIndex + 1} / {sources.length}</span>}
        </span>
        {!!sources.length && <div className="canvas-retouch-gallery-actions">
          <button type="button" className="canvas-retouch-mini-btn" onClick={chooseRetouchImage}>
            <IconImageTool tool="replace" size={12} />替换
          </button>
          <button type="button" className="canvas-retouch-mini-btn is-danger" onClick={() => {
            if (editRetouchInputs) patch({ retouchInputs: sources.filter((_, index) => index !== productIndex) })
            else data.onRetouchSourceChange?.()
          }}>
            <IconTrash size={12} />移除
          </button>
        </div>}
      </div>
      {sources[productIndex] ? <div className={batchRetouch ? 'canvas-retouch-gallery-preview is-batch' : 'canvas-retouch-gallery-preview'}>
        <NodeImage path={sources[productIndex]} label="商品原图" canDrag={data.canDragImage}
          onLoad={(width, height) => setRetouchSourceSize({ path: sources[productIndex], width, height })} />
        <span className="canvas-retouch-source-chip" title={sources[productIndex]}>{fileName(sources[productIndex])}</span>
      </div> : <button type="button" className="canvas-slot-empty canvas-retouch-empty" aria-label="添加商品原图" onClick={chooseRetouchImage}>
        <span className="canvas-retouch-empty-icon"><IconImageTool tool="replace" size={18} /></span>
        <span className="canvas-retouch-empty-title">添加商品原图</span>
        <small>点击选择文件，或连接左侧图片节点</small>
      </button>}
      {batchRetouch && <div className="canvas-retouch-gallery-thumbs">
        {sources.map((path, index) => <button key={`${path}/${index}`} type="button" aria-label={`查看商品图 ${index + 1}`}
          aria-pressed={index === productIndex} onClick={() => setRetouchIndex(index)}>
          <NodeImage path={path} label={fileName(path)} /><small>{index + 1}</small>
        </button>)}
      </div>}
    </div> : imageSlots}
    <>
      {clone && <>
        <span className="canvas-clone-caption">文案处理</span>
        <NodeChoices label="文案处理" values={data.textMode === '替换文案' || data.textMode === '智能适配'
          ? ['保持原文', '识别并修改', data.textMode] : ['保持原文', '识别并修改']}
          value={data.textMode ?? '保持原文'} disabled={pending || action.busy} onChange={textMode => patch({ textMode })} />
        {recognizesText && <CanvasCloneCopy paths={templates} copy={data.recognizedCopy} providers={recognition.providers}
          model={recognition.selection} action={action} disabled={pending} patch={patch} />}
        {!recognizesText && <label className="canvas-tool-check canvas-clone-marks">
          <span><IconImageTool tool="grid" size={14} />保留模板文案和图标</span>
          <input type="checkbox" role="switch" {...({ switch: '' } as Record<string, string>)} checked={data.keepMarks ?? true} disabled={pending || action.busy}
            onChange={event => patch({ keepMarks: event.target.checked })} />
        </label>}
        {(data.textMode === '替换文案' || data.request) &&
          <fieldset className="canvas-clone-draft" disabled={pending || action.busy}>
            <RequestField data={data} patch={patch} label={data.textMode === '替换文案' ? '替换文案' : '补充要求'} />
          </fieldset>}
        {cloneShowDetails && <CloneRunDetails id={cloneDetailsId} run={cloneRun} disabled={pending || action.busy}
          onRetry={index => {
            setCloneDetails({ state: 'running', open: true })
            if (data.onRetryClone) void action.run(() => data.onRetryClone!(index))
          }} />}
        <fieldset className="canvas-clone-settings" disabled={pending || action.busy}>
          {modelFields}
          <label>比例<select value={data.templateSize !== false ? 'template' : data.size ?? '1024x1024'}
            onChange={event => patch(event.target.value === 'template' ? { templateSize: true } : { templateSize: false, size: event.target.value })}>
            {CLONE_RATIOS.map(([size, label]) => <option key={size} value={size}>{label}</option>)}
            {data.size && !CLONE_RATIOS.some(([size]) => size === data.size) && <option value={data.size}>{data.size}</option>}
          </select></label>
          {options('分辨率', RESOLUTIONS, cloneResolution, renderResolution => patch({ renderResolution }))}
          {options('搭配方式', data.pairing === '逐一配对' ? [...CLONE_PAIRINGS, data.pairing] : CLONE_PAIRINGS,
            data.pairing ?? '一款多版', pairing => patch({ pairing }))}
        </fieldset>
        {data.quality && <fieldset className="canvas-clone-draft" disabled={pending || action.busy}>
          <details><summary>生成质量</summary><QualityField value={data.quality} patch={patch} /></details>
        </fieldset>}
      </>}
      {retouch && <div className="canvas-retouch-controls">
        <div className="canvas-retouch-field">
          <div className="canvas-retouch-field-head">
            <label htmlFor={retouchPresetId} className="canvas-retouch-label">精修方案</label>
            {data.retouchOverride && <span className="canvas-retouch-override-tag">已微调</span>}
          </div>
          <div className="canvas-retouch-preset">
            <select id={retouchPresetId} value={retouchName}
              onChange={event => patch({ preset: event.target.value, retouchOverride: null })}>
              {[...new Set([...RETOUCH_PRESETS, ...(data.retouchPresets ?? []).map(item => item.name), retouchName])]
                .map(item => <option key={item}>{item}</option>)}
            </select>
            <button type="button" className={`canvas-retouch-custom-btn${data.retouchOverride ? ' is-active' : ''}`}
              aria-expanded={customRetouch} onClick={() => setCustomRetouch(value => !value)}>
              <IconImageTool tool="settings" size={13} />自定义
            </button>
          </div>
        </div>
        <div className="canvas-retouch-toggles">
          <div className="canvas-retouch-field">
            <span className="canvas-retouch-label">背景处理</span>
            <NodeChoices label="背景" values={['保留背景', '白底']} value={data.whiteBackground ? '白底' : '保留背景'}
              onChange={value => patch({ whiteBackground: value === '白底' })} />
          </div>
          <div className="canvas-retouch-field">
            <span className="canvas-retouch-label">输出清晰度</span>
            <NodeChoices label="输出清晰度" values={RESOLUTIONS} value={retouchResolution}
              onChange={nextResolution => patch({ retouchResolution: nextResolution, retouchRatio, size: undefined })} />
          </div>
        </div>
        <div className="canvas-retouch-field">
          <div className="canvas-retouch-field-head">
            <label htmlFor={retouchRatioId} className="canvas-retouch-label">输出比例</label>
            <span id={retouchRatioHintId} className="canvas-retouch-size-hint">{retouchSizeHint}</span>
          </div>
          <select id={retouchRatioId} className="canvas-retouch-select" aria-describedby={retouchRatioHintId}
            value={retouchRatio}
            onChange={event => patch({ retouchRatio: event.target.value, retouchResolution, size: undefined })}>
            {RETOUCH_RATIO_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            {!RETOUCH_RATIO_OPTIONS.some(([value]) => value === retouchRatio) && (
              <option value={retouchRatio}>{retouchRatio}</option>
            )}
          </select>
        </div>
        <div className="canvas-retouch-model">
          {modelFields}
        </div>
        {data.quality && <details className="canvas-retouch-quality"><summary>生成质量</summary><QualityField value={data.quality} patch={patch} /></details>}
      </div>}
      {clone ? <div className={`canvas-clone-footer${missing ? '' : ' is-ready'}${cloneShowTasks ? ' has-tasks' : ''}`}>
        {cloneRun?.pending && <span className="canvas-clone-footer-state">
          <strong>{cloneRun.model}</strong><small>{cloneRun.submitting ? '正在提交' : '正在生成'}</small>
        </span>}
        {cloneShowTasks && <button type="button" title="查看复刻任务" className="canvas-clone-tasks"
          aria-expanded={Boolean(cloneShowDetails)} aria-controls={cloneShowDetails ? cloneDetailsId : undefined}
          onClick={() => setCloneDetails({ state: cloneRun.state, open: !cloneShowDetails })}>任务 <strong>{cloneRun.completed}/{cloneRun.rows.length}</strong></button>}
        {cloneRun?.pending ? <button type="button" className="canvas-clone-cancel"
          disabled={cloneRun.submitting || action.busy} onClick={() => {
            if (data.onCancelClone) void action.run(data.onCancelClone)
          }}>取消</button> : submit}
      </div> : submit}
      {data.retouchRun || cloneRun ? <NodeError error={action.error} /> : outcome}
    </>
  </>
}
