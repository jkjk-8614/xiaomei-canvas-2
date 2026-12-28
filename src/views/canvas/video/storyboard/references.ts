import type { Provider } from '../../../../types'
import type { StoryboardModeDraft, StoryboardItem, StoryboardSubject, StoryboardState } from './types.ts'
import { getActiveItemImagePath, getActiveItemVersion } from './outputs.ts'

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
    ...linkedSubjectPaths.filter(path => !bound.has(path) && state.mode !== 'film'),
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
