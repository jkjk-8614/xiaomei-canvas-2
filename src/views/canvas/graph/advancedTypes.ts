import type { NarrationMode } from './scriptTextRules'
import { type WorkflowJob } from '../workflow/canvasWorkflowRun'
import { type ComponentProps } from 'react'
import { type Rect, type XYPosition } from '@xyflow/react'
import {
  type CanvasFusionAdjustment, type CanvasFusionBlend, type CanvasFusionOverlap, type CanvasMaskStroke,
  type CanvasRegion, type CanvasTimelineAudioSettings,
} from '../../../api'
import { type LocalFont, type Task, type TaskInput, type TaskParams } from '../../../types'
import { type ConnectedInputs, type ModelConfig, type PickCanvasImages } from './CanvasNodeTools'
import {
  type Camera, type CanvasFusionAlignment, type CanvasFusionCrop, type CloneJob, type CloneRunState,
  type Expert, type ExpertLink, type GuardSettings, type Table,
} from './canvasNodeData'
import { type ReferenceStudy } from '../../ecommerce/detailReferences'
import { type BatchScreenItem } from '../batch/CanvasBatchOverview'
import { type CloneExcluded, type CloneProductRoles } from '../paint/CanvasCloneSlots'
import { type CloneCopyByTemplate } from '../paint/CanvasCloneCopy'
import { CanvasNodeImageEditor } from '../images/CanvasImageCrop'
import { type CanvasNodeResizeData } from './CanvasNodeResize'
import { type BatchLoopJob, type BatchLoopSettings, type BatchLoopTask } from '../batch/batchLoopPlan'

export type Screen = BatchScreenItem
export type ArtworkJob = BatchLoopJob & Pick<TaskParams, 'localTypography'> & { size?: string }
type ExpertResult = { id?: string; name: string; text: string; inputText?: string; model?: string }
type ExpertRun = { id: string; completedAt: string; results: ExpertResult[] }
export type RetouchPreset = { name: string; material: string; request: string; preserve: string }
export type FusionRun = { prepared: Promise<string>; stop?: Promise<boolean>; disposed?: boolean }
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

export type AdvancedData = import('../images/imageAdjustments').AdjustmentSettings & Record<string, unknown> & CanvasNodeResizeData & ComponentProps<typeof CanvasNodeImageEditor>['data'] & {
  kind: string
  title: string
  connected: ConnectedInputs
  slotPaths?: ConnectedInputs
  upstreamText?: string
  upstreamWaitingLabel?: string
  pendingUpstreamNames?: string[]
  dub?: import('../video/dub').DubSettings
  dubSignature?: string
  dubError?: string
  onCharacterRun?: (id: string, cancel?: boolean) => void
  characterSignature?: string
  eraseViewsFace?: boolean
  characterPaths?: string[]
  characterError?: string
  onDub?: (id: string) => void
  stopDub?: (id: string) => void
  drama?: import('../video/dramaPlan').DramaDraft
  remixPlan?: import('../video/remixPlan').RemixPlan
  onExpandRemix?: (id: string, plan: import('../video/remixPlan').RemixExpansion) => void
  prepareWorkshop?: import('../stage/useWorkshopNodes').PrepareWorkshop
  onWorkshopOutput?: (id: string, timeline: boolean) => void
  onStoryOutput?: (id: string, mode: string, ratio: string, images: import('../video/canvasStoryboardModel').StoryboardOutput[]) => void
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
  onOpenPortraitRetouch?: (id: string, path: string) => void
  onOpenSmartEdit?: (id: string, path: string, prompt?: string) => void
  camera?: Camera
  cameraView?: string
  workshopScript?: string
  workshopLinked?: string[]
  shotTables?: Table[]
  shotChildren?: ReturnType<typeof import('./shotManagerModel').managedShots>
  shotBindings?: Record<string, import('./shotManagerModel').ShotBinding>
  shotExcluded?: string[]
  shotResolution?: '1K' | '2K' | '4K'
  shotRatio?: string
  runShot?: (id: string) => Promise<void>
  onTablePaint?: (request: import('./tableStoryboard').TablePaintRequest) => void
  onTableStory?: (story: import('../video/storyboard/types').StoryboardState) => void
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
  narrationMode?: NarrationMode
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
  retouchRatio?: string
  retouchResolution?: string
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
  timelineMedia?: string[]
  audio?: string[]
  imageOrder?: string[]
  excludedLinkedPaths?: string[]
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
  expertRunSignature?: string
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
