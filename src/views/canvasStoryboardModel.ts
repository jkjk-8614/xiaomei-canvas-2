import type { Provider, TaskParams } from '../types'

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

export const STORYBOARD_MODES: readonly StoryboardModeMeta[] = [
  {
    id: 'comic',
    label: '漫画创作',
    shortLabel: '漫画',
    unit: '页',
    itemPrefix: '第',
    defaultRatio: '3:4',
    description: '自动分格、人物对白与连续剧情',
  },
  {
    id: 'film',
    label: '影视分镜',
    shortLabel: '影视',
    unit: '镜',
    itemPrefix: '镜头',
    defaultRatio: '16:9',
    description: '景别、运镜、镜头时长与视频提示词',
  },
  {
    id: 'picture_book',
    label: '绘本创作',
    shortLabel: '绘本',
    unit: '页',
    itemPrefix: '第',
    defaultRatio: '4:3',
    description: '故事旁白、跨页构图与插画留白',
  },
  {
    id: 'ecommerce',
    label: '电商分镜',
    shortLabel: '电商',
    unit: '屏',
    itemPrefix: '第',
    defaultRatio: '3:4',
    description: '商品一致性、卖点策划、详情页与广告',
  },
  {
    id: 'grid9',
    label: '九宫格分镜',
    shortLabel: '九宫格',
    unit: '帧',
    itemPrefix: '第',
    defaultRatio: '1:1',
    description: '固定九帧连续动作、独立原图与 3×3 拼版',
  },
] as const

export const STORYBOARD_MODE_MAP: Record<StoryboardMode, StoryboardModeMeta> = Object.fromEntries(
  STORYBOARD_MODES.map((m) => [m.id, m]),
) as Record<StoryboardMode, StoryboardModeMeta>

export const STORYBOARD_RATIOS = ['1:1', '3:4', '4:3', '9:16', '16:9', '2:3', '3:2', '21:9'] as const
export const STORYBOARD_RATIO_OPTIONS: readonly { value: typeof STORYBOARD_RATIOS[number]; label: string }[] = [
  { value: '1:1', label: '方图 1:1' },
  { value: '3:4', label: '竖图 3:4' },
  { value: '4:3', label: '横图 4:3' },
  { value: '9:16', label: '竖屏 9:16' },
  { value: '16:9', label: '横屏 16:9' },
  { value: '2:3', label: '竖图 2:3' },
  { value: '3:2', label: '横图 3:2' },
  { value: '21:9', label: '电影宽屏 21:9' },
] as const
export const STORYBOARD_RESOLUTIONS = ['1K', '2K', '4K'] as const

export const COMIC_LAYOUTS = ['2格', '3格', '4格', '5格', '6格', '单页大图', '自由分格'] as const
export const COMIC_READING_ORDERS = [
  { value: 'ltr', label: '从左到右' },
  { value: 'rtl', label: '从右到左（日漫）' },
  { value: 'vertical', label: '竖排条漫' },
] as const

export const FILM_SHOT_SIZES = ['大特写', '特写', '近景', '中景', '中全景', '全景', '远景', '大远景'] as const
export const FILM_CAMERA_ANGLES = ['平视', '仰拍', '俯拍', '过肩', '主观视角', '侧面', '鸟瞰'] as const
export const FILM_CAMERA_MOVES = ['固定', '推镜', '拉镜', '左摇', '右摇', '横移', '跟拍', '环绕', '升降'] as const

export const BOOK_AGE_RANGES = ['0-3 岁', '3-6 岁', '6-9 岁', '9-12 岁'] as const
export const BOOK_MARGINS = ['底部留白', '顶部留白', '左侧留白', '右侧留白', '无留白'] as const
export const BOOK_NARRATION_LENGTHS = [
  { value: 'minimal', label: '极简一句' },
  { value: 'short', label: '简短（2–3 句）' },
  { value: 'rich', label: '丰富段落' },
] as const

export const ECOMMERCE_DELIVERABLES = [
  { value: 'detail_page', label: '详情页' },
  { value: 'selling_story', label: '卖点故事' },
  { value: 'ad_shot', label: '广告镜头' },
] as const

export const EXECUTION_MODES: readonly { value: StoryboardExecutionMode; label: string; hint: string }[] = [
  { value: 'coherent', label: '自动连贯（推荐）', hint: '依次画图，自动参考上一张，人物和画风最统一' },
  { value: 'fast', label: '同时快画', hint: '多张一起画，速度最快' },
  { value: 'refined', label: '画一张看一张', hint: '每画完一张停下来让你确认，满意再继续' },
] as const

export const SUBJECT_LOCK_OPTIONS: readonly { value: StoryboardSubjectLock; label: string }[] = [
  { value: 'appearance', label: '外观' },
  { value: 'outfit', label: '服装' },
] as const

export const ECOMMERCE_LOCK_OPTIONS: readonly { value: StoryboardSubjectLock; label: string }[] = [
  { value: 'product_appearance', label: '商品外观' },
  { value: 'packaging', label: '包装' },
  { value: 'logo', label: '标识' },
] as const

