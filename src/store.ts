import { applySkin } from './moye/skin'
import { playTaskAlert } from './globalSettings'
import { create } from 'zustand'
import { api, resolveCanvasPreviewUrl, type MediaStorageSettings } from './api'
import {
  CANVAS_PREVIEW_FULL_EDGE,
  CANVAS_PREVIEW_THUMB_EDGE,
  canDisplayCanvasOriginal,
  createCanvasPreviewScheduler,
  decodePreviewDataUrl,
  mergeCanvasPreviewEntry,
  normalizeCanvasPreviewEdge,
  previewSatisfiesEdge,
  type CanvasPreviewPriority,
} from './canvasPreviewLoader'
import { imageTaskFailureReason } from './imageTaskFailure'
import { canvasImageOptions, supportsNanoBanana3Output } from './providerCapabilities'
import type {
  AppearancePreferences,
  Asset,
  AssetImportInput,
  AssetUpdateInput,
  ChatResponse,
  ImageOutputFormat,
  PromptTemplate,
  PromptTemplateInput,
  Provider,
  ProviderInput,
  Skill,
  SkillInput,
  SkillUpdate,
  Task,
  TaskInput,
  TaskKind,
} from './types'

const NAV_PAGES = [
  'comfyui',
  'deepseek',
  'canvas',
  'commerce',
  'ecommerce',
  'assets',
  'prompts',
  'ps',
  'generate',
  'settings',
  'asset_settings',
  'comfy_settings',
] as const

type NavPage = typeof NAV_PAGES[number]
export type NavTab = NavPage | 'history'

const LAST_PAGE_KEY = 'xiaomei-last-page'

function readLastPage(): NavPage {
  try {
    const saved = localStorage.getItem(LAST_PAGE_KEY)
    return NAV_PAGES.find(page => page === saved) ?? 'canvas'
  } catch {
    return 'canvas'
  }
}

export interface DraftTask {
  kind: TaskKind
  providerId: string
  model: string
  prompt: string
  size: string
  n: number
  doubaoDispatchModel?: string
  outputFormat?: ImageOutputFormat
  referencePaths: string[]
}

export interface Toast {
  id: string
  title: string
  body: string
  tone: 'success' | 'error'
}

type AssetScanStatus =
  | { state: 'idle' | 'scanning' }
  | { state: 'complete'; added: number; skipped: number }
  | { state: 'failed'; message: string }

export interface CanvasImagePreview {
  url: string
  maxEdge?: number
  thumbUrl?: string
  width?: number
  height?: number
  fileSizeBytes?: number
}

export type CanvasPreviewPromoteTarget = string | { path: string; maxEdge?: number }

interface WorkbenchStore {
  themeMode: AppearancePreferences['themeMode']
  canvasGridStyle: AppearancePreferences['canvasGridStyle']
  videoAssetPublicBaseUrl?: string
  mediaStorage?: MediaStorageSettings | null
  historyOpen: boolean
  pendingChatSessionId?: string
  openChatSession: (id: string) => void
  closeHistory: () => void
  requestedCanvas?: import('./types').CanvasProject
  requestedComfyWorkflow?: { id: string; title: string }
  activeCanvasId?: string
  requestedRetouchResult?: { canvasId: string; path: string; label: string }
  requestedRetouchImage?: string
  tab: NavPage
  registerSettingsGuard: (confirmLeave: () => boolean) => () => void
  providers: Provider[]
  tasks: Task[]
  tasksById: Record<string, Task>
  prompts: PromptTemplate[]
  assets: Asset[]
  assetScan: AssetScanStatus
  skills: Skill[]
  bannerError: string | null
  draft: DraftTask
  imageCache: Record<string, string>
  canvasPreviewCache: Record<string, CanvasImagePreview>
  toasts: Toast[]

  pushToast: (toast: Omit<Toast, 'id'>) => void
  dismissToast: (id: string) => void

