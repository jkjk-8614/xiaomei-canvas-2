import { Channel, convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { imageTaskFailureReason } from './imageTaskFailure.ts'
import { CANVAS_PREVIEW_PROTOCOL, resolveCanvasPreviewPayload, type CanvasPreviewPayload } from './canvasPreviewLoader.ts'
import type { ComfyFormField, ComfyGraph, ComfyImage, ComfyRunStatus, ComfyWorkflow } from './views/comfy/comfyTypes'
import type {
  AppPreferences,
  CliStatus,
  CliUpdate,
  CliTransport,
  DiscoveredModel,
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
  CanvasMaskStroke,
  CanvasProject,
  CanvasRegion,
  CanvasWorkflow,
  CanvasWorkspace,
  ChatRequest,
  ChatResponse,
  ChatMessage,
  ChatSendInput,
  ChatSession,
  ChatUsage,
  LocalFont,
  LocalTypography,
  PromptTemplate,
  PromptTemplateInput,
  Provider,
  ProviderInput,
  Skill,
  SkillInput,
  SkillUpdate,
  Task,
  TaskInput,
  TaskStatus,
} from './types'

export interface CanvasVideoProbe {
  path: string
  durationSeconds: number
  durationFormatted: string
  width: number
  height: number
  aspectRatio: string
  fps?: number | null
  hasAudio: boolean
  fileSizeBytes: number
  mimeType: string
}

export interface CanvasVideoBreakdownRequest {
  providerId: string
  model: string
  videoPath: string
  protocol?: 'auto' | 'compatible' | 'gemini'
  systemPrompt?: string
  userPrompt: string
  runId?: string
  temperature?: number
  maxTokens?: number
}

export interface CommerceBounds { x: number; y: number; width: number; height: number }

export interface CommerceReviewItem {
  id: string
  author: string
  vipTag: string
  date: string
  sku: string
  rating: string
  content: string
  appendContent: string
  merchantReply: string
  images: string[]
}

export interface CommerceQaItem {
  id: string
  question: string
  answerCount: number
  answers: string[]
  date: string
}

export interface CommerceFeedbackCollection {
  kind: 'reviews' | 'qa' | string
  totalHint?: number | null
  stopped: boolean
  lines: string[]
  reviews: CommerceReviewItem[]
  qa: CommerceQaItem[]
}

export interface CommerceCollectProgressEvent {
  tabId: string
  kind: 'reviews' | 'qa' | 'detail_images' | string
  collected: number
  totalHint?: number | null
  round: number
  maxRounds: number
  done: boolean
  stopped: boolean
  message: string
}

export interface CommerceDetailCollectResult {
  images: string[]
  stopped: boolean
}

export interface CommerceDetailLongPreview {
  path: string
  width: number
  height: number
  imageCount: number
  scaled: boolean
}

export interface CommerceSendToCanvasInput {
  canvasId: string
  title: string
  imageUrls: string[]
  localImagePaths?: string[]
  stitchLong?: boolean
  groupAsGallery?: boolean
  promptText?: string
}

export interface CommerceProductSnapshot {
  url: string
  itemId: string
  category: string
  title: string
  price: string
  sales: string
  description: string
  skus: string[]
  skuImages: string[]
  mainImages: string[]
  detailImages: string[]
  reviews: string[]
  reviewItems?: CommerceReviewItem[]
  reviewTotalHint?: number | null
  reviewTotalLabel?: string
  qa: string[]
  qaItems?: CommerceQaItem[]
  qaTotalHint?: number | null
  videos: string[]
  params: string[]
}

export interface CommerceExportInput {
  folderName: string
  kind: 'info' | 'sku_list' | 'images' | 'detail_long' | 'video' | 'feedback'
  prefix?: string
  urls?: string[]
  textContent?: string
  fileExt?: 'txt' | 'md' | 'csv'
  utf8Bom?: boolean
}

export interface CommerceExportResult {
  dirPath: string
  files: string[]
  count: number
}
export type AssetPreview = { dataUrl: string; previewToken?: string; width: number; height: number; fileSizeBytes?: number }

export function convertCanvasPreviewToken(token: string): string {
  return convertFileSrc(token, CANVAS_PREVIEW_PROTOCOL)
}

export function resolveCanvasPreviewUrl(payload: CanvasPreviewPayload) {
  return resolveCanvasPreviewPayload(
    payload,
    isTauri() ? convertCanvasPreviewToken : undefined,
  )
}
export type CanvasDocumentPreview = { text: string; truncated: boolean }

export type { CanvasMaskStroke, CanvasRegion } from './types'
export type CanvasPerspectivePoint = readonly [number, number]
export type CanvasPerspectiveQuad = readonly [CanvasPerspectivePoint, CanvasPerspectivePoint, CanvasPerspectivePoint, CanvasPerspectivePoint]
export type CanvasPerspectiveRepair = { region: CanvasRegion; reference: string; corners: CanvasPerspectiveQuad }
export type CanvasFusionAdjustment = {
  offsetX?: number; offsetY?: number; scale?: number; rotation?: number; stretch?: boolean; changedOnly?: boolean
}
export type CanvasFusionPatch = { path: string; region?: CanvasRegion; adjustment?: CanvasFusionAdjustment; mask?: CanvasMaskStroke[] }
export type CanvasFusionOverlap = 'reject' | 'ordered'
export type CanvasFusionBlend = 'feather' | 'poisson'
export type CanvasExpansion = {
  providerId: string; model: string
  margins: { left: number; right: number; top: number; bottom: number }
  resolution?: 1024 | 2048 | 3840; count: number
  quality: 'auto' | 'low' | 'medium' | 'high'; prompt: string; size: string
}
export type CanvasGridLayout = {
  columns: number; rows?: number; cellWidth?: number; cellHeight?: number; gap?: number; longEdge?: 1024 | 2048 | 4096; automatic?: boolean
  whiteCanvas?: boolean
}
export type CanvasVectorSettings = {
  imageType: 'logo' | 'illustration'
  detail: 'simple' | 'balanced' | 'detailed'
  colorMode: 'color' | 'monochrome'
}
export type CanvasImageRotation = { quarterTurns: number; flipHorizontal: boolean; flipVertical: boolean }
export type CanvasLayerModel = { providerId: string; model: string }
export type CanvasLayerResolution = 'auto' | '1K' | '2K' | '4K'
export type LayerColorAdjustments = {
  brightness: number
  contrast: number
  saturation: number
  hue: number
  temperature: number
}
export type LayerTextData = {
  content: string
  fontSize: number
  color: string
  fontWeight: number
  fontFamily: string
  align: 'left' | 'center' | 'right'
  lineHeight: number
  letterSpacing: number
  boxRect: [number, number, number, number]
  strokeColor?: string
  strokeWidth: number
  sourceImagePath?: string
}
export type LayerPlane = {
  group?: string; groupName?: string; order?: number; restoreAt?: number
  kind?: 'image' | 'text' | 'background'
  adjustments?: LayerColorAdjustments
  textData?: LayerTextData
  uid: string; name: string; versions: string[]; version: number; sources?: LayerPlane[]
  x: number; y: number; scale: number; rotation: number; opacity: number; feather: number
  hidden: boolean; locked: boolean
}
export const layerMedia = (p: LayerPlane) => p.versions[p.version]
export type StudioAction = 'jpg' | 'replace' | 'extract' | 'draft' | 'publish' | 'merge' | 'split' | 'import' | 'edit' | 'upscale' | 'enhance'
  | 'png' | 'single' | 'psd' | 'photoshop' | 'zip' | 'rasterize_text' | 'extract_canvas'
export type CanvasLayerSettings = {
  materialId?: boolean // Legacy standalone jobs
  includeMaterialId?: boolean
  materialNotes?: string
  streamLayers?: boolean
  preserve?: boolean
  analysis: CanvasLayerModel | null; image: CanvasLayerModel; layerCount: number | null
  resolution: CanvasLayerResolution; concurrency: number; maxRetries: number
}
export type CanvasLayerSource = { canvasId: string; sourceNodeId: string; sourcePath: string }
export type CanvasLayerJob = {
  startedAt?: number
  id: string; settings: CanvasLayerSettings; status: 'analyzing' | 'generating' | 'complete' | 'partial' | 'failed' | 'interrupted'
  updatedAt: number; size?: [number, number] | null; compositePath?: string | null; error?: string | null
  retryLayer?: number
  draft?: LayerPlane[] | null; revision?: number
  layers: { uid?: string | null; hidden?: boolean; name: string; path?: string | null; warning?: string | null; attempts: number }[]
}
export type CanvasCompressionInfo = {
  bytes: number
  width: number
  height: number
  format: 'png' | 'jpeg' | 'webp'
}

export type CanvasCompressedImage = Pick<CanvasCompressionInfo, 'bytes' | 'format'> & { path: string }

export type CanvasLongSliceInput = {
  source: string
  width: number
  format: 'png' | 'jpeg'
  slices: { number: number; top: number; bottom: number }[]
}
export type StoryboardExportFormat = 'zip' | 'long_image' | 'pdf'
export interface StoryboardExportItem {
  title: string
  path: string
}
export interface StoryboardExportInput {
  format: StoryboardExportFormat
  title: string
  items: StoryboardExportItem[]
  scriptMarkdown?: string
  gridPreviewPath?: string
}
export type CanvasImageEdit =
  | { operation: 'color'; source: string; reference: string; strength: number; preserve_light: boolean }
  | { operation: 'fusion'; source: string; patch: string; region: CanvasRegion; feather: number }
  | { operation: 'fusion_patches'; source: string; patches: CanvasFusionPatch[]; featherPixels?: number; feather?: number
      overlap?: CanvasFusionOverlap; blendMode?: CanvasFusionBlend }
  | { operation: 'crop'; source: string; region: CanvasRegion }
  | ({ operation: 'rotate'; source: string } & CanvasImageRotation)
  | { operation: 'protect'; source: string; strokes: CanvasMaskStroke[] }
  | { operation: 'protection_mask'; source: string; strokes: CanvasMaskStroke[] }
  | ({ operation: 'grid'; sources: string[] } & CanvasGridLayout)
  | { operation: 'stitch_vertical'; sources: string[] }
export interface CanvasTimelineInput {
  clips: { path: string; seconds?: number; sourceIn?: number }[]
  audio: string[]
  audioSettings?: Record<string, CanvasTimelineAudioSettings>
  subtitle: string
  width: number
  height: number
}
export interface CanvasTimelineAudioSettings {
  seconds: number
  sourceIn: number
  timelineAt: number
  volume: number
}
export interface CanvasVideoInput {
  providerId: string
  mode: 'text' | 'image' | 'reference'
  model: string
  prompt: string
  ratio: string
  duration: number
  reference?: string
  references?: string[]
  lastFrame?: string
  referenceSource?: AppPreferences['videoReferenceSource']
  uploadToMediaStorage?: boolean
}

export type MediaStorageProvider = 'r2' | 'alibabaOss' | 'cloudinary' | 'qiniu' | 'temp6789'

export interface MediaStorageConfig {
  provider: MediaStorageProvider
  endpoint: string
  bucket: string
  publicBaseUrl: string
  apiFolder: string
  assetPrefix: string
}

export interface MediaStorageSettings {
  provider: MediaStorageProvider
  autoUpload: boolean
  profiles: Partial<Record<MediaStorageProvider, { config: MediaStorageConfig; hasCredentials: boolean }>>
}

export interface MediaStorageInput {
  config: MediaStorageConfig
  autoUpload: boolean
  credentials: { accessKey: string; secretKey: string } | null
}

export interface MediaStorageImage {
  key: string
  url: string
  size: number
}

export interface MediaStorageImagePage {
  provider: MediaStorageProvider
  providerName: string
  location: string
  storageId: string
  images: MediaStorageImage[]
  nextCursor: string | null
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    throw new Error(`当前不在 Tauri 桌面容器内，无法调用后端命令：${cmd}`)
  }
  return invoke<T>(cmd, args)
}

