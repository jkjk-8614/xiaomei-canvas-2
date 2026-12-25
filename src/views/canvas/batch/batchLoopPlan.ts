import { imageTaskFailureReason } from '../../../imageTaskFailure'
import type { Task } from '../../../types'

export const BATCH_IMAGE_NUMBER = '{{imageNumber}}'
export const BATCH_LOOP_MAX_IMAGES = 50

export type BatchLoopSettings = {
  swapImages?: boolean
  rotatePrompts?: boolean
  imagesPerRun?: number
  startImage?: number
  imageCount?: number
  repetitions?: number
  prompts?: string[]
  /** 通过批量执行节点内「+」手动添加的图片路径 */
  extraImages?: string[]
  /** 勾选模式下被取消勾选（跳过）的图片路径 */
  excludedImages?: string[]
  /** 按上游画布节点空间位置（从上到下、从左到右）排序 */
  sortByPosition?: boolean
  /** 倒序执行队列 */
  reverseOrder?: boolean
  /** 显式切换为单项勾选模式，不再沿用旧区间切片参数 */
  selectionMode?: 'check'
}

export type BatchLoopTask = {
  title: string
  taskId: string
  paths?: string[]
  runIndex?: number
}

export type BatchLoopRowStatusCode =
  | 'pending'
  | 'queued'
  | 'running'
  | 'done'
  | 'failed'
  | 'cancelled'
  | 'skipped'

export type BatchLoopRowStatus = {
  code: BatchLoopRowStatusCode
  label: string
  error?: string
}

export type BatchLoopSourceSummary = {
  id: string
  count: number
  unit: '张' | '次'
  running: boolean
  imageCount: number
  rotatePrompts: boolean
  hasSource: boolean
}

export function batchPaintPaths(ids: string[], tasks: ReadonlyMap<string, Task>, replacements?: Record<string, string>) {
  const paths = ids.flatMap(id => tasks.get(id)?.resultPaths ?? [])
  return [...new Set(paths)].map(path => replacements?.[path] ?? path)
}

export function batchPaintPending(ids: string[] | undefined, tasks: ReadonlyMap<string, Task>) {
  return ids?.some(id => {
    const status = tasks.get(id)?.status
    return status === 'queued' || status === 'running'
  }) ?? false
}

export function batchGalleryUpdate(ids: string[], tasks: ReadonlyMap<string, Task>, submitting: boolean,
  displayed: string[], replacements?: Record<string, string>) {
  const paths = batchPaintPaths(ids, tasks, replacements)
  if (!paths.length) return
  // Sequential runs can have no pending task between two submissions.
  const pending = submitting || batchPaintPending(ids, tasks)
  const unchanged = paths.length === displayed.length && paths.every((path, i) => path === displayed[i])
  if (pending && unchanged) return
  return { paths, unchanged, activeTaskIds: pending ? ids : undefined }
}

export type BatchLoopJob = { prompt: string; paths: string[] }
export type SubmitBatchLoopTask = (job: BatchLoopJob, concurrentBatch: boolean) => Promise<Task>
export type RunBatchLoop = (run: (
  submit: SubmitBatchLoopTask,
  inputs: { connected: Record<string, string[]>; promptParts: string[]; positionImages?: string[] },
) => Promise<void>) => Promise<void>

export function isBatchLoopRotatePromptsActive(settings: BatchLoopSettings): boolean {
  if (settings.rotatePrompts !== undefined) return settings.rotatePrompts
  if (settings.swapImages === false) return true
  return Boolean(settings.prompts?.some(prompt => prompt.trim().length > 0))
}

export function resolveBatchLoopImages(input: {
  connectedImages: string[]
  positionImages?: string[]
  extraImages?: string[]
  sortByPosition?: boolean
  reverseOrder?: boolean
}): string[] {
  const base = input.sortByPosition && input.positionImages?.length
    ? input.positionImages
    : input.connectedImages
  const merged = [...new Set([...base, ...(input.extraImages ?? [])].filter(Boolean))]
  return input.reverseOrder ? [...merged].reverse() : merged
}

export function resolveSelectedLoopImages(settings: BatchLoopSettings, orderedImages: string[]): Set<string> {
  const usesLegacySlice =
    settings.selectionMode !== 'check'
    && settings.excludedImages === undefined
    && ((settings.startImage !== undefined && settings.startImage > 1) || settings.imageCount !== undefined)

  if (usesLegacySlice) {
    const start = Math.min(orderedImages.length || 1, Math.max(1, settings.startImage ?? 1))
    const available = Math.max(0, orderedImages.length - start + 1)
    const count = Math.min(available, Math.max(1, settings.imageCount ?? available))
    return new Set(orderedImages.slice(start - 1, start - 1 + count))
  }

  const excluded = new Set(settings.excludedImages ?? [])
  return new Set(orderedImages.filter(path => !excluded.has(path)))
}

