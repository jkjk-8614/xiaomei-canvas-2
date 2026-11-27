import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Handle, Position, useUpdateNodeInternals, type XYPosition } from '@xyflow/react'
import { api, type CanvasFusionAdjustment, type CanvasFusionBlend, type CanvasFusionOverlap, type CanvasMaskStroke, type CanvasRegion,
  type CanvasTimelineAudioSettings } from '../api'
import { IconImageTool, IconTrash } from '../components/NavIcons'
import { canvasChatOptions, supportsImageTasks } from '../providerCapabilities'
import { useWorkbench } from '../store'
import type { Provider, Task, TaskInput, TaskParams } from '../types'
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
import { CanvasCloneSlots, type CloneExcluded, type CloneProductRoles } from './CanvasCloneSlots'
import { CanvasCloneCopy, type CloneCopyByTemplate } from './CanvasCloneCopy'
import { CloneRunBadge, CloneRunDetails } from './CanvasCloneRun'
import { CanvasNodeResize, type CanvasNodeResizeData } from './CanvasNodeResize'
import { CanvasReversePromptNode, type ReversePromptNodeData } from './CanvasReversePromptNode'
import { CanvasVideoNode } from './CanvasVideoNode'
import { canvasNodeMinimumSize } from './canvasGraph'
import { planBatchLoop, type BatchLoopJob, type BatchLoopSettings, type BatchLoopTask, type RunBatchLoop,
  type SubmitBatchLoopTask } from './batchLoopPlan'

type Screen = { headline: string; prompt: string; taskId?: string }
type ExpertResult = { id?: string; name: string; text: string; inputText?: string; model?: string }
type ExpertRun = { id: string; completedAt: string; results: ExpertResult[] }
type RetouchPreset = { name: string; material: string; request: string; preserve: string }
type FusionRun = { prepared: Promise<string>; stop?: Promise<boolean>; disposed?: boolean }
export type RenderResultPrompt = { base: string; request: string }
export type RetouchSubmission = { lastTaskId: string } | { retouchSubmissionError: string }
export type RetouchResultState = { status: Task['status'] | 'submitting'; paths: string[]; error?: string }

type AdvancedData = Record<string, unknown> & CanvasNodeResizeData & {
  kind: string
  title: string
  connected: ConnectedInputs
  slotPaths?: ConnectedInputs
  upstreamText?: string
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
  onRunClone?: (jobs: CloneJob[]) => Promise<void>
  onRetryClone?: (index: number) => Promise<void>
  onCancelClone?: () => Promise<void>
  activeTaskIds?: string[]
  preset?: string
  retouchOverride?: RetouchPreset
  retouchPresets?: RetouchPreset[]
  whiteBackground?: boolean
  batchRetouch?: boolean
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
  batchRatio?: string
  batchCustomRatioW?: number
  batchCustomRatioH?: number
  batchResolution?: string
  batchCustomWidth?: number
  batchCustomHeight?: number
  batchOrder?: '同时生成' | '按顺序生成'
  batchLoop?: BatchLoopSettings
  batchLoopTasks?: BatchLoopTask[]
  runBatchLoop?: RunBatchLoop
  productName?: string
  screenCount?: number
  market?: string
  generationType?: string
  visual?: string
  textLanguage?: string
  typography?: string
  copyMode?: string
  styling?: string
  modelStyle?: string
  colorRhythm?: string
}