  setTab: (tab: NavTab) => void
  clearError: () => void
  patchDraft: (patch: Partial<DraftTask>) => void
  reuseTaskToDraft: (task: Task) => void
  applyPromptTemplate: (tpl: PromptTemplate) => void
  attachAssetAsReference: (asset: Asset) => void

  refreshProviders: () => Promise<void>
  trackSubmittedTask: (task: Task) => void
  pollActiveTasks: () => Promise<void>
  refreshTasks: () => Promise<void>
  refreshPrompts: () => Promise<void>
  refreshAssets: () => Promise<void>
  scanAssets: (afterCurrent?: boolean) => Promise<void>
  refreshSkills: () => Promise<void>

  createSkill: (input: SkillInput) => Promise<Skill | null>
  updateSkill: (id: string, input: SkillUpdate) => Promise<Skill | null>
  deleteSkill: (id: string) => Promise<void>
  runMultimodalChat: (...args: Parameters<typeof api.runMultimodalChat>) => Promise<ChatResponse | null>

  createProvider: (input: ProviderInput) => Promise<Provider | null>
  updateProvider: (id: string, input: ProviderInput) => Promise<Provider | null>
  deleteProvider: (id: string) => Promise<boolean>
  setProviderKey: (id: string, key: string) => Promise<Provider | null>
  addProviderKey: (id: string, key: string, label: string) => Promise<Provider | null>
  activateProviderKey: (id: string, keyId: string) => Promise<Provider | null>
  deleteProviderKey: (id: string, keyId: string) => Promise<Provider | null>
  clearProviderKey: (id: string) => Promise<Provider | null>

  submitDraftTask: () => Promise<Task | null>
  cancelTask: (id: string) => Promise<void>
  deleteTask: (id: string) => Promise<void>
  removeCanvasLog: (task: Task, cleanMedia: boolean) => Promise<void>
  retryTask: (id: string) => Promise<void>

  createPromptTemplate: (input: PromptTemplateInput) => Promise<PromptTemplate | null>
  updatePromptTemplate: (id: string, input: PromptTemplateInput) => Promise<PromptTemplate | null>
  deletePromptTemplate: (id: string) => Promise<boolean>

  importAsset: (input: AssetImportInput) => Promise<Asset | null>
  updateAsset: (id: string, input: AssetUpdateInput) => Promise<Asset | null>
  trashAsset: (id: string) => Promise<void>
  restoreAsset: (id: string) => Promise<void>
  purgeAsset: (id: string) => Promise<void>
  pickImageFiles: (multiple: boolean) => Promise<string[]>

  ensureImageUrl: (path: string) => Promise<void>
  ensureCanvasPreview: (
    path: string,
    kind?: 'image' | 'video',
    options?: { priority?: CanvasPreviewPriority; maxEdge?: number },
  ) => Promise<void>
  promoteCanvasPreviews: (
    paths: readonly CanvasPreviewPromoteTarget[] | (() => readonly CanvasPreviewPromoteTarget[]),
  ) => void
}

export function indexTasksById(tasks: readonly Task[]): Record<string, Task> {
  const byId: Record<string, Task> = {}
  for (const task of tasks) {
    byId[task.id] = task
  }
  return byId
}

export function tasksStatePatch(tasks: Task[]) {
  return { tasks, tasksById: indexTasksById(tasks) }
}

function formatErr(err: unknown): string {
  if (typeof err === 'string') return err
  if (err instanceof Error) return err.message
  return String(err)
}

// Keep confirmed writes visible even if the follow-up list request fails.
function upsertById<T extends { id: string }>(rows: T[], saved: T): T[] {
  const index = rows.findIndex(row => row.id === saved.id)
  if (index < 0) return [...rows, saved]
  const next = rows.slice()
  next[index] = saved
  return next
}

function providerSelection(providers: Provider[], draft: DraftTask) {
  const { selection } = canvasImageOptions(providers, draft)
  return {
    providers,
    draft: { ...draft, providerId: selection.providerId ?? '', model: selection.model },
  }
}

