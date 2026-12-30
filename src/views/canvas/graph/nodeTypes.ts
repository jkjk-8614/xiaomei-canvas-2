import { type TaskInput, type TaskParams } from '../../../types'
import { type CanvasComfyActions, type CanvasComfyData } from '../workflow/CanvasComfyNode'
import { type ChatConversationTurn } from '../chat/canvasChatUtils'
import { type SmartEdit } from '../images/CanvasSmartEdit'
import { type ComfyOutcome } from '../../comfy/comfyTypes'
import { type CanvasNodeResizeData } from './CanvasNodeResize'
import { type PaintInputSize, type PaintRatioKey, type PaintResolution } from '../paint/canvasPaintParams'
import { type BatchLoopSourceSummary } from '../batch/batchLoopPlan'
import { type ConnectedInputs, type ModelConfig, type PickCanvasImages } from './CanvasNodeTools'
import {
  type CanvasExpansion, type CanvasGridLayout, type CanvasMaskStroke, type CanvasPerspectiveRepair,
  type CanvasRegion,
} from '../../../api'
import { type Camera, DEFAULT_COMPOSER_INSETS, type CloneRun, type CloneRunState } from './canvasNodeData'
import { type CanvasUploadItem } from './canvasNodePorts'
import { type ImportedMedia } from '../media/CanvasImportedMedia'
import { GROUP_IMAGE_SIZE } from './canvasGraph'
import { type BlueprintKind } from './nodeCatalog'

export interface RetouchUploadTask {
  input: TaskInput
  startedAt: number
  finishedAt?: number
  originalPath?: string
}

export interface UploadNodeData extends Record<string, unknown>, CanvasNodeResizeData {
  videoFrameSlot?: 'first' | 'last'
  groupImageSize?: typeof GROUP_IMAGE_SIZE
  path: string
  label: string
  savedImagePrompts?: Record<string, string>
  cloneBatch?: CloneRun
  cloneResult?: CloneRunState
  retouchRunId?: string
  lastTaskId?: string
  retouchSubmissionError?: string
  retouchTask?: RetouchUploadTask
  running?: boolean
  onViewRetouch?: () => void
  onRetryRetouch?: () => void
  resultReplacements?: Record<string, string>
  onReplaceCloneResult?: (id: string, original: string, replacement: string) => void
  importedMedia?: ImportedMedia[]
  canDragImage?: boolean
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onDelete?: (id: string) => void
  onCrop?: (id: string, path: string, region: CanvasRegion) => Promise<void>
  onCreateMask?: (id: string, path: string, strokes: CanvasMaskStroke[]) => Promise<void>
  onEraseRegion?: (id: string, path: string, strokes: CanvasMaskStroke[]) => Promise<void>
  onExpandImage?: (id: string, path: string, input: CanvasExpansion) => Promise<void>
  onOpenOcr?: (id: string, path: string) => void
  onOpenSmartEdit?: (id: string, path: string, initialPrompt?: string) => void
  onAddCamera?: (id: string, path: string, camera: Camera) => void
  onOpenLayers?: (id: string, path: string) => void
  onOpenLongSlices?: (id: string, path: string) => void
  onRemoveImageBackground?: (id: string, path: string) => Promise<void>
  onOutputImageGrid?: (id: string, paths: string[], layout?: CanvasGridLayout, splitColumns?: number) => void
  onSaveBrush?: (id: string, path: string) => void
  onDetailRepair?: (id: string, path: string) => void
  onEditImage?: (id: string, path: string, repair: CanvasPerspectiveRepair) => Promise<void>
  canvasImages?: { path: string; label: string }[]
  onAddFromResult?: (id: string, left: number, top: number, sourceHandle?: string) => void
  composerInsets?: typeof DEFAULT_COMPOSER_INSETS
  uploadImages?: CanvasUploadItem[]
  uploadSelection?: string[]
  uploadLayout?: 'grid' | 'horizontal' | 'vertical'
  uploadFolded?: boolean
  dropTarget?: boolean
  groupCutoutBusy?: boolean
  onAppendUploads?: (id: string, paths: string[]) => void
  onManageUploads?: (id: string, patch: Partial<UploadNodeData>, resetSize?: boolean) => void
  onRemoveGroupBackground?: (id: string, paths: string[]) => Promise<void>
  onRetouchUploads?: (id: string) => void
}