export type WebSite = 'flow' | 'doubao'
export type DoubaoKind = 'image' | 'video'
export interface DoubaoOptions {
  models: { name: string; locked: boolean; cost: string | null }[]
  ratios: string[]
  quota: string | null
  current: string | null
}
export interface WebPlatform {
  flowChallenge?: boolean
  id: WebSite
  name: string
  home: string
  open: boolean
  queueKinds: Task['kind'][]
}

export interface DreaminaQuote {
  id: string
  taskId: string
  credits: number
  resolution: string | null
  team: string | null
}

function localizedTask(task: Task): Task {
  if (task.kind === 'video' || !task.error) return task
  return { ...task, error: imageTaskFailureReason(task.error) }
}

export const api = {
  doubaoOptions: (kind: DoubaoKind) => call<DoubaoOptions | null>('doubao_controls', { kind, selection: null }),
  prepareDoubao: (kind: DoubaoKind, selection: {model: string; ratio: string; seconds: number}) =>
    call<boolean>('doubao_controls', { kind, selection }),
  receiveWebDownloads: (site: WebSite) => call<[number, number]>('receive_web_downloads', { site }),
  openWebExtension: () => call<void>('open_web_extension'),
  webPlatforms: () => call<WebPlatform[]>('web_platforms'),
  clearWebSession: (site: WebSite) => call<void>('clear_web_session', { site }),
  openWebPlatform: (site: WebSite) => call<void>('open_web_platform', { site }),
  resumeFlowLogin: () => call<void>('resume_flow_login'),
  webMedia: (site: WebSite) => call<Asset[]>('web_media', { site }),
  importWebMedia: (site: WebSite) => call<Asset | null>('import_web_media', { site }),
  sendWebMedia: (site: WebSite, assetId: string, canvasId: string) =>
    call<void>('send_web_media', { site, assetId, canvasId }),
  getMediaStorage: () => call<MediaStorageSettings>('get_media_storage'),
  listMediaStorageImages: (cursor?: string) => call<MediaStorageImagePage>('list_media_storage_images', { cursor }),
  uploadMediaStorageImage: (storageId: string, path: string) =>
    call<MediaStorageImage>('upload_media_storage_image', { storageId, path }),
  deleteMediaStorageImages: (storageId: string, keys: string[]) =>
    call<{ deletedKeys: string[]; error: string | null }>('delete_media_storage_images', { storageId, keys }),
  downloadMediaStorageImage: (url: string) => call<string>('download_media_storage_image', { url }),
  saveMediaStorage: (input: MediaStorageInput) => call<MediaStorageSettings>('save_media_storage', { input }),
  testMediaStorage: (input: MediaStorageInput) => call<string>('test_media_storage', { input }),
  checkAppUpdate: (onProgress: (sample: [percent: number, bytes: number] | null) => void) =>
    call<{ currentVersion: string; updateAvailable: boolean }>('check_app_update', {
      progress: new Channel<[number, number] | null>(onProgress),
    }),
  listProviders: () => call<Provider[]>('list_providers'),
  createProvider: (input: ProviderInput) => call<Provider>('create_provider', { input }),
  updateProvider: (id: string, input: ProviderInput) =>
    call<Provider>('update_provider', { id, input }),
  deleteProvider: (id: string) => call<void>('delete_provider', { id }),
  setProviderKey: (id: string, key: string) =>
    call<Provider>('set_provider_key', { id, key }),
  addProviderKey: (id: string, key: string, label: string) =>
    call<Provider>('add_provider_key', { id, key, label }),
  activateProviderKey: (id: string, keyId: string) =>
    call<Provider>('activate_provider_key', { id, keyId }),
  deleteProviderKey: (id: string, keyId: string) =>
    call<Provider>('delete_provider_key', { id, keyId }),
  clearProviderKey: (id: string) => call<Provider>('clear_provider_key', { id }),
  discoverProviderModels: (id: string) =>
    call<DiscoveredModel[]>('discover_provider_models', { id }),
  enableCliProvider: (transport: CliTransport) => call<Provider>('enable_cli_provider', { transport }),
  installLocalCli: (transport: Exclude<CliTransport, 'flow'>) => call<void>('install_local_cli', { transport }),
  checkCliUpdate: (transport: Exclude<CliTransport, 'flow'>) => call<CliUpdate>('check_cli_update', { transport }),
  installCliUpdate: (transport: Exclude<CliTransport, 'flow'>, expected: CliUpdate) =>
    call<void>('install_cli_update', { transport, expected }),
  doubaoDispatchModels: () => call<{ id: string; name: string }[]>('doubao_dispatch_models'),
  detectCli: (transport: CliTransport) => call<CliStatus>('detect_cli', { transport }),
  openCliLogin: (transport: CliTransport) => call<void>('open_cli_login', { transport }),
  webSearchKeyStatus: () => call<boolean>('web_search_key_status'),
  saveWebSearchKey: (key: string) => call<void>('save_web_search_key', { key }),
  clearWebSearchKey: () => call<void>('clear_web_search_key'),
  searchWeb: (query: string, key?: string) => call<WebSearchResult[]>('search_web', { query, key }),

  taskActivity: () => call<Pick<Task, 'id' | 'status' | 'attempts' | 'updatedAt'>[]>('task_activity'),
  listTasks: (status?: TaskStatus) =>
    call<Task[]>('list_tasks', status ? { status } : {}).then(tasks => tasks.map(localizedTask)),
  createTask: (input: TaskInput) => call<Task>('create_task', { input }).then(localizedTask),
  listCanvasFonts: () => call<LocalFont[]>('list_canvas_fonts'),
  checkCanvasFonts: (items: LocalTypography[]) => call<void>('check_canvas_fonts', { items }),
  dreaminaPendingQuote: () => call<DreaminaQuote | null>('dreamina_pending_quote'),
  answerDreaminaQuote: (id: string, approved: boolean) =>
    call<void>('answer_dreamina_quote', { id, approved }),
  cancelTask: (id: string) => call<Task>('cancel_task', { id }).then(localizedTask),
  supplementTask: (id: string, missing: number) => call<Task>('supplement_task', { id, missing }).then(localizedTask),
  retryTask: (id: string) => call<Task>('retry_task', { id }).then(localizedTask),
  deleteTask: (id: string) => call<void>('delete_task', { id }),
  removeCanvasLog: (id: string, cleanMedia: boolean) =>
    call<void>('remove_canvas_log', { id, cleanMedia }),

  readImageDataUrl: (path: string) => call<string>('read_image_data_url', { path }),
  async canvasOriginalUrl(path: string): Promise<string> {
    if (!isTauri()) return api.readImageDataUrl(path)
    return convertCanvasPreviewToken(await call<string>('register_canvas_original', { path }))
  },
  readCanvasImagePreview: (path: string, maxEdge?: number) =>
    call<AssetPreview>('read_canvas_image_preview', maxEdge ? { path, maxEdge } : { path }),
  readInlineCanvasPreview: (path: string) =>
    call<AssetPreview>('read_canvas_image_preview', { path, inline: true }),
  readCanvasVideoPoster: (path: string) => call<AssetPreview>('read_canvas_video_poster', { path }),
  canvasClipboardFiles: () => isTauri() ? call<string[]>('canvas_clipboard_files') : Promise.resolve([] as string[]),
  saveCanvasClipboardImage: (data: string) => call<string>('save_canvas_clipboard_image', { data }),
  protectCanvasImages: (items: { path: string; taskId?: string }[]) =>
    call<{ path?: string; error?: string; missing: boolean }[]>('protect_canvas_images', { items }),
  pickCanvasFiles: (multiple: boolean) => call<string[]>('pick_canvas_files', { multiple }),
  copyCanvasImage: (path: string) => call<void>('copy_canvas_image', { path }),
  saveCanvasFiles: (paths: string[], screens?: { number: number, title: string }[]) =>
    call<number>('save_canvas_files', { paths, screens }),
  openCanvasFile: (path: string) => call<void>('open_canvas_file', { path }),
  dragHistoryImage: (path: string) => call<void>('drag_history_image', { path }),
  readCanvasMedia: (path: string) => call<ArrayBuffer>('read_canvas_media', { path }),
  registerMainMediaDownload: (blobUrl: string, path: string) =>
    isTauri() ? call<void>('register_main_media_download', { blobUrl, path }) : Promise.resolve(),
  unregisterMainMediaDownload: (blobUrl: string) =>
    isTauri() ? call<void>('unregister_main_media_download', { blobUrl }) : Promise.resolve(),
  readCanvasTableFile: (path: string) => call<string>('read_canvas_table_file', { path }),
  inspectCanvasDocument: (path: string) => call<CanvasDocumentPreview>('inspect_canvas_document', { path }),
  editCanvasImage: (input: CanvasImageEdit, jobId?: string) => call<string>('edit_canvas_image', jobId ? { input, jobId } : { input }),
  inspectCanvasCompression: (source: string) => call<CanvasCompressionInfo>('inspect_canvas_compression', { source }),
  compressCanvasImage: (source: string, maxBytes: number) => call<CanvasCompressedImage>('compress_canvas_image', { source, maxBytes }),
  eraseCanvasRegion: (input: { source: string; strokes: CanvasMaskStroke[]; providerId: string; model: string; prompt?: string }) =>
    call<string>('erase_canvas_region', { input }),
  prepareCanvasPerspective: (source: string, input: CanvasPerspectiveRepair) =>
    call<{ crop: string; reference: string }>('prepare_canvas_perspective', { source, ...input }),
  splitCanvasGrid: (source: string, horizontal: number[], vertical: number[], gap: number) =>
    call<string[]>('split_canvas_grid', { source, horizontal, vertical, gap }),
  downloadCanvasLongSlices: (input: CanvasLongSliceInput, archive: boolean) =>
    call<ArrayBuffer>('download_canvas_long_slices', { input, archive }),
  splitCanvasLongImage: (input: CanvasLongSliceInput) => call<string[]>('split_canvas_long_image', { input }),
  composeStoryboardGrid: (slots: (string | null)[], options?: { columns?: number; rows?: number; gap?: number; longEdge?: number }) =>
    call<string>('compose_storyboard_grid', { slots, ...options }),
  exportStoryboard: (input: StoryboardExportInput) => call<string | null>('export_storyboard', { input }),
  prepareCanvasFusion: () => call<string>('prepare_canvas_fusion'),
  cancelCanvasFusion: (jobId: string) => call<boolean>('cancel_canvas_fusion', { jobId }),
  prepareCanvasBackground: () => call<void>('prepare_canvas_background'),
  removeCanvasBackground: (source: string) => call<string>('remove_canvas_background', { source }),
  readCanvasPortraitModel: (kind: 'face' | 'pose') => call<ArrayBuffer>('read_canvas_portrait_model', { kind }),
  saveCanvasPortraitImage: (data: string, sourceName?: string) =>
    call<string>('save_canvas_portrait_image', sourceName ? { data, sourceName } : { data }),
  vectorizeCanvasImage: (source: string, settings: CanvasVectorSettings) => call<string>('vectorize_canvas_image', { source, settings }),
  layerStudio: (source: CanvasLayerSource, jobId: string, request: {
    action: StudioAction; scale?: number; library?: boolean; revision: number; planes: LayerPlane[]; input?: string; model?: CanvasLayerModel
  }) => call<string[]>('canvas_layer_studio', { source, jobId, request }),
  getCanvasLayerJobs: (source: CanvasLayerSource) => call<CanvasLayerJob[]>('get_canvas_layer_jobs', { source }),
  startCanvasLayerJob: (source: CanvasLayerSource, requestId: string, settings: CanvasLayerSettings) =>
    call<CanvasLayerJob>('start_canvas_layer_job', { source, requestId, settings }),
  cancelLayerJob: (source: CanvasLayerSource, jobId:string) => call<CanvasLayerJob>('cancel_canvas_layer_job',{source,jobId}),
  retryCanvasLayer: (source: CanvasLayerSource, jobId: string, index: number) =>
    call<CanvasLayerJob>('retry_canvas_layer', { source, jobId, index }),
  exportCanvasLayerPsd: (source: CanvasLayerSource, jobId: string, selected: number[]) =>
    call<boolean>('export_canvas_layer_psd', { source, jobId, selected }),
  openCanvasLayerPhotoshop: (source: CanvasLayerSource, jobId: string, selected: number[]) =>
    call<void>('open_canvas_layer_photoshop', { source, jobId, selected }),
  canvasVideoSheet: (path:string) => call<{path:string;seconds:number;times:number[];columns:number}>('canvas_video_sheet',{path}),
  canvasDialoguePauses: (path: string) => call<number[]>('canvas_dialogue_pauses', { path }),
  canvasMediaModels: (providerId: string, operation: string) =>
    call<import('./providerCapabilities').MediaModel[]>('canvas_media_models', { providerId, operation }),
  canvasProcessVideo: (input: {
    operation: 'speech' | 'transcribe' | 'dubbing' | 'depthApi' | 'depthLocal'
    video: string; runId: string; providerId?: string; model?: string; voice?: string
    wav?: boolean; text?: string; prompt?: string; reference?: string; originalVolume?: number
    speed?: number; fps?: number; invert?: boolean
  }) => call<string>('canvas_process_video', { input }),
  canvasEditVideo: (path: string, input: import('./views/canvas/media/videoEdit').VideoEdit) =>
    call<string>('canvas_edit_video', { path, input }),
  canvasVideoCuts: (path: string) => call<number[]>('canvas_video_cuts', { path }),
  canvasVideoSegment: (path: string, times: number[], mode: 'sheet' | 'clip' | 'frame' | 'still' | 'preview') =>
    call<string>('canvas_video_segment', { path, times, mode }),
  installVideoTools: (onProgress: (percent: number) => void) =>
    call<void>('install_video_tools', { progress: new Channel<number>(onProgress) }),
  canvasVideoProbe: (path: string) => call<CanvasVideoProbe>('canvas_video_probe', { path }),
  canvasImageSize: (path: string) => call<[number, number]>('canvas_image_size', { path }),
  canvasImageDepth: (path: string) => call<string>('canvas_image_depth', { path }),
  exportCanvasTimeline: (input: CanvasTimelineInput) => call<string>('export_canvas_timeline', { input }),
  getTask: (id: string) => call<Task>('get_task', { id }).then(localizedTask),
  startCanvasVideo: (input: CanvasVideoInput, requestId?: string) => call<string>('start_canvas_video', { input, requestId }),
  cancelCanvasVideoSubmission: (requestId: string) => call<void>('cancel_canvas_video_submission', { requestId }),
  canvasVideoStatus: (providerId: string, taskId: string) =>
    call<{ status: string; path: string | null; error: string | null }>('canvas_video_status', { providerId, taskId }),

  listPromptTemplates: () => call<PromptTemplate[]>('list_prompt_templates'),
  createPromptTemplate: (input: PromptTemplateInput) =>
    call<PromptTemplate>('create_prompt_template', { input }),
  updatePromptTemplate: (id: string, input: PromptTemplateInput) =>
    call<PromptTemplate>('update_prompt_template', { id, input }),
  deletePromptTemplate: (id: string) =>
    call<void>('delete_prompt_template', { id }),

  listAssets: (includeDeleted: boolean) =>
    call<Asset[]>('list_assets', { includeDeleted }),
  listAssetFolders: () => call<string[]>('list_asset_folders'),
  saveAssetFolder: (name: string, previous?: string) =>
    call<void>('save_asset_folder', { name, previous }),
  trashAssetFolder: (name: string, ids: string[]) =>
    call<void>('trash_asset_folder', { name, ids }),
  saveCanvasAsset: (path: string, folder: string, projectId?: string) =>
    call<Asset>('save_canvas_asset', { path, folder, projectId }),
  moveCollectionAsset: (id: string, projectId: string) =>
    call<Asset>('move_collection_asset', { id, projectId }),
  scanAssetDirectory: () => call<{ added: number; skipped: number }>('scan_asset_directory'),
  readAssetPreview: (id: string, thumbnail: boolean) =>
    call<AssetPreview>('read_asset_preview', { id, thumbnail }),
  importAsset: (input: AssetImportInput) =>
    call<Asset>('import_asset', { input }),
  updateAsset: (id: string, input: AssetUpdateInput) =>
    call<Asset>('update_asset', { id, input }),
  trashAsset: (id: string) => call<Asset>('trash_asset', { id }),
  listUnreferencedAssets: (ids: string[]) => call<string[]>('list_unreferenced_assets', { ids }),
  trashUnreferencedAssets: (ids: string[]) => call<number>('trash_unreferenced_assets', { ids }),
  restoreAsset: (id: string) => call<Asset>('restore_asset', { id }),
  purgeAsset: (id: string) => call<void>('purge_asset', { id }),

  pickAssetFiles: () => call<string[]>('pick_image_files', { multiple: true, media: true }),
  pickImageFiles: (multiple: boolean) =>
    call<string[]>('pick_image_files', { multiple }),
  createCanvas: (input: CanvasCreateInput) =>
    call<CanvasProject>('create_canvas', { input }),
  renameCanvas: (id: string, title: string) =>
    call<CanvasProject>('rename_canvas', { id, title }),
  updateCanvasGraph: (id: string, graphJson: string) =>
    call<CanvasProject>('update_canvas_graph', { id, graphJson }),
  getCanvasWorkspace: () => call<CanvasWorkspace>('get_canvas_workspace'),
  trashCanvases: (ids: string[]) => call<void>('trash_canvases', { ids }),
  manageCanvas: (id: string, action: CanvasAction) =>
    call<void>('manage_canvas', { id, action }),
  manageCanvasFolder: (action: CanvasFolderAction) =>
    call<string | null>('manage_canvas_folder', { action }),
  listCanvasWorkflows: () => call<CanvasWorkflow[]>('list_canvas_workflows'),
  resolveWorkflowMedia: async (refs: string[]): Promise<Record<string, string>> =>
    isTauri() ? call('resolve_workflow_media', { refs }) : {},
  readCanvasWorkflowZip: (bytes: ArrayBuffer) =>
    invoke<{ json: string; images: Record<string, string> }>('read_canvas_workflow_zip', bytes),
  saveCanvasWorkflow: (title: string, graphJson: string) =>
    call<void>('save_canvas_workflow', { title, graphJson }),
  deleteCanvasWorkflow: (id: string) => call<void>('delete_canvas_workflow', { id }),

  listSkills: () => call<Skill[]>('list_skills'),
  createSkill: (input: SkillInput) => call<Skill>('create_skill', { input }),
  updateSkill: (id: string, input: SkillUpdate) => call<Skill>('update_skill', { id, input }),
  deleteSkill: (id: string) => call<void>('delete_skill', { id }),

  runMultimodalChat: (input: ChatRequest, options?: { batchPlanning?: boolean; previewLargeImages?: boolean; reversePrompt?: boolean }) =>
    call<ChatResponse>('run_multimodal_chat', { input, ...options }),
  runCanvasChatStream: (input: ChatRequest) =>
    call<ChatResponse>('run_canvas_chat_stream', { input }),
  runCanvasVideoBreakdownStream: (input: CanvasVideoBreakdownRequest) =>
    call<ChatResponse>('run_canvas_video_breakdown_stream', { input }),
  cancelCanvasChat: (runId: string) =>
    call<boolean>('cancel_canvas_chat', { runId }),

  listChatSessions: () => call<ChatSession[]>('list_chat_sessions'),
  createChatSession: (providerId?: string, model?: string) =>
    call<ChatSession>('create_chat_session', { providerId, model }),
  renameChatSession: (id: string, title: string) =>
    call<ChatSession>('rename_chat_session', { id, title }),
  deleteChatSession: (id: string) => call<void>('delete_chat_session', { id }),
  updateChatSession: (
    id: string,
    patch: { providerId?: string; model?: string; systemPrompt?: string },
  ) => call<ChatSession>('update_chat_session', { id, ...patch }),
  listChatMessages: (sessionId: string) =>
    call<ChatMessage[]>('list_chat_messages', { sessionId }),
  chatSessionUsage: (sessionId: string) =>
    call<ChatUsage>('chat_session_usage', { sessionId }),
  sendChatMessage: (input: ChatSendInput) =>
    call<ChatMessage>('send_chat_message', { input }),
  retryChatMessage: (messageId: string) =>
    call<ChatMessage>('retry_chat_message', { messageId }),
  cancelChatMessage: (messageId: string) =>
    call<boolean>('cancel_chat_message', { messageId }),

  getAppPreferences: () => call<AppPreferences>('get_app_preferences'),
  saveAppPreferences: (prefs: Partial<AppPreferences>) =>
    call<AppPreferences>('save_app_preferences', { prefs }),
  pickFolder: () => call<string | null>('pick_folder'),
  openFolder: (path: string) => call<void>('open_folder', { path }),
  hideToTray: () => call<void>('hide_to_tray'),

  probeComfy: (url: string) => call<ComfyProbe>('probe_comfy', { url }),
  listComfyModels: (url: string) =>
    call<{ groups: Record<string, string[]>; skipped: string[] }>('list_comfy_models', { url }),
  displayComfyEditor: (url: string, bounds: number[] | null) =>
    call<void>('display_comfy_editor', { url, bounds }),
  listComfyWorkflows: () => call<ComfyWorkflow[]>('list_comfy_workflows'),
  importComfyWorkflow: (title: string, source: string) => call<ComfyWorkflow>('import_comfy_workflow', { title, source }),
  updateComfyWorkflowForm: (id: string, title: string, fields: ComfyFormField[]) =>
    call<ComfyWorkflow>('update_comfy_workflow_form', { id, title, fields }),
  deleteComfyWorkflow: (id: string) => call<void>('delete_comfy_workflow', { id }),
  renameComfyWorkflow: (id: string, title: string) => call<void>('rename_comfy_workflow', { id, title }),
  queueComfyWorkflow: (url: string, graph: ComfyGraph, images: { nodeId: string; path: string }[]) =>
    call<string>('queue_comfy_workflow', { url, graph, images }),
  comfyWorkflowStatus: (url: string, id: string) => call<ComfyRunStatus>('comfy_workflow_status', { url, id }),
  saveComfyOutput: (url: string, image: ComfyImage) => call<string>('save_comfy_output', { url, image }),
  openCommercePage: (tabId: string, url: string, bounds: CommerceBounds, navigateIfExists = false) =>
    call<void>('commerce_browser_open', { tabId, url, bounds, navigateIfExists }),
  setCommercePageBounds: (tabId: string | null, bounds: CommerceBounds | null) =>
    call<void>('commerce_browser_bounds', { tabId, bounds }),
  closeCommercePage: (tabId: string) => call<void>('commerce_browser_close', { tabId }),
  navigateCommercePage: (tabId: string, direction: 'back' | 'forward' | 'reload') =>
    call<void>('commerce_browser_navigate', { tabId, direction }),
  zoomCommercePage: (tabId: string, zoomPercent: number) =>
    call<void>('commerce_browser_zoom', { tabId, zoomPercent }),
  commerceProfileAction: (action: 'password_status' | 'password_enable' | 'password_disable' | 'clear_passwords' | 'clear_data', data?: { history: boolean; siteData: boolean; cache: boolean }) =>
    call<boolean>('commerce_browser_profile', { action, data }),
  snapshotCommercePage: (tabId: string, loadJdDetails = false) =>
    call<CommerceProductSnapshot>('commerce_browser_snapshot', { tabId, loadJdDetails }),
  collectCommerceFeedback: (tabId: string, kind: 'reviews' | 'qa') =>
    call<CommerceFeedbackCollection>('commerce_collect_feedback', { tabId, kind }),
  cancelCommerceCollect: (tabId: string) =>
    call<boolean>('commerce_cancel_collect', { tabId }),
  collectCommerceDetailImages: (tabId: string) =>
    call<CommerceDetailCollectResult>('commerce_collect_detail_images', { tabId }),
  buildCommerceDetailLong: (urls: string[]) =>
    call<CommerceDetailLongPreview>('commerce_build_detail_long', { urls }),
  sendCommerceAssetsToCanvas: (input: CommerceSendToCanvasInput) =>
    call<CanvasProject>('commerce_send_assets_to_canvas', { input }),
  exportCommerceMaterials: (input: CommerceExportInput) =>
    call<CommerceExportResult>('commerce_export_materials', { input }),
  prepareCommerceReferenceImages: (urls: string[], stitchLong = false) =>
    call<string[]>('commerce_prepare_reference_images', { urls, stitchLong }),
  fetchCommercePageMeta: (url: string) =>
    call<{ url: string; title: string; description: string; images: string[] }>('commerce_fetch_page_meta', { url }),
  sendCommerceToCanvas: (canvasId: string, report: string, imagePaths: string[]) =>
    call<CanvasProject>('send_commerce_to_canvas', { canvasId, report, imagePaths }),
  listEcommercePresets: (workflow?: string) =>
    call<import('./types').EcommercePreset[]>('list_ecommerce_presets', workflow ? { workflow } : {}),
  saveEcommercePreset: (input: import('./types').SaveEcommercePresetInput) =>
    call<import('./types').EcommercePreset>('save_ecommerce_preset', { input }),
  deleteEcommercePreset: (id: string) => call<void>('delete_ecommerce_preset', { id }),
  listVideoJobs: () => call<import('./types').VideoWorkbenchJob[]>('list_video_jobs'),
  submitVideoWorkbenchJob: (input: import('./types').CreateVideoJobInput, background = false,
    onQueued?: (job: import('./types').VideoWorkbenchJob) => void) =>
    call<import('./types').VideoWorkbenchJob>('submit_video_workbench_job', {
      input, background, queued: onQueued ? new Channel(onQueued) : null,
    }),
  retryVideoWorkbenchJob: (id: string, onQueued?: (job: import('./types').VideoWorkbenchJob) => void) =>
    call<import('./types').VideoWorkbenchJob>('retry_video_workbench_job', {
      id, queued: onQueued ? new Channel(onQueued) : null,
    }),
  videoDownloadProgress: () =>
    call<Record<string, { received: number; total: number | null }>>('video_download_progress'),
  pollVideoWorkbenchJob: (id: string) =>
    call<import('./types').VideoWorkbenchJob>('poll_video_workbench_job', { id }),
  cancelVideoWorkbenchJob: (id: string) =>
    call<import('./types').VideoWorkbenchJob>('cancel_video_workbench_job', { id }),
  deleteVideoWorkbenchJob: (id: string) => call<void>('delete_video_workbench_job', { id }),
  saveRetouchToCanvas: (canvasId: string, name: string, png: string) =>
    call<CanvasProject>('save_retouch_to_canvas', { canvasId, name, png }),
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
  startComfyDesktopInstall: () => call<import('./types').ComfyInstallProgress>('start_comfy_desktop_install'),
  comfyDesktopInstallStatus: () => call<import('./types').ComfyInstallProgress>('comfy_desktop_install_status'),
  cancelComfyDesktopInstall: () => call<import('./types').ComfyInstallProgress>('cancel_comfy_desktop_install'),
  openExternalUrl: async (url: string, reportFailure = false) => {
    try {
      await call<void>('open_external_url', { url })
    } catch (err) {
      if (reportFailure && isTauri()) throw err
      window.open(url, '_blank', 'noopener,noreferrer')
    }
  },
}