export const GRID9_COUNT = 9

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`
  }
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
}

export function defaultItemTitle(mode: StoryboardMode, index: number, isSpread?: boolean): string {
  const num = index + 1
  switch (mode) {
    case 'comic': return `第 ${num} 页`
    case 'film': return `镜头 ${String(num).padStart(2, '0')}`
    case 'picture_book': return isSpread ? `第 ${num} 跨页` : `第 ${num} 页`
    case 'ecommerce': return `第 ${num} 屏`
    case 'grid9': return `第 ${num} 帧`
  }
}

export function createBlankItem(
  mode: StoryboardMode,
  index: number,
  defaultSubjectIds: string[] = [],
  overrides?: Partial<StoryboardItem>,
): StoryboardItem {
  const base: StoryboardItem = {
    id: makeId(mode),
    title: defaultItemTitle(mode, index),
    prompt: '',
    subjectIds: [...defaultSubjectIds],
    useStyleRef: true,
    locked: false,
    selected: false,
    imageHistory: [],
    activeVersionIndex: -1,
    status: 'idle',
  }
  if (mode === 'comic') {
    base.panelLayout = '4格'
    base.panels = [
      { id: makeId('pnl'), action: '', speaker: '', dialogue: '' },
    ]
  } else if (mode === 'film') {
    base.shotSize = '中景'
    base.cameraAngle = '平视'
    base.cameraMove = '固定'
    base.subjectAction = ''
    base.startState = ''
    base.endState = ''
    base.duration = 4
    base.videoPrompt = ''
  } else if (mode === 'picture_book') {
    base.isSpread = false
    base.textMargin = '底部留白'
    base.narration = ''
  } else if (mode === 'ecommerce') {
    base.headline = ''
    base.sellingPoint = ''
    base.scene = ''
    base.proofVisual = ''
    base.missingInfo = ''
  } else if (mode === 'grid9') {
    base.motionPhase = index === 0 ? '起始姿态' : index === GRID9_COUNT - 1 ? '结束姿态' : `过渡帧 ${index + 1}`
  }
  return { ...base, ...overrides }
}

export function createDefaultGrid9Items(defaultSubjectIds: string[] = []): StoryboardItem[] {
  return Array.from({ length: GRID9_COUNT }, (_, idx) => createBlankItem('grid9', idx, defaultSubjectIds))
}

export function createDefaultStoryboardState(): StoryboardState {
  const gridItems = createDefaultGrid9Items()
  return {
    version: 1,
    mode: 'comic',
    rawDraft: '',
    polishedDraft: '',
    usePolished: false,
    subjects: [],
    localStylePaths: [],
    ratio: '3:4',
    resolution: '1K',
    quality: 'auto',
    executionMode: 'coherent',
    skipExisting: true,
    modes: {
      comic: {
        settings: {
          pageCount: 4,
          defaultLayout: '4格',
          readingOrder: 'ltr',
          continuePrevious: false,
          previousSummary: '',
        },
        items: [],
        activeItemId: null,
        videoPickIds: [],
      },
      film: {
        settings: {
          shotCount: 6,
          targetDuration: 30,
        },
        items: [],
        activeItemId: null,
        videoPickIds: [],
      },
      picture_book: {
        settings: {
          pageCount: 6,
          ageRange: '3-6 岁',
          narrationLength: 'short',
          wordless: false,
        },
        items: [],
        activeItemId: null,
        videoPickIds: [],
      },
      ecommerce: {
        settings: {
          itemCount: 6,
          deliverableType: 'detail_page',
          targetAudience: '',
          confirmedPoints: '',
        },
        items: [],
        activeItemId: null,
        videoPickIds: [],
      },
      grid9: {
        settings: {
          startState: '',
          endState: '',
          motionChange: '',
          lockCameraAndBg: true,
        },
        items: gridItems,
        activeItemId: gridItems[0].id,
        videoPickIds: [],
      },
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function num(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function normalizeItems(mode: StoryboardMode, raw: unknown): StoryboardItem[] {
  const list = Array.isArray(raw) ? raw : []
  const normalized = list
    .filter(isRecord)
    .map((entry, idx) => {
      const historyRaw = Array.isArray(entry.imageHistory) ? entry.imageHistory : []
      const imageHistory: StoryboardImageVersion[] = historyRaw
        .filter(isRecord)
        .map((v) => ({
          id: str(v.id, makeId('ver')),
          path: str(v.path).trim(),
          taskId: typeof v.taskId === 'string' ? v.taskId : undefined,
          createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : Date.now(),
          revisionNote: typeof v.revisionNote === 'string' ? v.revisionNote : undefined,
          confirmed: v.confirmed !== false,
          continuitySourcePath: typeof v.continuitySourcePath === 'string' ? v.continuitySourcePath : undefined,
        }))
        .filter((v) => Boolean(v.path))

      const rawIndex = typeof entry.activeVersionIndex === 'number' ? Math.trunc(entry.activeVersionIndex) : imageHistory.length - 1
      const activeVersionIndex = imageHistory.length === 0
        ? -1
        : Math.max(0, Math.min(imageHistory.length - 1, rawIndex))

      const panels = Array.isArray(entry.panels)
        ? entry.panels.filter(isRecord).map((p) => ({
            id: str(p.id, makeId('pnl')),
            action: str(p.action),
            speaker: str(p.speaker),
            dialogue: str(p.dialogue),
          }))
        : undefined

      const statusRaw = str(entry.status, 'idle')
      const status: StoryboardItemStatus = (['idle', 'queued', 'running', 'succeeded', 'failed', 'cancelled'] as const)
        .includes(statusRaw as StoryboardItemStatus)
        ? (statusRaw as StoryboardItemStatus)
        : (imageHistory.length > 0 ? 'succeeded' : 'idle')

      return createBlankItem(mode, idx, [], {
        id: str(entry.id, makeId(mode)),
        title: str(entry.title, defaultItemTitle(mode, idx, Boolean(entry.isSpread))),
        prompt: str(entry.prompt),
        summary: typeof entry.summary === 'string' ? entry.summary : undefined,
        subjectIds: Array.isArray(entry.subjectIds) ? entry.subjectIds.map(String).filter(Boolean) : [],
        useStyleRef: entry.useStyleRef !== false,
        locked: Boolean(entry.locked),
        selected: Boolean(entry.selected),
        baseOnCurrent: Boolean(entry.baseOnCurrent),
        revisionNote: typeof entry.revisionNote === 'string' ? entry.revisionNote : undefined,
        imageHistory,
        activeVersionIndex,
        taskId: typeof entry.taskId === 'string' ? entry.taskId : undefined,
        status,
        error: typeof entry.error === 'string' ? entry.error : undefined,
        stale: Boolean(entry.stale),
        staleReason: typeof entry.staleReason === 'string' ? entry.staleReason : undefined,
        pendingContinuityPath: typeof entry.pendingContinuityPath === 'string' ? entry.pendingContinuityPath : undefined,
        dependsOnPrevious: Boolean(entry.dependsOnPrevious),
        panelLayout: typeof entry.panelLayout === 'string' ? entry.panelLayout : (mode === 'comic' ? '4格' : undefined),
        panels: mode === 'comic' ? (panels?.length ? panels : [{ id: makeId('pnl'), action: '', speaker: '', dialogue: '' }]) : undefined,
        shotSize: typeof entry.shotSize === 'string' ? entry.shotSize : (mode === 'film' ? '中景' : undefined),
        cameraAngle: typeof entry.cameraAngle === 'string' ? entry.cameraAngle : (mode === 'film' ? '平视' : undefined),
        cameraMove: typeof entry.cameraMove === 'string' ? entry.cameraMove : (mode === 'film' ? '固定' : undefined),
        subjectAction: typeof entry.subjectAction === 'string' ? entry.subjectAction : undefined,
        startState: typeof entry.startState === 'string' ? entry.startState : undefined,
        endState: typeof entry.endState === 'string' ? entry.endState : undefined,
        duration: mode === 'film' ? num(entry.duration, 4, 0.5, 120) : undefined,
        videoPrompt: typeof entry.videoPrompt === 'string' ? entry.videoPrompt : undefined,
        isSpread: mode === 'picture_book' ? Boolean(entry.isSpread) : undefined,
        textMargin: typeof entry.textMargin === 'string' ? entry.textMargin : (mode === 'picture_book' ? '底部留白' : undefined),
        narration: typeof entry.narration === 'string' ? entry.narration : undefined,
        headline: typeof entry.headline === 'string' ? entry.headline : undefined,
        sellingPoint: typeof entry.sellingPoint === 'string' ? entry.sellingPoint : undefined,
        scene: typeof entry.scene === 'string' ? entry.scene : undefined,
        proofVisual: typeof entry.proofVisual === 'string' ? entry.proofVisual : undefined,
        missingInfo: typeof entry.missingInfo === 'string' ? entry.missingInfo : undefined,
        motionPhase: typeof entry.motionPhase === 'string' ? entry.motionPhase : (mode === 'grid9' ? (idx === 0 ? '起始姿态' : idx === GRID9_COUNT - 1 ? '结束姿态' : `过渡帧 ${idx + 1}`) : undefined),
      })
    })

  if (mode === 'grid9') {
    const fixed = normalized.slice(0, GRID9_COUNT)
    while (fixed.length < GRID9_COUNT) {
      fixed.push(createBlankItem('grid9', fixed.length))
    }
    return fixed
  }
  return normalized
}

export function normalizeStoryboardState(raw: unknown): StoryboardState {
  const base = createDefaultStoryboardState()
  if (!isRecord(raw)) return base

  const modeRaw = str(raw.mode, 'comic')
  const mode: StoryboardMode = Object.hasOwn(STORYBOARD_MODE_MAP, modeRaw)
    ? (modeRaw as StoryboardMode)
    : 'comic'

  const execRaw = str(raw.executionMode, 'coherent')
  const executionMode: StoryboardExecutionMode = (['fast', 'coherent', 'refined'] as const)
    .includes(execRaw as StoryboardExecutionMode)
    ? (execRaw as StoryboardExecutionMode)
    : 'coherent'

  const resRaw = str(raw.resolution, '1K')
  const resolution: '1K' | '2K' | '4K' = (['1K', '2K', '4K'] as const)
    .includes(resRaw as '1K' | '2K' | '4K')
    ? (resRaw as '1K' | '2K' | '4K')
    : '1K'

  const qualityRaw = str(raw.quality, 'auto')
  const quality: NonNullable<TaskParams['quality']> = (['auto', 'low', 'medium', 'high'] as const)
    .includes(qualityRaw as NonNullable<TaskParams['quality']>)
    ? (qualityRaw as NonNullable<TaskParams['quality']>)
    : 'auto'

  const ratioRaw = str(raw.ratio, STORYBOARD_MODE_MAP[mode].defaultRatio)
  const ratio = STORYBOARD_RATIOS.includes(ratioRaw as typeof STORYBOARD_RATIOS[number])
    ? ratioRaw
    : STORYBOARD_MODE_MAP[mode].defaultRatio

  const subjects: StoryboardSubject[] = Array.isArray(raw.subjects)
    ? raw.subjects.filter(isRecord).map((s, idx) => ({
        id: str(s.id, makeId('sub')),
        name: str(s.name, `主体 ${idx + 1}`),
        description: typeof s.description === 'string' ? s.description : '',
        imagePaths: Array.isArray(s.imagePaths) ? [...new Set(s.imagePaths.map(String).filter(Boolean))] : [],
        locks: Array.isArray(s.locks) ? s.locks.map(String).filter(Boolean) as StoryboardSubjectLock[] : [],
      }))
    : []

  const rawModes = isRecord(raw.modes) ? raw.modes : {}
  const readDraft = <S extends StoryboardModeSettings>(
    m: StoryboardMode,
    defaults: StoryboardModeDraft<S>,
    mergeSettings: (src: Record<string, unknown>, fallback: S) => S,
  ): StoryboardModeDraft<S> => {
    const src = isRecord(rawModes[m]) ? rawModes[m] as Record<string, unknown> : {}
    const items = normalizeItems(m, src.items)
    const idSet = new Set(items.map((item) => item.id))
    const activeRaw = typeof src.activeItemId === 'string' ? src.activeItemId : null
    const activeItemId = activeRaw && idSet.has(activeRaw) ? activeRaw : (items[0]?.id ?? null)
    const videoPickIds = Array.isArray(src.videoPickIds)
      ? [...new Set(src.videoPickIds.map(String).filter((id) => idSet.has(id)))].slice(0, 2)
      : []
    const settingsSrc = isRecord(src.settings) ? src.settings : {}
    return {
      settings: mergeSettings(settingsSrc, defaults.settings),
      items,
      activeItemId,
      videoPickIds,
      gridPreviewPath: typeof src.gridPreviewPath === 'string' ? src.gridPreviewPath : undefined,
      gridPreviewSignature: typeof src.gridPreviewSignature === 'string' ? src.gridPreviewSignature : undefined,
      lastPlannedAt: typeof src.lastPlannedAt === 'number' ? src.lastPlannedAt : undefined,
      planError: typeof src.planError === 'string' ? src.planError : undefined,
      pausedAfterItemId: typeof src.pausedAfterItemId === 'string' && idSet.has(src.pausedAfterItemId) ? src.pausedAfterItemId : null,
      awaitingConfirmItemId: typeof src.awaitingConfirmItemId === 'string' && idSet.has(src.awaitingConfirmItemId) ? src.awaitingConfirmItemId : null,
      remainingQueueIds: Array.isArray(src.remainingQueueIds) ? src.remainingQueueIds.map(String).filter((id) => idSet.has(id)) : [],
    }
  }

  return {
    version: 1,
    mode,
    rawDraft: str(raw.rawDraft),
    polishedDraft: str(raw.polishedDraft),
    usePolished: Boolean(raw.usePolished) && Boolean(str(raw.polishedDraft).trim()),
    subjects,
    localStylePaths: Array.isArray(raw.localStylePaths) ? [...new Set(raw.localStylePaths.map(String).filter(Boolean))] : [],
    textModel: isRecord(raw.textModel) ? {
      providerId: typeof raw.textModel.providerId === 'string' ? raw.textModel.providerId : undefined,
      model: typeof raw.textModel.model === 'string' ? raw.textModel.model : undefined,
    } : undefined,
    imageModel: isRecord(raw.imageModel) ? {
      providerId: typeof raw.imageModel.providerId === 'string' ? raw.imageModel.providerId : undefined,
      model: typeof raw.imageModel.model === 'string' ? raw.imageModel.model : undefined,
    } : undefined,
    ratio,
    resolution,
    quality,
    executionMode,
    skipExisting: raw.skipExisting !== false,
    modes: {
      comic: readDraft('comic', base.modes.comic, (s, d) => ({
        pageCount: Math.round(num(s.pageCount, d.pageCount, 1, 24)),
        defaultLayout: str(s.defaultLayout, d.defaultLayout),
        readingOrder: (['ltr', 'rtl', 'vertical'] as const).includes(str(s.readingOrder) as ComicSettings['readingOrder'])
          ? (s.readingOrder as ComicSettings['readingOrder'])
          : d.readingOrder,
        continuePrevious: Boolean(s.continuePrevious),
        previousSummary: str(s.previousSummary),
      })),
      film: readDraft('film', base.modes.film, (s, d) => ({
        shotCount: Math.round(num(s.shotCount, d.shotCount, 1, 24)),
        targetDuration: Math.round(num(s.targetDuration, d.targetDuration, 2, 600)),
      })),
      picture_book: readDraft('picture_book', base.modes.picture_book, (s, d) => ({
        pageCount: Math.round(num(s.pageCount, d.pageCount, 1, 24)),
        ageRange: str(s.ageRange, d.ageRange),
        narrationLength: (['minimal', 'short', 'rich'] as const).includes(str(s.narrationLength) as PictureBookSettings['narrationLength'])
          ? (s.narrationLength as PictureBookSettings['narrationLength'])
          : d.narrationLength,
        wordless: Boolean(s.wordless),
      })),
      ecommerce: readDraft('ecommerce', base.modes.ecommerce, (s, d) => ({
        itemCount: Math.round(num(s.itemCount, d.itemCount, 1, 20)),
        deliverableType: (['detail_page', 'selling_story', 'ad_shot'] as const).includes(str(s.deliverableType) as EcommerceSettings['deliverableType'])
          ? (s.deliverableType as EcommerceSettings['deliverableType'])
          : d.deliverableType,
        targetAudience: str(s.targetAudience),
        confirmedPoints: str(s.confirmedPoints),
      })),
      grid9: readDraft('grid9', base.modes.grid9, (s) => ({
        startState: str(s.startState),
        endState: str(s.endState),
        motionChange: str(s.motionChange),
        lockCameraAndBg: s.lockCameraAndBg !== false,
      })),
    },
  }
}

export function getActiveDraftText(state: StoryboardState): string {
  if (state.usePolished && state.polishedDraft.trim()) return state.polishedDraft.trim()
  return state.rawDraft.trim()
}

export function storyboardOutputs(draft: StoryboardModeDraft, previous?: StoryboardModeDraft) {
  const before = new Map(previous?.items.map(item => [item.id, getActiveItemImagePath(item)]))
  return draft.items.flatMap((item, index) => {
    const path = getActiveItemImagePath(item)
    return path && path !== before.get(item.id)
      ? [{ itemId: item.id, path, index, title: item.title }]
      : []
  })
}

export type StoryboardOutput = ReturnType<typeof storyboardOutputs>[number]

export function getActiveItemImagePath(item: StoryboardItem | undefined): string | undefined {
  if (!item || !item.imageHistory.length) return undefined
  const idx = item.activeVersionIndex >= 0 && item.activeVersionIndex < item.imageHistory.length
    ? item.activeVersionIndex
    : item.imageHistory.length - 1
  return item.imageHistory[idx]?.path
}

export function getActiveItemVersion(item: StoryboardItem | undefined): StoryboardImageVersion | undefined {
  if (!item || !item.imageHistory.length) return undefined
  const idx = item.activeVersionIndex >= 0 && item.activeVersionIndex < item.imageHistory.length
    ? item.activeVersionIndex
    : item.imageHistory.length - 1
  return item.imageHistory[idx]
}

export function getOrderedOutputImages(draft: StoryboardModeDraft): string[] {
  const result: string[] = []
  for (const item of draft.items) {
    const path = getActiveItemImagePath(item)
    if (path) result.push(path)
  }
  return result
}

export function getGrid9SlotSignature(items: StoryboardItem[]): string {
  return items.slice(0, GRID9_COUNT).map((item) => getActiveItemImagePath(item) ?? '').join('|')
}

export function getModeTotalDuration(draft: StoryboardModeDraft<FilmSettings>): number {
  const sum = draft.items.reduce((acc, item) => acc + (typeof item.duration === 'number' && Number.isFinite(item.duration) ? item.duration : 0), 0)
  return Math.round(sum * 10) / 10
}

export function resolveStoryboardImageSize(ratio: string, resolution: '1K' | '2K' | '4K'): string {
  const [w, h] = ratio.split(':').map(Number)
  const numeric = w > 0 && h > 0 ? w / h : 1
  const tier = resolution === '4K' ? 2 : resolution === '2K' ? 1 : 0
  const max = 1024 * (2 ** tier)
  const align = (size: number) => Math.max(64, Math.round(size / 64) * 64)
  return numeric >= 1 ? `${max}x${align(max / numeric)}` : `${align(max * numeric)}x${max}`
}

export function computePendingItemIds(
  draft: StoryboardModeDraft,
  scope: 'all' | 'selected' | 'stale' | string[],
  skipExisting: boolean,
): { targetIds: string[]; skippedCount: number } {
  const candidates = Array.isArray(scope)
    ? draft.items.filter((item) => scope.includes(item.id))
    : scope === 'selected'
      ? draft.items.filter((item) => item.selected)
      : scope === 'stale'
        ? draft.items.filter((item) => item.stale)
        : draft.items

  const targetIds: string[] = []
  let skippedCount = 0
  for (const item of candidates) {
    const hasImage = Boolean(getActiveItemImagePath(item))
    if (skipExisting && hasImage && !Array.isArray(scope) && scope !== 'stale') {
      skippedCount += 1
      continue
    }
    targetIds.push(item.id)
  }
  return { targetIds, skippedCount }
}

export function findPreviousConfirmedImage(
  items: StoryboardItem[],
  beforeIndex: number,
  overridePaths?: ReadonlyMap<string, string>,
): { itemId: string; path: string; index: number } | undefined {
  for (let i = beforeIndex - 1; i >= 0; i -= 1) {
    const item = items[i]
    const override = overridePaths?.get(item.id)
    if (override) return { itemId: item.id, path: override, index: i }
    const version = getActiveItemVersion(item)
    if (version && version.confirmed && version.path) {
      return { itemId: item.id, path: version.path, index: i }
    }
  }
  return undefined
}

export function getImageProviderLimits(provider?: Provider, model = ''): {
  maxReferences: number
  concurrency: number
  label: string
} {
  if (!provider) return { maxReferences: 10, concurrency: 2, label: '未选择生图平台' }
  const lower = model.trim().toLowerCase()
  const label = `${provider.name}${model ? ` / ${model}` : ''}`
  if (provider.transport === 'dreamina_canvas') {
    return { maxReferences: 10, concurrency: 2, label }
  }
  if (provider.transport === 'flow') {
    return { maxReferences: 10, concurrency: 1, label }
  }
  if (/\bdall-e-3\b|imagen-3|imagen-4/.test(lower) && !lower.includes('edit')) {
    return { maxReferences: 0, concurrency: 4, label }
  }
  if (/\bdall-e-2\b/.test(lower)) {
    return { maxReferences: 1, concurrency: 4, label }
  }
  return { maxReferences: 14, concurrency: 4, label }
}

export interface ResolvedItemRefs {
  subjectPaths: string[]
  stylePaths: string[]
  continuityPath?: string
  baseImagePath?: string
  allPaths: string[]
  matchedSubjects: StoryboardSubject[]
}

export function resolveItemReferences(
  state: StoryboardState,
  item: StoryboardItem,
  linkedSubjectPaths: string[],
  stylePaths: string[],
  options: { continuityPath?: string; includeBaseImage?: boolean } = {},
): ResolvedItemRefs {
  const matchedSubjects = state.subjects.filter(s => item.subjectIds.includes(s.id))
  const bound = new Set(state.subjects.flatMap(s => s.imagePaths))
  const subjectPathsRaw = [
    ...matchedSubjects.flatMap(s => s.imagePaths),
    ...linkedSubjectPaths.filter(path => !bound.has(path)),
  ]
  const subjectPaths = [...new Set(subjectPathsRaw.filter(Boolean))]
  const activeStylePaths = item.useStyleRef ? [...new Set(stylePaths.filter(Boolean))] : []
  const continuityPath = options.continuityPath?.trim() || undefined
  const baseImagePath = options.includeBaseImage ? getActiveItemImagePath(item) : undefined

  const allPaths = [...new Set([
    ...subjectPaths,
    ...activeStylePaths,
    ...(continuityPath ? [continuityPath] : []),
    ...(baseImagePath ? [baseImagePath] : []),
  ])]

  return {
    subjectPaths,
    stylePaths: activeStylePaths,
    continuityPath,
    baseImagePath,
    allPaths,
    matchedSubjects,
  }
}

export function validateGenerationReferences(
  provider: Provider | undefined,
  model: string,
  state: StoryboardState,
  targetIds: string[],
  linkedSubjectPaths: string[],
  stylePaths: string[],
  options: { includeBaseImage?: boolean; willUseContinuity?: boolean } = {},
): { ok: true } | { ok: false; error: string } {
  const limits = getImageProviderLimits(provider, model)
  const draft = state.modes[state.mode]
  for (const id of targetIds) {
    const index = draft.items.findIndex((it) => it.id === id)
    if (index < 0) continue
    const item = draft.items[index]
    const prev = options.willUseContinuity ? findPreviousConfirmedImage(draft.items, index) : undefined
    const expectsContinuity = Boolean(options.willUseContinuity && (prev || draft.items.slice(0, index).some(i => targetIds.includes(i.id))))
    const resolved = resolveItemReferences(state, item, linkedSubjectPaths, stylePaths, {
      continuityPath: prev?.path ?? (expectsContinuity ? '__pending_continuity__' : undefined),
      includeBaseImage: options.includeBaseImage ?? item.baseOnCurrent,
    })
    const count = resolved.allPaths.length
    if (count === 0) continue
    if (limits.maxReferences === 0) {
      return {
        ok: false,
        error: `当前模型「${limits.label}」不支持附带参考图，但「${item.title}」需要 ${count} 张参考图。请取消该项的主体/画风勾选、改用快速模式，或切换到支持参考图的模型（已中止提交，未静默丢图）。`,
      }
    }
    if (count > limits.maxReferences) {
      const parts = [
        resolved.subjectPaths.length ? `主体 ${resolved.subjectPaths.length}` : '',
        resolved.stylePaths.length ? `画风 ${resolved.stylePaths.length}` : '',
        resolved.continuityPath ? '连续性 1' : '',
        resolved.baseImagePath ? '当前图 1' : '',
      ].filter(Boolean).join(' + ')
      return {
        ok: false,
        error: `当前模型「${limits.label}」最多支持 ${limits.maxReferences} 张参考图，但「${item.title}」需要 ${count} 张（${parts}）。请取消部分主体或画风参考，或更换支持更多参考图的模型（已中止提交，未静默丢图）。`,
      }
    }
  }
  return { ok: true }
}

function formatSubjectLockHints(mode: StoryboardMode, subjects: StoryboardSubject[]): string {
  const lockMap = Object.fromEntries(
    (mode === 'ecommerce' ? ECOMMERCE_LOCK_OPTIONS : SUBJECT_LOCK_OPTIONS).map((o) => [o.value, o.label]),
  )
  return subjects
    .map((s) => {
      const labels = s.locks.map((l) => lockMap[l]).filter(Boolean)
      const role = mode === 'ecommerce' ? '商品' : '主体'
      const desc = s.description?.trim() ? `（${s.description.trim()}）` : ''
      const lockText = labels.length ? `，严格锁定：${labels.join('、')}` : ''
      return `- ${role}「${s.name}」${desc}：${s.imagePaths.length} 张参考图${lockText}`
    })
    .join('\n')
}

export function buildPolishMessages(
  state: StoryboardState,
  upstreamText: string,
): { systemPrompt: string; userPrompt: string } {
  const modeMeta = STORYBOARD_MODE_MAP[state.mode]
  const source = [state.rawDraft.trim(), upstreamText.trim()].filter(Boolean).join('\n\n')
  const ecommerceRule = state.mode === 'ecommerce'
    ? '电商模式红线：严禁编造任何未在原稿或已确认卖点中出现的参数、成分、认证或功效，缺失信息必须标为「待补充」。'
    : '保留原有核心情节、人物关系与设定，不要篡改主旨。'
  return {
    systemPrompt: `你是资深分镜编剧与视觉策划。请把用户的原始草稿润色为更适合「${modeMeta.label}」拆解的清晰创作稿。${ecommerceRule}直接输出润色后的纯文本正文，不要添加多余客套或 Markdown 代码块。`,
    userPrompt: [
      `目标模式：${modeMeta.label}（${modeMeta.description}）`,
      state.mode === 'ecommerce' && state.modes.ecommerce.settings.confirmedPoints.trim()
        ? `已确认卖点/参数：\n${state.modes.ecommerce.settings.confirmedPoints.trim()}`
        : '',
      `原始草稿：\n${source}`,
    ].filter(Boolean).join('\n\n'),
  }
}

export function buildPlanMessages(
  state: StoryboardState,
  upstreamText: string,
  styleCount: number,
): { systemPrompt: string; userPrompt: string } {
  const mode = state.mode
  const draft = state.modes[mode]
  const textBody = [getActiveDraftText(state), upstreamText.trim()].filter(Boolean).join('\n\n')
  const subjectNames = state.subjects.map((s) => s.name).filter(Boolean)
  const lockedSummary = draft.items
    .map((item, idx) => item.locked ? `位置 ${idx + 1}（已锁定，禁止改动内容，只需围绕它衔接前后）：标题「${item.title}」，摘要「${(item.prompt || item.summary || '').slice(0, 120)}」` : '')
    .filter(Boolean)
    .join('\n')

  let targetCount = 4
  let schemaDesc = ''
  let modeSpec = ''

  if (mode === 'comic') {
    const s = state.modes.comic.settings
    targetCount = Math.max(1, s.pageCount)
    const orderLabel = COMIC_READING_ORDERS.find((o) => o.value === s.readingOrder)?.label ?? s.readingOrder
    modeSpec = [
      `页数：恰好 ${targetCount} 页。默认分格布局：${s.defaultLayout}。阅读顺序：${orderLabel}。`,
      s.continuePrevious && s.previousSummary.trim() ? `接续上一话概要：${s.previousSummary.trim()}` : '',
    ].filter(Boolean).join('\n')
    schemaDesc = `每项 JSON 字段：
