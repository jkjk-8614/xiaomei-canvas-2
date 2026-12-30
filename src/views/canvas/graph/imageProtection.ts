import type { Node } from '@xyflow/react'
import type { Task } from '../../../types'
import { canvasFileKind, canvasUploadImages, fileName } from './canvasNodePorts.ts'

export type ImageSource = { path: string; taskId?: string }
type Copy = { path?: string; error?: string; missing?: boolean }

// Never guess between different files with the same name.
export function uniqueImageMatches(missing: string[], picked: string[]) {
  function index(paths: string[]) {
    const map = new Map<string, string | null>()
    for (const path of new Set(paths)) {
      const key = fileName(path).toLowerCase()
      map.set(key, map.has(key) ? null : path)
    }
    return map
  }
  const files = index(picked)
  const pairs = new Map<string, string>()
  for (const [name, old] of index(missing)) {
    const path = files.get(name)
    if (path && old) pairs.set(old, path)
  }
  return pairs
}
export type Protection = { source: ImageSource; copy: Copy }

export function savedTask(data: Record<string, unknown>, live?: Task) {
  const saved = data.savedGeneration as Task | undefined
  if (!saved || saved.id !== data.lastTaskId || !Array.isArray(saved.resultPaths)) return live
  if (!live || (live.status === 'succeeded' && live.resultPaths.length < saved.resultPaths.length &&
    live.resultPaths.every(path => saved.resultPaths.includes(path)))) return saved
  if (live.status === 'succeeded' && live.updatedAt === saved.updatedAt &&
    live.resultPaths.length === saved.resultPaths.length && live.resultPaths.every((p, i) => p === saved.resultPaths[i])) {
    // Preserve the path mapping used when comparing upstream inputs after migration.
    return saved
  }
  return live
}

export function imageOwners(tasks: Map<string, Task>) {
  const owners = new Map<string, string>()
  for (const task of tasks.values()) {
    if (task.kind !== 'video') for (const path of task.resultPaths) owners.set(path, task.id)
  }
  return owners
}

export function imageSources(nodes: Node[], tasks: Map<string, Task>, owners = imageOwners(tasks)) {
  const sources = new Map<string, ImageSource>()
  function add(path: string, taskId = owners.get(path)) {
    if (typeof path !== 'string' || canvasFileKind(path) !== 'image') return
    sources.set(path, { path, taskId })
  }
  for (const node of nodes) {
    const data = node.data
    if (node.type === 'uploadNode' && !data.importedMedia && !(Array.isArray(data.activeTaskIds) && data.activeTaskIds.length)) {
      for (const item of canvasUploadImages(data)) add(item.path)
    }
    if (node.type !== 'paintNode') continue
    const task = savedTask(data, tasks.get(String(data.lastTaskId)))
    const replacements = data.resultReplacements as Record<string, string> | undefined
    if (task?.status === 'succeeded') {
      for (const path of task.resultPaths) {
        if (replacements?.[path]) add(replacements[path])
        else add(path, task.id)
      }
    }
    if (Array.isArray(data.referencePaths)) for (const path of data.referencePaths) add(path)
    if (typeof data.resultPath === 'string') add(replacements?.[data.resultPath] ?? data.resultPath)
    if (Array.isArray(data.gridSlices)) for (const path of data.gridSlices) add(replacements?.[path] ?? path)
  }
  return sources
}

export function protectNodes(nodes: Node[], tasks: Map<string, Task>, copies: Map<string, Protection>) {
  let changed = false
  const next = nodes.map(node => {
    const data = node.data
    const patch: Record<string, unknown> = {}
    const resolve = (path: string) => copies.get(path)?.copy.path ?? path
    const updateList = (key: string) => {
      const paths = data[key]
      if (Array.isArray(paths) && paths.some(path => resolve(path) !== path)) patch[key] = paths.map(resolve)
    }
    if (node.type === 'uploadNode' && !data.importedMedia && !(Array.isArray(data.activeTaskIds) && data.activeTaskIds.length)) {
      if (typeof data.path === 'string' && resolve(data.path) !== data.path) patch.path = resolve(data.path)
      if (Array.isArray(data.uploadImages) && data.uploadImages.some(item => item?.path && resolve(item.path) !== item.path)) {
        patch.uploadImages = data.uploadImages.map(item => item?.path ? { ...item, path: resolve(item.path) } : item)
      }
      updateList('uploadSelection')
      if (typeof data.workshopPath === 'string' && resolve(data.workshopPath) !== data.workshopPath) {
        patch.workshopPath = resolve(data.workshopPath)
      }
      const saved = data.savedImagePrompts as Record<string, string> | undefined
      const prompts: Record<string, string> = {}
      for (const { path } of canvasUploadImages(data)) {
        const owner = copies.get(path)?.source.taskId
        const prompt = saved?.[path] ?? (owner ? tasks.get(owner)?.prompt : undefined)
        if (prompt) prompts[resolve(path)] = prompt
      }
      if ((saved || Object.keys(prompts).length) && JSON.stringify(saved) !== JSON.stringify(prompts)) {
        patch.savedImagePrompts = prompts
      }
    }
    if (node.type === 'paintNode') {
      const task = savedTask(data, tasks.get(String(data.lastTaskId)))
      const previous = data.savedGeneration as Task | undefined
      const originals: string[] = []
      if (task?.status === 'succeeded' && task.kind !== 'video' && task.resultPaths.length) {
        const references = (task.referencePaths ?? []).map(resolve)
        if (previous?.id !== task.id || previous.prompt !== task.prompt ||
          JSON.stringify(previous.referencePaths) !== JSON.stringify(references) ||
          JSON.stringify(previous.resultPaths) !== JSON.stringify(task.resultPaths)) {
          const { transferDetails: _details, ...snapshot } = task
          patch.savedGeneration = { ...snapshot, referencePaths: references }
        }
        originals.push(...task.resultPaths)
      }
      if (typeof data.resultPath === 'string') originals.push(data.resultPath)
      if (Array.isArray(data.gridSlices)) originals.push(...data.gridSlices)
      const replacements = data.resultReplacements as Record<string, string> | undefined
      const updates: Record<string, string> = {}
      for (const path of originals) {
        const current = replacements?.[path] ?? path
        if (current !== resolve(current)) updates[path] = resolve(current)
      }
      if (Object.keys(updates).length) patch.resultReplacements = { ...replacements, ...updates }
      for (const key of ['referencePaths', 'imageOrder', 'excludedLinkedPaths']) updateList(key)
      if (data.referenceRoles && typeof data.referenceRoles === 'object') {
        const roles = Object.entries(data.referenceRoles)
        if (roles.some(([path]) => resolve(path) !== path)) {
          patch.referenceRoles = Object.fromEntries(roles.map(([path, role]) => [resolve(path), role]))
        }
      }
    }
    if (!Object.keys(patch).length) return node
    changed = true
    return { ...node, data: { ...data, ...patch } }
  })
  return changed ? next : nodes
}
