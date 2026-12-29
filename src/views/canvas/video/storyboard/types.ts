import type { TaskParams } from '../../../../types'

export type StoryboardMode = 'comic' | 'film' | 'picture_book' | 'ecommerce' | 'grid9'
export type StoryboardExecutionMode = 'fast' | 'coherent' | 'refined'

export type StoryboardSubjectLock =
  | 'appearance'
  | 'outfit'
  | 'product_appearance'
  | 'packaging'
  | 'logo'

export interface StoryboardSubject {
  id: string
  name: string
  description?: string
  imagePaths: string[]
  locks: StoryboardSubjectLock[]
}

export interface StoryboardImageVersion {
  id: string
  path: string
  taskId?: string
  createdAt: number
  revisionNote?: string
  approvedProductFrame?: string
  confirmed: boolean
  continuitySourcePath?: string
}

export interface StoryboardComicPanel {
  id: string
  action: string
  speaker: string
  dialogue: string
}

export type StoryboardItemStatus = 'idle' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export interface StoryboardItem {
  id: string
  title: string
  prompt: string
  summary?: string
  subjectIds: string[]
  useStyleRef: boolean
  locked: boolean
  selected: boolean
  baseOnCurrent?: boolean
  revisionNote?: string
  imageHistory: StoryboardImageVersion[]
  activeVersionIndex: number
  taskId?: string
  status?: StoryboardItemStatus
  error?: string
  stale?: boolean
  staleReason?: string
  pendingContinuityPath?: string
  dependsOnPrevious?: boolean

  // 漫画创作
  panelLayout?: string
  panels?: StoryboardComicPanel[]

  // 影视分镜
  shotSize?: string
  cameraAngle?: string
  cameraMove?: string
  subjectAction?: string
  startState?: string
  endState?: string
  duration?: number
  videoPrompt?: string
  clip?: Pick<import('../videoModel').VideoNodeData, 'videoTask' | 'videoRun' | 'videoStatus' | 'videoError' | 'resultPath'> & { source?: string }

  // 绘本创作
  isSpread?: boolean
  textMargin?: string
  narration?: string

  // 电商分镜
  sellingPoint?: string
  scene?: string
  proofVisual?: string
  headline?: string
  missingInfo?: string

  // 九宫格分镜
  motionPhase?: string
}

export interface ComicSettings {
  pageCount: number
  defaultLayout: string
  readingOrder: 'ltr' | 'rtl' | 'vertical'
  continuePrevious: boolean
  previousSummary: string
}

export interface FilmSettings {
  shotCount: number
  targetDuration: number
}

export interface PictureBookSettings {
  pageCount: number
  ageRange: string
  narrationLength: 'minimal' | 'short' | 'rich'
  wordless: boolean
}

export interface EcommerceSettings {
  itemCount: number
  deliverableType: 'detail_page' | 'selling_story' | 'ad_shot'
  targetAudience: string
  confirmedPoints: string
}

export interface Grid9Settings {
  startState: string
  endState: string
  motionChange: string
  lockCameraAndBg: boolean
}

export type StoryboardModeSettings =
  | ComicSettings
  | FilmSettings
  | PictureBookSettings
  | EcommerceSettings
  | Grid9Settings

export interface StoryboardModeDraft<S extends StoryboardModeSettings = StoryboardModeSettings> {
  settings: S
  items: StoryboardItem[]
  activeItemId: string | null
  videoPickIds: string[]
  gridPreviewPath?: string
  gridPreviewSignature?: string
  lastPlannedAt?: number
  planError?: string
  pausedAfterItemId?: string | null
  awaitingConfirmItemId?: string | null
  remainingQueueIds?: string[]
}

export interface StoryboardModelRef {
  providerId?: string
  model?: string
}

export interface StoryboardState {
  version: 1
  mode: StoryboardMode
  rawDraft: string
  polishedDraft: string
  usePolished: boolean
  subjects: StoryboardSubject[]
  localStylePaths: string[]
  textModel?: StoryboardModelRef
  imageModel?: StoryboardModelRef
  productProfiles?: { path: string; description: string }[]
  movie?: StoryboardModelRef & {
    mode?: import('../canvasVideoOptions').VideoModeKey
    resolution?: string
    aspect?: string
    strictProduct?: boolean
    direct?: boolean
    parallel?: number
    variants?: number
  }
  ratio: string
  resolution: '1K' | '2K' | '4K'
  quality: NonNullable<TaskParams['quality']>
  executionMode: StoryboardExecutionMode
  skipExisting: boolean
  modes: {
    comic: StoryboardModeDraft<ComicSettings>
    film: StoryboardModeDraft<FilmSettings>
    picture_book: StoryboardModeDraft<PictureBookSettings>
    ecommerce: StoryboardModeDraft<EcommerceSettings>
    grid9: StoryboardModeDraft<Grid9Settings>
  }
}

export interface StoryboardModeMeta {
  id: StoryboardMode
  label: string
  shortLabel: string
  unit: string
  itemPrefix: string
  defaultRatio: string
  description: string
}