export function applyPreferencesToDom(prefs: AppearancePreferences) {
  const root = document.documentElement
  const themeMode = applySkin(prefs.themeMode)
  root.dataset.uiFont = prefs.uiFont
  root.dataset.accent = prefs.accentColor
  root.dataset.canvasGrid = prefs.canvasGridStyle
  // 字体大小：4 档固定基准字号（小 14 / 标准 16 / 大 18 / 特大 20），与旧版一致
  root.style.fontSize = `${resolveFontBase(prefs.uiScale)}px`
  useWorkbench.setState({ themeMode, canvasGridStyle: prefs.canvasGridStyle })
}

const FONT_BASES = [14, 16, 18, 20]

export function resolveFontBase(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 16
  if (FONT_BASES.includes(value)) return value
  // 兼容旧的百分比写法（例如 90 / 100 / 110 / 125）
  if (value >= 50 && value <= 200) {
    const px = (value / 100) * 16
    return FONT_BASES.reduce((best, cur) =>
      Math.abs(cur - px) < Math.abs(best - px) ? cur : best,
    )
  }
  if (value <= 14) return 14
  if (value <= 16) return 16
  if (value <= 18) return 18
  return 20
}

let activeAssetScan: Promise<void> | undefined
const inFlightImageUrls = new Map<string, Promise<void>>()

function releasePreview(preview?: CanvasImagePreview, retained?: CanvasImagePreview) {
  for (const url of new Set([preview?.url, preview?.thumbUrl])) {
    if (url?.startsWith('blob:') && url !== retained?.url && url !== retained?.thumbUrl) {
      URL.revokeObjectURL(url)
    }
  }
}

