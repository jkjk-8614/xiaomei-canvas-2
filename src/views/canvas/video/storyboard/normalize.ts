import type { TaskParams } from '../../../../types'
import type {
  StoryboardMode, StoryboardItem, StoryboardImageVersion, StoryboardItemStatus,
  StoryboardState, StoryboardExecutionMode, StoryboardSubject, StoryboardSubjectLock,
  StoryboardModeSettings, StoryboardModeDraft, ComicSettings, PictureBookSettings,
  EcommerceSettings,
} from './types.ts'
import { makeId, createBlankItem, defaultItemTitle, createDefaultStoryboardState } from './defaults.ts'
import { GRID9_COUNT, STORYBOARD_MODE_MAP, STORYBOARD_RATIOS } from './options.ts'

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

export function num(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function normalizeClip(raw: unknown): StoryboardItem['clip'] {
  if (!isRecord(raw)) return
  const task = raw.videoTask
  const run = raw.videoRun
  return {
    source: str(raw.source), resultPath: str(raw.resultPath) || undefined,
    videoStatus: str(raw.videoStatus), videoError: str(raw.videoError) || null,
    videoTask: isRecord(task) && str(task.id) && str(task.providerId) ? {
      id: str(task.id), providerId: str(task.providerId), queued: !!task.queued, workbench: !!task.workbench,
      signature: str(task.signature),
    } : null,
    videoRun: isRecord(run) ? {
      model: str(run.model), providerId: str(run.providerId), startedAt: Number(run.startedAt) || 0,
      finishedAt: Number(run.finishedAt) || undefined,
    } : undefined,
  }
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
          approvedProductFrame: str(v.approvedProductFrame) || undefined,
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
        clip: normalizeClip(entry.clip),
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
    productProfiles: Array.isArray(raw.productProfiles) ? raw.productProfiles.filter(isRecord)
      .map(p => ({ path: str(p.path), description: str(p.description).trim() }))
      .filter(p => p.path && p.description) : [],
    movie: isRecord(raw.movie) ? {
      providerId: str(raw.movie.providerId), model: str(raw.movie.model),
      aspect: str(raw.movie.aspect), resolution: str(raw.movie.resolution),
      strictProduct: raw.movie.strictProduct === true,
      direct: raw.movie.strictProduct !== true && raw.movie.direct === true,
      parallel: Math.round(num(raw.movie.parallel, 2, 1, 4)),
      variants: Math.round(num(raw.movie.variants, 1, 1, 4)),
      mode: ['auto','image','text','keyframes'].includes(str(raw.movie.mode))
        ? raw.movie.mode as import('../canvasVideoOptions').VideoModeKey : undefined,
    } : undefined,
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