- title: string（如 "第 1 页 · 开端"）
- panelLayout: string（如 "4格"）
- panels: Array<{ action: string, speaker: string, dialogue: string }>（每格动作、说话人、对白）
- subjects: string[]（本页出场主体名称，尽量从已知主体列表选取）
- prompt: string（完整的单页漫画生图提示词，明确分格布局、阅读顺序、画面动作、镜头景别与对白气泡留白/文字要求）`
  } else if (mode === 'film') {
    const s = state.modes.film.settings
    targetCount = Math.max(1, s.shotCount)
    modeSpec = `镜头数：恰好 ${targetCount} 个镜头。目标总时长：约 ${s.targetDuration} 秒（各镜头 duration 之和尽量贴近 ${s.targetDuration}）。`
    schemaDesc = `每项 JSON 字段：
- title: string（如 "镜头 01 · 建立场景"）
- shotSize: string（景别，如 特写/近景/中景/全景/远景）
- cameraAngle: string（机位，如 平视/仰拍/俯拍/过肩）
- cameraMove: string（运镜，如 固定/推镜/拉镜/摇镜/跟拍/环绕）
- subjectAction: string（主体动作）
- startState: string（起幅画面状态）
- endState: string（落幅画面状态）
- duration: number（镜头时长，单位秒）
- subjects: string[]（本镜出场主体名称）
- prompt: string（用于生成该镜头关键帧静图的详细中文提示词）
- videoPrompt: string（用于驱动视频模型生成该镜头动态画面的提示词，含运动、运镜与起止变化）`
  } else if (mode === 'picture_book') {
    const s = state.modes.picture_book.settings
    targetCount = Math.max(1, s.pageCount)
    const lenLabel = BOOK_NARRATION_LENGTHS.find((o) => o.value === s.narrationLength)?.label ?? s.narrationLength
    modeSpec = `页数：恰好 ${targetCount} 项（可包含单页与跨页）。阅读年龄：${s.ageRange}。旁白长度：${lenLabel}。${s.wordless ? '当前为无字插画模式：画面不得出现文字，narration 可留空。' : '需要独立可编辑的逐页旁白，并指定文字留白位置。'}`
    schemaDesc = `每项 JSON 字段：