export const useWorkbench = create<WorkbenchStore>((set, get) => {
  let settingsGuard: (() => boolean) | undefined
  function canNavigateTo(next: NavTab) {
    return next === 'history' || next === 'settings' || get().tab !== 'settings' || !settingsGuard || settingsGuard()
  }
  let providerRevision = 0
  let promptRevision = 0
  let skillRevision = 0
  let assetRevision = 0
  let taskRequest = 0
  let appliedTaskRequest = 0
  let pollingTasks = false
  function applyProvider(saved: Provider) {
    providerRevision++
    set(state => ({
      ...providerSelection(upsertById(state.providers, saved), state.draft),
      bannerError: null,
    }))
  }

  const previewScheduler = createCanvasPreviewScheduler<CanvasImagePreview>({
    maxConcurrent: 4,
    batchDelayMs: 20,
    maxBatchSize: 16,
    hasCached: (path, maxEdge) => previewSatisfiesEdge(get().canvasPreviewCache[path], maxEdge),
    load: async (path, kind, maxEdge) => {
      try {
        const preview = kind === 'video'
          ? await api.readCanvasVideoPoster(path)
          : await api.readCanvasImagePreview(path, maxEdge)
        const resolved = resolveCanvasPreviewUrl(preview)
        if (resolved) {
          return {
            ...resolved,
            maxEdge,
            ...(kind === 'image' && maxEdge <= CANVAS_PREVIEW_THUMB_EDGE ? { thumbUrl: resolved.url } : {}),
          }
        }
      } catch {
        if (kind === 'video') return null
      }
      if (kind === 'video') return null
      try {
        // A decoder memory limit must not turn a tiny node into an unbounded
        // base64 transfer and full-resolution WebView bitmap.
        const [width, height] = await api.canvasImageSize(path)
        if (!canDisplayCanvasOriginal({ width, height })) return null
        const cached = get().imageCache[path]
        const dataUrl = cached ?? await api.readImageDataUrl(path)
        const { url, bytes } = decodePreviewDataUrl(dataUrl)
        return { url, width, height, maxEdge: CANVAS_PREVIEW_FULL_EDGE, fileSizeBytes: bytes }
      } catch {
        return null
      }
    },
    discard: releasePreview,
    commitBatch: (entries) => {
      set((state) => {
        let next: Record<string, CanvasImagePreview> | undefined
        for (const [path, incoming] of entries) {
          const current = next ? next[path] : state.canvasPreviewCache[path]
          const merged = mergeCanvasPreviewEntry(current, incoming)
          if (current) {
            releasePreview(current, merged)
            releasePreview(incoming, merged)
          }
          if (merged === current) continue
          if (!next) next = { ...state.canvasPreviewCache }
          next[path] = merged
        }
        return next ? { canvasPreviewCache: next } : state
      })
    },
  })

  return ({
  themeMode: 'light',
  canvasGridStyle: 'dots',
  tab: readLastPage(),
  historyOpen: false,
  registerSettingsGuard: confirmLeave => {
    settingsGuard = confirmLeave
    return () => { if (settingsGuard === confirmLeave) settingsGuard = undefined }
  },
  openChatSession: id => {
    if (canNavigateTo('deepseek')) set({ tab: 'deepseek', historyOpen: false, pendingChatSessionId: id })
  },
  closeHistory: () => set({ historyOpen: false }),
  providers: [],
  tasks: [],
  tasksById: {},
  prompts: [],
  assets: [],
  assetScan: { state: 'idle' },
  skills: [],
  bannerError: null,
  imageCache: {},
  canvasPreviewCache: {},
  toasts: [],

  pushToast: (toast) =>
    set((state) => ({
      toasts: [
        ...state.toasts.slice(-2),
        { ...toast, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` },
      ],
    })),

  dismissToast: (id) =>
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) })),
  draft: {
    kind: 'text2image',
    providerId: '',
    model: '',
    prompt: '',
    size: '1024x1024',
    n: 1,
    referencePaths: [],
  },

  setTab: (tab) => {
    if (!canNavigateTo(tab)) return
    set((state) => tab === 'history'
      ? { historyOpen: !state.historyOpen }
      : { tab, historyOpen: false, pendingChatSessionId: undefined })
  },
  clearError: () => set({ bannerError: null }),

  patchDraft: (patch) =>
    set((state) => ({
      draft: { ...state.draft, ...patch },
    })),

  reuseTaskToDraft: (task) => {
    if (task.kind === 'video' || !canNavigateTo('generate')) return
    const { selection } = canvasImageOptions(get().providers, task)
    set({
      tab: 'generate',
      historyOpen: false,
      draft: {
        kind: task.kind,
        providerId: selection.providerId ?? '',
        model: selection.model,
        prompt: task.prompt,
        size: task.params.size ?? '1024x1024',
        n: task.params.n ?? 1,
        doubaoDispatchModel: task.params.doubaoDispatchModel,
        outputFormat: task.params.outputFormat,
        referencePaths: [...task.referencePaths],
      },
    })
  },

  applyPromptTemplate: (tpl) => {
    if (!canNavigateTo('generate')) return
    set((state) => ({
      tab: 'generate',
      draft: { ...state.draft, prompt: tpl.body },
    }))
  },

  attachAssetAsReference: (asset) => {
    if (!canNavigateTo('generate')) return
    set((state) => {
      const nextRefs = state.draft.referencePaths.includes(asset.path)
        ? state.draft.referencePaths
        : [...state.draft.referencePaths, asset.path]
      return {
        tab: 'generate',
        draft: {
          ...state.draft,
          kind: 'image2image',
          referencePaths: nextRefs,
        },
      }
    })
  },

  refreshProviders: async () => {
    const revision = ++providerRevision
    try {
      const providers = await api.listProviders()
      if (revision !== providerRevision) return
      set((state) => providerSelection(providers, state.draft))
    } catch (err) {
      if (revision === providerRevision) set({ bannerError: formatErr(err) })
    }
  },

  trackSubmittedTask: task => {
    // A history request started before submission may not include the accepted job.
    appliedTaskRequest = ++taskRequest
    const { tasks, tasksById } = get()
    const current = tasksById[task.id]
    if (current && (current.attempts > task.attempts || current.status === 'running' || current.status === 'succeeded')) return
    set(tasksStatePatch(current ? tasks.map(item => item.id === task.id ? task : item) : [task, ...tasks]))
  },

  pollActiveTasks: async () => {
    if (pollingTasks) return
    pollingTasks = true
    try {
      const { tasks, tasksById } = get()
      const active = await api.taskActivity()
      if (get().tasks !== tasks) return
      const changed = active.some(item => {
        const before = tasksById[item.id]
        return !before || before.status !== item.status || before.attempts !== item.attempts
          || before.updatedAt !== item.updatedAt
          || before.resultPaths.length + (before.svgPaths?.length ?? 0) !== item.outputCount
      })
      if (changed || active.length !== tasks.filter(t => t.status === 'queued' || t.status === 'running').length) {
        await get().refreshTasks()
      }
    } catch {
      // Keep an existing queue observable if the lightweight query fails.
      await get().refreshTasks()
    } finally {
      pollingTasks = false
    }
  },

  refreshTasks: async () => {
    const request = ++taskRequest
    try {
      const tasks = await api.listTasks()
      // Slow polling can overlap the next tick. Keep making progress in request order.
      if (request < appliedTaskRequest) return
      appliedTaskRequest = request
      const previousById = get().tasksById
      const finished = tasks.filter((t) => {
        const before = previousById[t.id]
        if (!before) return false
        const wasActive = before.status === 'queued' || before.status === 'running'
        return wasActive && (t.status === 'succeeded' || t.status === 'failed')
      })
      set(tasksStatePatch(tasks))
      const alerts: Task[] = []
      const handled = new Set<string>()
      for (const t of finished) {
        const batch = t.params?.artworkBatch
        if (batch && t.attempts <= 1) {
          if (handled.has(batch.id)) continue
          handled.add(batch.id)
          const members = tasks.filter(item => item.params?.artworkBatch?.id === batch.id)
          if (members.length !== batch.total || members.some(item => item.status !== 'succeeded' && item.status !== 'failed')) continue
          alerts.push(...members)
          const count = members.reduce((sum, item) => sum + (item.status === 'succeeded' ? item.resultPaths.length : 0), 0)
          const complete = count === batch.total
          get().pushToast({
            title: complete ? '小美画布 · 批量生图完成' : count ? '小美画布 · 生图部分完成' : '小美画布 · 批量生图失败',
            body: `${t.model} 已生成 ${count}/${batch.total} 张图片${complete ? '' : '，请查看历史记录'}`,
            tone: complete ? 'success' : 'error',
          })
          continue
        }
        alerts.push(t)
        if (t.status === 'succeeded' && t.kind !== 'video' && t.resultPaths.length < (t.params?.n ?? 1)) {
          get().pushToast({
            title: '小美画布 · 生图部分完成',
            body: `${t.model} 已生成 ${t.resultPaths.length}/${t.params.n} 张，请查看历史记录`,
            tone: 'error',
          })
        } else if (t.status === 'succeeded') {
          get().pushToast({
            title: t.kind === 'video' ? '小美画布 · 视频生成完成' : '小美画布 · 生图完成',
            body: `${t.model} 已完成，生成 ${t.resultPaths.length} ${t.kind === 'video' ? '条视频' : '张图片'}`,
            tone: 'success',
          })
        } else {
          get().pushToast({
            title: t.kind === 'video' ? '小美画布 · 视频生成失败' : '小美画布 · 生图失败',
            body: t.error ? imageTaskFailureReason(t.error) : `${t.model} 生成失败，可在历史记录中重试`,
            tone: 'error',
          })
        }
      }
      playTaskAlert(alerts)
    } catch (err) {
      if (request === taskRequest) set({ bannerError: formatErr(err) })
    }
  },

  refreshPrompts: async () => {
    const revision = ++promptRevision
    try {
      const prompts = await api.listPromptTemplates()
      if (revision === promptRevision) set({ prompts })
    } catch (err) {
      if (revision === promptRevision) set({ bannerError: formatErr(err) })
    }
  },

  refreshAssets: async () => {
    const revision = ++assetRevision
    try {
      const assets = await api.listAssets(true)
      if (revision === assetRevision) set({ assets })
    } catch (err) {
      if (revision === assetRevision) set({ bannerError: formatErr(err) })
    }
  },

  scanAssets: (afterCurrent = false) => {
    if (activeAssetScan) {
      return afterCurrent ? activeAssetScan.then(() => get().scanAssets()) : activeAssetScan
    }
    set({ assetScan: { state: 'scanning' } })
    activeAssetScan = (async () => {
      try {
        const result = await api.scanAssetDirectory()
        const revision = ++assetRevision
        const assets = await api.listAssets(true)
        set({ ...(revision === assetRevision ? { assets } : {}), assetScan: { state: 'complete', ...result } })
      } catch (err) {
        set({ assetScan: { state: 'failed', message: formatErr(err) } })
      } finally {
        activeAssetScan = undefined
      }
    })()
    return activeAssetScan
  },

  refreshSkills: async () => {
    const revision = ++skillRevision
    try {
      const skills = await api.listSkills()
      if (revision === skillRevision) set({ skills })
    } catch (err) {
      if (revision === skillRevision) set({ bannerError: formatErr(err) })
    }
  },

  createSkill: async (input) => {
    try {
      const created = await api.createSkill(input)
      set(state => ({ skills: upsertById(state.skills, created), bannerError: null }))
      await get().refreshSkills()
      return created
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  updateSkill: async (id, input) => {
    try {
      const updated = await api.updateSkill(id, input)
      set(state => ({ skills: upsertById(state.skills, updated), bannerError: null }))
      await get().refreshSkills()
      return updated
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  deleteSkill: async (id) => {
    try {
      await api.deleteSkill(id)
      set(state => ({ skills: state.skills.filter(item => item.id !== id), bannerError: null }))
      await get().refreshSkills()
    } catch (err) {
      set({ bannerError: formatErr(err) })
    }
  },

  runMultimodalChat: async (input, options) => {
    try {
      const res = await api.runMultimodalChat(input, options)
      set({ bannerError: null })
      return res
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  createProvider: async (input) => {
    try {
      const created = await api.createProvider(input)
      applyProvider(created)
      await get().refreshProviders()
      return created
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  updateProvider: async (id, input) => {
    try {
      const updated = await api.updateProvider(id, input)
      applyProvider(updated)
      return updated
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  deleteProvider: async (id) => {
    try {
      await api.deleteProvider(id)
      set(state => ({ ...providerSelection(state.providers.filter(item => item.id !== id), state.draft), bannerError: null }))
      await get().refreshProviders()
      return true
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return false
    }
  },

  setProviderKey: async (id, key) => {
    try {
      const updated = await api.setProviderKey(id, key)
      applyProvider(updated)
      await get().refreshProviders()
      return updated
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  addProviderKey: async (id, key, label) => {
    try {
      const updated = await api.addProviderKey(id, key, label)
      applyProvider(updated)
      await get().refreshProviders()
      return updated
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  activateProviderKey: async (id, keyId) => {
    try {
      const updated = await api.activateProviderKey(id, keyId)
      applyProvider(updated)
      await get().refreshProviders()
      return updated
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  deleteProviderKey: async (id, keyId) => {
    try {
      const updated = await api.deleteProviderKey(id, keyId)
      applyProvider(updated)
      await get().refreshProviders()
      return updated
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  clearProviderKey: async (id) => {
    try {
      const updated = await api.clearProviderKey(id)
      applyProvider(updated)
      await get().refreshProviders()
      return updated
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  submitDraftTask: async () => {
    const state = get()
    const { draft, providers } = providerSelection(state.providers, state.draft)
    const provider = providers.find(item => item.id === draft.providerId)
    if (!provider || !draft.model) {
      set({ bannerError: '请选择可用的生图平台和图片模型。' })
      return null
    }
    const outputFormat = supportsNanoBanana3Output(provider, draft.model) ? draft.outputFormat : undefined
    const payload: TaskInput = {
      kind: draft.kind,
      providerId: draft.providerId,
      model: draft.model,
      prompt: draft.prompt,
      params: {
        size: draft.size, n: draft.n, ...(outputFormat ? { outputFormat } : {}),
        ...(provider?.transport === 'doubao_cli' && draft.doubaoDispatchModel
          ? { doubaoDispatchModel: draft.doubaoDispatchModel } : {}),
      },
      referencePaths: draft.kind === 'image2image' ? draft.referencePaths : [],
    }
    try {
      const created = await api.createTask(payload)
      get().trackSubmittedTask(created)
      set({ bannerError: null })
      await get().refreshTasks()
      return created
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  cancelTask: async (id) => {
    try {
      const cancelled = await api.cancelTask(id)
      const { tasks, tasksById } = get()
      const current = tasksById[id]
      if (current && (current.status === 'running' || current.status === 'queued')
        && current.attempts <= cancelled.attempts) {
        appliedTaskRequest = ++taskRequest
        set(tasksStatePatch(tasks.map(task => task.id === id ? cancelled : task)))
      }
      await get().refreshTasks()
    } catch (err) {
      set({ bannerError: formatErr(err) })
    }
  },

  deleteTask: async (id) => {
    await api.deleteTask(id)
    // A list read started before deletion can still contain this task.
    appliedTaskRequest = ++taskRequest
    set(tasksStatePatch(get().tasks.filter(task => task.id !== id)))
  },

  removeCanvasLog: async (task, cleanMedia) => {
    const clearMedia = (paths: string[]) => {
      if (!paths.length) return
      const imageCache = { ...get().imageCache }
      const canvasPreviewCache = { ...get().canvasPreviewCache }
      for (const path of paths) {
        inFlightImageUrls.delete(path)
        previewScheduler.invalidate(path)
        releasePreview(canvasPreviewCache[path])
        delete imageCache[path]
        delete canvasPreviewCache[path]
      }
      set({ imageCache, canvasPreviewCache })
    }
    const paths = [...task.resultPaths, ...(task.svgPaths ?? [])]
    try {
      await api.removeCanvasLog(task.id, cleanMedia)
    } catch (error) {
      if (cleanMedia) {
        // The backend commits partial cleanup and keeps the remaining paths for retry.
        appliedTaskRequest = ++taskRequest
        await get().refreshTasks()
        const remaining = get().tasksById[task.id]
        if (remaining) {
          const kept = new Set([...remaining.resultPaths, ...(remaining.svgPaths ?? [])])
          clearMedia(paths.filter(path => !kept.has(path)))
        }
        await get().refreshAssets()
      }
      throw error
    }
    appliedTaskRequest = ++taskRequest
    set(tasksStatePatch(get().tasks.map(current => current.id === task.id ? {
      ...current, canvasLogHidden: true,
      ...(cleanMedia ? { resultPaths: [], svgPaths: undefined } : {}),
    } : current)))
    if (cleanMedia) clearMedia(paths)
    await get().refreshTasks()
    if (cleanMedia) await get().refreshAssets()
  },

  retryTask: async (id) => {
    try {
      const queued = await api.retryTask(id)
      get().trackSubmittedTask(queued)
      await get().refreshTasks()
    } catch (err) {
      set({ bannerError: formatErr(err) })
    }
  },

  createPromptTemplate: async (input) => {
    try {
      const created = await api.createPromptTemplate(input)
      set(state => ({ prompts: upsertById(state.prompts, created), bannerError: null }))
      await get().refreshPrompts()
      return created
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  updatePromptTemplate: async (id, input) => {
    try {
      const updated = await api.updatePromptTemplate(id, input)
      set(state => ({ prompts: upsertById(state.prompts, updated), bannerError: null }))
      await get().refreshPrompts()
      return updated
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  deletePromptTemplate: async (id) => {
    try {
      await api.deletePromptTemplate(id)
      set(state => ({ prompts: state.prompts.filter(item => item.id !== id), bannerError: null }))
      await get().refreshPrompts()
      return true
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return false
    }
  },

  importAsset: async (input) => {
    try {
      const imported = await api.importAsset(input)
      set(state => ({ assets: upsertById(state.assets, imported), bannerError: null }))
      await get().refreshAssets()
      return imported
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  updateAsset: async (id, input) => {
    try {
      const updated = await api.updateAsset(id, input)
      set(state => ({ assets: upsertById(state.assets, updated), bannerError: null }))
      await get().refreshAssets()
      return updated
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return null
    }
  },

  trashAsset: async (id) => {
    try {
      const updated = await api.trashAsset(id)
      set(state => ({ assets: upsertById(state.assets, updated), bannerError: null }))
      await get().refreshAssets()
    } catch (err) {
      set({ bannerError: formatErr(err) })
    }
  },

  restoreAsset: async (id) => {
    try {
      const updated = await api.restoreAsset(id)
      set(state => ({ assets: upsertById(state.assets, updated), bannerError: null }))
      await get().refreshAssets()
    } catch (err) {
      set({ bannerError: formatErr(err) })
    }
  },

  purgeAsset: async (id) => {
    try {
      await api.purgeAsset(id)
      set(state => ({ assets: state.assets.filter(item => item.id !== id), bannerError: null }))
      await get().refreshAssets()
    } catch (err) {
      set({ bannerError: formatErr(err) })
    }
  },

  pickImageFiles: async (multiple) => {
    try {
      return await api.pickImageFiles(multiple)
    } catch (err) {
      set({ bannerError: formatErr(err) })
      return []
    }
  },

  ensureImageUrl: async (path) => {
    if (!path || get().imageCache[path]) return
    const existing = inFlightImageUrls.get(path)
    if (existing) return existing
    const task = Promise.resolve().then(async () => {
      try {
        const dataUrl = await api.readImageDataUrl(path)
        if (inFlightImageUrls.get(path) !== task) return
        set((state) => (state.imageCache[path] ? state : {
          imageCache: { ...state.imageCache, [path]: dataUrl },
        }))
      } catch {
        // ignore missing file preview
      } finally {
        if (inFlightImageUrls.get(path) === task) inFlightImageUrls.delete(path)
      }
    })
    inFlightImageUrls.set(path, task)
    return task
  },

  ensureCanvasPreview: (path, kind = 'image', options) => {
    const edge = kind === 'video'
      ? CANVAS_PREVIEW_THUMB_EDGE
      : normalizeCanvasPreviewEdge(options?.maxEdge)
    if (!path || previewSatisfiesEdge(get().canvasPreviewCache[path], edge)) return Promise.resolve()
    return previewScheduler.enqueue(path, kind, options?.priority ?? 'normal', edge)
  },

  promoteCanvasPreviews: (paths) => {
    if (previewScheduler.stats().queued === 0) return
    const list = typeof paths === 'function' ? paths() : paths
    if (!list.length) return
    const cached = get().canvasPreviewCache
    for (const item of list) {
      const path = typeof item === 'string' ? item : item.path
      const edge = normalizeCanvasPreviewEdge(typeof item === 'string' ? CANVAS_PREVIEW_THUMB_EDGE : item.maxEdge)
      if (path && !previewSatisfiesEdge(cached[path], edge)) {
        void previewScheduler.enqueue(path, 'image', 'high', edge)
      }
    }
  },
})
})

useWorkbench.subscribe((state, previous) => {
  if (state.tab === previous.tab) return
  try {
    localStorage.setItem(LAST_PAGE_KEY, state.tab)
  } catch {
    // Navigation still works when storage is unavailable.
  }
})