export function toggleLoopImageSelection(
  settings: BatchLoopSettings,
  orderedImages: string[],
  path: string,
  checked: boolean,
): Partial<BatchLoopSettings> {
  const selected = resolveSelectedLoopImages(settings, orderedImages)
  if (checked) selected.add(path)
  else selected.delete(path)
  return {
    selectionMode: 'check',
    excludedImages: orderedImages.filter(item => !selected.has(item)),
  }
}

export function setAllLoopImagesSelection(
  orderedImages: string[],
  checked: boolean,
): Partial<BatchLoopSettings> {
  return {
    selectionMode: 'check',
    excludedImages: checked ? [] : [...orderedImages],
  }
}

export function appendLoopExtraImages(
  settings: BatchLoopSettings,
  connectedImages: string[],
  nextPaths: string[],
): Partial<BatchLoopSettings> {
  const connectedSet = new Set(connectedImages)
  const existingExtra = settings.extraImages ?? []
  const mergedExtra = [...new Set([...existingExtra, ...nextPaths.filter(path => Boolean(path) && !connectedSet.has(path))])]
  const allowedExtra = Math.max(0, BATCH_LOOP_MAX_IMAGES - connectedSet.size)
  const trimmedExtra = mergedExtra.slice(0, allowedExtra)
  const newlyAdded = new Set(nextPaths)
  const nextExcluded = (settings.excludedImages ?? []).filter(path => !newlyAdded.has(path))
  return {
    extraImages: trimmedExtra,
    selectionMode: 'check',
    excludedImages: nextExcluded,
  }
}

export function planBatchLoop(settings: BatchLoopSettings, orderedImages: string[], sharedPrompt: string) {
  const swapImages = settings.swapImages ?? true
  const rotatePrompts = isBatchLoopRotatePromptsActive(settings)
  const prompts = (settings.prompts ?? []).map(prompt => prompt.trim()).filter(Boolean)
  const selectedSet = resolveSelectedLoopImages(settings, orderedImages)
  const activeImages = orderedImages.filter(path => selectedSet.has(path))
  const perRun = Math.max(1, settings.imagesPerRun ?? 1)
  const runs = swapImages
    ? Math.ceil(activeImages.length / perRun)
    : rotatePrompts
      ? Math.max(1, settings.repetitions ?? (prompts.length || 1))
      : 0

  return Array.from({ length: runs }, (_, index) => {
    const first = swapImages ? index * perRun + 1 : index + 1
    const last = swapImages ? Math.min(activeImages.length, first + perRun - 1) : first
    const paths = swapImages ? activeImages.slice(first - 1, last) : activeImages
    const chosenPrompt = rotatePrompts ? prompts[index % prompts.length] ?? sharedPrompt : sharedPrompt
    return {
      title: swapImages ? (first === last ? `图 ${first}` : `图 ${first}–${last}`) : `第 ${first} 次`,
      prompt: chosenPrompt.replaceAll(BATCH_IMAGE_NUMBER, String(first)),
      paths,
      first,
      last,
      runIndex: index + 1,
    }
  })
}

function statusFromTask(task: Task | undefined): BatchLoopRowStatus {
  if (!task) return { code: 'pending', label: '待执行' }
  switch (task.status) {
    case 'queued':
      return { code: 'queued', label: '排队中' }
    case 'running':
      return { code: 'running', label: '执行中' }
    case 'succeeded':
      return { code: 'done', label: '已完成' }
    case 'failed':
      return { code: 'failed', label: '失败', error: task.error ? imageTaskFailureReason(task.error) : '生成失败' }
    case 'cancelled':
      return { code: 'cancelled', label: '已取消' }
    default:
      return { code: 'pending', label: '待执行' }
  }
}

export function resolveLoopRowStatus(
  path: string,
  checked: boolean,
  runs: BatchLoopTask[],
  tasksById: Record<string, Task>,
): BatchLoopRowStatus {
  if (!checked) return { code: 'skipped', label: '已跳过' }
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index]
    if (run.paths?.includes(path)) return statusFromTask(tasksById[run.taskId])
  }
  return { code: 'pending', label: '待执行' }
}

export function resolveLoopPromptRowStatus(
  runIndex: number,
  runs: BatchLoopTask[],
  tasksById: Record<string, Task>,
): BatchLoopRowStatus {
  for (let index = runs.length - 1; index >= 0; index -= 1) {
    const run = runs[index]
    if (run.runIndex === runIndex || (run.runIndex === undefined && index + 1 === runIndex)) {
      return statusFromTask(tasksById[run.taskId])
    }
  }
  return { code: 'pending', label: '待执行' }
}