- title: string（如 "第 1 页 · 晨光"）
- isSpread: boolean（是否跨页构图）
- textMargin: string（文字留白位置：底部留白/顶部留白/左侧留白/右侧留白/无留白）
- narration: string（逐页故事旁白；无字插画留空）
- subjects: string[]（本页出场主体名称）
- prompt: string（完整的绘本插画生图提示词，明确留白区域位置且画面保持绘本童书质感）`
  } else if (mode === 'ecommerce') {
    const s = state.modes.ecommerce.settings
    targetCount = Math.max(1, s.itemCount)
    const delivLabel = ECOMMERCE_DELIVERABLES.find((o) => o.value === s.deliverableType)?.label ?? s.deliverableType
    modeSpec = [
      `交付类型：${delivLabel}。数量：恰好 ${targetCount} 项。`,
      s.targetAudience.trim() ? `目标人群：${s.targetAudience.trim()}` : '目标人群：未提供（缺失标为待补充）',
      s.confirmedPoints.trim() ? `用户已确认的参数、卖点与功效（仅允许使用这些事实）：\n${s.confirmedPoints.trim()}` : '用户已确认卖点：未提供（切勿编造任何参数或功效，缺失处标为「待补充」）',
      '【严格合规要求】只能使用用户确认的参数、成分与功效，严禁虚构数字、认证、对比疗效或绝对化用语；若缺少支撑信息，在 missingInfo 和对应字段中明确标注「待补充」。',
    ].join('\n')
    schemaDesc = `每项 JSON 字段：