export interface PromptNodeData extends Record<string, unknown>, CanvasNodeResizeData {
  text: string
  upstreamText?: string
  linkedImagePaths?: string[]
  referencePaths?: string[]
  pickCanvasImages?: PickCanvasImages
  collapsed?: boolean
  request?: string
  systemPrompt?: string
  textModel?: ModelConfig
  running?: boolean
  promptRunSignature?: string
  onRunPrompt?: (id: string) => Promise<void>
  onCancelPrompt?: (id: string) => void
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onDelete?: (id: string) => void
  onAddFromResult?: (id: string, left: number, top: number, sourceHandle?: string) => void
}

export interface ChatNodeData extends Record<string, unknown>, CanvasNodeResizeData {
  title?: string
  systemPrompt: string
  skillId?: string
  chatRun?: { status: 'succeeded' | 'failed' | 'cancelled'; seconds: number }
  chatStartedAt?: number
  activeRunId?: string
  chatRunSignature?: string
  userPrompt: string
  outputText: string
  reasoningText?: string
  thinkingActive?: boolean
  downstreamMode: 'text_and_image' | 'text_only'
  providerId: string
  model: string
  running?: boolean
  upstreamWaitingLabel?: string
  pendingUpstreamNames?: string[]
  linkedImagePaths?: string[]
  referencePaths?: string[]
  imageOrder?: string[]
  excludedLinkedPaths?: string[]
  multiTurn?: boolean
  maxContextTurns?: number
  temperature?: number
  maxTokens?: number
  turns?: ChatConversationTurn[]
  connected?: ConnectedInputs
  pickCanvasImages?: PickCanvasImages
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onAddFromResult?: (id: string, left: number, top: number, sourceHandle?: string) => void
  onRunChat?: (id: string) => void
  onCancelChat?: (id: string) => void
  onEnsureUpstream?: () => Promise<{ imagePaths: string[]; upstreamText: string; connected: ConnectedInputs } | null>
  creativeKind?: import('../video/videoCreative').CreativeKind
  creative?: import('../video/videoCreative').CreativeSettings
  onSpawnVideoFromCreative?: (id: string) => void
  onSpawnPaintFromChat?: (id: string) => void
  onDelete?: (id: string) => void
}

