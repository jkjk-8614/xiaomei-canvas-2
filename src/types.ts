export type TaskKind = 'text2image' | 'image2image' | 'video'

export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export type CliTransport = 'doubao_cli' | 'flow' | 'dreamina_canvas' | 'codex' | 'antigravity'
export type ProviderTransport = 'http' | CliTransport

export interface CliUpdate {
  current: string
  latest: string
  environment: string
  available: boolean
}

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

export interface ProviderKey {
  id: string
  label: string
  hint: string
  active: boolean
  createdAt: number
}

export interface Provider {
  id: string
  name: string
  baseUrl: string
  transport: ProviderTransport
  models: string[]
  modelKinds: Record<string, DiscoveredModel['kind']>
  hasKey: boolean
  keys: ProviderKey[]
  createdAt: number
  updatedAt: number
}

export interface ProviderInput {
  name: string
  baseUrl: string
  models: string[]
  modelKinds?: Record<string, DiscoveredModel['kind']>
}

export interface DiscoveredModel {
  specs?: {
    displayName?: string
    modes?: { name: string; references?: { max?: number }; vipResolutions?: string[]; flags?: { flag: string; min?: number; max?: number; values?: string[]; defaultValue?: string }[] }[]
  }
  id: string
  kind: 'image' | 'chat' | 'video' | 'other'
}

export type ImageOutputFormat = 'transparent_png' | 'layered_svg'

export type CanvasRegion = { x: number; y: number; width: number; height: number }
export type CanvasMaskStroke = { erase: boolean; size: number; points: { x: number; y: number }[]; region?: CanvasRegion }

export type LocalFontCategory =
  | 'sans'
  | 'serif'
  | 'round'
  | 'handwriting'
  | 'display'
  | 'mono'
  | 'other'

export interface LocalFont {
  family: string
  label: string
  supportsZh?: boolean
  category?: LocalFontCategory
  faceCount?: number
}

export interface LocalTypography {
  family: string
  title: string
  body: string
  area: [number, number, number, number]
  align: 'left' | 'center' | 'right'
}

export interface TaskParams {
  localTypography?: LocalTypography
  doubaoDispatchModel?: string
  dreaminaCanvasResolution?: string
  flowImage?: { resolution: '1K' | '2K'; thinking: 'low' | 'medium' | 'high' }
  video?: { mode: 'frames' | 'ingredients'; ratio: string; duration: number; resolution: string; count: number }
  size?: string
  n?: number
  quality?: 'auto' | 'low' | 'medium' | 'high'
  concurrentBatch?: boolean
  outputFormat?: ImageOutputFormat
  canvasExpansion?: {
    margins: { left: number; right: number; top: number; bottom: number }
    resolution?: number
  }
  canvasSmartEdit?: { regions: CanvasRegion[]; strokes?: CanvasMaskStroke[]; transparentLayer?: boolean; resolution?: '1K' | '2K' | '4K' }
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
  svgPaths?: string[]
  error: string | null
  attempts: number
  createdAt: number
  updatedAt: number
  startedAt?: number | null
  canvasLogHidden?: boolean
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
  description?: string
  parameters?: string
  id: string
  title: string
  body: string
  negativeBody?: string
  category?: string
  favorite?: boolean
  tags: string[]
  createdAt: number
  updatedAt: number
}

export interface PromptTemplateInput {
  description?: string
  parameters?: string
  title: string
  body: string
  negativeBody?: string
  category?: string
  favorite?: boolean
  tags: string[]
}

export interface Asset {
  collectionProjectId?: string | null
  id: string
  path: string
  name: string
  folder: string
  width: number | null
  height: number | null
  size: number
  favorite?: boolean
  importedAt: number
  updatedAt: number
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
  favorite?: boolean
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
  category?: string
  favorite: boolean
  disabled?: boolean
  createdAt: number
  updatedAt: number
}

export interface SkillInput {
  name: string
  description?: string
  systemPrompt: string
  category?: string
}

