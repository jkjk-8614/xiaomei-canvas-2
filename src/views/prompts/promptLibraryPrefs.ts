import { useSyncExternalStore } from 'react'
import type { UnifiedPromptTemplate } from './promptLibraryData'

export const PROMPT_LIBRARY_PREFS_KEY = 'xm_prompt_library_prefs_v1'
export const FAVORITES_GROUP_KEY = '__favorites__'

export interface PromptLibraryPrefs {
  /** 自定义分组显示顺序（越靠前优先级越高） */
  groupOrder: string[]
  /** 自定义模板显示顺序（模板 ID，越靠前优先级越高） */
  templateOrder: string[]
  /** 内置标准库模板的本地收藏 ID */
  builtinFavoriteIds: string[]
}

const EMPTY_PREFS: PromptLibraryPrefs = {
  groupOrder: [],
  templateOrder: [],
  builtinFavoriteIds: [],
}

function dedupeStrings(values: unknown): string[] {
  if (!Array.isArray(values)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    const trimmed = raw.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
  }
  return out
}

export function sanitizePromptLibraryPrefs(raw: unknown): PromptLibraryPrefs {
  if (!raw || typeof raw !== 'object') return { ...EMPTY_PREFS }
  const record = raw as Record<string, unknown>
  return {
    groupOrder: dedupeStrings(record.groupOrder),
    templateOrder: dedupeStrings(record.templateOrder),
    builtinFavoriteIds: dedupeStrings(record.builtinFavoriteIds),
  }
}

export function readPromptLibraryPrefs(): PromptLibraryPrefs {
  if (typeof localStorage === 'undefined') return { ...EMPTY_PREFS }
  try {
    const raw = localStorage.getItem(PROMPT_LIBRARY_PREFS_KEY)
    if (!raw) return { ...EMPTY_PREFS }
    return sanitizePromptLibraryPrefs(JSON.parse(raw))
  } catch {
    return { ...EMPTY_PREFS }
  }
}

let cachedPrefs: PromptLibraryPrefs = readPromptLibraryPrefs()
const listeners = new Set<() => void>()
let storageListenerAttached = false

function emitChange() {
  for (const listener of listeners) listener()
}

function ensureStorageListener() {
  if (storageListenerAttached || typeof window === 'undefined') return
  storageListenerAttached = true
  window.addEventListener('storage', (event) => {
    if (event.key !== PROMPT_LIBRARY_PREFS_KEY) return
    cachedPrefs = readPromptLibraryPrefs()
    emitChange()
  })
}

export function writePromptLibraryPrefs(next: PromptLibraryPrefs): PromptLibraryPrefs {
  const sanitized = sanitizePromptLibraryPrefs(next)
  cachedPrefs = sanitized
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(PROMPT_LIBRARY_PREFS_KEY, JSON.stringify(sanitized))
    } catch {
      // 存储不可用时仅在内存保持状态
    }
  }
  emitChange()
  return sanitized
}

export function updatePromptLibraryPrefs(
  updater: (current: PromptLibraryPrefs) => PromptLibraryPrefs,
): PromptLibraryPrefs {
  return writePromptLibraryPrefs(updater(cachedPrefs))
}

function subscribePrefs(listener: () => void): () => void {
  ensureStorageListener()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getPrefsSnapshot(): PromptLibraryPrefs {
  return cachedPrefs
}

export function usePromptLibraryPrefs(): PromptLibraryPrefs {
  return useSyncExternalStore(subscribePrefs, getPrefsSnapshot, () => EMPTY_PREFS)
}

/**
 * 在完整偏好顺序中，按照当前可见列表的快照移动某一项到目标索引。
 * 不在当前可见列表中的历史顺序项会保留在末尾，避免跨 scope 切换丢失自定义顺序。
 */
export function reorderVisibleItems(
  currentOrder: readonly string[],
  visibleKeys: readonly string[],
  fromIndex: number,
  toIndex: number,
): string[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= visibleKeys.length ||
    toIndex >= visibleKeys.length ||
    fromIndex === toIndex
  ) {
    return [...currentOrder]
  }
  const nextVisible = [...visibleKeys]
  const [moved] = nextVisible.splice(fromIndex, 1)
  nextVisible.splice(toIndex, 0, moved)
  const visibleSet = new Set(nextVisible)
  const rest = currentOrder.filter((key) => !visibleSet.has(key))
  return [...nextVisible, ...rest]
}

export function pinItemToFront(
  currentOrder: readonly string[],
  visibleKeys: readonly string[],
  key: string,
): string[] {
  const idx = visibleKeys.indexOf(key)
  if (idx <= 0) {
    if (idx === 0) return mergeVisibleIntoOrder(currentOrder, visibleKeys)
    return [key, ...currentOrder.filter((item) => item !== key)]
  }
  return reorderVisibleItems(currentOrder, visibleKeys, idx, 0)
}