function selectedModel(providers: Provider[], selection?: ModelConfig) {
  const provider = providers.find(item => item.id === selection?.providerId) ?? providers[0]
  if (!provider) throw new Error('请先在 API 设置中添加对应平台')
  const model = (provider.id === selection?.providerId ? selection.model : undefined) ?? provider.models[0]
  if (!model?.trim()) throw new Error('请选择或填写模型名称')
  return { providerId: provider.id, model: model.trim() }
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

function cloneMissing(products: string[], templates: string[], others: string[], pairing?: string) {
  if (!products.length || !templates.length) return '请选择产品图和版式模板'
  if (pairing === '多款同版') {
    if (!others.length) return '请选择其他产品参考，并标明次要产品或赠品'
    if (templates.length !== 1) return '多款同版需选 1 张版式模板'
  }
  if (pairing === '逐一配对' && products.length !== templates.length) return '逐一配对需要相同数量的商品图和版式模板'
  return templates.length > 20 ? '每次最多生成 20 张，请减少已选模板' : ''
}

function RequestField({ data, patch, label, placeholder }: { data: AdvancedData; patch: NodePatch; label: string; placeholder?: string }) {
  return <label>{label}<textarea rows={3} value={data.request ?? ''} placeholder={placeholder}
    onChange={event => patch({ request: event.target.value })} /></label>
}

const RENDER_RATIOS = ['1:1', '4:5', '9:16', '16:9', '3:4']
const BATCH_GENERATION_TYPES = ['详情页', '主图', 'SKU']
const BATCH_MARKETS = [
  '淘宝 / 天猫', '京东', '拼多多', '抖音电商', '亚马逊 · 主图组', '亚马逊 · A+ 模块',
  'Shopee', 'Lazada', 'TikTok Shop', 'Temu', 'eBay', 'Etsy', 'AliExpress', '独立站 / Shopify', '通用',
]
const BATCH_COPY_MODES = ['每屏可加短标题', '每屏只标参数', '全部无文字', '每屏需要文案', '预留文案区域', '文案跟随提示词']
const BATCH_LANGUAGES = ['中文', '英语', '俄语', '日语', '韩语', '西班牙语', '法语', '德语', '葡萄牙语', '阿拉伯语', '意大利语']
const BATCH_TYPOGRAPHIES = [
  '自动判断（跟首屏）', '现代中性无衬线', '人文柔和无衬线', '圆润可爱字体', '典雅简约衬线',
  '现代宋意字体', '新中式毛笔字', '几何科技字体', '工业力量字体', '潮流手写展示字体',
  '现代无衬线 · 干净', '粗黑标题 · 有冲击力', '经典衬线 · 沉稳', '圆润黑体 · 亲和',
  '手写书法 · 国风', '科技字体 · 硬朗',
]
const BATCH_MODEL_STYLES = ['自动判断', '无模特', '允许使用模特']
const BATCH_COLOR_RHYTHMS = ['错落', '统一', '明暗交替']
const BATCH_RATIOS = ['1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9', '自定义比例']
const BATCH_RESOLUTIONS = ['1K', '2K', '4K', '自定义尺寸']
const CLONE_PAIRINGS = ['单组复刻', '一款多版', '多款同版']
const CLONE_RATIOS = [
  ['template', '跟随模板'], ['1024x1024', '1:1'], ['768x1024', '3:4'],
  ['768x960', '4:5'], ['576x1024', '9:16'], ['1024x576', '16:9'],
]
const RETOUCH_PRESETS = [
  '通用 · 自然提质', '饰品', '金属 · 自然提质', '3C 数码 · 洁净提质', '服饰 · 熨平整形', '箱包 · 平整挺括',
  '玻璃 · 保留透光', '包装袋', '毛绒玩具', '金属厨具 · 去污翻新', '旧物 · 保留包浆', '皮具 · 保留纹理',
  '相框正视图 · 纯白内芯',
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
    <label>方案名称<input autoFocus value={draft.name} required onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
    <label>产品与材质<input value={draft.material} onChange={event => setDraft({ ...draft, material: event.target.value })} /></label>
    <label>想改善什么<textarea rows={4} aria-label="想改善什么" value={draft.request}
      onChange={event => setDraft({ ...draft, request: event.target.value })} /></label>
    <label>必须保留什么<textarea rows={2} aria-label="必须保留什么" value={draft.preserve}
      onChange={event => setDraft({ ...draft, preserve: event.target.value })} /></label>
    <div className="canvas-tool-row">
      <button type="button" onClick={onCancel}>取消</button>
      <button type="button" disabled={!name} onClick={() => apply(false)}>修改方案</button>
      <button type="button" disabled={!name} onClick={() => apply(true)}>保存方案</button>
    </div>
  </div>
}

function ColorTool({ data, patch }: { data: AdvancedData; patch: NodePatch }) {
  const action = useNodeAction()
  const patchRef = useRef(patch)
  useEffect(() => { patchRef.current = patch }, [patch])
  const source = data.connected.image?.[0] ?? data.slotPaths?.image?.[0]
  const reference = data.connected['image:reference']?.[0] ?? data.slotPaths?.['image:reference']?.[0]
  const strength = data.strength ?? 80
  const preserveLight = data.preserveLight ?? true
  const key = source && reference && !data.colorCycle ? JSON.stringify(['lab-d65', source, reference, strength, preserveLight]) : undefined
  const result = key && key === data.colorResultKey ? data.resultPath : undefined
  const [failure, setFailure] = useState<{ key: string; message: string }>()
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
  return <>
    <div className={`canvas-color-preview${source ? ' has-source' : ''}${result ? ' has-result' : ''}`}>
      {preview ? <><NodeImage path={preview} label={result ? '调色预览' : '待修复图'} canDrag={data.canDragImage} />
        <span className="canvas-color-preview-label">{result ? '输出' : '待修复'}</span></>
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

function ImageOperation({ id, data, patch }: { id: string; data: AdvancedData; patch: NodePatch }) {
  const configuredProviders = useWorkbench(state => state.providers)
  const providers = configuredProviders.filter(supportsImageTasks)
  const tasks = useWorkbench(state => state.tasks)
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
  const [guardFull, setGuardFull] = useState(false)
  const [guardTool, setGuardTool] = useState<'涂抹商品' | '橡皮擦' | '框选商品'>('涂抹商品')
  const [guardExpanded, setGuardExpanded] = useState(false)
  const guardDialog = useRef<HTMLDialogElement>(null)
  const guardControls = useCanvasMaskControls(4)
  const [guardImageSize, setGuardImageSize] = useState<{ path: string; width: number; height: number }>()
  const [guardAngleOpen, setGuardAngleOpen] = useState(false)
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
  const retouch = data.kind === 'product_retouch'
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
  const sources = clone ? selectedClonePaths('image') : retouch && data.retouchInputs ? data.retouchInputs : paths('image')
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
  const currentTasks = currentIds.flatMap(id => tasks.find(item => item.id === id) ?? [])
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

  async function queue(references: string[][], makePrompt: (paths: string[]) => string, renderPrompt?: RenderResultPrompt) {
    if (pending) return
    const model = selectedModel(providers, data.imageModel)
    const taskInput = (referencePaths: string[], size: string): TaskInput => ({
      kind: 'image2image', ...model, referencePaths, prompt: makePrompt(referencePaths),
      params: { size, n: data.count ?? 1, quality: data.quality },
    })
    if (clone && data.onRunClone) {
      setCloneDetails(undefined)
      await data.onRunClone(references.map(referencePaths => ({
        input: taskInput(referencePaths, data.size ?? '1024x1024'),
        followTemplate: data.templateSize !== false,
      })))
      return
    }
    const ids: string[] = []
    try {
      if (data.onRetouchQueued) {
        const inputs = references.map(paths => taskInput(paths, data.size ?? '4096x4096'))
        const record = data.onRetouchQueued(inputs)
        if (!record) return
        for (const [index, input] of inputs.entries()) {
          try {
            const task = await api.createTask(input)
            record(index, { lastTaskId: task.id })
          } catch (error) {
            record(index, { retouchSubmissionError: error instanceof Error ? error.message : String(error) })
          }
        }
        return
      }
      for (const referencePaths of references) {
        let size = data.size ?? '1024x1024'
        if (render && (!data.size || data.renderRatio || data.renderResolution || data.followRenderSource !== undefined)) {
          const [width, height] = data.followRenderSource !== false
            ? await api.canvasImageSize(referencePaths[0]) : (data.renderRatio ?? '1:1').split(':').map(Number)
          size = sizedRatio(width / height, data.renderResolution ?? '2K')
        }
        const task = await api.createTask(taskInput(referencePaths, size))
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
    await queue(retouch && data.batchRetouch ? sources.map(path => [path]) : [references], () => prompt, render ? {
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
      if (data.batchRetouch) patch({ retouchInputs: sources.length ? sources.map((item, index) => index === productIndex ? path : item) : [path] })
      else data.onRetouchSourceChange?.(path)
    }
    if (data.pickCanvasImages) data.pickCanvasImages(selected ? [selected] : [], 1, apply)
    else void action.run(async () => apply(await api.pickImageFiles(false)))
  }
  const modelFields = <ModelFields label="生图" providers={providers} value={data.imageModel ?? {}}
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
      {(render || clone) && <IconImageTool tool="generate" size={14} />}
      {action.busy || pending ? guard ? '正在生成参考图…' : fusion ? '正在融合…'
        : retouch ? retouchSubmitting ? '正在提交…' : '精修中…' : '处理中…'
        : guard ? '生成保护参考图' : fusion ? '开始融合'
        : scene ? '开始修复' : retouch ? sources.length > 1 && data.batchRetouch ? `批量精修 ${sources.length} 张` : '开始精修'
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
    const updateMask = (strokes: CanvasMaskStroke[]) => patch({
      guardMask: { source: main, strokes }, region: null, resultPath: null, resultSource: null,
    })
    const sourceSize = guardImageSize?.path === main ? guardImageSize : undefined
    const guardWorkspace = (expanded = false) => <>
          <strong>1. 选择商品原图</strong>
          <div className="canvas-guard-source">
            {main ? <div className="canvas-tool-row">
              <NodeImage path={main} label="商品原图" onLoad={(width, height) => setGuardImageSize({ path: main, width, height })} />
              <span title={main}><strong>{fileName(main)}</strong>
                {sourceSize && <small>{sourceSize.width} × {sourceSize.height} · 原图</small>}
              </span>
            </div> : <div>
              <select aria-label="选择商品原图" value="" onChange={event => {
                if (event.target.value) patch({ slotPaths: { ...data.slotPaths, image: [event.target.value] } })
              }}>
                <option value="">请先连接产品图片</option>
                {data.canvasImages?.map(({ path, label }) => <option key={path} value={path}>{label}</option>)}
              </select>
              <small className="muted">请先选择商品原图</small>
            </div>}
            {!expanded && !data.connected.image?.length && <button type="button" aria-label={main ? '更换商品原图' : '添加商品原图'}
              title={main ? '更换商品原图' : '添加商品原图'} onClick={() => pickSingleImageSlot('image')}>＋</button>}
          </div>
          <div className="canvas-tool-row canvas-section-heading">
            <strong>2. 标记保留区域</strong>
            {expanded ? <button type="button" autoFocus onClick={() => guardDialog.current?.close()}>收起编辑</button>
              : <button type="button" aria-haspopup="dialog" disabled={!main} onClick={() => {
                guardDialog.current?.showModal()
                setGuardExpanded(true)
              }}>放大编辑</button>}
          </div>
          <div className="canvas-guard-editor">
            <NodeChoices label="标记方式" values={['涂抹商品', '橡皮擦', '框选商品']}
              value={guardTool} onChange={setGuardTool} />
            {main ? <CanvasGuardSurface key={main} path={main} strokes={mask} onChange={updateMask} controls={guardControls}
              inline={!expanded} erase={guardTool === '橡皮擦'} productTool={guardTool} /> : <>
              <div className="canvas-tool-row canvas-guard-empty-actions">
                <label>画笔大小<input type="range" min={1} max={20} value={guardControls.size} disabled /></label>
                <button type="button" disabled>撤销</button><button type="button" disabled>重做</button>
                <button type="button" className="canvas-guard-clear" disabled>清空保护区</button>
              </div>
              <small className="canvas-guard-edit-note">涂成灰色的商品区域将被标记为保留区，背景留空。</small>
              <div className="canvas-guard-empty">将商品图片连接到此节点，随后在图上标出需要保护的区域</div>
            </>}
          </div>
    </>
    return <>
      <div className="canvas-tool-row canvas-section-heading">
        <strong>商品保护设置</strong>
        <NodeChoices label="保护设置范围" values={['简单设置', '全部设置']} value={guardFull ? '全部设置' : '简单设置'}
          onChange={value => setGuardFull(value === '全部设置')} />
      </div>
      <div className="canvas-operation-split canvas-guard-layout" inert={action.busy}>
        <div className="canvas-node-tools canvas-guard-workspace">{guardWorkspace()}</div>
        {guardFull ? <CanvasGuardSettings settings={data.guardSettings} mode={data.guardMode} keepMarks={data.keepMarks}
          angle={data.guardAngle} includeSize={includeSize} physicalSize={data.physicalSize} patch={patch} pickImages={data.pickCanvasImages} />
          : <div className="canvas-node-tools canvas-guard-options">
          <strong>3. 选择出图方式</strong>
          <NodeChoices label="出图方式" values={GUARD_MODES} value={data.guardMode ?? '光影融合'} onChange={guardMode => patch({ guardMode })} />
          <p className="muted">{data.guardMode === '仅换背景' ? '保留标记区原图，保持原机位和商品原有光照。'
            : data.guardMode === '换拍摄角度' ? '按目标角度重建商品视图，尽量保留商品细节。'
              : 'AI 自由决定拍摄角度与构图，融合商品与场景的受光、色温和阴影。颜色和细节可能变化。'}</p>
          {data.guardMode === '仅换背景' && (
            <label className="canvas-guard-checkbox">
              <span><strong>适配出图画幅</strong><small>产品等比缩放居中，画幅跟随下游设置</small></span>
              <input type="checkbox" checked={data.guardSettings?.fitCanvasRatio ?? false}
                onChange={event => patch({ guardSettings: { ...data.guardSettings, fitCanvasRatio: event.target.checked } })} />
            </label>
          )}
          {data.guardMode !== '仅换背景' && <div className="canvas-guard-angle">
            <span>拍摄角度<strong>{data.guardAngle || '自由发挥（未指定角度）'}</strong></span>
            <button type="button" disabled={!main} aria-expanded={guardAngleOpen}
              onClick={() => setGuardAngleOpen(value => !value)}>设置拍摄角度</button>
          </div>}
          {(guardAngleOpen || data.guardMode === '换拍摄角度') &&
            <label>拍摄角度<input value={data.guardAngle ?? ''} placeholder="例如 45° 侧前方"
              onChange={event => patch({ guardAngle: event.target.value })} /></label>}
          <label className="canvas-guard-checkbox"><span><strong>保护文字和花纹</strong><small>保留商品的标识、文字和装饰细节</small></span>
            <input type="checkbox" checked={data.keepMarks ?? true} onChange={event => patch({ keepMarks: event.target.checked })} />
          </label>
          <label className="canvas-guard-checkbox"><span><strong>填写商品实物尺寸</strong><small>为下游出图提供长宽高参考</small></span>
            <input type="checkbox" checked={includeSize} onChange={event => patch({ guardIncludeSize: event.target.checked })} />
          </label>
          {includeSize && <label>商品实物尺寸<input value={data.physicalSize ?? ''} placeholder="例如 12 × 8 × 4 cm"
            onChange={event => patch({ physicalSize: event.target.value })} /></label>}
        </div>}
      </div>
      <dialog ref={guardDialog} aria-label="标记产品保护区域" className="canvas-node-edit-dialog canvas-guard-dialog nodrag nopan nowheel"
        onKeyDown={event => event.stopPropagation()} onClose={() => setGuardExpanded(false)}>
        {guardExpanded && <div className="canvas-node-tools">{guardWorkspace(true)}</div>}
      </dialog>
      <div className="canvas-operation-footer">
        <div className="canvas-guard-status">
          {action.busy ? '正在处理商品保护区域…' : !main ? '将商品图片连接到此节点，随后在图上标出需要保护的区域'
            : result.length ? '保护参考图已生成' : missing || '保护设置已更新，可生成参考图'}
          <small className="muted">最终图片在下游「绘画」节点生成</small>
        </div>
        {submit}
      </div>
      {outcome}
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
      <div className="canvas-tool-row">
        <strong>商品原图</strong>
        {data.batchRetouch && !!sources.length && <small>{productIndex + 1} / {sources.length}</small>}
        {!!sources.length && <>
          <button type="button" onClick={chooseRetouchImage}>替换</button>
          <button type="button" onClick={() => {
            if (data.batchRetouch) patch({ retouchInputs: sources.filter((_, index) => index !== productIndex) })
            else data.onRetouchSourceChange?.()
          }}>移除</button>
        </>}
      </div>
      {sources[productIndex] ? <div className={data.batchRetouch ? 'canvas-retouch-gallery-preview is-batch' : 'canvas-retouch-gallery-preview'}>
        <NodeImage path={sources[productIndex]} label="商品原图" canDrag={data.canDragImage} />
      </div> : <button type="button" className="canvas-slot-empty canvas-retouch-empty" aria-label="添加商品原图" onClick={chooseRetouchImage}>
        <span>添加图片</span><small>也可连接画布上的图片节点</small>
      </button>}
      {data.batchRetouch && sources.length > 1 && <div className="canvas-retouch-gallery-thumbs">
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
          {options('搭配方式', data.pairing === '逐一配对' ? [...CLONE_PAIRINGS, data.pairing] : CLONE_PAIRINGS,
            data.pairing ?? '一款多版', pairing => patch({ pairing }))}
        </fieldset>
        {data.quality && <fieldset className="canvas-clone-draft" disabled={pending || action.busy}>
          <details><summary>生成质量</summary><QualityField value={data.quality} patch={patch} /></details>
        </fieldset>}
      </>}
      {retouch && <>
        <div className="canvas-retouch-preset">
          {options('精修方案', [...new Set([...RETOUCH_PRESETS, ...(data.retouchPresets ?? []).map(item => item.name), retouchName])],
            retouchName, preset => patch({ preset, retouchOverride: null }))}
          <button type="button" aria-expanded={customRetouch}
            onClick={() => setCustomRetouch(value => !value)}>自定义</button>
        </div>
        <div className="canvas-retouch-background"><span>背景</span>
          <NodeChoices label="背景" values={['保留背景', '白底']} value={data.whiteBackground ? '白底' : '保留背景'}
            onChange={value => patch({ whiteBackground: value === '白底' })} />
        </div>
        <div className="canvas-retouch-model">
          {modelFields}
          <label>输出清晰度<select value={data.size ?? '4096x4096'} onChange={event => patch({ size: event.target.value })}>
            {SQUARE_SIZES.map((size, i) => <option key={size} value={size}>{RESOLUTIONS[i]}</option>)}
            {data.size && !SQUARE_SIZES.includes(data.size) && <option value={data.size}>{data.size}</option>}
          </select></label>
        </div>
        {data.quality && <details><summary>生成质量</summary><QualityField value={data.quality} patch={patch} /></details>}
      </>}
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

  async function run(continueReviewed = false) {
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
        const { expert, model, systemPrompt } = plan[index]
        setRunningExpert(expert.id)
        const userPrompt = [task || '分析所连接的参考图。', ...results.map(item => `${item.name}\n${item.text}`)].join('\n\n')
        const reply = await api.runMultimodalChat({ ...model, systemPrompt,
          userPrompt, imagePaths: references })
        if (!reply.reply.trim()) throw new Error(`${expert.name}未返回结果，请检查模型后重试`)
        results.push({ id: expert.id, name: expert.name, text: reply.reply, inputText: userPrompt, model: model.model })
        patch({ expertResults: [...results] }, false)
        if (expert.review) {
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

function BatchTool({ data, patch }: { data: AdvancedData; patch: NodePatch }) {
  const providers = useWorkbench(state => state.providers)
  const tasks = useWorkbench(state => state.tasks)
  const refreshTasks = useWorkbench(state => state.refreshTasks)
  const cancelTask = useWorkbench(state => state.cancelTask)
  const chat = canvasChatOptions(providers, data.textModel)
  const action = useNodeAction()
  const [maskOpen, setMaskOpen] = useState(false)
  const [eraseMask, setEraseMask] = useState(false)
  const [runningBatch, setRunningBatch] = useState(false)
  const stopBatch = useRef(false)
  const sequential = data.batchOrder !== '同时生成'
  useEffect(() => () => { stopBatch.current = true }, [])
  const products = data.connected.image?.length ? data.connected.image : data.slotPaths?.image ?? []
  const references = data.connected['image:reference']?.length ? data.connected['image:reference'] : data.slotPaths?.['image:reference'] ?? []
  const product = products[0]
  const strokes = data.guardMask?.source === product ? data.guardMask?.strokes ?? [] : []
  const hasProtection = strokes.some(stroke => !stroke.erase)
  const customBatchRatio = data.batchRatio === '自定义比例'
  const customBatchRes = data.batchResolution === '自定义尺寸'
  const [ratioWidth, ratioHeight] = customBatchRatio
    ? [Math.max(1, data.batchCustomRatioW ?? 1), Math.max(1, data.batchCustomRatioH ?? 1)]
    : (data.batchRatio ?? '1:1').split(':').map(Number)
  const outputSize = customBatchRes
    ? `${Math.max(256, data.batchCustomWidth ?? 1024)}x${Math.max(256, data.batchCustomHeight ?? 1024)}`
    : data.batchRatio || data.batchResolution
      ? sizedRatio((ratioWidth || 1) / (ratioHeight || 1), RESOLUTIONS.includes(data.batchResolution ?? '') ? (data.batchResolution ?? '1K') : '1K')
      : data.size ?? '1024x1024'
  const [productSlot, referenceSlot] = canvasImageSlots(data.kind)
  const slotProps = { connected: data.connected, local: data.slotPaths, patch, onPickCanvasImages: data.pickCanvasImages }
  const screens = data.screens ?? []
  const loop = data.batchLoop ?? {}
  const loopTasks = data.batchLoopTasks ?? []
  const loopImages = [...new Set([...products, ...references])]
  const loopJobs = loop.active ? planBatchLoop(loop, loopImages, [data.request, data.upstreamText].filter(Boolean).join('\n').trim()) : []
  const results = screens.flatMap(screen => tasks.find(task => task.id === screen.taskId)?.resultPaths ?? [])
  const working = [...screens, ...loopTasks].flatMap(entry => {
    const task = tasks.find(item => item.id === entry.taskId)
    return task && ['queued', 'running'].includes(task.status) ? [task.id] : []
  })

  async function plan() {
    const request = [data.productName, data.request, data.upstreamText].filter(Boolean).join('\n').trim()
    if (!request) throw new Error('请填写商品要求或连接提示词')
    const count = data.screenCount ?? 7
    const reply = await api.runMultimodalChat({
      ...selectedTextModel(providers, data.textModel),
      systemPrompt: `你负责规划电商图片。返回恰好 ${count} 屏的 JSON 数组，每项有 headline 和 prompt 两个字符串。${modelOutputRule}`,
      userPrompt: [request, data.market ?? '淘宝 / 天猫', data.generationType ?? '详情页',
        `图中文字：${data.copyMode ?? '跟随提示词'}，语种：${data.textLanguage ?? '中文'}，字体：${data.typography ?? '跟随首屏'}。`,
        `画面信息量：${data.styling ?? '中等'}。`,
        data.modelStyle && `人物模特：${data.modelStyle}。`, data.colorRhythm && `色彩节奏：${data.colorRhythm}。`,
        data.visual].filter(Boolean).join('\n'),
      imagePaths: [...products, ...references],
    })
    const json = reply.reply.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')
    let parsed: unknown
    try { parsed = JSON.parse(json) } catch { throw new Error('文本模型未返回可读的分屏，请重试或手动添加') }
    if (!Array.isArray(parsed) || parsed.length !== count || parsed.some(item => typeof item?.prompt !== 'string' || !item.prompt.trim())) {
      throw new Error(`文本模型需要返回 ${count} 屏，请重新生成或手动添加`)
    }
    patch({ screens: parsed.map((item, index) => ({ headline: String(item.headline || `第 ${index + 1} 屏`), prompt: item.prompt })) })
  }

  async function submitBatch(jobs: BatchLoopJob[], submit: SubmitBatchLoopTask, record: (position: number, taskId: string) => Record<string, unknown>) {
    const ids = [...(data.taskIds ?? [])]
    stopBatch.current = false
    setRunningBatch(true)
    try {
      for (const [position, job] of jobs.entries()) {
        if (stopBatch.current) break
        const task = await submit(job)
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
            const current = useWorkbench.getState().tasks.find(item => item.id === task.id)
            if (!current) throw new Error('无法读取当前分屏任务，请在历史记录中查看结果。')
            status = current.status
            if (status === 'queued' || status === 'running') await new Promise(resolve => window.setTimeout(resolve, 700))
          }
          if (status === 'cancelled') stopBatch.current = true
        }
      }
    } finally {
      setRunningBatch(false)
      await refreshTasks()
    }
  }

  async function generate(indexes: number[]) {
    if (!products.length && !references.length) throw new Error('请先连接商品图或参考图')
    if (!indexes.length || indexes.some(index => !screens[index].prompt.trim())) throw new Error('请为每个选中的分屏填写提示词')
    const model = selectedModel(providers.filter(supportsImageTasks), data.imageModel)
    const protection = product && hasProtection
      ? await api.editCanvasImage({ operation: 'protect', source: product, strokes }) : undefined
    const paths = [...products, ...references, ...(protection ? [protection] : [])]
    const updated = [...screens]
    await submitBatch(indexes.map(index => {
      const screen = screens[index]
      const prompt = [screen.headline, screen.prompt, data.visual, data.upstreamText,
        data.modelStyle && `人物模特：${data.modelStyle}。`, data.colorRhythm && `色彩节奏：${data.colorRhythm}。`,
        products.length && `前 ${products.length} 张图是商品外观依据，保持结构和标识。`,
        references.length && `随后 ${references.length} 张参考图仅用于风格和配色。`,
        protection && '最后一张图是商品保护参考。保留标记区域的形状、比例、边缘和细节。'].filter(Boolean).join('\n')
      return { paths, prompt }
    }), job => api.createTask({ kind: 'image2image', ...model, prompt: job.prompt, referencePaths: job.paths,
      params: { size: outputSize, n: 1, quality: data.quality } }), (position, taskId) => {
      const index = indexes[position]
      updated[index] = { ...screens[index], taskId }
      return { screens: [...updated] }
    })
  }

  async function generateLoop() {
    if (!data.runBatchLoop) throw new Error('请把批量生成节点连接到下游绘画节点')
    await data.runBatchLoop(async submit => {
      if (!loopJobs.length) throw new Error(loop.swapImages ?? true ? '请把图片连接到批量生成节点左侧' : '请选择每轮需要切换的内容')
      const protection = product && hasProtection && loopJobs.some(job => job.paths.includes(product))
        ? await api.editCanvasImage({ operation: 'protect', source: product, strokes }) : undefined
      const updated: BatchLoopTask[] = []
      await submitBatch(loopJobs.map(job => protection && job.paths.includes(product) ? {
        paths: [...job.paths, protection],
        prompt: `${job.prompt}\n最后一张图是商品保护参考，保留标记区域的结构和细节。`,
      } : job), submit, (position, taskId) => {
        updated.push({ title: loopJobs[position].title, taskId })
        return { batchLoopTasks: [...updated] }
      })
    })
  }

  function stop() {
    stopBatch.current = true
    void Promise.all(working.map(cancelTask))
  }

  const locked = action.busy || !!working.length
  if (loop.active) return <CanvasBatchLoop settings={loop} imagePaths={loopImages} jobs={loopJobs} tasks={tasks} runs={loopTasks}
    sequential={sequential} locked={locked} running={runningBatch || !!working.length} error={action.error}
    onChange={change => patch({ batchLoop: { ...loop, ...change } })}
    onOrderChange={batchOrder => patch({ batchOrder })} onRun={() => void action.run(generateLoop)} onStop={stop} />

  return <>
    <small className="canvas-batch-status">{locked ? '处理中' : results.length ? '已生成' : '待生成'}</small>
    <section className="canvas-node-tools canvas-workflow-section" aria-label="素材">
      <div className="canvas-batch-section-heading"><strong>素材</strong><small>产品图决定外观 · 参考图只借风格</small></div>
      <ImageSlots slots={[productSlot]} {...slotProps} layout="batch" />
      <div className="canvas-batch-protection">
        <NodeDialog title="标记商品区域" button={hasProtection ? '编辑产品保护' : '设置产品保护'}
          disabled={!product || locked} icon={<IconImageTool tool="repair" size={13} />} onOpenChange={setMaskOpen}>
          {maskOpen && product && <div className="canvas-node-tools">
            <NodeChoices label="标记方式" values={['涂抹商品', '橡皮擦']} value={eraseMask ? '橡皮擦' : '涂抹商品'}
              onChange={value => setEraseMask(value === '橡皮擦')} />
            <CanvasGuardMask key={product} path={product} strokes={strokes} erase={eraseMask}
              onChange={strokes => patch({ guardMask: { source: product, strokes } })} />
          </div>}
        </NodeDialog>
        <small>标记商品区域，控制比例与轮廓</small>
      </div>
      <ImageSlots slots={[referenceSlot]} {...slotProps} layout="batch" />
    </section>
    <section className="canvas-node-tools canvas-workflow-section" aria-label="文案">
      <div className="canvas-batch-section-heading"><strong>文案</strong></div>
      <label>产品名称<input value={data.productName ?? ''} placeholder="例如：淋浴门" onChange={event => patch({ productName: event.target.value })} /></label>
      <RequestField data={data} patch={patch} label="提示词 / 产品卖点" placeholder="输入产品卖点、画面要求，或连接已有分屏文案" />
      <ModelFields label="文本" providers={chat.providers} value={chat.selection} onChange={textModel => patch({ textModel })} />
      <label>统一视觉要求<textarea rows={3} value={data.visual ?? ''} placeholder="选填，补充整套图片共同遵守的视觉要求"
        onChange={event => patch({ visual: event.target.value })} /></label>
      <div className="canvas-tool-row">
        <button type="button" className="canvas-batch-plan" disabled={locked} onClick={() => void action.run(plan)}>
          <IconImageTool tool="generate" size={15} />生成分屏提示词</button>
        <button type="button" disabled={locked || screens.length >= 20} onClick={() => patch({ screens: [...screens, { headline: `第 ${screens.length + 1} 屏`, prompt: '' }] })}>添加一屏</button>
      </div>
    </section>
    <section className="canvas-node-tools canvas-workflow-section" aria-label="画面">
      <div className="canvas-batch-section-heading"><strong>画面</strong><small>决定整套图的风格与信息量</small></div>
    <div className="canvas-batch-picture-fields">
      {options('生成类型', data.generationType && !BATCH_GENERATION_TYPES.includes(data.generationType)
        ? [...BATCH_GENERATION_TYPES, data.generationType] : BATCH_GENERATION_TYPES,
        data.generationType ?? '详情页', generationType => patch({ generationType }))}
      {options('平台', data.market && !BATCH_MARKETS.includes(data.market)
        ? [...BATCH_MARKETS, data.market] : BATCH_MARKETS,
        data.market ?? '亚马逊 · 主图组', market => patch({ market }))}
      <div className="canvas-batch-stepper">
        <span>屏数</span>
        <div>
          <button type="button" aria-label="减少一屏" disabled={locked || (data.screenCount ?? 7) <= 1}
            onClick={() => patch({ screenCount: Math.max(1, (data.screenCount ?? 7) - 1) })}>−</button>
          <input type="number" aria-label="屏数" min={1} max={20} disabled={locked} value={data.screenCount ?? 7}
            onChange={event => {
              const v = event.currentTarget.valueAsNumber
              if (Number.isFinite(v) && v >= 1 && v <= 20) patch({ screenCount: Math.round(v) })
            }} />
          <button type="button" aria-label="增加一屏" disabled={locked || (data.screenCount ?? 7) >= 20}
            onClick={() => patch({ screenCount: Math.min(20, (data.screenCount ?? 7) + 1) })}>+</button>
        </div>
      </div>
      {options('图中文字', data.copyMode && !BATCH_COPY_MODES.includes(data.copyMode)
        ? [...BATCH_COPY_MODES, data.copyMode] : BATCH_COPY_MODES,
        data.copyMode ?? '每屏可加短标题', copyMode => patch({ copyMode }))}
      {options('语种', data.textLanguage && !BATCH_LANGUAGES.includes(data.textLanguage)
        ? [...BATCH_LANGUAGES, data.textLanguage] : BATCH_LANGUAGES,
        data.textLanguage ?? '中文', textLanguage => patch({ textLanguage }))}
      {options('字体风格', data.typography && !BATCH_TYPOGRAPHIES.includes(data.typography)
        ? [...BATCH_TYPOGRAPHIES, data.typography] : BATCH_TYPOGRAPHIES,
        data.typography ?? '自动判断（跟首屏）', typography => patch({ typography }))}
    </div>
      <small className="muted">{data.generationType === '主图' ? '突出商品及重点卖点。' : data.generationType === 'SKU'
        ? '按每款 SKU 差异生成整齐统一的规格展示图。' : '展示场景、卖点、细节和参数。'}</small>
      <strong>画面细节</strong>
      <div className="canvas-tool-fields">
        {options('模特设置', data.modelStyle && !BATCH_MODEL_STYLES.includes(data.modelStyle)
          ? [...BATCH_MODEL_STYLES, data.modelStyle] : BATCH_MODEL_STYLES,
          data.modelStyle ?? '自动判断', modelStyle => patch({ modelStyle }))}
        {options('丰富度', ['精简', '中等', '丰富'], data.styling ?? '中等', styling => patch({ styling }))}
        {options('色彩节奏', data.colorRhythm && !BATCH_COLOR_RHYTHMS.includes(data.colorRhythm)
          ? [...BATCH_COLOR_RHYTHMS, data.colorRhythm] : BATCH_COLOR_RHYTHMS,
          data.colorRhythm ?? '错落', colorRhythm => patch({ colorRhythm }))}
      </div>
    </section>
    <div className="canvas-batch-screens nowheel">
      {screens.map((screen, index) => {
        const task = tasks.find(item => item.id === screen.taskId)
        function edit(change: Partial<Screen>) {
          patch({ screens: screens.map((item, i) => i === index ? { ...item, ...change } : item) })
        }
        return <div key={index} className="canvas-node-tools canvas-image-slot">
          <label>{`第 ${index + 1} 屏标题`}<input disabled={locked} value={screen.headline} onChange={event => edit({ headline: event.target.value })} /></label>
          <label>分屏提示词<textarea disabled={locked} rows={2} value={screen.prompt} onChange={event => edit({ prompt: event.target.value })} /></label>
          <div className="canvas-tool-row">
            <button type="button" disabled={locked} onClick={() => void action.run(() => generate([index]))}>生成这一屏</button>
            <button type="button" disabled={locked} onClick={() => patch({ screens: screens.filter((_, i) => i !== index) })}>移除</button>
            {task?.status === 'queued' && <span>排队中</span>}{task?.status === 'running' && <span>生成中</span>}
            {task?.status === 'cancelled' && <span>已取消</span>}
          </div>
          <NodeError error={task?.error ?? undefined} />
          {task?.resultPaths.map((path, i) => <NodeImage key={path} path={path} label={`分屏结果 ${i + 1}`} canDrag={data.canDragImage} />)}
        </div>
      })}
    </div>
    <section className="canvas-node-tools canvas-workflow-section" aria-label="输出">
    <div className="canvas-batch-section-heading"><strong>输出</strong><small>应用到全部屏</small></div>
    <ModelFields label="生图" providers={providers.filter(supportsImageTasks)} value={data.imageModel ?? {}} onChange={imageModel => patch({ imageModel })} />
    {data.size && !data.batchRatio && !data.batchResolution
      ? <div className="canvas-tool-fields">{imageSizes(data, patch)}<QualityField value={data.quality} patch={patch} /></div>
      : <>
        <div className="canvas-tool-fields">
          {options('画幅比例', BATCH_RATIOS, data.batchRatio ?? '1:1', batchRatio => patch({ batchRatio }))}
          {options('清晰度', BATCH_RESOLUTIONS, data.batchResolution ?? '1K', batchResolution => patch({ batchResolution }))}
          <QualityField value={data.quality} patch={patch} />
        </div>
        {customBatchRatio && <div className="canvas-tool-fields">
          <NumberField label="比例宽" value={data.batchCustomRatioW ?? 1} min={1} max={99} onChange={batchCustomRatioW => patch({ batchCustomRatioW })} />
          <NumberField label="比例高" value={data.batchCustomRatioH ?? 1} min={1} max={99} onChange={batchCustomRatioH => patch({ batchCustomRatioH })} />
        </div>}
        {customBatchRes && <div className="canvas-tool-fields">
          <NumberField label="宽 (px)" value={data.batchCustomWidth ?? 1024} min={256} max={4096} step={64} onChange={batchCustomWidth => patch({ batchCustomWidth })} />
          <NumberField label="高 (px)" value={data.batchCustomHeight ?? 1024} min={256} max={4096} step={64} onChange={batchCustomHeight => patch({ batchCustomHeight })} />
        </div>}
      </>}
    <details className="canvas-batch-more">
      <summary><strong>更多设置</strong><small>生成顺序 · 高级循环模式</small></summary>
      <div className="canvas-node-tools">
        <label>生成顺序
          <select value={data.batchOrder ?? '按顺序生成'} disabled={locked}
            onChange={event => patch({ batchOrder: event.target.value })}>
            <option>同时生成</option><option>按顺序生成</option>
          </select>
        </label>
        <small className="muted">{sequential ? '一张完成后，再处理下一张。' : '一次提交各屏任务，由任务队列调度。'}</small>
        <button type="button" className="canvas-loop-open" disabled={locked}
          onClick={() => patch({ batchLoop: { ...loop, active: true } })}>
          <IconImageTool tool="settings" size={13} />高级循环模式
        </button>
      </div>
    </details>
    {!products.length && !references.length && <small className="canvas-batch-warning">
      <IconImageTool tool="info" size={13} />请先接入图片
    </small>}
    <small className="muted">{screens.length} 屏 · {products.length + references.length} 张素材 · {outputSize.replace('x', ' × ')}</small>
    <div className="canvas-tool-row">
      <button type="button" className="primary canvas-batch-run" disabled={locked || !screens.length || (!products.length && !references.length)}
        onClick={() => void action.run(() => generate(screens.map((_, i) => i)))}>
        <IconImageTool tool="play" size={14} />{runningBatch ? '正在生成' : `批量生成 ${screens.length} 屏`}
      </button>
      {(runningBatch || !!working.length) && <button type="button" onClick={stop}>取消剩余任务</button>}
      {!!results.length && <button type="button" disabled={action.busy} onClick={() => void action.run(async () => { await api.saveCanvasFiles(results) })}>下载结果</button>}
    </div>
    <NodeError error={action.error} />
    </section>
  </>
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
  return <div className="canvas-node-tools canvas-timeline-workspace" style={{ width: formWidth }}>
    <div className="canvas-timeline-heading"><strong>视频时间线</strong><span>{clips.length} 画面 · {audio.length} 音频</span></div>
    <fieldset className="canvas-node-tools canvas-timeline-content nowheel" disabled={action.busy} aria-label="时间线设置">
      <section className="canvas-node-tools canvas-timeline-section" aria-label="画面顺序">
        <strong>画面顺序</strong>
        {!clips.length && <span>连接视频或图片节点，按顺序编排画面。</span>}
        <ol className="canvas-timeline-tracks">{clips.map((path, index) => {
          const video = canvasFileKind(path) === 'video'
          const seconds = data.durations?.[path] ?? (video ? 5 : 3)
          return <li key={path} aria-label={fileName(path)}>
            <div className="canvas-timeline-track-head">
              <strong>{video ? '视频' : '图片'}</strong><span title={path}>{fileName(path)}</span>
              <TimelineOrderButtons label={fileName(path)} index={index} count={clips.length} disabled={action.busy}
                onMove={offset => patch({ clips: move(clips, index, offset) })} />
            </div>
            <div className="canvas-timeline-track-fields">
              <NumberField label="时长" value={seconds} min={0.1} max={Math.max(120, seconds)} step={0.1}
                onChange={value => patch({ durations: { ...data.durations, [path]: value } })} />
              {video && <NumberField label="入点" value={data.clipStarts?.[path] ?? 0} min={0} step={0.1}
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
        onClick={() => void action.run(async () => {
          const resultPath = await api.exportCanvasTimeline({
            clips: clips.map(path => ({ path, seconds: data.durations?.[path] ?? (canvasFileKind(path) === 'video' ? 5 : 3),
              sourceIn: data.clipStarts?.[path] })),
            audio, audioSettings: Object.fromEntries(audio.map(path => [path, audioSettings(path)])),
            subtitle: data.timelineSubtitle ?? '', width, height,
          })
          patch({ resultPath }, false)
        })}>{action.busy ? '正在导出…' : '导出 MP4'}</button>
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
  const batchAdvanced = data.kind === 'batch_gen' && Boolean(data.batchLoop?.active)
  useEffect(() => {
    if (data.kind === 'batch_gen') updateNodeInternals(id)
  }, [id, data.kind, batchAdvanced, updateNodeInternals])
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
  const repairMode = fusion && data.fusionMode === '双图细节修复'
  const hasOutputShortcut = selected && Boolean(data.onAddFromResult)
    && (render || clone || color || camera || expert || batch || fusion || data.kind === 'product_guard' || data.kind === 'product_retouch')
  const batchSourceCount = batch ? new Set(canvasImageSlots(data.kind).flatMap(([slot]) =>
    connected[slot]?.length ? connected[slot] : data.slotPaths?.[slot] ?? [])).size : 0
  const minimum = canvasNodeMinimumSize(data.kind)
  return <div className={`nx-node specialist-node-card canvas-advanced-node canvas-kind-${data.kind}${batchAdvanced ? ' is-batch-loop' : ''}`}
    data-clone-status={data.cloneRun?.state}>
    {data.cloneRun && <CloneRunBadge run={data.cloneRun} />}
    <ArchivedConnectionPorts data={data} />
    <NodePorts inputs={render || color || clone || batch && !batchAdvanced ? ports.inputs.filter(port => !port.startsWith('image')) : ports.inputs}
      outputs={ports.outputs} labels={Object.fromEntries(canvasImageSlots(data.kind))}
      onAddImageOutput={hasOutputShortcut ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined}
      imageOutputTop={clone ? 178 : undefined} />
    {camera ? (
      <button type="button" aria-label={`删除${data.title}节点`} title={`删除${data.title}节点`}
        className="node-close canvas-camera-floating-delete nodrag" onClick={() => data.onDelete?.(id)}>
        <IconTrash size={12} />
      </button>
    ) : <div className="nx-node-header">
      {batchAdvanced ? <><span>高级设置</span><button type="button" className="canvas-loop-back nodrag"
        onClick={() => patch({ batchLoop: { ...data.batchLoop, active: false } })}>← 返回简洁设置</button></> : render ? <div className="canvas-render-heading">
        <IconImageTool tool="generate" size={17} />
        <span><strong>{data.title === 'AI 渲染' ? '商品视觉渲染' : data.title}</strong><small>白模决定成图中的商品及数量</small></span>
      </div> : color ? <span className="canvas-color-heading"><b aria-hidden="true">C</b>{data.title}</span>
        : clone ? <span className="canvas-clone-heading"><IconImageTool tool="copy" size={17} />{data.title}</span>
        : expert ? <div className="canvas-expert-heading"><span><IconImageTool tool="flow" size={19} /></span>
          <div><strong>{data.expertName?.trim() || data.title}</strong><small>{data.experts?.length ?? 0} 位专家 · {data.expertReview ? '待审阅' : data.outputText ? '已完成' : '未运行'}</small></div>
        </div> : batch ? <div className="canvas-batch-heading"><span><IconImageTool tool="copy" size={15} /></span>
          <div><strong>{data.title === '批量生成' ? '批量生图' : data.title}</strong>
            <small>{data.screens?.length ?? 0} 屏 · {batchSourceCount} 张素材</small></div>
        </div> : <span>{repairMode ? '细节修复' : data.title}</span>}
      {!batchAdvanced && <button type="button" aria-label={`删除${data.title}节点`} title={`删除${data.title}节点`} className="node-close nodrag"
        onClick={() => data.onDelete?.(id)}>{clone || render || color || data.kind === 'multi_table' || data.kind === 'video_timeline'
          || data.kind === 'product_retouch' || data.kind === 'product_guard' || expert || batch || fusion
          ? <IconTrash size={12} /> : '×'}</button>}</div>}
    <div className={`canvas-node-tools nodrag nopan${data.cardSized ? ' nowheel' : ''}`}>
      {data.kind === 'multi_table' ? <CanvasTable table={data.table} upstreamText={data.upstreamText ?? ''} files={connected.file ?? []} patch={patch} />
        : data.kind === 'expert_team' ? <ExpertTool data={data} patch={patch} />
        : data.kind === 'batch_gen' ? <BatchTool data={data} patch={patch} />
        : data.kind === 'video_timeline' ? <TimelineTool data={data} patch={patch} />
        : color ? <ColorTool data={data} patch={patch} />
          : <ImageOperation id={id} data={data} patch={patch} />}
    </div>
    {data.kind === 'multi_table' && <div className="nx-node-foot">可接收文本或表格数据</div>}
    {data.kind === 'video_timeline' && <div className="nx-node-foot">连接图片、视频和音频后导出成片</div>}
    {minimum && selected && data.onFirstResize && data.onSizeChange &&
      <CanvasNodeResize id={id} minimum={minimum} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}