export interface SkillUpdate {
  name?: string
  description?: string
  systemPrompt?: string
  category?: string
  favorite?: boolean
  disabled?: boolean
}

export interface ChatHistoryTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatRequest {
  providerId: string
  model: string
  systemPrompt?: string
  userPrompt: string
  imagePaths?: string[]
  runId?: string
  history?: ChatHistoryTurn[]
  temperature?: number
  maxTokens?: number
}

export interface ChatResponse {
  reply: string
  model: string
  imageCount: number
  reasoning?: string
  cancelled?: boolean
}

export interface CanvasChatStreamEvent {
  runId: string
  kind: 'delta' | 'reasoning'
  text: string
}

export type ChatMessageStatus = 'streaming' | 'done' | 'failed' | 'cancelled'

export interface ChatUsage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export interface ChatSession {
  id: string
  title: string
  groupName: string
  providerId: string
  model: string
  systemPrompt: string
  createdAt: number
  updatedAt: number
}

export interface ChatMessage {
  id: string
  seq: number
  sessionId: string
  role: 'user' | 'assistant'
  content: string
  status: ChatMessageStatus
  error: string | null
  model: string
  providerId: string
  attachments: string[]
  usage: ChatUsage
  createdAt: number
}

export interface ChatSendInput {
  sessionId: string
  content: string
  imagePaths?: string[]
  providerId?: string
  model?: string
  systemPrompt?: string
}

export interface ChatStreamEvent {
  sessionId: string
  messageId: string
  kind: 'delta' | 'done' | 'stop'
  delta?: string
  error?: string
  message?: ChatMessage
}

export interface AppearancePreferences {
  taskNotifications?: boolean
  notificationKind?: 'all' | 'image' | 'video'
  themeMode: 'dark' | 'soft' | 'paper' | 'light' | 'pink'
  uiFont: 'system' | 'sans' | 'rounded' | 'serif'
  uiScale: number
  interfaceScale: number
  accentColor: 'ink' | 'teal' | 'green' | 'purple' | 'orange' | 'pink'
  canvasGridStyle: 'dots' | 'lines' | 'solid'
}

export interface AppPreferences extends AppearancePreferences {
  outputDir: string
  autoIndexOutputs: boolean
  comfyServerUrl: string
  comfyInstallDir: string
  comfyTimeoutSecs: number
  assetStorageMode?: 'local' | 'cloud'
  reversePromptTemplate?: string
  smartClassifyPrompt?: string
  videoReferenceSource?: 'auto' | 'temp6789' | 'publicUrl'
  videoAssetPublicBaseUrl?: string
  videoAssetDir?: string
  videoOutputDir?: string
  comfyBackends?: string[]
  activeSkillId?: string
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

export interface ComfyInstallProgress {
  state: 'idle' | 'downloading' | 'launching' | 'launched' | 'cancelled' | 'failed'
  downloadedBytes: number
  totalBytes: number | null
  speedBytesPerSec: number
  installerPath: string
  fileName: string
  message: string
}

export interface EcommercePreset {
  id: string
  workflow: string
  name: string
  payloadJson: string
  createdAt: number
  updatedAt: number
}

export interface SaveEcommercePresetInput {
  id?: string
  workflow: string
  name: string
  payloadJson: string
}

export interface VideoAssetGroup {
  id: string
  name: string
  imagePaths: string[]
  createdAt: number
  updatedAt: number
}

export interface VideoAssetGroupInput {
  name: string
  imagePaths: string[]
}

export interface VideoWorkbenchJob {
  id: string
  groupId: string
  groupName: string
  imagePaths: string[]
  providerId: string
  model: string
  prompt: string
  params: Record<string, unknown>
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'
  remoteId: string | null
  resultPath: string | null
  error: string | null
  createdAt: number
  updatedAt: number
  attempts: number
}

export interface CreateVideoJobInput {
  groupId: string
  groupName: string
  imagePaths: string[]
  providerId: string
  model: string
  prompt: string
  params: Record<string, unknown>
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