export interface PaintNodeData extends Record<string, unknown> {
  savedGeneration?: import('../../../types').Task
  referenceRoles?: import('../../shared/referenceRoles').RoleBindings
  localTypography?: TaskParams['localTypography']
  groupImageSize?: typeof GROUP_IMAGE_SIZE
  title?: string
  subtitle?: string
  providerId: string
  model: string
  size: string
  ratioLabel?: string
  paintResolution?: PaintResolution
  doubaoDispatchModel?: string
  dreaminaCanvasResolution?: string
  flowImage?: TaskParams['flowImage']
  doubaoImage?: {model: string; ratio: string}
  paintRatio?: PaintRatioKey
  paintCustomWidth?: number
  paintCustomHeight?: number
  paintRatioW?: number
  paintRatioH?: number
  outputFormat?: TaskParams['outputFormat']
  n: number
  assetKind?: import('../paint/assetPresets').AssetKind
  propAsset?: boolean
  extraPrompt: string
  lastTaskId?: string
  activeTaskIds?: string[]
  batchPending?: boolean
  batchLoopSource?: BatchLoopSourceSummary
  onRunBatchLoop?: (batchId: string) => void
  onFocusNode?: (nodeId: string) => void
  // Only older saved canvases have separate result cards. Keep their positions and links.
  resultSplitTaskId?: string
  resultSplitNodeIds?: string[]
  resultTaskIndex?: number
  resultSplitFrom?: string
  renderResult?: boolean
  renderBasePrompt?: string
  retouchRunId?: string
  retouchSubmissionError?: string
  canvasExpansion?: NonNullable<TaskParams['canvasExpansion']> & { source: string; initialSize: string }
  paintSubmissionError?: string
  smartEdit?: Pick<SmartEdit, 'mask' | 'strokes'> & { source: string; aspectRatio: number; sourceSize?: PaintInputSize }
  gridSlices?: string[]
  gridSlicesFolded?: boolean
  gridSliceGap?: number
  expansionSubmissionError?: string
  comfyOutcome?: ComfyOutcome
  onUpdateComfyOutcome?: (next: ComfyOutcome) => void
  onRetryComfy?: () => void
  running?: boolean
  upstreamWaitingLabel?: string
  pendingUpstreamNames?: string[]
  referencePaths?: string[]
  imageOrder?: string[]
  excludedLinkedPaths?: string[]
  importedMedia?: ImportedMedia[]
  canDragImage?: boolean
  linkedImagePaths?: string[]
  canvasImages?: { path: string; label: string }[]
  pickCanvasImages?: PickCanvasImages
  upstreamText?: string
  quality?: TaskParams['quality']
  resultPath?: string
  resultReplacements?: Record<string, string>
  resultDisplayWidth?: number
  composerInsets?: typeof DEFAULT_COMPOSER_INSETS
  onCrop?: (id: string, path: string, region: CanvasRegion) => Promise<void>
  onCreateMask?: (id: string, path: string, strokes: CanvasMaskStroke[]) => Promise<void>
  onEraseRegion?: (id: string, path: string, strokes: CanvasMaskStroke[]) => Promise<void>
  onExpandImage?: (id: string, path: string, input: CanvasExpansion) => Promise<void>
  onOpenOcr?: (id: string, path: string) => void
  onOpenSmartEdit?: (id: string, path: string, initialPrompt?: string) => void
  onAddCamera?: (id: string, path: string, camera: Camera) => void
  onOpenLayers?: (id: string, path: string) => void
  onOpenLongSlices?: (id: string, path: string) => void
  onRemoveImageBackground?: (id: string, path: string) => Promise<void>
  onOutputImageGrid?: (id: string, paths: string[], layout?: CanvasGridLayout, splitColumns?: number) => void
  onSaveBrush?: (id: string, path: string) => void
  onDetailRepair?: (id: string, path: string) => void
  onEditImage?: (id: string, path: string, repair: CanvasPerspectiveRepair) => Promise<void>
  onAddFromResult?: (id: string, left: number, top: number) => void
  onViewRetouch?: () => void
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onRun?: (id: string) => void
  onDelete?: (id: string) => void
}

export interface SpecialistNodeData extends Record<string, unknown>, CanvasComfyData, CanvasComfyActions, CanvasNodeResizeData {
  kind: BlueprintKind
  title: string
  subtitle: string
  icon: string
  note: string
  hasComfyOutput?: boolean
  compareValue?: number
  linkedImagePaths?: string[]
  importedMedia?: ImportedMedia[]
  canDragImage?: boolean
  path?: string
  sketch?: import('../images/CanvasSketchBoard').Sketch
  onChange?: (id: string, patch: Record<string, unknown>, undoable?: boolean) => void
  onDelete?: (id: string) => void
}

export interface StoryboardScreenItem {
  code: string
  headline: string
  subline: string
  prompt: string
  ratio: string
  taskId?: string
}

export interface StoryboardNodeData extends Record<string, unknown> {
  title?: string
  screens: StoryboardScreenItem[]
  canDragImage?: boolean
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onRunScreen?: (nodeId: string, screenIndex: number) => void
  onSpawnPaintFromScreen?: (nodeId: string, screenIndex: number) => void
  onDuplicateGroup?: (nodeId: string) => void
  onDelete?: (id: string) => void
}
