import type {
  StoryboardItem, StoryboardModeSettings, StoryboardModeDraft, StoryboardImageVersion,
  StoryboardState, StoryboardMode,
} from './types.ts'
import { getActiveItemVersion, getActiveItemImagePath } from './outputs.ts'
import { normalizeStoryboardState } from './normalize.ts'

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

export function collectStoryboardTaskIds(state: StoryboardState | undefined): string[] {
  if (!state) return []
  const ids = new Set<string>()
  for (const mode of Object.keys(state.modes) as StoryboardMode[]) {
    for (const item of state.modes[mode].items) {
      if (item.taskId) ids.add(item.taskId)
      if (item.clip?.videoTask?.queued) ids.add(item.clip.videoTask.id)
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
      clip: undefined,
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