export function moveItemByStep(
  currentOrder: readonly string[],
  visibleKeys: readonly string[],
  key: string,
  delta: -1 | 1,
): string[] {
  const idx = visibleKeys.indexOf(key)
  if (idx < 0) return [...currentOrder]
  const target = idx + delta
  if (target < 0 || target >= visibleKeys.length) return [...currentOrder]
  return reorderVisibleItems(currentOrder, visibleKeys, idx, target)
}

function mergeVisibleIntoOrder(
  currentOrder: readonly string[],
  visibleKeys: readonly string[],
): string[] {
  const visibleSet = new Set(visibleKeys)
  return [...visibleKeys, ...currentOrder.filter((item) => !visibleSet.has(item))]
}

export function renameGroupInOrder(
  groupOrder: readonly string[],
  from: string,
  to: string,
): string[] {
  const target = to.trim()
  if (!from || !target) return removeGroupFromOrder(groupOrder, from)
  return dedupeStrings(groupOrder.map((item) => (item === from ? target : item)))
}

export function removeGroupFromOrder(
  groupOrder: readonly string[],
  name: string,
): string[] {
  return groupOrder.filter((item) => item !== name)
}

/**
 * 对分组列表应用自定义顺序：
 * - 出现在 groupOrder 中的分组严格按其在 groupOrder 中的顺序置前；
 * - 未记录在 groupOrder 中的分组保持原相对顺序跟在后面。
 */
export function sortPromptGroups<T>(
  entries: readonly (readonly [string, T])[],
  groupOrder: readonly string[],
): [string, T][] {
  if (!groupOrder.length) return entries.map(([k, v]) => [k, v])
  const rank = new Map<string, number>()
  groupOrder.forEach((name, idx) => {
    if (!rank.has(name)) rank.set(name, idx)
  })
  return entries
    .map(([name, value], index) => ({
      name,
      value,
      index,
      order: rank.get(name),
    }))
    .sort((a, b) => {
      if (a.order !== undefined && b.order !== undefined) return a.order - b.order
      if (a.order !== undefined) return -1
      if (b.order !== undefined) return 1
      return a.index - b.index
    })
    .map(({ name, value }) => [name, value])
}

/**
 * 对模板列表应用「自定义顺序 + 收藏优先」排序（严格弱序三桶模型）：
 * - 桶 0：新收藏且尚未写入自定义顺序的模板，自动置前；
 * - 桶 1：用户显式拖拽排过序的模板，严格按 templateOrder 顺序排；
 * - 桶 2：其余未收藏模板，保持原相对顺序。
 */
export function sortPromptTemplates(
  templates: readonly UnifiedPromptTemplate[],
  templateOrder: readonly string[],
): UnifiedPromptTemplate[] {
  const rank = new Map<string, number>()
  templateOrder.forEach((id, idx) => {
    if (!rank.has(id)) rank.set(id, idx)
  })
  return templates
    .map((item, index) => {
      const order = rank.get(item.id)
      const bucket = order !== undefined ? 1 : item.favorite ? 0 : 2
      return { item, index, bucket, subRank: order ?? index }
    })
    .sort((a, b) => a.bucket - b.bucket || a.subRank - b.subRank || a.index - b.index)
    .map(({ item }) => item)
}

/** 快捷动作封装 */
export function saveGroupOrder(nextOrder: string[]): PromptLibraryPrefs {
  return updatePromptLibraryPrefs((curr) => ({ ...curr, groupOrder: nextOrder }))
}

export function resetGroupOrder(): PromptLibraryPrefs {
  return updatePromptLibraryPrefs((curr) => ({ ...curr, groupOrder: [] }))
}

export function saveTemplateOrder(nextOrder: string[]): PromptLibraryPrefs {
  return updatePromptLibraryPrefs((curr) => ({ ...curr, templateOrder: nextOrder }))
}

export function promoteTemplateInOrder(id: string): PromptLibraryPrefs {
  return updatePromptLibraryPrefs((curr) => {
    if (!curr.templateOrder.length) return curr
    return {
      ...curr,
      templateOrder: [id, ...curr.templateOrder.filter((item) => item !== id)],
    }
  })
}

export function toggleBuiltinPromptFavorite(id: string): boolean {
  let nextFav = false
  updatePromptLibraryPrefs((curr) => {
    const exists = curr.builtinFavoriteIds.includes(id)
    nextFav = !exists
    const builtinFavoriteIds = exists
      ? curr.builtinFavoriteIds.filter((item) => item !== id)
      : [id, ...curr.builtinFavoriteIds]
    const templateOrder =
      nextFav && curr.templateOrder.length
        ? [id, ...curr.templateOrder.filter((item) => item !== id)]
        : curr.templateOrder
    return { ...curr, builtinFavoriteIds, templateOrder }
  })
  return nextFav
}

export function setBuiltinPromptFavorite(id: string, favorite: boolean): void {
  updatePromptLibraryPrefs((curr) => {
    const exists = curr.builtinFavoriteIds.includes(id)
    if (favorite === exists) return curr
    const builtinFavoriteIds = favorite
      ? [id, ...curr.builtinFavoriteIds]
      : curr.builtinFavoriteIds.filter((item) => item !== id)
    return { ...curr, builtinFavoriteIds }
  })
}
