export type TaskKind = 'text2image' | 'image2image'

export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export type CliTransport = 'dreamina' | 'codex' | 'antigravity'
export type ProviderTransport = 'http' | CliTransport

export interface CliStatus {
  version: string
  environment: string
  loggedIn: boolean | null
}

export interface WebSearchResult {
  title: string
  url: string
  content: string
}

export interface Provider {
  id: string
  name: string
  baseUrl: string
  transport: ProviderTransport
  models: string[]
  hasKey: boolean
  createdAt: number
  updatedAt: number
}

export interface ProviderInput {
  name: string
  baseUrl: string
  models: string[]
}

export interface TaskParams {
  size?: string
  n?: number
}

export interface Task {
  id: string
  kind: TaskKind
  status: TaskStatus
  providerId: string
  model: string
  prompt: string
  params: TaskParams
  referencePaths: string[]
  resultPaths: string[]
  error: string | null
  attempts: number
  createdAt: number
  updatedAt: number
}

export interface TaskInput {
  kind: TaskKind
  providerId: string
  model: string
  prompt: string
  params?: TaskParams
  referencePaths?: string[]
}

export interface PromptTemplate {
  id: string
  title: string
  body: string
  tags: string[]
  createdAt: number
  updatedAt: number
}

export interface PromptTemplateInput {
  title: string
  body: string
  tags: string[]
}

export interface Asset {
  id: string
  path: string
  name: string
  folder: string
  width: number | null
  height: number | null
  size: number
  importedAt: number
  deletedAt: number | null
}

export interface AssetImportInput {
  path: string
  name?: string
  folder: string
}

export interface AssetUpdateInput {
  name: string
  folder: string
}

export interface CanvasProject {
  id: string
  title: string
  folderId: string
  deletedAt: number | null
  graphJson: string
  createdAt: number
  updatedAt: number
}

export interface CanvasCreateInput {
  title: string
  folderId?: string
  graphJson?: string
}

export interface CanvasFolder {
  id: string
  title: string
  deletedAt: number | null
}

export interface CanvasWorkspace {
  folders: CanvasFolder[]
  canvases: CanvasProject[]
}

export type CanvasAction =
  | { kind: 'trash' | 'restore' | 'purge' }
  | { kind: 'move'; folderId: string }

export type CanvasFolderAction =
  | { kind: 'create'; title: string }
  | { kind: 'rename'; id: string; title: string }
  | { kind: 'trash' | 'restore' | 'purge'; id: string }

export interface CanvasWorkflow {
  id: string
  title: string
  graphJson: string
}

export interface Skill {
  id: string
  name: string
  description: string
  systemPrompt: string
  createdAt: number
  updatedAt: number
}

export interface SkillInput {
  name: string
  description?: string
  systemPrompt: string
}

export interface ChatRequest {
  providerId: string
  model: string
  systemPrompt?: string
  userPrompt: string
  imagePaths?: string[]
}

export interface ChatResponse {
  reply: string
  model: string
  imageCount: number
}

export interface AppPreferences {
  outputDir: string
  autoIndexOutputs: boolean
  comfyServerUrl: string
  comfyInstallDir: string
  comfyTimeoutSecs: number
  themeMode: 'light' | 'dark'
  uiScale: number
  canvasGridStyle: 'dots' | 'lines' | 'solid'
}

export interface ComfyProbe {
  ok: boolean
  detail: string
  system: Record<string, unknown> | null
}

export interface ComfyInstall {
  path: string
  hasLauncher: boolean
  hint: string
}

export interface ComfySetup {
  installDir: string
  running: boolean
  autostartEnabled: boolean
  autostartPath: string
  canAutostart: boolean
  outputLog: string
  errorLog: string
  statusLog: string
}