- title: string（如 "第 1 屏 · 核心卖点"）
- headline: string（主标题/核心标语）
- sellingPoint: string（对应已确认卖点，无则填 "待补充"）
- scene: string（使用场景）
- proofVisual: string（证明画面/视觉化依据）
- missingInfo: string（缺失待补充信息，没有则为空字符串）
- subjects: string[]（本屏出现的商品/主体名称）
- prompt: string（完整的电商视觉生图提示词，保持商品外观、包装与标识一致，不编造未确认参数）`
  } else {
    const s = state.modes.grid9.settings
    targetCount = GRID9_COUNT
    modeSpec = [
      `【强制要求】九宫格分镜必须返回恰好 ${GRID9_COUNT} 帧，按行顺序 1 到 9 表达一个连贯动作过程。`,
      s.startState.trim() ? `开头状态（第 1 帧）：${s.startState.trim()}` : '',
      s.endState.trim() ? `结尾状态（第 9 帧）：${s.endState.trim()}` : '',
      s.motionChange.trim() ? `动作变化过程：${s.motionChange.trim()}` : '',
      s.lockCameraAndBg ? '【锁定机位与背景】全部 9 帧必须保持完全相同的相机机位、焦距、构图视角、背景环境与光线条件，仅推进主体动作变化。' : '允许机位随动作适度变化，但必须保证相邻帧自然衔接。',
    ].filter(Boolean).join('\n')
    schemaDesc = `每项 JSON 字段：
