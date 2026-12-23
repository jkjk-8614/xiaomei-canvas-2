import type { Task } from '../types'

export const BATCH_IMAGE_NUMBER = '{{imageNumber}}'

export type BatchLoopSettings = {
  active?: boolean
  swapImages?: boolean
  rotatePrompts?: boolean
  imagesPerRun?: number
  startImage?: number
  imageCount?: number
  repetitions?: number
  prompts?: string[]
}

export type BatchLoopTask = { title: string; taskId: string }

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
  inputs: { connected: Record<string, string[]>; promptParts: string[] },
) => Promise<void>) => Promise<void>

export function planBatchLoop(settings: BatchLoopSettings, images: string[], sharedPrompt: string) {
  const swapImages = settings.swapImages ?? true
  const rotatePrompts = settings.rotatePrompts ?? true
  const prompts = (settings.prompts ?? []).map(prompt => prompt.trim()).filter(Boolean)
  const start = Math.min(images.length || 1, Math.max(1, settings.startImage ?? 1))
  const available = Math.max(0, images.length - start + 1)
  const count = Math.min(available, Math.max(1, settings.imageCount ?? 1))
  const perRun = Math.max(1, settings.imagesPerRun ?? 1)
  const runs = swapImages ? Math.ceil(count / perRun) : rotatePrompts ? settings.repetitions ?? 1 : 0
  return Array.from({ length: runs }, (_, index) => {
    const first = swapImages ? start + index * perRun : index + 1
    const last = Math.min(start + count - 1, first + perRun - 1)
    const paths = swapImages ? images.slice(first - 1, last) : images
    const chosenPrompt = rotatePrompts ? prompts[index % prompts.length] ?? sharedPrompt : sharedPrompt
    return {
      title: swapImages ? first === last ? `图 ${first}` : `图 ${first}–${last}` : `第 ${first} 次`,
      prompt: chosenPrompt.replaceAll(BATCH_IMAGE_NUMBER, String(first)),
      paths,
      first,
      last,
    }
  })
}
