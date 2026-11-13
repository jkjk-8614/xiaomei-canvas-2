import { invoke, isTauri } from '@tauri-apps/api/core'
import type {
  AppPreferences,
  CliStatus,
  CliTransport,
  ComfyInstall,
  ComfyProbe,
  ComfySetup,
  WebSearchResult,
  Asset,
  AssetImportInput,
  AssetUpdateInput,
  CanvasCreateInput,
  CanvasAction,
  CanvasFolderAction,
  CanvasProject,
  CanvasWorkflow,
  CanvasWorkspace,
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
  enableCliProvider: (transport: CliTransport) => call<Provider>('enable_cli_provider', { transport }),
  detectCli: (transport: CliTransport) => call<CliStatus>('detect_cli', { transport }),
  openCliLogin: (transport: CliTransport) => call<void>('open_cli_login', { transport }),
  webSearchKeyStatus: () => call<boolean>('web_search_key_status'),
  saveWebSearchKey: (key: string) => call<void>('save_web_search_key', { key }),
  clearWebSearchKey: () => call<void>('clear_web_search_key'),
  searchWeb: (query: string, key?: string) => call<WebSearchResult[]>('search_web', { query, key }),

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
  createCanvas: (input: CanvasCreateInput) =>
    call<CanvasProject>('create_canvas', { input }),
  renameCanvas: (id: string, title: string) =>
    call<CanvasProject>('rename_canvas', { id, title }),
  updateCanvasGraph: (id: string, graphJson: string) =>
    call<CanvasProject>('update_canvas_graph', { id, graphJson }),
  getCanvasWorkspace: () => call<CanvasWorkspace>('get_canvas_workspace'),
  manageCanvas: (id: string, action: CanvasAction) =>
    call<void>('manage_canvas', { id, action }),
  manageCanvasFolder: (action: CanvasFolderAction) =>
    call<string | null>('manage_canvas_folder', { action }),
  listCanvasWorkflows: () => call<CanvasWorkflow[]>('list_canvas_workflows'),
  saveCanvasWorkflow: (title: string, graphJson: string) =>
    call<void>('save_canvas_workflow', { title, graphJson }),
  deleteCanvasWorkflow: (id: string) => call<void>('delete_canvas_workflow', { id }),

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

  probeComfy: (url: string) => call<ComfyProbe>('probe_comfy', { url }),
  detectComfyInstalls: () => call<ComfyInstall[]>('detect_comfy_installs'),
  launchComfy: (dir: string) => call<string>('launch_comfy', { dir }),

  comfySetupInfo: (installDir?: string) =>
    call<ComfySetup>('comfy_setup_info', installDir ? { installDir } : {}),
  setComfyAutostart: (enabled: boolean, installDir: string) =>
    call<ComfySetup>('set_comfy_autostart', { enabled, installDir }),
  startComfy: (installDir: string) => call<string>('start_comfy', { installDir }),
  stopComfy: (port?: number) =>
    call<string>('stop_comfy', port ? { port } : {}),
  readComfyLog: (path: string, maxLines?: number) =>
    call<string>('read_comfy_log', { path, maxLines }),
  openComfyFolder: (path: string) => call<void>('open_comfy_folder', { path }),
}
