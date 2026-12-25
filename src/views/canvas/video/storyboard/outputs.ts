import type {
  StoryboardState, StoryboardModeDraft, StoryboardItem, StoryboardImageVersion,
  FilmSettings,
} from './types.ts'
import { GRID9_COUNT } from './options.ts'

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
