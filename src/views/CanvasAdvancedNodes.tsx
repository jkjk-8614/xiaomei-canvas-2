import { useWorkflowRunner } from './useWorkflowRunner'
import type { WorkflowJob } from './canvasWorkflowRun'
import { BATCH_GENERATION_TYPES, BATCH_MARKETS, BATCH_COPY_MODES, BATCH_LANGUAGES, BATCH_TYPOGRAPHIES, BATCH_MODEL_STYLES, BATCH_COLOR_RHYTHMS, BATCH_RATIOS, BATCH_RESOLUTIONS, CLONE_PAIRINGS, RETOUCH_PRESETS, cloneMissing } from './canvasCommerceOptions'
import { useLayoutEffect, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { Handle, Position, useUpdateNodeInternals, type Rect, type XYPosition } from '@xyflow/react'
import { api, type CanvasFusionAdjustment, type CanvasFusionBlend, type CanvasFusionOverlap, type CanvasMaskStroke, type CanvasRegion,
  type CanvasTimelineAudioSettings } from '../api'
import { IconArrowRight, IconCheck, IconImage, IconImageTool, IconPlus, IconTrash, IconX } from '../components/NavIcons'
import { canvasChatOptions, canvasImageEditProviders, canvasImageOptions } from '../providerCapabilities'
import { useWorkbench } from '../store'
import type { LocalFont, Provider, Task, TaskInput, TaskParams } from '../types'
import { canvasFileKind, canvasImageSlots, canvasPorts, fileName } from './canvasNodePorts'
import { CameraTool, CanvasTable, ImageSlots, ModelFields, NodeChoices, NodeDialog, NodeError, NodeImage, NodeMedia, NodePorts, NumberField, RegionPicker,
  type ConnectedInputs, type ModelConfig, type NodePatch, type PickCanvasImages } from './CanvasNodeTools'
import { CANVAS_IMAGE_RESOLUTIONS as RESOLUTIONS, defaultExpertLinks, expertGraphPosition, expertOrder, EXPERT_INPUT, EXPERT_OUTPUT, GUARD_MODES, sameCanvasRegion, sizedRatio, useCanvasMaskControls, useNodeAction,
  type Camera, type CanvasFusionAlignment, type CanvasFusionCrop, type CloneJob, type CloneRunState, type Expert, type ExpertLink, type GuardSettings, type Table } from './canvasNodeData'
import { ArchivedConnectionPorts } from './CanvasImportedMedia'
import { CanvasGuardMask, CanvasGuardSurface } from './CanvasGuardMask'
import { CanvasGuardSettings } from './CanvasGuardSettings'
import { CanvasExpertGraph } from './CanvasExpertGraph'
import { CanvasFusionSettings } from './CanvasFusionSettings'
import { CanvasBatchLoop } from './CanvasBatchLoop'
import { detailPaths, planWithReferences, summarizeReferencePlan, type ReferenceStudy, type StudyCache } from './detailReferences'
import { categories, parseDetailPlan, planningBrief, renderDetails, type DetailSettings } from './detailPlanner'
import { CanvasBatchOverview, type BatchScreenItem } from './CanvasBatchOverview'
import { CustomDetailEditor } from './CustomDetailEditor'
import { customRows } from './customDetailPlan'
import { BatchFontPicker } from './BatchFontPicker'
import { backgroundRule, localPlanFields, localText, simpleLocalPlanRule } from './batchTypography'
import './CanvasBatchNode.css'
import { CanvasCloneSlots, type CloneExcluded, type CloneProductRoles } from './CanvasCloneSlots'
import { CanvasCloneCopy, type CloneCopyByTemplate } from './CanvasCloneCopy'
import { CloneRunBadge, CloneRunDetails } from './CanvasCloneRun'
import { CanvasNodeImageEditor } from './CanvasImageCrop'
import { CanvasNodeResize, type CanvasNodeResizeData } from './CanvasNodeResize'
import { CanvasReversePromptNode, type ReversePromptNodeData } from './CanvasReversePromptNode'
import { CanvasStoryboard } from './CanvasStoryboard'
import { getModeTotalDuration, getOrderedOutputImages, normalizeStoryboardState, STORYBOARD_MODE_MAP } from './canvasStoryboardModel'
import { CanvasVideoNode } from './CanvasVideoNode'
import { formatChatElapsed } from './canvasChatUtils'
import { canvasNodeMinimumSize } from './canvasGraph'
import {
  appendLoopExtraImages,
  BATCH_LOOP_MAX_IMAGES,
  planBatchLoop,
  resolveBatchLoopImages,
  type BatchLoopJob,
  type BatchLoopSettings,
  type BatchLoopTask,

} from './batchLoopPlan'

type Screen = BatchScreenItem
type ArtworkJob = BatchLoopJob & Pick<TaskParams, 'localTypography'> & { size?: string }
type ExpertResult = { id?: string; name: string; text: string; inputText?: string; model?: string }
type ExpertRun = { id: string; completedAt: string; results: ExpertResult[] }
type RetouchPreset = { name: string; material: string; request: string; preserve: string }
type FusionRun = { prepared: Promise<string>; stop?: Promise<boolean>; disposed?: boolean }
export type RenderResultPrompt = { base: string; request: string }
export type RetouchSubmission = { lastTaskId: string } | { retouchSubmissionError: string }
export type RetouchResultState = { status: Task['status'] | 'submitting'; paths: string[]; error?: string }
export type BatchPaintDraft = {
  localTypography?: TaskParams['localTypography']
  title: string
  prompt: string
  referencePaths: string[]
  resultPath?: string
  size: string
  quality: TaskParams['quality']
  model?: ModelConfig
}

export type AdvancedData = Record<string, unknown> & CanvasNodeResizeData & ComponentProps<typeof CanvasNodeImageEditor>['data'] & {
  kind: string
  title: string
  connected: ConnectedInputs
  slotPaths?: ConnectedInputs
  upstreamText?: string
  upstreamWaitingLabel?: string
  pendingUpstreamNames?: string[]
  onStoryOutput?: (id: string, mode: string, ratio: string, images: import('./canvasStoryboardModel').StoryboardOutput[]) => void
  onFrameVideo?: (id: string, paths: string[], request: string) => void
  onEnsureUpstream?: () => Promise<{ upstreamText: string; imagePaths: string[]; connected: ConnectedInputs; replacements?: Map<string, string> } | null>
  onChange?: (id: string, patch: Record<string, unknown>, undoable?: boolean) => void
  onDelete?: (id: string) => void
  onAddFromResult?: (id: string, x: number, y: number, sourceHandle?: string) => void
  onRenderQueued?: (task: Task, prompt: RenderResultPrompt) => void
  onFusionResult?: (resultPath: string, sourcePath: string) => void
  onRetouchQueued?: (inputs: TaskInput[]) => ((index: number, submission: RetouchSubmission) => void) | undefined
  onRetouchSourceChange?: (path?: string) => void
  retouchRun?: RetouchResultState[]
  renderResultTaskId?: string
  canDragImage?: boolean
  pickCanvasImages?: PickCanvasImages
  camera?: Camera
  cameraView?: string
  table?: Table
  resultPath?: string
  colorResultKey?: string
  colorCycle?: boolean
  lastTaskId?: string
  taskIds?: string[]
  imageModel?: ModelConfig
  textModel?: ModelConfig
  outputText?: string
  size?: string
  renderRatio?: string
  renderResolution?: string
  followRenderSource?: boolean
  count?: number
  quality?: TaskParams['quality']
  strength?: number
  preserveLight?: boolean
  request?: string
  textMode?: string
  keepMarks?: boolean
  templateSize?: boolean
  pairing?: string
  cloneExcluded?: CloneExcluded
  cloneProductRoles?: CloneProductRoles
  recognizedCopy?: CloneCopyByTemplate
  cloneRun?: CloneRunState
  onRunClone?: (jobs: CloneJob[], workflow?: WorkflowJob) => Promise<void>
  onRetryClone?: (index: number) => Promise<void>
  onCancelClone?: () => Promise<void>
  activeTaskIds?: string[]
  preset?: string
  retouchOverride?: RetouchPreset
  retouchPresets?: RetouchPreset[]
  whiteBackground?: boolean
  retouchInputs?: string[]
  guardMode?: string
  guardSettings?: GuardSettings
  guardAngle?: string
  physicalSize?: string
  guardIncludeSize?: boolean
  region?: CanvasRegion
  regionSource?: string
  guardMask?: { source: string; strokes: CanvasMaskStroke[] }
  resultSource?: string
  fusionMode?: string
  feather?: number
  featherPixels?: number
  fusionSource?: string
  fusionRegions?: Record<string, { source: string; region?: CanvasRegion; mask?: CanvasMaskStroke[]; maskRegion?: CanvasRegion }>
  fusionAlignment?: Record<string, CanvasFusionAlignment>
  fusionCropSelection?: Record<string, string>
  fusionCropLinks?: Record<string, CanvasFusionCrop>
  fusionAdjustments?: Record<string, CanvasFusionAdjustment>
  fusionOverlap?: CanvasFusionOverlap
  fusionBlendMode?: CanvasFusionBlend
  disabledFusionPatches?: string[]
  repairSceneSource?: string
  repairProductSource?: string
  croppedPath?: string
  croppedSource?: string
  audio?: string[]
  clips?: string[]
  plannedClips?: {seconds?:number;start?:number}[]
  durations?: Record<string, number>
  clipStarts?: Record<string, number>
  audioOrder?: string[]
  audioSettings?: Record<string, CanvasTimelineAudioSettings>
  timelineSubtitle?: string
  width?: number
  height?: number
  canvasImages?: { path: string; label: string }[]
  experts?: Expert[]
  expertName?: string
  expertLinks?: ExpertLink[]
  expertPositions?: Record<string, XYPosition>
  expertResults?: ExpertResult[]
  expertRuns?: ExpertRun[]
  expertReview?: { next: number; signature: string; startedAt?: string }
  referencePaths?: string[]
  downstreamMode?: 'text_only' | 'text_and_image'
  screens?: Screen[]
  otherPlan?: { screens: Screen[]; studies: ReferenceStudy[]; open?: boolean }
  skuItems?: Screen[]
  skuExcludedPaths?: string[]
  giftNote?: string
  skuTemplatePath?: string
  batchOverviewOpen?: boolean
  batchOverviewWidth?: number
  batchOverviewOffset?: XYPosition
  batchOverviewHeight?: number
  batchRatio?: string
  batchCustomRatioW?: number
  batchCustomRatioH?: number
  batchResolution?: string
  batchCustomWidth?: number
  batchCustomHeight?: number
  batchOrder?: '同时生成' | '按顺序生成'
  batchLoop?: BatchLoopSettings
  batchLoopTasks?: BatchLoopTask[]
  loopPositionImages?: string[]
  loopRunning?: boolean

  onTriggerBatchLoop?: (id: string, fromPaintId?:string, workflow?:WorkflowJob) => Promise<void>
  onStopBatchLoop?: (id: string) => void
  hasLoopTarget?: boolean
  onDuplicateGroup?: (id: string) => void
  onSpawnBatchPaint?: (id: string, payload: BatchPaintDraft) => void
  onBatchStitched?: (id: string, resultPath: string, label?: string, placement?: Rect) => void
  onEnsureLoopPaint?: (id: string) => void
  productName?: string
  screenCount?: number
  detailCategory?: string
  analyzeReferences?: boolean
  detailStudies?: ReferenceStudy[]
  market?: string
  generationType?: string
  visual?: string
  textLanguage?: string
  typography?: string
  localFont?: LocalFont
  copyMode?: string
  styling?: string
  modelStyle?: string
  colorRhythm?: string
}

function selectedModel({ providerId, model }: ModelConfig) {
  if (!providerId) throw new Error('请先在 API 设置中添加支持生图的平台')
  if (!model) throw new Error('请选择或填写生图模型名称')
  return { providerId, model }
}

function selectedTextModel(providers: Provider[], selection?: ModelConfig) {
  const { providerId, model } = canvasChatOptions(providers, selection).selection
  if (!providerId || !model) throw new Error('请在 API 设置中添加对话平台并选择模型')
  return { providerId, model }
}

function options(label: string, values: string[], value: string | undefined, onChange: (value: string) => void) {
  return <label>{label}<select value={value ?? values[0]} onChange={event => onChange(event.target.value)}>
    {values.map(item => <option key={item}>{item}</option>)}</select></label>
}

function imageSizes(data: AdvancedData, patch: NodePatch) {
  return options('输出尺寸', ['1024x1024', '1536x1024', '1024x1536', '2048x2048', '2048x1152', '1152x2048', '4096x4096'],
    data.size, size => patch({ size }))
}

const IMAGE_QUALITY = { auto: '自动', low: '低', medium: '中', high: '高' } as const

function QualityField({ value, patch }: { value?: TaskParams['quality']; patch: NodePatch }) {
  return <label>生成质量<select value={value ?? ''} onChange={event => patch({ quality: event.target.value || undefined })}>
    <option value="">平台默认</option>
    {Object.entries(IMAGE_QUALITY).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
  </select></label>
}

function move<T>(list: T[], index: number, delta: number) {
  const updated = [...list]
  const [entry] = updated.splice(index, 1)
  updated.splice(index + delta, 0, entry)
  return updated
}

const modelOutputRule = '直接输出可供下游使用的内容。'

function RequestField({ data, patch, label, placeholder }: { data: AdvancedData; patch: NodePatch; label: string; placeholder?: string }) {
  return <label>{label}<textarea rows={3} value={data.request ?? ''} placeholder={placeholder}
    onChange={event => patch({ request: event.target.value })} /></label>
}

const RENDER_RATIOS = ['1:1', '4:5', '9:16', '16:9', '3:4']
const CLONE_RATIOS = [
  ['template', '跟随模板'], ['1024x1024', '1:1'], ['768x1024', '3:4'],
  ['768x960', '4:5'], ['576x1024', '9:16'], ['1024x576', '16:9'],
]
const RENDER_LIMITS = { image: 1, 'image:style': 1, 'image:product': 4 }
const SQUARE_SIZES = ['1024x1024', '2048x2048', '4096x4096']

function RetouchPresetEditor({ preset, onCancel, onApply }: {
  preset: RetouchPreset
  onCancel: () => void
  onApply: (preset: RetouchPreset, save: boolean) => void
}) {
  const [draft, setDraft] = useState(preset)
  const name = draft.name.trim()
  const apply = (save: boolean) => { if (name) onApply({ ...draft, name }, save) }
  return <div className="canvas-node-tools canvas-retouch-editor">
    <div className="canvas-retouch-editor-head">
      <strong>自定义精修方案</strong>
      <button type="button" className="canvas-retouch-ghost-btn" onClick={onCancel}>← 返回</button>
    </div>
    <div className="canvas-retouch-editor-grid">
      <label>
        <span>方案名称</span>
        <input autoFocus value={draft.name} required placeholder="例如：木质相框 · 柔光提质"
          onChange={event => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <label>
        <span>产品与材质</span>
        <input value={draft.material} placeholder="例如：胡桃木框、玻璃面、哑光纸芯"
          onChange={event => setDraft({ ...draft, material: event.target.value })} />
      </label>
    </div>
    <label>
      <span>想改善什么</span>
      <textarea rows={4} aria-label="想改善什么" value={draft.request}
        placeholder="描述期望优化的光影、质感、去反光、平整度或清晰度细节"
        onChange={event => setDraft({ ...draft, request: event.target.value })} />
    </label>
    <label>
      <span>必须保留什么</span>
      <textarea rows={2} aria-label="必须保留什么" value={draft.preserve}
        placeholder="例如：Logo、刻度文字、木纹走向、原有结构比例"
        onChange={event => setDraft({ ...draft, preserve: event.target.value })} />
    </label>
    <div className="canvas-tool-row canvas-retouch-editor-actions">
      <button type="button" className="canvas-retouch-ghost-btn" onClick={onCancel}>取消</button>
      <button type="button" disabled={!name} onClick={() => apply(false)}>修改方案</button>
      <button type="button" className="primary" disabled={!name} onClick={() => apply(true)}>保存方案</button>
    </div>
  </div>
}

function ColorTool({ data, patch, onPreview }: {
  data: AdvancedData
  patch: NodePatch
  onPreview?: (preview: { path: string; originalPath?: string }) => void
}) {
  const action = useNodeAction()
  const [failure, setFailure] = useState<{ key: string; message: string }>()
  const colorFailure = useRef(failure)
  useLayoutEffect(()=>{ colorFailure.current = failure },[failure])
  const patchRef = useRef(patch)
  useEffect(() => { patchRef.current = patch }, [patch])
  const source = data.connected.image?.[0] ?? data.slotPaths?.image?.[0]
  const reference = data.connected['image:reference']?.[0] ?? data.slotPaths?.['image:reference']?.[0]
  const strength = data.strength ?? 80
  const preserveLight = data.preserveLight ?? true
  const key = source && reference && !data.colorCycle ? JSON.stringify(['lab-d65', source, reference, strength, preserveLight]) : undefined
  useWorkflowRunner(async job=>{
    if (!key) throw Error('请连接待恢复图和配色参考图')
    await job.wait(()=>{
      if (colorFailure.current?.key === key) throw Error(colorFailure.current.message)
      return job.read().data.colorResultKey === key && !!job.read().data.resultPath
    })
  })
  const result = key && key === data.colorResultKey ? data.resultPath : undefined
  const [retry, setRetry] = useState(0)
  const error = !result && key && failure?.key === key ? failure.message : ''

  useEffect(() => {
    if (result) return
    if (data.resultPath) patchRef.current({ resultPath: undefined, colorResultKey: undefined }, false)
    if (!key || !source || !reference) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void api.editCanvasImage({ operation: 'color', source, reference, strength: strength / 100, preserve_light: preserveLight })
        .then(resultPath => {
          if (!cancelled) patchRef.current({ resultPath, colorResultKey: key }, false)
        }).catch(reason => {
          if (!cancelled) setFailure({ key, message: reason instanceof Error ? reason.message : String(reason) })
        })
    }, 240)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [data.resultPath, key, preserveLight, reference, result, retry, source, strength])

  function pick(slot: 'image' | 'image:reference') {
    if (data.connected[slot]?.length) return
    const apply = (paths: string[]) => patch({ slotPaths: { ...data.slotPaths, [slot]: paths } })
    if (data.pickCanvasImages) data.pickCanvasImages(data.slotPaths?.[slot] ?? [], 1, apply)
    else void action.run(async () => {
      const [path] = await api.pickImageFiles(false)
      if (path) apply([path])
    })
  }

  const status = data.colorCycle ? '断开循环连线后可开始还原' : result ? '已完成，已保存到本地' : key ? '正在还原…'
    : source ? '还需连接参考图片' : reference ? '还需连接待修复图片' : '连接两张图片后开始还原'
  const preview = result || source
  const openPreview = () => {
    if (!preview || !onPreview) return
    onPreview({ path: preview, originalPath: result ? source : undefined })
  }
  return <>
    <div className={`canvas-color-preview${source ? ' has-source' : ''}${result ? ' has-result' : ''}`}>
      {preview ? <>
        <button
          type="button"
          className="canvas-color-preview-button"
          title="双击放大预览"
          aria-label={result ? '放大预览色彩还原结果' : '放大预览待修复图片'}
          aria-haspopup="dialog"
          onClick={event => {
            if (event.detail !== 0) return
            event.stopPropagation()
            openPreview()
          }}
          onDoubleClick={event => {
            event.stopPropagation()
            openPreview()
          }}
        >
          <NodeImage path={preview} label={result ? '调色预览' : '待修复图'} canDrag={data.canDragImage} />
        </button>
        <span className="canvas-color-preview-label">{result ? '输出' : '待修复'}</span>
      </>
        : <div className="canvas-color-empty"><IconImageTool tool="replace" size={23} /><strong>连接待修复图片</strong>
          <small>从左侧第一个输入端口接入</small></div>}
      <Handle type="target" position={Position.Left} id="image" title="输入待修复图"
        className={`xm-handle canvas-color-port${data.connected.image?.length ? ' is-linked' : ''}`} />
      <button type="button" className="canvas-color-port-label" aria-label="选择待修复图" onClick={() => pick('image')}>待修复</button>
    </div>
    <div className="canvas-color-strength">
      <Handle type="target" position={Position.Left} id="image:reference" title="输入配色参考图"
        className={`xm-handle canvas-color-port${data.connected['image:reference']?.length ? ' is-linked' : ''}`} />
      <button type="button" className="canvas-color-port-label" aria-label="选择配色参考图" onClick={() => pick('image:reference')}>参考</button>
      <label><span>还原强度 <strong>{strength}%</strong></span>
        <input type="range" aria-label="还原强度" min={0} max={100} value={strength}
          style={{ '--strength-percent': `${strength}%` } as CSSProperties}
          onChange={event => patch({ strength: event.target.valueAsNumber })} /></label>
    </div>
    <label className="canvas-tool-check"><input type="checkbox" checked={preserveLight}
      onChange={event => patch({ preserveLight: event.target.checked })} />保持原有明暗</label>
    {error ? <div className="canvas-tool-row"><NodeError error={error} />
      <button type="button" onClick={() => { setFailure(undefined); setRetry(value => value + 1) }}>重试</button></div>
      : <small className="canvas-color-status" role="status"><IconImageTool tool="info" size={13} />{status}</small>}
    <NodeError error={action.error} />
  </>
}

function retouchSourcePaths(data: AdvancedData) {
  const connected = data.connected?.image
  return data.retouchInputs ?? (connected?.length ? connected : data.slotPaths?.image ?? [])
}

function ImageOperation({ id, data, patch, guardFull = false }: { id: string; data: AdvancedData; patch: NodePatch; guardFull?: boolean }) {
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
  const [customRetouch, setCustomRetouch] = useState(false)
  const [retouchIndex, setRetouchIndex] = useState(0)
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
  async function queue(references: string[][], makePrompt: (paths: string[]) => string, renderPrompt?: RenderResultPrompt) {
    if (pending) return
    const model = selectedModel(imageOptions.selection)
    const taskInput = (referencePaths: string[], size: string): TaskInput => ({
      kind: 'image2image', ...model, referencePaths, prompt: makePrompt(referencePaths),
      params: { size, n: data.count ?? 1, quality: data.quality },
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
        const inputs = references.map(paths => taskInput(paths, data.size ?? '4096x4096'))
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
        if (render && (!data.size || data.renderRatio || data.renderResolution || data.followRenderSource !== undefined)) {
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
  const productIndex = Math.min(retouchIndex, sources.length - 1)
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
        <NodeImage path={sources[productIndex]} label="商品原图" canDrag={data.canDragImage} />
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
            <span className="canvas-retouch-label">精修方案</span>
            {data.retouchOverride && <span className="canvas-retouch-override-tag">已微调</span>}
          </div>
          <div className="canvas-retouch-preset">
            <select aria-label="精修方案" value={retouchName}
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
            {data.size && !SQUARE_SIZES.includes(data.size) ? (
              <select aria-label="输出清晰度" value={data.size} onChange={event => patch({ size: event.target.value })}>
                {SQUARE_SIZES.map((size, i) => <option key={size} value={size}>{RESOLUTIONS[i]}</option>)}
                <option value={data.size}>{data.size}</option>
              </select>
            ) : (
              <NodeChoices label="输出清晰度" values={SQUARE_SIZES} value={data.size ?? '4096x4096'}
                display={size => RESOLUTIONS[SQUARE_SIZES.indexOf(size)] ?? size}
                onChange={size => patch({ size })} />
            )}
          </div>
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

function ExpertTool({ data, patch }: { data: AdvancedData; patch: NodePatch }) {
  const providers = useWorkbench(state => state.providers)
  const skills = useWorkbench(state => state.skills)
  const action = useNodeAction()
  const experts = data.experts ?? []
  const links = data.expertLinks ?? defaultExpertLinks(experts)
  const [open, setOpen] = useState(false)
  const [selectedId, setSelectedId] = useState(() =>
    (data.expertReview && data.expertResults?.[data.expertReview.next - 1]?.id) || EXPERT_INPUT)
  const [runId, setRunId] = useState('')
  const selected = experts.find(expert => expert.id === selectedId)
  const chat = canvasChatOptions(providers, selected?.model ?? data.textModel)
  const [runningExpert, setRunningExpert] = useState<string>()
  const references = [...new Set([...(data.connected.image ?? []), ...(data.referencePaths ?? [])])]
  const files = data.connected.file ?? []
  const viewedRun = data.expertRuns?.find(run => run.id === runId)
  const viewedResults = viewedRun?.results ?? data.expertResults ?? []
  const resultsById = Object.fromEntries(viewedResults.flatMap(result => result.id ? [[result.id, result]] : []))
  const planningLocked = action.busy
  const taskPreview = [data.request, data.upstreamText].filter(Boolean).join('\n')
  const latestOutput = viewedRun ? viewedRun.results.at(-1)?.text : data.outputText
  const pendingReview = data.expertReview && data.expertResults?.at(data.expertReview.next - 1)
  const runStatus = action.busy ? '运行中' : action.error ? '运行失败' : pendingReview ? '待审阅'
    : data.outputText ? '已完成' : '未运行'
  const savedPositions = data.expertPositions ?? {}
  const oldPositions = experts.length > 0 && Object.entries(savedPositions).every(([id, position]) => {
    const index = experts.findIndex(expert => expert.id === id)
    return index >= 0 && position.x === 36 + (index + 1) * 216 && position.y === 130
  })
  const positions = oldPositions ? {} : savedPositions

  function addExpert(source?: string, position?: XYPosition) {
    let number = experts.length + 1
    while (experts.some(expert => expert.name === `专家 ${number}`)) number++
    const expert: Expert = { id: crypto.randomUUID(), name: `专家 ${number}`, instructions: '' }
    const previous = source ? links.find(link => link.source === source) : links.find(link => link.target === EXPERT_OUTPUT)
    const upstream = source ?? previous?.source
    const next = links.filter(link => link !== previous)
    if (upstream) next.push({ source: upstream, target: expert.id })
    if (previous) next.push({ source: expert.id, target: previous.target })
    const output = positions[EXPERT_OUTPUT]
    const newPosition = position ?? (output && { x: output.x - 60, y: output.y + 140 })
    const nextPositions = { ...positions }
    if (position && !output) nextPositions[EXPERT_OUTPUT] = expertGraphPosition(EXPERT_OUTPUT, experts.length)
    if (newPosition) nextPositions[expert.id] = newPosition
    patch({
      experts: [...experts, expert],
      expertLinks: next,
      expertPositions: nextPositions,
    })
    setSelectedId(expert.id)
  }

  function removeExpert(id: string) {
    const incoming = links.find(link => link.target === id)
    const outgoing = links.find(link => link.source === id)
    const remaining = links.filter(link => link.source !== id && link.target !== id)
    if (incoming && outgoing) remaining.push({ source: incoming.source, target: outgoing.target })
    const nextPositions = { ...positions }
    delete nextPositions[id]
    patch({ experts: experts.filter(expert => expert.id !== id), expertLinks: remaining, expertPositions: nextPositions })
    setSelectedId(EXPERT_INPUT)
  }

  function editExpert(id: string, update: Partial<Expert>) {
    patch({ experts: experts.map(expert => expert.id === id ? { ...expert, ...update } : expert) })
  }

  function editReview(text: string) {
    patch({ expertResults: data.expertResults?.map((result, index) =>
      index === (data.expertReview?.next ?? 0) - 1 ? { ...result, text } : result) }, false)
  }

  async function run(continueReviewed = false, signal?:AbortSignal) {
    setRunId('')
    if (!experts.length) throw new Error('请打开编排并添加至少一位专家')
    const route = expertOrder(experts, links)
    const documents = await Promise.all(files.map(async path => `${fileName(path)}\n${await api.readCanvasTableFile(path)}`))
    const task = [data.request, data.upstreamText, ...documents].filter(Boolean).join('\n').trim()
    if (!task && !references.length) throw new Error('请填写任务要求或连接上游素材')
    const plan = route.map(expert => {
      const skill = skills.find(item => item.id === expert.skillId)
      if (expert.skillId && !skill) throw new Error(`${expert.name}关联的 Skill 已移除，请重新选择`)
      const systemPrompt = [skill?.systemPrompt ?? expert.instructions, expert.role, expert.deliverable && `交付要求：${expert.deliverable}`]
        .filter(Boolean).join('\n\n')
      if (!systemPrompt.trim()) throw new Error(`请为${expert.name}填写职责或选择 Skill`)
      return { expert, systemPrompt, model: selectedTextModel(providers, expert.model ?? data.textModel) }
    })
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([plan, task, references])))
    const signature = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('')
    const start = continueReviewed ? data.expertReview?.next : 0
    if (start === undefined || (continueReviewed && data.expertReview?.signature !== signature)) {
      throw new Error('工作流或上游素材已变更，请结束审阅后重新运行')
    }
    const results = continueReviewed ? (data.expertResults ?? []).slice(0, start) : []
    const startedAt = (continueReviewed && data.expertReview?.startedAt) || new Date().toISOString()
    patch({ expertResults: [...results], ...(!continueReviewed && { expertReview: null }) }, false)
    try {
      for (let index = start; index < plan.length; index++) {
        signal?.throwIfAborted()
        const { expert, model, systemPrompt } = plan[index]
        setRunningExpert(expert.id)
        const userPrompt = [task || '分析所连接的参考图。', ...results.map(item => `${item.name}\n${item.text}`)].join('\n\n')
        const reply = await api.runMultimodalChat({ ...model, systemPrompt,
          userPrompt, imagePaths: references })
        if (!reply.reply.trim()) throw new Error(`${expert.name}未返回结果，请检查模型后重试`)
        results.push({ id: expert.id, name: expert.name, text: reply.reply, inputText: userPrompt, model: model.model })
        patch({ expertResults: [...results] }, false)
        if (expert.review && !signal) {
          patch({ expertReview: { next: index + 1, signature, startedAt } }, false)
          setSelectedId(expert.id)
          return
        }
      }
      patch({
        outputText: results.at(-1)?.text ?? '', expertReview: null,
        expertRuns: [{ id: crypto.randomUUID(), completedAt: new Date().toISOString(), results }, ...(data.expertRuns ?? [])].slice(0, 20),
      }, false)
    } finally {
      setRunningExpert(undefined)
    }
  }
  const badges = Object.fromEntries(experts.map(expert => [expert.id,
    runningExpert === expert.id ? '运行中' : resultsById[expert.id] ? '已完成'
      : !viewedRun && (pendingReview || action.busy) ? '等待上游' : '']))
  const descriptions = Object.fromEntries(experts.map(expert => {
    const skill = skills.find(item => item.id === expert.skillId)?.name
    const model = resultsById[expert.id]?.model ?? expert.model?.model
      ?? (badges[expert.id] && canvasChatOptions(providers, data.textModel).selection.model)
    return [expert.id, [skill ?? '未选择 Skill', model || '未选择模型'].join(' · ')]
  }))
  useWorkflowRunner(async job=>{
    if (action.busy) throw Error('专家协作正在运行')
    await action.run(()=>run(false,job.signal),true)
  })
  const name = data.expertName ?? data.title
  const runAction = (label: string) => <button type="button" className="primary canvas-expert-run" disabled={action.busy}
    onClick={() => void action.run(() => run())}>
    <IconImageTool tool="play" size={13} />{action.busy ? '专家协作中…' : data.expertReview ? '从头运行' : label}
  </button>

  return <>
    <label>任务要求<textarea rows={3} value={data.request ?? ''} disabled={planningLocked}
      placeholder="填写任务，或连接上游文字、图片和文件"
      onChange={event => patch({ request: event.target.value })} /></label>
    <div className="canvas-expert-result" role="status">
      {runningExpert ? `${experts.find(expert => expert.id === runningExpert)?.name ?? '专家'}运行中…`
        : data.expertReview ? '待审阅 · ' + (pendingReview?.name ?? '打开编排查看结果') : data.outputText
          || (experts.length ? '打开编排，查看专家和连线。' : '添加专家并连接流程。')}
    </div>
    {(!!references.length || data.downstreamMode === 'text_and_image') &&
      options('下游输出', ['仅文本', '文本与参考图'], data.downstreamMode === 'text_and_image' ? '文本与参考图' : '仅文本',
        label => patch({ downstreamMode: label === '文本与参考图' ? 'text_and_image' : 'text_only' }))}
    <div className="canvas-expert-card-actions">
    <NodeDialog title="专家协作流程" className="canvas-expert-dialog" button="打开编排" onOpenChange={setOpen} closeIcon
      icon={<IconImageTool tool="workflow" size={14} />}
      heading={<><span className="expert-icon"><IconImageTool tool="flow" size={19} /></span>
        <input aria-label="流程名称" value={name} placeholder="专家协作" disabled={planningLocked}
          onChange={event => patch({ expertName: event.target.value })} /></>}
      actions={<><span className="expert-run-status" data-status={runStatus} role="status">{runStatus}</span>
        <button type="button" disabled={planningLocked} onClick={() => addExpert()}><span aria-hidden="true">＋</span>添加专家</button>
        {runAction('运行流程')}</>}>
      {open && <>
        <CanvasExpertGraph experts={experts} links={links} positions={positions} active={selectedId}
          busy={planningLocked} badges={badges} descriptions={descriptions} task={taskPreview} output={latestOutput ?? ''}
          onSelect={setSelectedId} onInsert={addExpert}
          onLinks={expertLinks => patch({ expertLinks })}
          onMove={(id, position) => patch({ expertPositions: { ...positions, [id]: position } })}
          history={<label>运行记录<select value={runId} data-has-history={!!(data.expertRuns?.length || pendingReview)}
            onChange={event => setRunId(event.target.value)}>
            <option value="">{pendingReview && data.expertReview?.startedAt
              ? `${new Date(data.expertReview.startedAt).toLocaleString()} · 待审阅` : '最近运行'}</option>
            {data.expertRuns?.map(run => <option value={run.id} key={run.id}>{new Date(run.completedAt).toLocaleString()} · 已完成</option>)}
          </select></label>}
          inspector={<aside className="canvas-node-tools expert-inspector" aria-label="流程设置">
            {selected ? <>
              <div className="expert-inspector-head"><strong>专家设置</strong>
                <button type="button" disabled={planningLocked} onClick={() => removeExpert(selected.id)}>删除专家</button></div>
              <fieldset disabled={planningLocked} className="canvas-node-tools">
                <label>名称<input value={selected.name} onChange={event => editExpert(selected.id, { name: event.target.value })} /></label>
                <label>Skill<select value={selected.skillId ?? ''} onChange={event => editExpert(selected.id, {
                  skillId: event.target.value || undefined, instructions: '',
                })}>
                  <option value="">{selected.instructions ? '已保存的 Skill 指令' : '选择 Skill'}</option>
                  {skills.map(skill => <option key={skill.id} value={skill.id}>{skill.name}</option>)}
                </select></label>
                <ModelFields label="对话" labels={['API 平台', '聊天模型']} providers={chat.providers} value={chat.selection}
                  onChange={model => editExpert(selected.id, { model })} />
                <label>职责<textarea rows={4} value={selected.role ?? ''} placeholder="这一位专家具体负责什么"
                  onChange={event => editExpert(selected.id, { role: event.target.value })} /></label>
                <label>交付要求<textarea rows={3} value={selected.deliverable ?? ''} placeholder="例如：输出问题清单和修改建议"
                  onChange={event => editExpert(selected.id, { deliverable: event.target.value })} /></label>
                <label className="canvas-tool-check"><input type="checkbox" checked={selected.review ?? false}
                  onChange={event => editExpert(selected.id, { review: event.target.checked })} />完成后暂停，等待我审阅</label>
              </fieldset>
              {badges[selected.id] && <section className="expert-inspector-result">
                <strong>{viewedRun ? '历史结果' : '本次结果'} · {badges[selected.id]}</strong>
                {resultsById[selected.id]?.inputText && <details><summary>查看交给这位专家的文字</summary>
                  <pre>{resultsById[selected.id].inputText}</pre></details>}
                {!viewedRun && pendingReview?.id === selected.id ? <>
                  <textarea aria-label="审阅结果" rows={4} placeholder="完成后可在这里修改结果"
                    value={pendingReview.text} disabled={action.busy} onChange={event => editReview(event.target.value)} />
                  <button type="button" className="primary" disabled={action.busy}
                    onClick={() => void action.run(() => run(true))}>从这里继续</button>
                </> : <textarea aria-label="专家结果" rows={4} readOnly placeholder="完成后在这里查看结果"
                  value={resultsById[selected.id]?.text ?? ''} />}
              </section>}
            </> : selectedId === EXPERT_OUTPUT ? <><strong>输出</strong>
              <pre>{latestOutput || '运行完成后显示最终结果'}</pre></> :
              <><strong>输入</strong><pre>{taskPreview || '在节点中填写任务或连接上游素材'}</pre>
                <span>{references.length} 张参考图 · {files.length} 个文件</span></>}
          </aside>} />
        <NodeError error={action.error} />
      </>}
    </NodeDialog>
      {runAction('运行')}
    </div>
    {data.expertResults?.map(({ name, text }, index) => <details key={index}><summary>{name}</summary><pre>{text}</pre></details>)}
    <NodeError error={action.error} />
  </>
}

function BatchCompactNumber({ label, value, min, max, step = 1, disabled, onChange }: {
  label: string; value: number; min: number; max?: number; step?: number; disabled?: boolean; onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState<string>()
  return (
    <input
      type="number"
      className="canvas-batch-compact-num"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={draft ?? value}
      onChange={event => {
        setDraft(event.currentTarget.value)
        const next = event.currentTarget.valueAsNumber
        if (Number.isFinite(next) && event.currentTarget.validity.valid) onChange(next)
      }}
      onBlur={() => setDraft(undefined)}
    />
  )
}

function BatchImageSlotRow({
  slotKey,
  label,
  linkedPaths,
  localPaths,
  locked,
  canDragImage,
  trailing,
  onPickCanvasImages,
  onChangeLocal,
}: {
  slotKey: string
  label: string
  linkedPaths: string[]
  localPaths: string[]
  locked: boolean
  canDragImage?: boolean
  trailing?: ReactNode
  onPickCanvasImages?: PickCanvasImages
  onChangeLocal: (paths: string[]) => void
}) {
  const action = useNodeAction()
  const isLinked = linkedPaths.length > 0
  const paths = isLinked ? linkedPaths : localPaths

  function handleAdd() {
    if (locked || isLinked) return
    if (onPickCanvasImages) {
      onPickCanvasImages(localPaths, 20, onChangeLocal)
      return
    }
    void action.run(async () => {
      const picked = await api.pickImageFiles(true)
      if (picked.length) onChangeLocal([...new Set([...localPaths, ...picked])])
    })
  }

  return (
    <div className="canvas-batch-slot-row">
      <Handle
        id={slotKey}
        type="target"
        position={Position.Left}
        title={`连接${label}`}
        className="xm-handle canvas-batch-inline-port"
      />
      <div className="canvas-batch-slot-label">
        <strong>{label}</strong>
        <small>{isLinked ? `已连 ${paths.length}` : `${paths.length} 张`}</small>
      </div>
      <div className="canvas-batch-slot-items">
        {paths.map((path, index) => (
          <div className="canvas-batch-slot-thumb" key={`${path}-${index}`} title={fileName(path)}>
            <NodeImage path={path} label={`${label} ${index + 1}`} canDrag={canDragImage} thumbnail />
            {!isLinked && !locked && (
              <button
                type="button"
                className="canvas-batch-slot-thumb-remove"
                aria-label={`移除${label} ${index + 1}`}
                onClick={() => onChangeLocal(localPaths.filter((_, i) => i !== index))}
              >
                <IconX size={9} />
              </button>
            )}
          </div>
        ))}
        {!isLinked && (
          <button
            type="button"
            className="canvas-batch-add-tile"
            aria-label={`添加${label}`}
            title={`添加${label}`}
            disabled={locked || action.busy}
            onClick={handleAdd}
          >
            <IconPlus size={14} />
          </button>
        )}
      </div>
      {trailing && <div className="canvas-batch-slot-trailing">{trailing}</div>}
      <NodeError error={action.error} />
    </div>
  )
}

function BatchPlanElapsed({ startedAt }: { startedAt: number }) {
  const [seconds, setSeconds] = useState(() => Math.floor((performance.now() - startedAt) / 1000))
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])
  return <time dateTime={`PT${seconds}S`}>{formatChatElapsed(seconds)}</time>
}

function batchSources(connected: ConnectedInputs, local?: ConnectedInputs, skuTemplatePath?: string) {
  const paths = (port: string) => connected[port]?.length ? connected[port] : local?.[port] ?? []
  return {
    products: paths('image'),
    references: paths('image:reference'),
    gifts: paths('image:gift'),
    activeSkuTemplate: skuTemplatePath ?? connected['image:style']?.[0] ?? '',
  }
}

function addNewSkuProducts(items: Screen[], products: string[], excluded: string[] | undefined, productName: string | undefined): Screen[] {
  const used = new Set([...items.map(item => item.skuImagePath), ...(excluded ?? [])])
  const additions = [...new Set(products)].filter(path => !used.has(path)).map((path, index) => {
    const name = fileName(path).replace(/\.[^.]+$/, '') || `SKU ${items.length + index + 1}`
    return {
      headline: name,
      prompt: `${productName ? `${productName} - ` : ''}${name} 规格主展示图，清晰呈现商品主体与卖点标签，整体构图干净统一。`,
      skuImagePath: path,
    }
  })
  return additions.length ? [...items, ...additions] : items
}

function BatchLoopTool({ id, data, patch, action }: { id: string; data: AdvancedData; patch: NodePatch; action: ReturnType<typeof useNodeAction> }) {
  const tasksById = useWorkbench(state => state.tasksById)
  const { products, references, gifts } = useMemo(() => batchSources(data.connected, data.slotPaths), [data.connected, data.slotPaths])
  const sequential = data.batchOrder === '按顺序生成'
  const loop = data.batchLoop ?? {}
  const loopTasks = data.batchLoopTasks ?? []
  const connectedLoopImages = useMemo(
    () => [...new Set([...products, ...references, ...gifts])],
    [products, references, gifts],
  )
  const loopImages = useMemo(() => resolveBatchLoopImages({
    connectedImages: connectedLoopImages,
    positionImages: data.loopPositionImages,
    extraImages: loop.extraImages,
    sortByPosition: loop.sortByPosition,
    reverseOrder: loop.reverseOrder,
  }), [connectedLoopImages, data.loopPositionImages, loop.extraImages, loop.sortByPosition, loop.reverseOrder])
  const loopJobs = planBatchLoop(loop, loopImages, [data.request, data.upstreamText].filter(Boolean).join('\n').trim())
  const running = Boolean(data.loopRunning) || loopTasks.some(entry => {
    const task = tasksById[entry.taskId]
    return task?.status === 'queued' || task?.status === 'running'
  })
  const locked = action.busy || running
  const stop = () => data.onStopBatchLoop?.(id)
  async function generateLoop(job?: WorkflowJob) {
    if (!data.onTriggerBatchLoop) throw Error('请把批量执行节点连接到下游绘画节点')
    await data.onTriggerBatchLoop(id, undefined, job)
  }
  useWorkflowRunner(async job => {
    if (locked) throw Error('批量任务正在运行')
    job.signal.addEventListener('abort', stop, { once: true })
    try {
      await action.run(() => generateLoop(job), true)
    } finally {
      job.signal.removeEventListener('abort', stop)
    }
  })

  function handleAddLoopLocalImages() {
    if (locked) return
    void action.run(async () => {
      const picked = await api.pickImageFiles(true)
      if (!picked.length) return
      patch({ batchLoop: { ...loop, ...appendLoopExtraImages(loop, connectedLoopImages, picked) } })
    })
  }

  function handlePickLoopCanvasImages() {
    if (locked || !data.pickCanvasImages) return
    const existingExtra = loop.extraImages ?? []
    const maxManual = Math.max(1, BATCH_LOOP_MAX_IMAGES - connectedLoopImages.length)
    data.pickCanvasImages(existingExtra, maxManual, picked => {
      const connectedSet = new Set(connectedLoopImages)
      const nextExtra = [...new Set(picked.filter(path => Boolean(path) && !connectedSet.has(path)))].slice(0, maxManual)
      const addedSet = new Set(nextExtra)
      patch({
        batchLoop: {
          ...loop,
          extraImages: nextExtra,
          selectionMode: 'check',
          excludedImages: (loop.excludedImages ?? []).filter(path => !addedSet.has(path)),
        },
      })
    })
  }

  return (
    <CanvasBatchLoop
      settings={loop}
      imagePaths={loopImages}
      connectedImagePaths={connectedLoopImages}
      jobs={loopJobs}
      tasksById={tasksById}
      runs={loopTasks}
      sequential={sequential}
      locked={locked}
      running={running}
      waitingLabel={data.upstreamWaitingLabel}
      error={action.error}
      hasLoopTarget={data.hasLoopTarget}
      onChange={change => patch({ batchLoop: { ...loop, ...change } })}
      onOrderChange={batchOrder => patch({ batchOrder })}
      onRun={() => void action.run(generateLoop)}
      onStop={stop}
      onEnsureLoopPaint={data.onEnsureLoopPaint ? () => data.onEnsureLoopPaint?.(id) : undefined}
      onAddLocalImages={handleAddLoopLocalImages}
      onPickCanvasImages={data.pickCanvasImages ? handlePickLoopCanvasImages : undefined}
    />
  )
}

function BatchTool({ id, data, patch, action }: { id: string; data: AdvancedData; patch: NodePatch; action: ReturnType<typeof useNodeAction> }) {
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
  const copyMode = data.copyMode ?? (isDetail ? '每屏需要文案' : '每屏可加短标题')
  const localFont = data.localFont
  const lettering = (item: Screen) => localText(item, localFont, isSku ? '每屏需要文案' : copyMode, data.styling ?? '中等')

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
  const batchRatioValue = data.batchRatio ?? (isDetail && !data.size ? '9:16' : '1:1')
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
    if (!replace && customPlan && settings.count === screens.length) {
      patch({ batchOverviewOpen: true }, false)
      return
    }
    if (!replace && screens.length) {
      setReplacePlan(true)
      return
    }
    setReplacePlan(false)
    const rows = customRows(settings, data.request ?? '', data.upstreamText)
    patch({ screens: composeScreens(rows, settings), detailStudies: [], batchOverviewOpen: true })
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
        data.visual].filter(Boolean).join('\n')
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
  async function submitBatch(jobs: ArtworkJob[], submit: (job: ArtworkJob, concurrent: boolean) => Promise<Task>, record: (position: number, taskId: string) => Record<string, unknown>) {
    const copy = jobs.flatMap(job => job.localTypography ? [job.localTypography] : [])
    if (copy.length) await api.checkCanvasFonts(copy)
    const ids = [...(data.taskIds ?? [])]
    submittedBatchIds.current = []
    stopBatch.current = false
    setRunningBatch(true)
    try {
      for (const [position, job] of jobs.entries()) {
        if (stopBatch.current) break
        workflow.current?.signal.throwIfAborted()
        const task = await submit(job, !sequential && jobs.length > 1)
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

  function localArtworkJob(item: Screen, goods: string[], extras: string[], upstreamText?: string, protection?: string): ArtworkJob {
    const localTypography = lettering(item)
    const useMask = protection && (item.detail?.visible ?? true)
    const paths = [...new Set([...goods, ...extras, ...(useMask ? [protection] : [])])]
    const prompt = [
      isSku && data.productName && `商品：${data.productName}`,
      isSku && data.giftNote && `共用赠品说明：${data.giftNote}`,
      !isSku && !item.detail && data.visual,
      !isSku && !item.detail && data.modelStyle && `人物模特：${data.modelStyle}。`,
      !isSku && !item.detail && data.colorRhythm && `色彩节奏：${data.colorRhythm}。`,
      upstreamText && !item.detail?.manual && '上游资料仅供核对商品外观，不印出文字。\n' + upstreamText,
      !item.detail && goods.length && `前 ${goods.length} 张是商品外观依据，保持结构和标识。`,
      extras.length && `随后 ${extras.length} 张为共用赠品素材，自然组合排版。`,
      item.prompt,
      useMask && '末图为保护标记，保持标记处的形状和边缘。',
      (!item.detail || item.detail.manual) && backgroundRule(item.detail?.textPosition ?? item.textPosition,
        !!localTypography || (!isSku && copyMode === '预留文案区域')),
    ].filter(Boolean).join('\n')
    return { paths, prompt, localTypography }
  }

  function artworkSubmitter(model: ReturnType<typeof selectedModel>) {
    return (job: ArtworkJob, concurrentBatch: boolean) => api.createTask({
      kind: job.paths.length ? 'image2image' : 'text2image',
      ...model,
      prompt: job.prompt,
      referencePaths: job.paths,
      params: { size: job.size ?? outputSize, n: 1, quality: qualityValue, concurrentBatch: concurrentBatch || undefined,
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
        // Validate the binding, but keep reference pixels out of the image model.
        detailPaths(screen.detail, products, references)
        return { ...localArtworkJob(screen, products, [], upstreamText, protection), size: screenSize(screen) }
      }
      if (screen.detail) {
        const useMask = protection && screen.detail.visible
        const context = screen.detail.manual ? '' : upstreamText
        const prompt = [context && '上游商品资料（仅供核对，不扩展图中文字）\n' + context,
          screen.prompt, useMask && '末图为保护标记，保持标记处的形状和边缘。'].filter(Boolean).join('\n')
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

  function addItem() {
    if (isSku) {
      const nextIndex = skuItems.length + 1
      const skuImagePath = missingSkuProducts[0] ?? products[0]
      patch({
        skuItems: [
          ...skuItems,
          {
            headline: `SKU ${nextIndex}`,
            prompt: `${data.productName ? `${data.productName} ` : ''}第 ${nextIndex} 款规格展示图，商品清晰居中，风格与模板统一。`,
            skuImagePath,
          },
        ],
        skuExcludedPaths: data.skuExcludedPaths?.filter(path => path !== skuImagePath),
        batchOverviewOpen: true,
      })
      return
    }
    const nextIndex = screens.length + 1
    if (customPlan) {
      const settings = detailOptions(products.length, references.length)
      const next = customRows({ ...settings, count: 2 }, '', '')[1]
      patch({ screens: composeScreens([...screens, next], settings), screenCount: nextIndex, batchOverviewOpen: true })
      return
    }
    const template = screens.find(row => row.detail?.reference !== undefined)?.detail
    const detail = template && {
      category: template.category, art: template.art, studio: template.studio, reference: null,
      layout: '情境' as const, visible: true, subject: '', tags: '', specs: '', subtitle: '',
    }
    patch({
      screens: [...screens, { detail, headline: `第 ${nextIndex} 屏`, prompt: '' }],
      batchOverviewOpen: true,
    })
  }

  function updateItem(index: number, change: Partial<Screen>) {
    if (isSku) {
      patch({ skuItems: skuItems.map((item, i) => i === index ? { ...item, ...change } : item) })
    } else {
      const rows = screens.map((item, i) => {
        if (i !== index) return item
        if (item.detail && change.prompt !== undefined) {
          return { ...item, ...change, detail: { ...item.detail, manual: true } }
        }
        return { ...item, ...change }
      })
      patch({ screens: composeScreens(rows, detailOptions(products.length, references.length)) })
    }
  }

  function removeItem(index: number) {
    if (isSku) {
      const next = skuItems.filter((_, i) => i !== index)
      const removed = skuItems[index]?.skuImagePath
      const exclude = removed && !next.some(item => item.skuImagePath === removed)
      patch({
        skuItems: next,
        skuExcludedPaths: exclude ? [...new Set([...(data.skuExcludedPaths ?? []), removed])] : data.skuExcludedPaths,
        batchOverviewOpen: next.length > 0,
      })
    } else {
      const next = screens.filter((_, i) => i !== index)
      patch({ screens: next, ...(customPlan && next.length ? { screenCount: next.length } : {}), batchOverviewOpen: next.length > 0 })
    }
  }

  function clearAllItems() {
    if (isSku) {
      const removed = skuItems.flatMap(item => item.skuImagePath ? [item.skuImagePath] : [])
      patch({
        skuItems: [],
        skuExcludedPaths: [...new Set([...(data.skuExcludedPaths ?? []), ...products, ...removed])],
        batchOverviewOpen: false,
      })
    } else patch({ screens: [], batchOverviewOpen: false })
  }

  function handleSpawnPaint(index: number, resultPath?: string) {
    const item = activeItems[index]
    if (!item || !data.onSpawnBatchPaint) return
    const local = localFont && localArtworkJob(item,
      isSku ? item.skuImagePath ? [item.skuImagePath] : products.slice(0, 1) : products, isSku ? gifts : [])
    const refs = isSku
      ? [...new Set([...(item.skuImagePath ? [item.skuImagePath] : products.slice(0, 1)), ...gifts, ...(activeSkuTemplate ? [activeSkuTemplate] : [])])]
      : [...new Set(detailPaths(item.detail, products, references))]
    data.onSpawnBatchPaint(id, {
      title: item.headline || (isSku ? `SKU ${index + 1}` : `第 ${index + 1} 屏`),
      prompt: local?.prompt ?? item.prompt,
      localTypography: local?.localTypography,
      referencePaths: local?.paths ?? (resultPath ? [...new Set(item.detail?.reference !== undefined
        ? [...refs, resultPath] : [resultPath, ...refs])] : refs),
      resultPath,
      size: screenSize(item),
      quality: qualityValue,
      model: data.imageModel,
    })
  }

  function handleUploadSkuTemplate() {
    if (locked) return
    if (data.pickCanvasImages) {
      data.pickCanvasImages(activeSkuTemplate ? [activeSkuTemplate] : [], 1, picked => {
        if (picked[0]) patch({ skuTemplatePath: picked[0] })
      })
      return
    }
    void action.run(async () => {
      const picked = await api.pickImageFiles(false)
      if (picked[0]) patch({ skuTemplatePath: picked[0] })
    })
  }


  const sourceCount = isSku
    ? new Set([...products, ...gifts, ...(activeSkuTemplate ? [activeSkuTemplate] : [])]).size
    : new Set([...products, ...references]).size
  const missingInputs = isSku ? !products.length && !activeSkuTemplate : !products.length && !references.length
  const pendingUpstream = Boolean(data.pendingUpstreamNames?.length)
  const canGenerate = (!missingInputs || pendingUpstream) && (activeItems.length > 0 || (isSku && pendingUpstream))
  const showOverview = data.batchOverviewOpen ?? (activeItems.length > 0)
  const planButton = (
    <>
      <button
        type="button"
        className="canvas-batch-plan-btn"
        aria-busy={Boolean(planning)}
        disabled={locked || (isSku && !skuItems.length && !pendingUpstream)}
        onClick={() => void action.run(async () => {
          setPlanning({ startedAt: performance.now(), label: isSku ? '正在生成 SKU 文案' : '正在生成分屏提示词' })
          try {
            if (isSku) await planSkuCopy()
            else await planScreens()
          } finally {
            setPlanning(undefined)
          }
        })}
      >
        <IconImageTool tool="generate" size={14} />
        <span>{planning ? data.upstreamWaitingLabel || <>{planning.label} · <BatchPlanElapsed startedAt={planning.startedAt} /></>
          : isSku ? 'AI 分析并生成 SKU 文案' : '生成分屏提示词'}</span>
      </button>
      <span className="canvas-batch-plan-announcement" role="status">{planning && (data.upstreamWaitingLabel || planning.label)}</span>
    </>
  )

  const batchImage = canvasImageOptions(providers, data.imageModel)
  const modelStyleValue = data.modelStyle ?? '自动判断'
  const stylingValue = data.styling ?? '中等'
  const colorRhythmValue = data.colorRhythm ?? '错落'
  const fontField = (
    <BatchFontPicker
      value={localFont}
      disabled={locked}
      sample={activeItems[0]?.headline || data.productName || ''}
      language={isSku ? '中文' : (data.textLanguage ?? '中文')}
      onChange={localFont => patch({ localFont })}
    >
      {!isSku && options(
        '字体风格',
        data.typography && !BATCH_TYPOGRAPHIES.includes(data.typography) ? [...BATCH_TYPOGRAPHIES, data.typography] : BATCH_TYPOGRAPHIES,
        data.typography ?? '自动判断（跟首屏）',
        typography => patch({ typography }),
      )}
    </BatchFontPicker>
  )

  const outputGroup = (
    <section className="canvas-batch-group is-output" aria-label="输出">
      <div className="canvas-batch-group-head">
        <strong>输出</strong>
        <div className="canvas-batch-head-actions">
          <button
            type="button"
            className="canvas-batch-ghost-btn"
            aria-label={`生成顺序：${sequential ? '按顺序生成' : '同时生成'}，点击切换`}
            title={sequential ? '当前：一张结束后再生成下一张（点击切为并发）' : '当前：多张并发生成（点击切为按顺序）'}
            disabled={locked}
            onClick={() => patch({ batchOrder: sequential ? '同时生成' : '按顺序生成' })}
          >
            {sequential ? '按顺序' : '并发'}
          </button>

        </div>
      </div>
      <div className="canvas-batch-inline-row is-model">
        <span className="canvas-batch-inline-label">生图模型</span>
        <ModelFields
          label="生图"
          layout="compact"
          providers={batchImage.providers}
          value={batchImage.selection}
          onChange={imageModel => patch({ imageModel })}
        />
      </div>
      <div className="canvas-batch-grid-3 is-output-params">
        {options('画幅比例', BATCH_RATIOS, batchRatioValue, batchRatio => patch({ batchRatio }))}
        {options('清晰度', BATCH_RESOLUTIONS, batchResolutionValue, batchResolution => patch({ batchResolution }))}
        <label>
          生成质量
          <select
            value={qualityValue}
            disabled={locked}
            onChange={event => patch({ quality: event.target.value as TaskParams['quality'] })}
          >
            {Object.entries(IMAGE_QUALITY).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </label>
      </div>
      {customBatchRatio && (
        <div className="canvas-batch-pair-row">
          <span className="canvas-batch-inline-label">宽高比</span>
          <div className="canvas-batch-pair-inputs">
            <BatchCompactNumber label="比例宽" value={data.batchCustomRatioW ?? 1} min={1} max={99} disabled={locked} onChange={batchCustomRatioW => patch({ batchCustomRatioW })} />
            <span className="canvas-batch-pair-sep" aria-hidden="true">:</span>
            <BatchCompactNumber label="比例高" value={data.batchCustomRatioH ?? 1} min={1} max={99} disabled={locked} onChange={batchCustomRatioH => patch({ batchCustomRatioH })} />
          </div>
        </div>
      )}
      {customBatchRes && (
        <div className="canvas-batch-pair-row">
          <span className="canvas-batch-inline-label">尺寸 (px)</span>
          <div className="canvas-batch-pair-inputs">
            <BatchCompactNumber label="宽 (px)" value={data.batchCustomWidth ?? 1024} min={256} max={4096} step={64} disabled={locked} onChange={batchCustomWidth => patch({ batchCustomWidth })} />
            <span className="canvas-batch-pair-sep" aria-hidden="true">×</span>
            <BatchCompactNumber label="高 (px)" value={data.batchCustomHeight ?? 1024} min={256} max={4096} step={64} disabled={locked} onChange={batchCustomHeight => patch({ batchCustomHeight })} />
          </div>
        </div>
      )}
    </section>
  )

  return (
    <div className="canvas-batch-body">
      <div className="canvas-batch-columns">
        {isSku ? (
          <>
            <div className="canvas-batch-col canvas-batch-col-left" aria-label="输入素材与文案">
              <div className="canvas-batch-group-head">
                <strong>输入素材与文案</strong>
                <small>产品图自动建款</small>
              </div>
              <BatchImageSlotRow
                slotKey="image"
                label="产品图"
                linkedPaths={linkedProducts}
                localPaths={localProducts}
                locked={locked}
                canDragImage={data.canDragImage}
                onPickCanvasImages={data.pickCanvasImages}
                onChangeLocal={next => updateSlotLocal('image', next)}
              />
              <BatchImageSlotRow
                slotKey="image:gift"
                label="赠品图"
                linkedPaths={linkedGifts}
                localPaths={localGifts}
                locked={locked}
                canDragImage={data.canDragImage}
                onPickCanvasImages={data.pickCanvasImages}
                onChangeLocal={next => updateSlotLocal('image:gift', next)}
              />
              <div className="canvas-batch-style-slot">
                <Handle
                  id="image:style"
                  type="target"
                  position={Position.Left}
                  title="连接风格参考模板图"
                  className="xm-handle canvas-batch-inline-port is-section-port"
                />
                <div className="canvas-batch-field-head">
                  <span className="canvas-batch-field-label">风格参考图</span>
                  <small>提取背景与配色</small>
                </div>
                <div className="canvas-batch-sku-template-row">
                  <select
                    aria-label="从已连接图片选择模板"
                    value={templateCandidate || activeSkuTemplate}
                    disabled={locked}
                    onChange={event => setTemplateCandidate(event.target.value)}
                  >
                    <option value="">选择模板图</option>
                    {skuTemplateChoices.map(path => (
                      <option key={path} value={path}>{fileName(path)}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={locked || !(templateCandidate || skuTemplateChoices[0])}
                    onClick={() => {
                      const chosen = templateCandidate || skuTemplateChoices[0]
                      if (chosen) patch({ skuTemplatePath: chosen })
                    }}
                  >
                    应用
                  </button>
                  <button type="button" disabled={locked} onClick={handleUploadSkuTemplate}>
                    上传
                  </button>
                </div>
                {activeSkuTemplate && (
                  <div className="canvas-batch-sku-template-preview">
                    <NodeImage path={activeSkuTemplate} label="SKU 风格参考模板" />
                    <span title={activeSkuTemplate}>{fileName(activeSkuTemplate)}</span>
                    <button type="button" disabled={locked} onClick={() => patch({ skuTemplatePath: undefined })}>清除</button>
                  </div>
                )}
              </div>
              <div className="canvas-batch-inline-row is-divided">
                <label htmlFor={productNameId} className="canvas-batch-inline-label">产品名称</label>
                <input
                  id={productNameId}
                  value={data.productName ?? ''}
                  disabled={locked}
                  placeholder="例如：香薰礼盒"
                  onChange={event => patch({ productName: event.target.value })}
                />
              </div>
              <div className="canvas-batch-field-wrap is-grow">
                <div className="canvas-batch-field-head">
                  <label htmlFor={giftNoteId} className="canvas-batch-field-label">赠品说明</label>
                  <small>选填 · 各款共用</small>
                </div>
                <div className="canvas-batch-prompt-input">
                  <Handle
                    id="prompt"
                    type="target"
                    position={Position.Left}
                    title="连接提示词或商品资料"
                    className="xm-handle canvas-batch-inline-port is-prompt-port"
                  />
                  <textarea
                    id={giftNoteId}
                    rows={2}
                    value={data.giftNote ?? ''}
                    disabled={locked}
                    placeholder="填写各款共用的赠品资料，或连入上游文本"
                    onChange={event => patch({ giftNote: event.target.value })}
                  />
                </div>
              </div>
            </div>

            <div className="canvas-batch-col canvas-batch-col-right">
              <section className="canvas-batch-group" aria-label="AI 分析与文案">
                <div className="canvas-batch-group-head">
                  <strong>SKU 编排与文案</strong>
                  <small>需支持识图</small>
                </div>
                {fontField}
                <div className="canvas-batch-sku-actions">
                  <button
                    type="button"
                    className="canvas-batch-sku-add-btn"
                    disabled={locked || skuItems.length >= 20}
                    onClick={addItem}
                  >
                    <IconPlus size={12} />
                    <span>添加 SKU</span>
                  </button>
                  {missingSkuProducts.length > 0 && (
                    <button
                      type="button"
                      className="canvas-batch-sku-add-btn"
                      disabled={locked || skuItems.length >= 20}
                      onClick={() => {
                        const restored = missingSkuProducts.slice(0, 20 - skuItems.length)
                        patch({
                          skuItems: addNewSkuProducts(skuItems, restored, undefined, data.productName),
                          skuExcludedPaths: data.skuExcludedPaths?.filter(path => !restored.includes(path)),
                          batchOverviewOpen: true,
                        })
                      }}
                    >从产品图补齐</button>
                  )}
                  <small>{skuItems.length ? `已建立 ${skuItems.length} 款` : products.length ? '可从产品图恢复款式' : '添加产品图将自动建款'}</small>
                </div>
                <span className="canvas-batch-hint-note">
                  商品与赠品使用原图直出，透明底可融入背景；模板图用于提取背景、配色与光线，赠品图不单独建 SKU。
                </span>
                <div className="canvas-batch-plan-stack">
                  <div className="canvas-batch-inline-row is-model">
                    <span className="canvas-batch-inline-label">分析模型</span>
                    <ModelFields
                      label="分析"
                      layout="compact"
                      labels={['分析平台', '分析模型']}
                      providers={chat.providers}
                      value={chat.selection}
                      onChange={textModel => patch({ textModel })}
                    />
                  </div>
                  <div className="canvas-batch-plan-row">
                    {planButton}
                  </div>
                </div>
              </section>
              {outputGroup}
            </div>
          </>
        ) : (
          <>
            <div className="canvas-batch-col canvas-batch-col-left" aria-label="输入素材与文案">
              <div className="canvas-batch-group-head">
                <strong>输入素材与文案</strong>
                <small>左侧圆点可连线</small>
              </div>
              <BatchImageSlotRow
                slotKey="image"
                label="产品图"
                linkedPaths={linkedProducts}
                localPaths={localProducts}
                locked={locked}
                canDragImage={data.canDragImage}
                onPickCanvasImages={data.pickCanvasImages}
                onChangeLocal={next => updateSlotLocal('image', next)}
                trailing={
                  <span
                    className="canvas-batch-protect-wrap"
                    title={product ? '产品保护：标记商品区域，控制比例与轮廓' : '先添加产品图后可设置产品保护'}
                  >
                    <NodeDialog
                      title="标记商品区域"
                      button={hasProtection ? '已保护' : '保护'}
                      disabled={!product || locked}
                      triggerClassName={`canvas-batch-protect-btn${hasProtection ? ' has-mask' : ''}`}
                      icon={<IconImageTool tool="repair" size={12} />}
                      onOpenChange={setMaskOpen}
                    >
                      {maskOpen && product && (
                        <div className="canvas-node-tools">
                          <NodeChoices
                            label="标记方式"
                            values={['涂抹商品', '橡皮擦']}
                            value={eraseMask ? '橡皮擦' : '涂抹商品'}
                            onChange={value => setEraseMask(value === '橡皮擦')}
                          />
                          <CanvasGuardMask
                            key={product}
                            path={product}
                            strokes={strokes}
                            erase={eraseMask}
                            onChange={nextStrokes => patch({ guardMask: { source: product, strokes: nextStrokes } })}
                          />
                        </div>
                      )}
                    </NodeDialog>
                  </span>
                }
              />
              <BatchImageSlotRow
                slotKey="image:reference"
                label="参考图"
                linkedPaths={linkedReferences}
                localPaths={localReferences}
                locked={locked}
                canDragImage={data.canDragImage}
                onPickCanvasImages={data.pickCanvasImages}
                onChangeLocal={next => updateSlotLocal('image:reference', next)}
              />
              <div className="canvas-batch-inline-row is-divided">
                <label htmlFor={productNameId} className="canvas-batch-inline-label">产品名称</label>
                <input
                  id={productNameId}
                  value={data.productName ?? ''}
                  disabled={locked}
                  placeholder="例如：淋浴门"
                  onChange={event => patch({ productName: event.target.value })}
                />
              </div>
              <div className="canvas-batch-field-wrap is-grow">
                <label htmlFor={promptId} className="canvas-batch-field-label">提示词 / 产品卖点</label>
                <div className="canvas-batch-prompt-input">
                  <Handle
                    id="prompt"
                    type="target"
                    position={Position.Left}
                    title="连接提示词或文本节点"
                    className="xm-handle canvas-batch-inline-port is-prompt-port"
                  />
                  <textarea
                    id={promptId}
                    rows={3}
                    value={data.request ?? ''}
                    disabled={locked}
                    placeholder="输入产品卖点、画面要求，或连入已有分屏文案"
                    onChange={event => patch({ request: event.target.value })}
                  />
                </div>
              </div>
              <div className="canvas-batch-field-wrap">
                <div className="canvas-batch-field-head">
                  <label htmlFor={visualId} className="canvas-batch-field-label">统一视觉要求</label>
                  <small>选填 · 全套生效</small>
                </div>
                <textarea
                  id={visualId}
                  rows={2}
                  className="is-visual-textarea"
                  value={data.visual ?? ''}
                  disabled={locked}
                  placeholder="色调、光线、材质或背景风格…"
                  onChange={event => patch({ visual: event.target.value })}
                />
              </div>
            </div>

            <div className="canvas-batch-col canvas-batch-col-right">
              <section className="canvas-batch-group" aria-label="画面设置与规划">
                <div className="canvas-batch-group-head">
                  <strong>画面设置</strong>
                  <small>{generationType === '主图' ? '突出商品与卖点' : '场景 · 卖点 · 细节'}</small>
                </div>
                <div className="canvas-batch-grid-market">
                  {options(
                    '电商平台',
                    data.market && !BATCH_MARKETS.includes(data.market) ? [...BATCH_MARKETS, data.market] : BATCH_MARKETS,
                    market,
                    market => patch({ market }),
                  )}
                  <div className="canvas-batch-stepper">
                    <label htmlFor={screenCountId}>屏数</label>
                    <div>
                      <button
                        type="button"
                        aria-label="减少一屏"
                        disabled={locked || (data.screenCount ?? 7) <= 1}
                        onClick={() => patch({ screenCount: Math.max(1, (data.screenCount ?? 7) - 1) })}
                      >
                        −
                      </button>
                      <input
                        id={screenCountId}
                        type="number"
                        min={1}
                        max={20}
                        disabled={locked}
                        value={data.screenCount ?? 7}
                        onChange={event => {
                          const v = event.currentTarget.valueAsNumber
                          if (Number.isFinite(v) && v >= 1 && v <= 20) patch({ screenCount: Math.round(v) })
                        }}
                      />
                      <button
                        type="button"
                        aria-label="增加一屏"
                        disabled={locked || (data.screenCount ?? 7) >= 20}
                        onClick={() => patch({ screenCount: Math.min(20, (data.screenCount ?? 7) + 1) })}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
                {options(
                  '商品品类', ['自动识别', ...Object.keys(categories)], data.detailCategory ?? '自动识别',
                  detailCategory => patch({ detailCategory }),
                )}
                <div className="canvas-batch-grid-copy">
                  {options(
                    '图中文字',
                    data.copyMode && !BATCH_COPY_MODES.includes(data.copyMode) ? [...BATCH_COPY_MODES, data.copyMode] : BATCH_COPY_MODES,
                    copyMode,
                    copyMode => patch({ copyMode }),
                  )}
                  {options(
                    '语种',
                    data.textLanguage && !BATCH_LANGUAGES.includes(data.textLanguage) ? [...BATCH_LANGUAGES, data.textLanguage] : BATCH_LANGUAGES,
                    data.textLanguage ?? '中文',
                    textLanguage => patch({ textLanguage }),
                  )}
                </div>
                {fontField}
                <div className="canvas-batch-grid-3">
                  {options(
                    '模特设置',
                    data.modelStyle && !BATCH_MODEL_STYLES.includes(data.modelStyle) ? [...BATCH_MODEL_STYLES, data.modelStyle] : BATCH_MODEL_STYLES,
                    modelStyleValue,
                    modelStyle => patch({ modelStyle }),
                  )}
                  {options('丰富度', ['精简', '中等', '丰富'], stylingValue, styling => patch({ styling }))}
                  {analyzeReferences && references.length ? <label>色彩节奏<select disabled><option>跟随参考图</option></select></label> : options(
                    '色彩节奏',
                    data.colorRhythm && !BATCH_COLOR_RHYTHMS.includes(data.colorRhythm) ? [...BATCH_COLOR_RHYTHMS, data.colorRhythm] : BATCH_COLOR_RHYTHMS,
                    colorRhythmValue,
                    colorRhythm => patch({ colorRhythm }),
                  )}
                </div>
                <div className="canvas-batch-plan-stack">
                  <div className="canvas-batch-inline-row is-model">
                    <span className="canvas-batch-inline-label">文本模型</span>
                    <ModelFields
                      label="文本"
                      layout="compact"
                      labels={['文本平台', '文本模型']}
                      providers={chat.providers}
                      value={chat.selection}
                      onChange={textModel => patch({ textModel })}
                    />
                  </div>
                  {refPlan.totalRefs > 0 && (
                    <label className="canvas-batch-ref-toggle">
                      <input
                        type="checkbox"
                        checked={analyzeReferences}
                        disabled={locked}
                        onChange={e => {
                          setForceAnalysisKey(null)
                          patch({ analyzeReferences: e.target.checked })
                        }}
                      />
                      <span>分析参考图</span>
                      {!analyzeReferences && <small>AI 策划仅用商品图和文字要求</small>}
                    </label>
                  )}
                  {analyzeReferences && refPlan.totalRefs > 0 && (
                    <div
                      className={`canvas-batch-ref-plan${refPlan.hasCache ? ' is-cached' : ''}${refPlan.effectiveForce ? ' is-force' : ''}`}
                      title={refPlan.detail}
                    >
                      <div className="canvas-batch-ref-plan-head">
                        <IconImageTool tool="info" size={12} />
                        <span>{isDetail ? 'AI ' : ''}{refPlan.headline}</span>
                      </div>
                      {refPlan.hasCache ? (
                        <div className="canvas-batch-ref-plan-foot">
                          <label htmlFor={reanalyzeRefsId} className="canvas-batch-ref-toggle">
                            <input
                              id={reanalyzeRefsId}
                              type="checkbox"
                              disabled={locked}
                              checked={refPlan.effectiveForce}
                              onChange={e => setForceAnalysisKey(e.target.checked ? activeTextModelKey : null)}
                            />
                            <span>重新分析全部参考图</span>
                          </label>
                          {refPlan.reanalyzeNote && <small className="canvas-batch-ref-meta">{refPlan.reanalyzeNote}</small>}
                        </div>
                      ) : (
                        <small className="canvas-batch-ref-note">{refPlan.detail}</small>
                      )}
                    </div>
                  )}
                  <div className="canvas-batch-plan-row">
                    {planButton}
                    {isDetail && <button type="button" className="canvas-batch-plan-btn" disabled={locked}
                      aria-label="自定义策划" title="本地创建分屏，不调用模型" onClick={() => startCustom()}>自定义策划<small>本地</small></button>}
                    {!isDetail && screens.length > 0 && (
                      <span className="canvas-batch-ready-badge">
                        <IconCheck size={11} />
                        <span>已备 {screens.length} 屏</span>
                      </span>
                    )}
                  </div>
                  {isDetail && replacePlan && <div className="canvas-batch-ref-plan">
                    <small>将替换当前 {screens.length} 屏及编辑内容，历史图片仍保留。</small>
                    <div className="canvas-batch-plan-row">
                      <button type="button" className="canvas-batch-plan-btn" onClick={() => setReplacePlan(false)}>取消</button>
                      <button type="button" className="canvas-batch-plan-btn" disabled={locked} onClick={() => startCustom(true)}>替换为自定义策划</button>
                    </div>
                  </div>}
                </div>
              </section>
              {outputGroup}
            </div>
          </>
        )}
      </div>

      {action.error && (
        <div className="canvas-batch-error-bar">
          <NodeError error={action.error} />
        </div>
      )}

      <footer className="canvas-batch-footer-bar">
        <div className="canvas-batch-footer-left">
          {missingInputs && !pendingUpstream ? (
            <div className="canvas-batch-warn-bar" role="status">
              <IconImageTool tool="info" size={12} />
              <span>{isSku ? '请先添加或连入产品图' : '请先添加或连入产品图或参考图'}</span>
            </div>
          ) : (
            <span className="canvas-batch-summary-text">
              {isSku ? `${skuItems.length} 款` : `${screens.length} 屏`} · {ratioDisplay} · {resDisplay}
              {sourceCount > 0 && ` · ${sourceCount} 图`}
            </span>
          )}
        </div>
        <div className="canvas-batch-footer-right">
          <button
            type="button"
            className="canvas-batch-summary-overview-btn"
            aria-expanded={showOverview}
            onClick={() => {
              if (!showOverview && !isSku && !screens.length) addItem()
              else patch({ batchOverviewOpen: !showOverview }, false)
            }}
          >
            <span>{showOverview ? '收起总览' : '结果总览'}</span>
            {!showOverview && <IconArrowRight size={11} />}
          </button>
          <button
            type="button"
            className="canvas-batch-primary-run"
            disabled={locked || !canGenerate}
            onClick={() => void action.run(() =>
              isSku
                ? generateSkus()
                : generateScreens(screens.map((_, i) => i)),
            )}
          >
            <IconImageTool tool="play" size={12} />
            <span role="status">{(!planning && data.upstreamWaitingLabel) || (runningBatch ? '正在生成…' : isSku ? '生成全部 SKU' : '生成全部')}</span>
            <span className="canvas-batch-run-badge">{activeItems.length}</span>
          </button>
          {(runningBatch || !!working.length) && (
            <button type="button" className="canvas-batch-cancel-btn" onClick={stop}>取消剩余</button>
          )}
        </div>
      </footer>

      {customIndex !== null && screens[customIndex]?.detail?.scene && isDetail && (
        <CustomDetailEditor index={customIndex} initial={screens[customIndex]} references={references}
          images={data.canvasImages ?? []} ratios={BATCH_RATIOS.filter(x => x.includes(':'))}
          ratio={customBatchRes ? outputSize : ratioDisplay} local={!!localFont} locked={locked}
          close={() => setCustomIndex(null)}
          preview={row => composeScreens(screens.map((s, i) => i === customIndex ? row : s),
            detailOptions(products.length, references.length))[customIndex]}
          save={(row, run) => {
            const next = screens.map((s, i) => i === customIndex ? row : s)
            patch({ screens: next })
            setCustomIndex(null)
            if (run) void action.run(() => generateScreens([customIndex], next))
          }} />
      )}
      {!showOverview && <ArchivedConnectionPorts data={{ hasArchivedOutput: true }} />}
      {showOverview && (
        <CanvasBatchOverview
          key={generationType}
          nodeId={id}
          nodeData={data}
          mode={isSku ? 'sku' : 'screens'}
          localCopyMode={localFont ? isSku ? '每屏需要文案' : copyMode : undefined}
          items={activeItems}
          studies={data.detailStudies}
          referencePaths={references}
          tasks={tasks}
          locked={locked}
          outputSize={outputSize}
          canDragImage={data.canDragImage}
          size={{ width: data.batchOverviewWidth, height: data.batchOverviewHeight }}
          offset={data.batchOverviewOffset}
          onMove={batchOverviewOffset => patch({ batchOverviewOffset })}
          onSizeChange={({ width, height }) => patch({ batchOverviewWidth: width, batchOverviewHeight: height })}
          onAddItem={addItem}
          onUpdateItem={updateItem}
          onEditCustom={isDetail ? setCustomIndex : undefined}
          onRemoveItem={removeItem}
          onClearAll={clearAllItems}
          onGenerateItem={index => void action.run(() => (isSku ? generateSkus([index]) : generateScreens([index])))}
          onDuplicateGroup={data.onDuplicateGroup ? () => data.onDuplicateGroup?.(id) : undefined}
          onSpawnPaint={data.onSpawnBatchPaint ? handleSpawnPaint : undefined}
          onStitched={data.onBatchStitched ? (path, placement) =>
            data.onBatchStitched?.(id, path, `${data.productName?.trim() || '一键详情'}-详情长图.png`, placement) : undefined}
          onSwitchToVerticalRatio={generationType === '详情页' && batchRatioValue !== '9:16'
            ? () => patch({ batchRatio: '9:16' }) : undefined}
        />
      )}
    </div>
  )
}

const DEFAULT_TIMELINE_AUDIO = { seconds: 5, sourceIn: 0, timelineAt: 0, volume: 1 }

function timelineOrder(paths: string[], previous: string[] = []) {
  return [...new Set([...previous.filter(path => paths.includes(path)), ...paths])]
}

function TimelineOrderButtons({ label, index, count, disabled, onMove }: {
  label: string; index: number; count: number; disabled: boolean; onMove: (offset: -1 | 1) => void
}) {
  return <div className="canvas-timeline-move">
    <button type="button" title="上移" aria-label={`上移 ${label}`} disabled={disabled || index === 0} onClick={() => onMove(-1)}>↑</button>
    <button type="button" title="下移" aria-label={`下移 ${label}`} disabled={disabled || index === count - 1} onClick={() => onMove(1)}>↓</button>
  </div>
}

function TimelineTool({ data, patch }: { data: AdvancedData; patch: NodePatch }) {
  const action = useNodeAction()
  const download = useNodeAction()
  async function exportVideo() {
    if (!clips.length) throw Error('没有可用的时间线素材')
    if (data.plannedClips && clips.length < data.plannedClips.length) throw Error('部分时间线画面尚未就绪，已停止导出')
    const resultPath = await api.exportCanvasTimeline({
      clips: clips.map(path => ({ path, seconds: data.durations?.[path] ?? planned(path)?.seconds ?? (planned(path) && canvasFileKind(path)==='video' ? undefined : (canvasFileKind(path) === 'video' ? 5 : 3)),
        sourceIn: data.clipStarts?.[path] ?? planned(path)?.start })),
      audio, audioSettings: Object.fromEntries(audio.map(path => [path, audioSettings(path)])),
      subtitle: data.timelineSubtitle ?? '', width, height,
    })
    patch({ resultPath }, false)
  }
  const planned = (path:string)=>data.plannedClips?.[(data.connected.visual ?? []).indexOf(path)]
  const clips = timelineOrder(data.connected.visual ?? [], data.clips)
  const audio = timelineOrder([...(data.connected.audio ?? []), ...(data.audio ?? [])], data.audioOrder)
  const width = data.width ?? 1080
  const height = data.height ?? 1920
  const resultPath = data.resultPath
  const formWidth = audio.length || clips.some(path => canvasFileKind(path) === 'video') ? 400 : clips.length ? 246 : 290
  const audioSettings = (path: string) => ({ ...DEFAULT_TIMELINE_AUDIO, ...data.audioSettings?.[path] })
  const editAudio = (path: string, field: keyof CanvasTimelineAudioSettings, value: number) => patch({
    audioSettings: { ...data.audioSettings, [path]: { ...audioSettings(path), [field]: value } },
  })
  useWorkflowRunner(async ()=>{await action.run(exportVideo,true)})
  return <div className="canvas-node-tools canvas-timeline-workspace" style={{ width: formWidth }}>
    <div className="canvas-timeline-heading"><strong>视频时间线</strong><span>{clips.length} 画面 · {audio.length} 音频</span></div>
    <fieldset className="canvas-node-tools canvas-timeline-content nowheel" disabled={action.busy} aria-label="时间线设置">
      <section className="canvas-node-tools canvas-timeline-section" aria-label="画面顺序">
        <strong>画面顺序</strong>
        {!clips.length && <span>连接视频或图片节点，按顺序编排画面。</span>}
        <ol className="canvas-timeline-tracks">{clips.map((path, index) => {
          const video = canvasFileKind(path) === 'video'
          const seconds = data.durations?.[path] ?? planned(path)?.seconds ?? (video ? 5 : 3)
          return <li key={path} aria-label={fileName(path)}>
            <div className="canvas-timeline-track-head">
              <strong>{video ? '视频' : '图片'}</strong><span title={path}>{fileName(path)}</span>
              <TimelineOrderButtons label={fileName(path)} index={index} count={clips.length} disabled={action.busy}
                onMove={offset => patch({ clips: move(clips, index, offset) })} />
            </div>
            <div className="canvas-timeline-track-fields">
              {video && planned(path) && !planned(path)?.seconds && data.durations?.[path]===undefined && <small>默认保留至片尾</small>}
              <NumberField label="时长" value={seconds} min={0.1} max={Math.max(120, seconds)} step={0.1}
                onChange={value => patch({ durations: { ...data.durations, [path]: value } })} />
              {video && <NumberField label="入点" value={data.clipStarts?.[path] ?? planned(path)?.start ?? 0} min={0} step={0.1}
                onChange={sourceIn => patch({ clipStarts: { ...data.clipStarts, [path]: sourceIn } })} />}
            </div>
          </li>
        })}</ol>
      </section>
      <section className="canvas-node-tools canvas-timeline-section" aria-label="配音与音乐">
        <strong>配音与音乐</strong>
        {!audio.length && <span>连接音频节点可加入配音或音乐。</span>}
        <ol className="canvas-timeline-tracks">{audio.map((path, index) => {
          const settings = audioSettings(path)
          return <li key={path} aria-label={fileName(path)}>
            <div className="canvas-timeline-track-head">
              <strong>音频</strong><span title={path}>{fileName(path)}</span>
              <TimelineOrderButtons label={fileName(path)} index={index} count={audio.length} disabled={action.busy}
                onMove={offset => patch({ audioOrder: move(audio, index, offset) })} />
            </div>
            <div className="canvas-timeline-track-fields">
              <NumberField label="时长" value={settings.seconds} min={0.1} max={120} step={0.1} onChange={value => editAudio(path, 'seconds', value)} />
              <NumberField label="入点" value={settings.sourceIn} min={0} step={0.1} onChange={value => editAudio(path, 'sourceIn', value)} />
              <NumberField label="时间线位置" value={settings.timelineAt} min={0} step={0.1} onChange={value => editAudio(path, 'timelineAt', value)} />
              <NumberField label="音量" value={settings.volume} min={0} max={2} step={0.1} onChange={value => editAudio(path, 'volume', value)} />
            </div>
          </li>
        })}</ol>
      </section>
      <section className="canvas-node-tools canvas-timeline-section" aria-label="字幕和输出尺寸">
        <label>字幕<textarea rows={2} value={data.timelineSubtitle ?? ''} placeholder="输入一段字幕，留空则不添加"
          onChange={event => patch({ timelineSubtitle: event.target.value })} /></label>
        <strong>输出画幅</strong>
        <div className="canvas-tool-fields canvas-timeline-size">
          <NumberField label="宽" value={width} min={Math.min(256, width)} max={Math.max(3840, width)} step={2} onChange={value => patch({ width: value })} />
          <NumberField label="高" value={height} min={Math.min(256, height)} max={Math.max(3840, height)} step={2} onChange={value => patch({ height: value })} />
        </div>
      </section>
    </fieldset>
    <div className="canvas-timeline-export-row">
      {!action.busy && !action.error && resultPath && <span role="status">导出完成</span>}
      <button type="button" className="canvas-timeline-export" aria-busy={action.busy} disabled={action.busy || !clips.length}
        onClick={() => void action.run(exportVideo)}>{action.busy ? '正在导出…' : '导出 MP4'}</button>
    </div>
    {action.busy && <span className="sr-only" role="status">正在导出成片</span>}
    {resultPath && <>
      <div className="canvas-timeline-player nowheel"><NodeMedia key={resultPath} path={resultPath} inline /></div>
      <button type="button" className="canvas-timeline-download" disabled={download.busy} onClick={() =>
        void download.run(async () => { await api.saveCanvasFiles([resultPath]) })}>下载成片</button>
    </>}
    {(action.error || download.error) && <div className="canvas-timeline-error nowheel"><NodeError error={action.error || download.error} /></div>}
  </div>
}

export function AdvancedNodeCard({ id, data, selected, dragging }: { id: string; data: AdvancedData; selected: boolean; dragging?: boolean }) {
  const updateNodeInternals = useUpdateNodeInternals()
  const tasksById = useWorkbench(state => state.tasksById)
  const cardRef = useRef<HTMLDivElement>(null)
  const [guardFull, setGuardFull] = useState(false)
  const [colorPreview, setColorPreview] = useState<{ path: string; originalPath?: string }>()
  const batchAction = useNodeAction()
  const batchLoop = data.kind === 'batch_loop'
  const batchIsSku = data.kind === 'batch_gen' && (data.generationType === 'SKU' || data.generationType === '批量 SKU')
  const storyboard = data.kind === 'smart_storyboard'
  const storySummary = useMemo(() => {
    if (!storyboard) return ''
    const state = normalizeStoryboardState(data.story)
    const meta = STORYBOARD_MODE_MAP[state.mode]
    const draft = state.modes[state.mode]
    const done = getOrderedOutputImages(draft).length
    const hasPlan = state.mode === 'grid9'
      ? Boolean(draft.lastPlannedAt || draft.items.some(item => item.prompt.trim() || item.imageHistory.length > 0))
      : draft.items.length > 0
    if (hasPlan) {
      const duration = state.mode === 'film' ? ` · ${getModeTotalDuration(state.modes.film)}s` : ''
      if (done === 0) return `${meta.shortLabel} · 已规划 ${draft.items.length} ${meta.unit}${duration}`
      if (done >= draft.items.length) return `${meta.shortLabel} · 已完成 ${done} ${meta.unit}${duration}`
      return `${meta.shortLabel} · 已画 ${done}/${draft.items.length} ${meta.unit}${duration}`
    }
    const targetCount = state.mode === 'comic'
      ? `${state.modes.comic.settings.pageCount} 页`
      : state.mode === 'film'
        ? `${state.modes.film.settings.shotCount} 镜`
        : state.mode === 'picture_book'
          ? `${state.modes.picture_book.settings.pageCount} 页`
          : state.mode === 'ecommerce'
            ? `${state.modes.ecommerce.settings.itemCount} 屏`
            : '9 格'
    return `${meta.shortLabel} · 计划 ${targetCount}`
  }, [storyboard, data.story])
  useEffect(() => {
    if (data.kind === 'batch_gen' || storyboard) updateNodeInternals(id)
  }, [id, data.kind, batchIsSku, storyboard, updateNodeInternals])
  useEffect(() => {
    const el = cardRef.current
    if (!el || (!storyboard && data.kind !== 'batch_gen') || typeof ResizeObserver === 'undefined') return
    let raf = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => updateNodeInternals(id))
    })
    observer.observe(el)
    // Image rows can wrap and move the prompt port without resizing the card.
    el.querySelectorAll('.canvas-batch-prompt-input, .canvas-batch-slot-row').forEach(row => observer.observe(row))
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [id, data.kind, batchIsSku, storyboard, updateNodeInternals])
  if (data.kind === 'video') return <CanvasVideoNode id={id} data={data} selected={selected} dragging={dragging} />
  if (data.kind === 'reverse_prompt') {
    return <CanvasReversePromptNode id={id} data={data as unknown as ReversePromptNodeData} selected={selected} />
  }
  const patch: NodePatch = (change, undoable) => data.onChange?.(id, change, undoable)
  const ports = canvasPorts({ type: 'specialistNode', data })
  const connected = data.connected ?? {}
  const render = data.kind === 'ai_render'
  const color = data.kind === 'color_restore'
  const clone = data.kind === 'one_click_clone'
  const camera = data.kind === 'camera_control'
  const expert = data.kind === 'expert_team'
  const batch = data.kind === 'batch_gen'
  const fusion = data.kind === 'local_fusion'
  const retouch = data.kind === 'product_retouch'
  const guard = data.kind === 'product_guard'
  const retouchCount = retouch ? retouchSourcePaths(data).length : 0
  const repairMode = fusion && data.fusionMode === '双图细节修复'
  const hasOutputShortcut = selected && Boolean(data.onAddFromResult)
    && (render || clone || color || camera || expert || batch || batchLoop || storyboard || fusion || data.kind === 'product_guard' || retouch)
  const batchSlotKeys = batchIsSku ? ['image', 'image:gift', 'image:style'] : ['image', 'image:reference']
  const batchSourceCount = batch ? new Set([
    ...batchSlotKeys.flatMap(slot => connected[slot]?.length ? connected[slot] : data.slotPaths?.[slot] ?? []),
    ...(batchIsSku && data.skuTemplatePath ? [data.skuTemplatePath] : []),
  ]).size : 0
  const batchEntries = batch ? (batchIsSku ? data.skuItems ?? [] : data.screens ?? []) : []
  const batchWorking = batch && batchEntries.some(entry => {
    const t = entry.taskId ? tasksById[entry.taskId] : undefined
    return t && (t.status === 'queued' || t.status === 'running')
  })
  const batchRawType = batch ? String(data.generationType ?? '详情页') : '详情页'
  const batchGenerationType = batchRawType === 'SKU' ? '批量 SKU' : batchRawType
  const batchGenerationChoices = BATCH_GENERATION_TYPES.includes(batchGenerationType)
    ? BATCH_GENERATION_TYPES
    : [...BATCH_GENERATION_TYPES, batchGenerationType]
  const batchHasDone = batch && batchEntries.some(entry => {
    const t = entry.taskId ? tasksById[entry.taskId] : undefined
    return Boolean(t?.resultPaths.length)
  })
  const minimum = canvasNodeMinimumSize(data.kind)
  const colorSource = color ? (connected.image?.[0] ?? data.slotPaths?.image?.[0]) : undefined
  const activeColorPreview = color && colorPreview
    && (colorPreview.path === data.resultPath || colorPreview.path === colorSource)
    ? colorPreview
    : undefined
  return <>
    <div ref={cardRef} className={`nx-node specialist-node-card canvas-advanced-node canvas-kind-${data.kind}${batchLoop ? ' is-batch-loop' : ''}`}
    data-clone-status={data.cloneRun?.state}>
    {data.cloneRun && <CloneRunBadge run={data.cloneRun} />}
    <ArchivedConnectionPorts data={batch || batchLoop ? { ...data, hasArchivedOutput: batchLoop } : data} />
    {/* Keep existing wires anchored when the selected batch mode hides their controls. */}
    {batch && ['image', 'image:gift', 'image:style', 'image:reference', 'prompt', 'paint-input']
      .filter(port => !ports.inputs.includes(port))
      .map(port => <Handle key={port} type="target" id={port} position={Position.Left}
        isConnectable={false} style={{ visibility: 'hidden' }} />)}
    <NodePorts inputs={storyboard || batch ? [] : render || color || clone ? ports.inputs.filter(port => !port.startsWith('image')) : ports.inputs}
      outputs={storyboard ? [] : ports.outputs} labels={Object.fromEntries(canvasImageSlots(batchIsSku ? 'batch_gen_sku' : data.kind))}
      onAddImageOutput={hasOutputShortcut ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined}
      imageOutputTop={clone ? 178 : retouch ? 148 : undefined}
      separateOutputShortcut={retouch ? 'image' : undefined} />
    {camera ? (
      <button type="button" aria-label={`删除${data.title}节点`} title={`删除${data.title}节点`}
        className="node-close canvas-camera-floating-delete nodrag" onClick={() => data.onDelete?.(id)}>
        <IconTrash size={12} />
      </button>
    ) : <div className="nx-node-header">
      {batchLoop ? <>
        <div className="canvas-loop-heading">
          <span className="canvas-loop-heading-icon"><IconImageTool tool="batchQueue" size={14} /></span>
          <strong>{data.title}</strong>
        </div>
        <div className="canvas-loop-header-actions nodrag nopan">

          <button
            type="button"
            aria-label={`删除${data.title}节点`}
            title={`删除${data.title}节点`}
            className="canvas-batch-header-delete nodrag"
            onClick={() => data.onDelete?.(id)}
          >
            <IconTrash size={12} />
          </button>
        </div>
      </> : render ? <div className="canvas-render-heading">
        <IconImageTool tool="generate" size={17} />
        <span><strong>{data.title === 'AI 渲染' ? '商品视觉渲染' : data.title}</strong><small>白模决定成图中的商品及数量</small></span>
      </div> : retouch ? <div className="canvas-retouch-heading">
        <span><IconImageTool tool="generate" size={15} /></span>
        <div>
          <strong>{data.title}</strong>
          <small>{retouchCount > 1 ? `批量精修 · ${retouchCount} 张商品图` : '光影材质提质 · 保留结构与文字'}</small>
        </div>
      </div> : color ? <span className="canvas-color-heading"><b aria-hidden="true">C</b>{data.title}</span>
        : clone ? <span className="canvas-clone-heading"><IconImageTool tool="copy" size={17} />{data.title}</span>
        : expert ? <div className="canvas-expert-heading"><span><IconImageTool tool="flow" size={19} /></span>
          <div><strong>{data.expertName?.trim() || data.title}</strong><small>{data.experts?.length ?? 0} 位专家 · {data.expertReview ? '待审阅' : data.outputText ? '已完成' : '未运行'}</small></div>
        </div> : batch ? <div className="canvas-batch-heading"><span><IconImageTool tool="copy" size={14} /></span>
          <div><strong>{data.title}</strong>
            <small>{batchIsSku ? `${data.skuItems?.length ?? 0} 款 SKU` : `${data.screens?.length ?? 0} 屏`} · {batchSourceCount} 张素材</small></div>
        </div> : storyboard ? <div className="canvas-storyboard-heading"><span><IconImageTool tool="grid" size={15} /></span>
          <div><strong>{data.title}</strong><small>{storySummary}</small></div>
        </div> : guard ? <div className="canvas-guard-heading">
          <span><IconImageTool tool="shield" size={14} /></span>
          <strong>{data.title}</strong>
        </div> : <span>{repairMode ? '细节修复' : data.title}</span>}
      {guard && (
        <div className="canvas-guard-header-actions nodrag nopan">
          <NodeChoices label="保护设置范围" values={['简洁', '全部设置']} value={guardFull ? '全部设置' : '简洁'}
            onChange={value => setGuardFull(value === '全部设置')} />
        </div>
      )}
      {batch ? (
        <>
          <div className="canvas-batch-mode-bar nodrag nopan">
            <NodeChoices
              label="生成类型"
              values={batchGenerationChoices}
              value={batchGenerationType}
              disabled={batchWorking || batchAction.busy}
              onChange={nextType => {
                if (nextType === batchGenerationType) return
                // Keep screens as the active output for downstream nodes. SKU has its own list.
                const swap = (batchGenerationType === '主图') !== (nextType === '主图')
                const next = swap ? data.otherPlan?.screens : data.screens
                patch({
                  generationType: nextType,
                  ...(swap && {
                    otherPlan: { screens: data.screens ?? [], studies: data.detailStudies ?? [], open: data.batchOverviewOpen },
                    screens: next ?? [], detailStudies: data.otherPlan?.studies ?? [],
                  }),
                  batchOverviewOpen: nextType === '批量 SKU' ? !!data.skuItems?.length
                    : (swap ? data.otherPlan?.open : undefined) ?? !!next?.length,
                })
              }}
            />
          </div>
          <div className="canvas-batch-header-right">
          <button
            type="button"
            aria-label={`删除${data.title}节点`}
            title={`删除${data.title}节点`}
            className="canvas-batch-header-delete nodrag"
            onClick={() => data.onDelete?.(id)}
          >
            <IconTrash size={12} />
          </button>
          <span className={`canvas-batch-status-pill${batchWorking ? ' is-working' : batchHasDone ? ' is-done' : ''}`}>
            {batchWorking ? '处理中' : batchHasDone ? '已生成' : '待生成'}
          </span>
        </div>
        </>
      ) : !batchLoop && <button type="button" aria-label={`删除${data.title}节点`} title={`删除${data.title}节点`} className="node-close nodrag"
        onClick={() => data.onDelete?.(id)}>{clone || render || color || storyboard || data.kind === 'multi_table' || data.kind === 'video_timeline'
          || data.kind === 'product_retouch' || data.kind === 'product_guard' || expert || fusion
          ? <IconTrash size={12} /> : '×'}</button>}</div>}
    <div className={`canvas-node-tools nodrag nopan${data.cardSized ? ' nowheel' : ''}`}>
      {data.kind === 'multi_table' ? <CanvasTable table={data.table} upstreamText={data.upstreamText ?? ''} files={connected.file ?? []} patch={patch} />
        : data.kind === 'expert_team' ? <ExpertTool data={data} patch={patch} />
        : storyboard ? <CanvasStoryboard id={id} data={data} patch={patch}
          onAddOutput={hasOutputShortcut ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined} />
        : batchLoop ? <BatchLoopTool action={batchAction} id={id} data={data} patch={patch} />
        : data.kind === 'batch_gen' ? <BatchTool action={batchAction} id={id} data={data} patch={patch} />
        : data.kind === 'video_timeline' ? <TimelineTool data={data} patch={patch} />
        : color ? <ColorTool data={data} patch={patch} onPreview={setColorPreview} />
          : <ImageOperation id={id} data={data} patch={patch} guardFull={guardFull} />}
    </div>
    {data.kind === 'multi_table' && <div className="nx-node-foot">可接收文本或表格数据</div>}
    {data.kind === 'video_timeline' && <div className="nx-node-foot">连接图片、视频和音频后导出成片</div>}
    {minimum && selected && data.onFirstResize && data.onSizeChange &&
      <CanvasNodeResize id={id} minimum={minimum} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
    </div>
    {activeColorPreview && (
      <CanvasNodeImageEditor
        id={id}
        data={data}
        path={activeColorPreview.path}
        originalPath={activeColorPreview.originalPath}
        galleryPreview={{
          paths: [activeColorPreview.path],
          onSelect: nextPath => setColorPreview(current => current ? { ...current, path: nextPath } : undefined),
          onClose: () => setColorPreview(undefined),
        }}
      />
    )}
  </>
}
