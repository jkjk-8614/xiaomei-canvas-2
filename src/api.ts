import { invoke, isTauri } from '@tauri-apps/api/core'
import type {
  AppPreferences,
  Asset,
  AssetImportInput,
  AssetUpdateInput,
  CanvasCreateInput,
  CanvasProject,
  ChatRequest,
  ChatResponse,
  PromptTemplate,
  PromptTemplateInput,
  Provider,
  ProviderInput,
  Skill,
  SkillInput,
  Task,
  TaskInput,
  TaskStatus,
} from './types'

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    throw new Error(`当前不在 Tauri 桌面容器内，无法调用后端命令：${cmd}`)
  }
  return invoke<T>(cmd, args)
}

export const api = {
  listProviders: () => call<Provider[]>('list_providers'),
  createProvider: (input: ProviderInput) => call<Provider>('create_provider', { input }),
  updateProvider: (id: string, input: ProviderInput) =>
    call<Provider>('update_provider', { id, input }),
  deleteProvider: (id: string) => call<void>('delete_provider', { id }),
  setProviderKey: (id: string, key: string) =>
    call<Provider>('set_provider_key', { id, key }),
  clearProviderKey: (id: string) => call<Provider>('clear_provider_key', { id }),
  fetchProviderModels: (id: string) => call<Provider>('fetch_provider_models', { id }),

  listTasks: (status?: TaskStatus) =>
    call<Task[]>('list_tasks', status ? { status } : {}),
  createTask: (input: TaskInput) => call<Task>('create_task', { input }),
  cancelTask: (id: string) => call<Task>('cancel_task', { id }),
  retryTask: (id: string) => call<Task>('retry_task', { id }),
  deleteTask: (id: string) => call<void>('delete_task', { id }),

  readImageDataUrl: (path: string) => call<string>('read_image_data_url', { path }),

  listPromptTemplates: () => call<PromptTemplate[]>('list_prompt_templates'),
  createPromptTemplate: (input: PromptTemplateInput) =>
    call<PromptTemplate>('create_prompt_template', { input }),
  updatePromptTemplate: (id: string, input: PromptTemplateInput) =>
    call<PromptTemplate>('update_prompt_template', { id, input }),
  deletePromptTemplate: (id: string) =>
    call<void>('delete_prompt_template', { id }),

  listAssets: (includeDeleted: boolean) =>
    call<Asset[]>('list_assets', { includeDeleted }),
  importAsset: (input: AssetImportInput) =>
    call<Asset>('import_asset', { input }),
  updateAsset: (id: string, input: AssetUpdateInput) =>
    call<Asset>('update_asset', { id, input }),
  trashAsset: (id: string) => call<Asset>('trash_asset', { id }),
  restoreAsset: (id: string) => call<Asset>('restore_asset', { id }),
  purgeAsset: (id: string) => call<void>('purge_asset', { id }),

  pickImageFiles: (multiple: boolean) =>
    call<string[]>('pick_image_files', { multiple }),
  loadCanvasGraph: () => call<string | null>('load_canvas_graph'),
  saveCanvasGraph: (graphJson: string) =>
    call<void>('save_canvas_graph', { graphJson }),

  listCanvases: () => call<CanvasProject[]>('list_canvases'),
  createCanvas: (input: CanvasCreateInput) =>
    call<CanvasProject>('create_canvas', { input }),
  renameCanvas: (id: string, title: string) =>
    call<CanvasProject>('rename_canvas', { id, title }),
  updateCanvasGraph: (id: string, graphJson: string) =>
    call<CanvasProject>('update_canvas_graph', { id, graphJson }),
  deleteCanvas: (id: string) => call<void>('delete_canvas', { id }),

  listSkills: () => call<Skill[]>('list_skills'),
  createSkill: (input: SkillInput) => call<Skill>('create_skill', { input }),
  deleteSkill: (id: string) => call<void>('delete_skill', { id }),

  runMultimodalChat: (input: ChatRequest) =>
    call<ChatResponse>('run_multimodal_chat', { input }),

  getAppPreferences: () => call<AppPreferences>('get_app_preferences'),
  saveAppPreferences: (prefs: AppPreferences) =>
    call<AppPreferences>('save_app_preferences', { prefs }),
  pickFolder: () => call<string | null>('pick_folder'),
  hideToTray: () => call<void>('hide_to_tray'),
}