- title: string（如 "第 1 帧 · 起势"）
- motionPhase: string（动作阶段简述，如 "抬手准备"）
- subjects: string[]（本帧出场主体名称）
- prompt: string（用于生成该单帧独立原图的详细中文提示词，禁止要求把9格画在同一张图里，每帧只画单独一帧画面！）`
  }

  targetCount = Math.max(targetCount, draft.items.findLastIndex(item => item.locked) + 1)
  const systemPrompt = `你是专业分镜策划导演，负责为「${STORYBOARD_MODE_MAP[mode].label}」生成结构化文字分镜。
严格要求：
1. 只返回一个合法 JSON 对象：{"items": [...]}，不要输出任何额外解释文字或 Markdown 围栏。
2. items 数组长度必须恰好为 ${targetCount}。
3. ${schemaDesc}`

  const userPrompt = [
    `画幅比例：${state.ratio}。`,
    modeSpec,
    subjectNames.length ? `已知主体/商品列表：\n${formatSubjectLockHints(mode, state.subjects)}` : '',
    styleCount > 0 ? `已附带 ${styleCount} 张画风参考图，请在规划中保持画风统一。` : '',
    lockedSummary ? `以下位置已被用户锁定，请保持它们的内容不被改写，其余未锁定位置与它们自然衔接：\n${lockedSummary}` : '',
    `创作资料 / 故事剧本：\n${textBody}`,
  ].filter(Boolean).join('\n\n')

  return { systemPrompt, userPrompt }
}

function stripThinkBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
}

function extractJsonPayload(raw: string): unknown {
  const cleaned = stripThinkBlocks(raw)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    const objStart = cleaned.indexOf('{')
    const arrStart = cleaned.indexOf('[')
    const candidates: string[] = []
    if (objStart >= 0) {
      const objEnd = cleaned.lastIndexOf('}')
      if (objEnd > objStart) candidates.push(cleaned.slice(objStart, objEnd + 1))
    }
    if (arrStart >= 0) {
      const arrEnd = cleaned.lastIndexOf(']')
      if (arrEnd > arrStart) candidates.push(cleaned.slice(arrStart, arrEnd + 1))
    }
    candidates.sort((a, b) => b.length - a.length)
    for (const candidate of candidates) {
      try {
        return JSON.parse(candidate)
      } catch {
        // 继续尝试下一个候选区间
      }
    }
    throw new Error('分析模型返回的内容不是有效的 JSON 分镜格式，已保留原有草稿，请重试或手动编辑。')
  }
}

function matchSubjectIds(rawSubjects: unknown, subjects: StoryboardSubject[]): string[] {
  if (!subjects.length) return []
  if (!Array.isArray(rawSubjects) || !rawSubjects.length) {
    return subjects.map((s) => s.id)
  }
  const names = rawSubjects.map((v) => String(v).trim().toLowerCase()).filter(Boolean)
  const matched = subjects
    .filter((s) => {
      const target = s.name.trim().toLowerCase()
      return target && names.some((n) => n === target || n.includes(target) || target.includes(n))
    })
    .map((s) => s.id)
  return matched.length ? matched : subjects.map((s) => s.id)
}

export function parseStoryboardPlanResponse(
  rawReply: string,
  mode: StoryboardMode,
  currentDraft: StoryboardModeDraft,
  subjects: StoryboardSubject[],
): StoryboardItem[] {
  if (!rawReply.trim()) {
    throw new Error('分析模型返回为空，已保留原有草稿，请重试。')
  }
  const parsed = extractJsonPayload(rawReply)
  const rawList = Array.isArray(parsed)
    ? parsed
    : (isRecord(parsed) && Array.isArray(parsed.items) ? parsed.items : null)

  if (!rawList || !rawList.length) {
    throw new Error('分析结果中缺少 items 分镜数组，已保留原有草稿，请重试。')
  }

  const desiredCount = mode === 'grid9'
    ? GRID9_COUNT
    : mode === 'comic'
      ? (currentDraft.settings as ComicSettings).pageCount
      : mode === 'film'
        ? (currentDraft.settings as FilmSettings).shotCount
        : mode === 'picture_book'
          ? (currentDraft.settings as PictureBookSettings).pageCount
          : (currentDraft.settings as EcommerceSettings).itemCount

  if (mode === 'grid9' && rawList.length < GRID9_COUNT) {
    throw new Error(`九宫格分镜需要返回 9 帧，但模型仅返回了 ${rawList.length} 帧，已保留原有草稿，请重试。`)
  }

  const finalCount = mode === 'grid9'
    ? GRID9_COUNT
    : Math.max(desiredCount, currentDraft.items.reduce((max, item, idx) => item.locked ? Math.max(max, idx + 1) : max, 0))

  const existing = currentDraft.items
  const result: StoryboardItem[] = []

  // 若模型返回条数恰好等于「未锁定条数」，按顺序填入未锁定槽位；否则按位置映射
  const unlockedIndices: number[] = []
  for (let i = 0; i < finalCount; i += 1) {
    if (!existing[i]?.locked) unlockedIndices.push(i)
  }
  const fillUnlockedOnly = mode !== 'grid9' && rawList.length === unlockedIndices.length && unlockedIndices.length !== finalCount
  if (!fillUnlockedOnly && rawList.length !== finalCount) {
    throw Error('规划数量与设置不一致，请重试。原分镜已保留。')
  }
  let unlockedCursor = 0

  for (let idx = 0; idx < finalCount; idx += 1) {
    const prev = existing[idx]
    if (prev?.locked) {
      result.push(prev)
      continue
    }
    const candidateRaw = fillUnlockedOnly ? rawList[unlockedCursor++] : rawList[idx]
    const candidate = isRecord(candidateRaw) ? candidateRaw : null
    if (!candidate) {
      throw Error('分镜格式有误，已保留原稿，请重试')
    }
    const prompt = str(candidate.prompt).trim()
    if (!prompt) {
      throw new Error(`第 ${idx + 1} 项缺少生图提示词，已保留原有草稿，请重试。`)
    }
    const isSpread = mode === 'picture_book' ? Boolean(candidate.isSpread) : undefined
    const title = str(candidate.title).trim() || prev?.title || defaultItemTitle(mode, idx, isSpread)
    const subjectIds = matchSubjectIds(candidate.subjects, subjects)
    const wordless = mode === 'picture_book' && (currentDraft.settings as PictureBookSettings).wordless

    const panels = mode === 'comic' && Array.isArray(candidate.panels)
      ? candidate.panels.filter(isRecord).map((p) => ({
          id: makeId('pnl'),
          action: str(p.action).trim(),
          speaker: str(p.speaker).trim(),
          dialogue: str(p.dialogue).trim(),
        })).filter((p) => p.action || p.dialogue)
      : undefined

    const next = createBlankItem(mode, idx, subjectIds, {
      id: prev?.id ?? makeId(mode),
      title,
      prompt: prompt || prev?.prompt || '',
      subjectIds,
      useStyleRef: prev ? prev.useStyleRef : true,
      locked: false,
      selected: prev?.selected ?? false,
      // 保留历史成图引用（避免意外丢失）
      imageHistory: prev?.imageHistory ?? [],
      activeVersionIndex: prev?.activeVersionIndex ?? -1,
      status: prev?.imageHistory.length ? 'succeeded' : 'idle',
      stale: prev?.imageHistory.length ? true : false,
      staleReason: prev?.imageHistory.length ? '分镜文案已重新规划，可按需重绘' : undefined,
      panelLayout: mode === 'comic' ? str(candidate.panelLayout, (currentDraft.settings as ComicSettings).defaultLayout) : undefined,
      panels: mode === 'comic' ? (panels?.length ? panels : [{ id: makeId('pnl'), action: prompt, speaker: '', dialogue: '' }]) : undefined,
      shotSize: mode === 'film' ? str(candidate.shotSize, '中景') : undefined,
      cameraAngle: mode === 'film' ? str(candidate.cameraAngle, '平视') : undefined,
      cameraMove: mode === 'film' ? str(candidate.cameraMove, '固定') : undefined,
      subjectAction: mode === 'film' ? str(candidate.subjectAction) : undefined,
      startState: mode === 'film' ? str(candidate.startState) : undefined,
      endState: mode === 'film' ? str(candidate.endState) : undefined,
      duration: mode === 'film' ? num(candidate.duration, 4, 0.5, 120) : undefined,
      videoPrompt: mode === 'film' ? str(candidate.videoPrompt, prompt) : undefined,
      isSpread,
      textMargin: mode === 'picture_book' ? str(candidate.textMargin, wordless ? '无留白' : '底部留白') : undefined,
      narration: mode === 'picture_book' ? (wordless ? '' : str(candidate.narration)) : undefined,
      headline: mode === 'ecommerce' ? str(candidate.headline) : undefined,
      sellingPoint: mode === 'ecommerce' ? str(candidate.sellingPoint, '待补充') : undefined,
      scene: mode === 'ecommerce' ? str(candidate.scene) : undefined,
      proofVisual: mode === 'ecommerce' ? str(candidate.proofVisual) : undefined,
      missingInfo: mode === 'ecommerce' ? str(candidate.missingInfo) : undefined,
      motionPhase: mode === 'grid9' ? str(candidate.motionPhase, idx === 0 ? '起始姿态' : idx === GRID9_COUNT - 1 ? '结束姿态' : `过渡帧 ${idx + 1}`) : undefined,
    })
    result.push(next)
  }

  return mode === 'grid9' ? result.slice(0, GRID9_COUNT) : result
}

export function buildItemImagePrompt(
  state: StoryboardState,
  item: StoryboardItem,
  index: number,
  resolved: ResolvedItemRefs,
): string {
  const mode = state.mode
  const parts: string[] = []
  parts.push(item.prompt.trim() || item.title)

  if (mode === 'comic') {
    const s = state.modes.comic.settings
    const orderText = COMIC_READING_ORDERS.find((o) => o.value === s.readingOrder)?.label ?? s.readingOrder
    if (item.panelLayout) parts.push(`分格布局：${item.panelLayout}，阅读顺序：${orderText}。`)
    if (item.panels?.length) {
      const panelLines = item.panels
        .map((p, i) => `第${i + 1}格：${p.action}${p.dialogue ? `（${p.speaker ? `${p.speaker}：` : ''}“${p.dialogue}”）` : ''}`)
        .join('；')
      parts.push(`分格内容：${panelLines}`)
    }
  } else if (mode === 'film') {
    const spec = [item.shotSize, item.cameraAngle, item.cameraMove].filter(Boolean).join(' / ')
    if (spec) parts.push(`镜头语言：${spec}。`)
    if (item.subjectAction) parts.push(`主体动作：${item.subjectAction}。`)
    if (item.startState || item.endState) {
      parts.push(`起止状态：${item.startState || '自然起幅'} → ${item.endState || '自然落幅'}。`)
    }
  } else if (mode === 'picture_book') {
    const s = state.modes.picture_book.settings
    parts.push(`${item.isSpread ? '双页跨页完整构图' : '单页插画构图'}，适合 ${s.ageRange} 阅读。`)
    if (s.wordless) {
      parts.push('纯无字插画，画面中不要出现任何文字、字母或水印。')
    } else if (item.textMargin && item.textMargin !== '无留白') {
      parts.push(`请在画面「${item.textMargin}」区域保留干净柔和的文字排版留白。`)
    }
  } else if (mode === 'ecommerce') {
    if (item.sellingPoint) parts.push('已确认卖点：' + item.sellingPoint)
    if (item.headline) parts.push(`主标题文案方向：${item.headline}。`)
    if (item.scene) parts.push(`使用场景：${item.scene}。`)
    if (item.proofVisual) parts.push(`证明画面：${item.proofVisual}。`)
    parts.push('严格保持商品外观、包装与标识一致；不要虚构或写入任何未确认的参数、认证或功效文字。')
  } else if (mode === 'grid9') {
    const s = state.modes.grid9.settings
    parts.push(`这是 9 帧连续动作序列中的第 ${index + 1} 帧（仅输出这一帧的完整单张画面，不要画成多格拼图）。`)
    if (item.motionPhase) parts.push(`当前动作阶段：${item.motionPhase}。`)
    if (s.lockCameraAndBg) {
      parts.push('严格锁定相机机位、焦距、景别、背景环境与光线，只改变主体的连续动作姿态。')
    }
  }

  if (item.revisionNote?.trim()) {
    parts.push(`本次修改意见：${item.revisionNote.trim()}`)
  }

  if (resolved.matchedSubjects.length > 0) {
    parts.push(`主体一致性约束：\n${formatSubjectLockHints(mode, resolved.matchedSubjects)}`)
  } else if (resolved.subjectPaths.length > 0) {
    parts.push(`前 ${resolved.subjectPaths.length} 张参考图用于锁定${mode === 'ecommerce' ? '商品外观、包装与标识' : '主体外观与造型'}。`)
  }

  if (resolved.stylePaths.length > 0) {
    parts.push(`附带的 ${resolved.stylePaths.length} 张画风参考图用于统一画风、色调、材质与光影。`)
  }

  if (resolved.continuityPath) {
    parts.push('已附带上一张已确认的分镜成图作为连续性参考，请保持角色/商品外貌、服饰、场景环境与光线连贯衔接。')
  }

  if (resolved.baseImagePath) {
    parts.push('已附带当前项的上一版成图，请在其构图与主体基础上按照修改意见进行局部调整与重绘。')
  }

  return parts.filter(Boolean).join('\n')
}

function markDependentItemsStale(
  items: StoryboardItem[],
  changedIndex: number,
  oldPath: string | undefined,
  newPath: string | undefined,
  reason: string,
): StoryboardItem[] {
  if (!oldPath || oldPath === newPath) return items
  const affectedPaths = new Set<string>([oldPath])
  return items.map((item, idx) => {
    if (idx <= changedIndex) return item
    const currentVer = getActiveItemVersion(item)
    if (!currentVer) return item
    const direct = Boolean(currentVer.continuitySourcePath && affectedPaths.has(currentVer.continuitySourcePath))
    if (!direct) return item
    affectedPaths.add(currentVer.path)
    return {
      ...item,
      stale: true,
      staleReason: reason,
    }
  })
}

export function applyItemImageResult<S extends StoryboardModeSettings>(
  draft: StoryboardModeDraft<S>,
  itemId: string,
  version: StoryboardImageVersion,
): StoryboardModeDraft<S> {
  const index = draft.items.findIndex((it) => it.id === itemId)
  if (index < 0) return draft
  const target = draft.items[index]
  const oldPath = getActiveItemImagePath(target)
  const nextHistory = [...target.imageHistory, version]

  const updated = draft.items.map((item, idx) => (idx === index ? {
    ...item,
    imageHistory: nextHistory,
    activeVersionIndex: nextHistory.length - 1,
    taskId: version.taskId ?? item.taskId,
    status: 'succeeded' as const,
    error: undefined,
    stale: false,
    staleReason: undefined,
    dependsOnPrevious: Boolean(version.continuitySourcePath),
  } : item))

  return {
    ...draft,
    items: markDependentItemsStale(updated, index, oldPath, version.path, `依赖的第 ${index + 1} 项成图已更新`),
  }
}

export function restoreItemVersion<S extends StoryboardModeSettings>(
  draft: StoryboardModeDraft<S>,
  itemId: string,
  targetVersionIndex?: number,
): StoryboardModeDraft<S> {
  const index = draft.items.findIndex((it) => it.id === itemId)
  if (index < 0) return draft
  const target = draft.items[index]
  if (target.imageHistory.length < 2) return draft
  const nextVerIdx = targetVersionIndex !== undefined
    ? Math.max(0, Math.min(target.imageHistory.length - 1, targetVersionIndex))
    : target.activeVersionIndex - 1
  if (nextVerIdx < 0 || nextVerIdx === target.activeVersionIndex) return draft

  const oldPath = getActiveItemImagePath(target)
  const newPath = target.imageHistory[nextVerIdx]?.path
  const updated = draft.items.map((item, idx) => (idx === index ? {
    ...item,
    activeVersionIndex: nextVerIdx,
    status: 'succeeded' as const,
    stale: false,
    staleReason: undefined,
  } : item))

  return {
    ...draft,
    items: markDependentItemsStale(updated, index, oldPath, newPath, `依赖的第 ${index + 1} 项已切换历史版本`),
  }
}

export function reorderDraftItems<S extends StoryboardModeSettings>(
  draft: StoryboardModeDraft<S>,
  fromIndex: number,
  toIndex: number,
): StoryboardModeDraft<S> {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || fromIndex >= draft.items.length || toIndex >= draft.items.length) {
    return draft
  }
  const next = [...draft.items]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return { ...draft, items: next }
}

export function removeDraftItem<S extends StoryboardModeSettings>(
  draft: StoryboardModeDraft<S>,
  itemId: string,
): StoryboardModeDraft<S> {
  const index = draft.items.findIndex((item) => item.id === itemId)
  if (index < 0 || draft.items.length <= 1) return draft
  const nextItems = draft.items.filter((item) => item.id !== itemId)
  const fallbackActive = nextItems[Math.min(index, nextItems.length - 1)]?.id ?? null
  return {
    ...draft,
    items: nextItems,
    activeItemId: draft.activeItemId === itemId ? fallbackActive : draft.activeItemId,
    videoPickIds: draft.videoPickIds.filter((id) => id !== itemId),
    awaitingConfirmItemId: draft.awaitingConfirmItemId === itemId ? null : draft.awaitingConfirmItemId,
    remainingQueueIds: draft.remainingQueueIds?.filter((id) => id !== itemId),
  }
}

export function toggleVideoPick(currentIds: string[], itemId: string): string[] {
  if (currentIds.includes(itemId)) {
    return currentIds.filter((id) => id !== itemId)
  }
  if (currentIds.length >= 2) {
    return [currentIds[0], itemId]
  }
  return [...currentIds, itemId]
}

export function swapVideoPick(currentIds: string[]): string[] {
  if (currentIds.length !== 2) return currentIds
  return [currentIds[1], currentIds[0]]
}

export function formatStoryboardScriptMarkdown(state: StoryboardState, mode: StoryboardMode = state.mode): string {
  const meta = STORYBOARD_MODE_MAP[mode]
  const draft = state.modes[mode]
  if (!draft.items.length) return ''

  const lines: string[] = [`# ${meta.label}分镜脚本`, '']
  if (mode === 'film') {
    const filmDraft = state.modes.film
    lines.push(`- 镜头数：${filmDraft.items.length} | 目标总时长：${filmDraft.settings.targetDuration}s | 实际合计：${getModeTotalDuration(filmDraft)}s`, '')
  }

  draft.items.forEach((item, idx) => {
    lines.push(`## ${idx + 1}. ${item.title}${item.locked ? '（已锁定）' : ''}`)
    if (mode === 'comic') {
      if (item.panelLayout) lines.push(`- 分格布局：${item.panelLayout}`)
      item.panels?.forEach((p, pi) => {
        lines.push(`  - 格 ${pi + 1}：${p.action}${p.dialogue ? `｜${p.speaker ? `${p.speaker}：` : ''}「${p.dialogue}」` : ''}`)
      })
    } else if (mode === 'film') {
      lines.push(`- 景别/机位/运镜：${item.shotSize || '-'} / ${item.cameraAngle || '-'} / ${item.cameraMove || '-'} | 时长：${item.duration ?? 0}s`)
      if (item.subjectAction) lines.push(`- 主体动作：${item.subjectAction}`)
      if (item.startState || item.endState) lines.push(`- 起止状态：${item.startState || '-'} → ${item.endState || '-'}`)
      if (item.videoPrompt) lines.push(`- 视频提示词：${item.videoPrompt}`)
    } else if (mode === 'picture_book') {
      lines.push(`- 版式：${item.isSpread ? '跨页' : '单页'} | 留白：${item.textMargin || '无留白'}`)
      if (item.narration) lines.push(`- 旁白：${item.narration}`)
    } else if (mode === 'ecommerce') {
      if (item.headline) lines.push(`- 标题：${item.headline}`)
      if (item.sellingPoint) lines.push(`- 卖点：${item.sellingPoint}`)
      if (item.scene) lines.push(`- 场景：${item.scene}`)
      if (item.proofVisual) lines.push(`- 证明画面：${item.proofVisual}`)
      if (item.missingInfo) lines.push(`- 待补充：${item.missingInfo}`)
    } else if (mode === 'grid9') {
      if (item.motionPhase) lines.push(`- 动作阶段：${item.motionPhase}`)
    }
    if (item.prompt.trim()) lines.push(`- 画面提示词：${item.prompt.trim()}`)
    lines.push('')
  })

  return lines.join('\n').trim()
}

export function collectStoryboardTaskIds(state: StoryboardState | undefined): string[] {
  if (!state) return []
  const ids = new Set<string>()
  for (const mode of Object.keys(state.modes) as StoryboardMode[]) {
    for (const item of state.modes[mode].items) {
      if (item.taskId) ids.add(item.taskId)
      for (const ver of item.imageHistory) {
        if (ver.taskId) ids.add(ver.taskId)
      }
    }
  }
  return [...ids]
}

export function stripStoryboardTransientForCopy(raw: unknown): StoryboardState {
  const normalized = normalizeStoryboardState(raw)
  const cleanDraft = <S extends StoryboardModeSettings>(draft: StoryboardModeDraft<S>): StoryboardModeDraft<S> => ({
    ...draft,
    planError: undefined,
    pausedAfterItemId: null,
    awaitingConfirmItemId: null,
    remainingQueueIds: [],
    gridPreviewPath: undefined,
    gridPreviewSignature: undefined,
    videoPickIds: [],
    items: draft.items.map((item) => ({
      ...item,
      taskId: undefined,
      status: 'idle',
      error: undefined,
      stale: false,
      staleReason: undefined,
      imageHistory: [],
      activeVersionIndex: -1,
    })),
  })
  return {
    ...normalized,
    modes: {
      comic: cleanDraft(normalized.modes.comic),
      film: cleanDraft(normalized.modes.film),
      picture_book: cleanDraft(normalized.modes.picture_book),
      ecommerce: cleanDraft(normalized.modes.ecommerce),
      grid9: cleanDraft(normalized.modes.grid9),
    },
  }
}

export function createStoryboardSubject(name: string, mode: StoryboardMode, imagePaths: string[] = []): StoryboardSubject {
  return {
    id: makeId('sub'),
    name: name.trim() || (mode === 'ecommerce' ? '主推商品' : '主角'),
    description: '',
    imagePaths: [...new Set(imagePaths.filter(Boolean))],
    locks: mode === 'ecommerce' ? ['product_appearance', 'packaging', 'logo'] : ['appearance', 'outfit'],
  }
}

export function createComicPanel(): StoryboardComicPanel {
  return { id: makeId('pnl'), action: '', speaker: '', dialogue: '' }
}
