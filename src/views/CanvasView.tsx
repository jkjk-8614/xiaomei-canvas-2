import { videoBrief, videoSheet } from './canvasVideoAnalysis'
import { WorkflowRunners } from './useWorkflowRunner'
import { executeWorkflow, waitForWorkflow, type WorkflowJob, type Runner, type RunWorkflow } from './canvasWorkflowRun'
import { useNavSettings, useSettings, toggleNavPref } from '../globalSettings'
import { createPromptRuns } from './canvasPromptRuns'
import { createContext, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { listen } from '@tauri-apps/api/event'
import {
  Background,
  BackgroundVariant,
  BaseEdge,
  EdgeLabelRenderer,
  Handle,
  Position,
  ReactFlow,
  addEdge,
  getBezierPath,
  getStraightPath,
  getViewportForBounds,
  useEdgesState,
  useNodesState,
  useStore,
  useStoreApi,
  useReactFlow,
  useUpdateNodeInternals,
  ReactFlowProvider,
  type Connection,
  type ConnectionLineComponentProps,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeChange,
  type NodeProps,
  type OnConnectEnd,
  type OnConnectStart,
  type Rect,
  type Viewport,
  type XYPosition,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { api } from '../api'
import {
  CANVAS_PREVIEW_THUMB_EDGE,
  canDisplayCanvasOriginal,
  estimateInitialCanvasZoom,
  isFlowRectInViewport,
  pickCanvasPreviewEdge,
  previewSatisfiesEdge,
  type CanvasPreviewPriority,
} from '../canvasPreviewLoader'
import { IconChat, IconCheck, IconCube, IconDoc, IconKeyboard, IconImage, IconImageTool, IconLayers, IconLibrary, IconLink, IconLog, IconPalette, IconRefresh, IconTrash, IconUpload, IconX } from '../components/NavIcons'
import { canvasChatOptions, canvasImageEditProviders, canvasImageOptions, supportsNanoBanana3Output } from '../providerCapabilities'
import { useWorkbench, type CanvasPreviewPromoteTarget } from '../store'
import type { CanvasChatStreamEvent, CanvasProject, Provider, Skill, Task, TaskInput, TaskParams, TaskStatus } from '../types'
import { CanvasWorkspace } from './CanvasWorkspace'
import { recordCanvasUse } from './canvasRecents'
import {
  CanvasInitialViewportContext,
  MAX_CANVAS_ZOOM,
  MIN_CANVAS_ZOOM,
  readCanvasViewport,
  rememberCanvasViewport,
  shouldCullCanvasNodes,
  type CanvasInitialViewportHint,
} from './canvasViewport'
import { CanvasWorkflowPanel } from './CanvasWorkflowPanel'
import { CanvasLogs, CanvasShortcuts, type CanvasShortcutId } from './CanvasToolbarPanels'
import { CanvasAgentDrawer, CanvasNetworkPopover, CanvasPromptQuickPanel, type ProviderProbeResult } from './CanvasExtraPanels'
import { CanvasAlignmentGuides, CanvasNavDock } from './CanvasNavDock'
import {
  collectCanvasEdgePolylines,
  collectDownstreamNodeIds,
  computeAlignmentGuides,
  findNonOverlappingPosition,
  segmentHitsPolyline,
  type AlignmentGuideLine,
  type EdgePolyline,
} from './canvasNavHelpers'
import { CanvasAssetLibrary, type CanvasLibraryActions } from './CanvasAssetLibrary'
import { trackOpenCanvas } from './assetWorkspaceIndex'
import { CanvasImageInfo } from './CanvasImageInfo'
import { CanvasZoomImage } from './CanvasZoomImage'
import { CanvasSketchBoard } from './CanvasSketchBoard'
import { CanvasDocumentCard } from './CanvasDocumentCard'
import { CanvasUploadGallery } from './CanvasUploadGallery'
import { CanvasMagneticAddButton } from './CanvasMagneticAddButton'
import { CanvasClonePendingResult, CloneRunBadge } from './CanvasCloneRun'
import { CanvasComfyNode, type CanvasComfyActions, type CanvasComfyData } from './CanvasComfyNode'
import { CanvasComfyResult } from './CanvasComfyResult'
import { CanvasComparisonPreview, CanvasImageComparison } from './CanvasComparison'
import { CanvasChatSkillLibrary } from './CanvasChatSkills'
import { CanvasChatPromptLibrary } from './CanvasChatPromptLibrary'
import {
  ChatHistoryDisclosure,
  ChatOutputToolbar,
  ChatParamsPopover,
  ChatReasoningDisclosure,
  CanvasReferenceStrip,
} from './CanvasChatPanels'
import {
  buildChatHistoryPayload,
  CHAT_IMAGE_ONLY,
  chatReplyText,
  DEFAULT_CHAT_CONTEXT_TURNS,
  formatChatElapsed,
  normalizeChatOptions,
  splitStreamingThinkContent,
  type ChatConversationTurn,
} from './canvasChatUtils'
import { resolveOrderedReferenceImages } from './canvasReferenceImages'
import { CanvasGroupGrid } from './CanvasGroupGrid'
import { CanvasNodeImageEditor, type CanvasImageEditorHandle, type CanvasImageEditorMode } from './CanvasImageCrop'
import { CanvasImageCompression } from './CanvasImageCompression'
import { CanvasImageVector } from './CanvasImageVector'
import { CanvasImageLayers, CanvasLayerOutput, type CanvasLayerOutputData } from './CanvasImageLayers'
import { CanvasLongSlices } from './CanvasLongSlices'
import { CanvasImageOcr, type OcrEdit } from './CanvasImageOcr'
import { CanvasSmartEdit, type SmartEdit } from './CanvasSmartEdit'
import { COMFY_RESULT_SIZE, type ComfyOutcome } from './comfyTypes'
import { AdvancedNodeCard, type BatchPaintDraft, type RenderResultPrompt, type RetouchResultState, type RetouchSubmission } from './CanvasAdvancedNodes'
import { CanvasNodeResize, type CanvasNodeResizeData } from './CanvasNodeResize'
import { CanvasPromptActions } from './CanvasPromptActions'
import { CanvasPromptEditor } from './CanvasPromptEditor'
import { CanvasPaintCount, CanvasPaintModel, CanvasPaintParameters, DoubaoParameters } from './CanvasPaintControls'
import { ProviderSelectOptions } from '../components/ProviderSelectOptions'
import { PaintProgressPanel } from './CanvasPaintProgress'
import { isPaintBusy, usePaintProgress } from './paintProgressState'
import { imageTaskFailureReason } from '../imageTaskFailure'
import { is8KPaintSize, parsePaintSize, newCanvasPaintDefaults, paintCapabilities, pickDefaultImageModel, resolvePaintParams, smartEditDimensions, type PaintInputSize, type PaintRatioKey, type PaintResolution } from './canvasPaintParams'
import {
  batchGalleryUpdate,
  batchPaintPaths,
  batchPaintPending,
  isBatchLoopRotatePromptsActive,
  planBatchLoop,
  resolveBatchLoopImages,
  type BatchLoopSettings,
  type BatchLoopSourceSummary,
  type BatchLoopTask,
  type RunBatchLoop,
} from './batchLoopPlan'
import { CanvasTemplatePicker, ModelFields, NodeDialog, NodeError, NodeImage, NodeMedia, NodePorts, RegionPicker,
  type CanvasSelectionMedia, type ConnectedInputs, type ModelConfig, type PickCanvasImages } from './CanvasNodeTools'
import type { CanvasExpansion, CanvasGridLayout, CanvasImageEdit, CanvasImageRotation, CanvasLayerJob, CanvasLayerSource, CanvasMaskStroke, CanvasPerspectiveRepair, CanvasRegion } from '../api'
import { areCanvasNodePropsEqual, cameraPrompt, cloneResultSize, cloneRunState, DEFAULT_COMPOSER_INSETS, sizedRatio, tableText, useFloatingNodeMetrics, useNodeAction, VIDEO_TIMELINE_DESCRIPTION,
  type Camera, type CanvasFusionCrop, type CloneJob, type CloneRun, type CloneRunState, type GuardSettings, type Table } from './canvasNodeData'
import { canvasFileKind, canvasFilePattern, canvasPortMatches, canvasPorts, canvasUploadImages, canvasUploadItems, canvasUploadOutput, fileName, linkedGalleryPaths, portType, type CanvasUploadItem } from './canvasNodePorts'
import { computeGalleryReorderPlan, isPointerOutsideGallery, type GalleryLayoutMode, type GalleryReorderPlan } from './canvasUploadReorder'
import { ArchivedCanvasNode, ArchivedConnectionPorts, CanvasImportedGallery, CanvasImportedImage, type ImportedMedia } from './CanvasImportedMedia'
import { planVideoFrameInputs, canvasGroupColumns, canvasGroupGrid, canvasGroupImageSize, createCanvasGroupResize, canvasNodeFrameSize, canvasNodeMinimumSize, canvasNodePosition, canvasResultPositionBeside, canvasSelectionIds, canConnectCanvasNodes,
  createCanvasGroup, findDropTargetContainer, fitCanvasGroups, GROUP_IMAGE_SIZE, isCanvasImageNode, isUploadGalleryNode, mergeNodesIntoUploadGallery, normalizeGroupedImageEdges, prepareAltDragNodes, prepareMemberForImageGroup, readCanvasGraph, restoreMemberFromGroup, selectedCanvasGraph,
  bindCanvasCopy, serializeCanvasCopy, serializeCanvasGraph, ungroupCanvasEdges, ungroupCanvasMembers, type CanvasGraph, type ScreenInputEdge } from './canvasGraph'
import { useCanvasUndo } from './useCanvasUndo'
import { CanvasCodex } from './CanvasCodex'
import { handleCanvasRequest } from './canvasMcpTools'
import {
  chatNodeInputSignature,
  collectTopologicalUpstream,
  nodeDisplayName,
  pendingUpstreamDisplayNames,
  promptLlmInputSignature,
  reversePromptInputSignature,
  shouldRunUpstreamNode,
} from './canvasUpstreamRun'
import './CanvasEditor.css'

const GRAPH_CLIPBOARD_TYPE = 'application/x-xiaomei-canvas'
const OPEN_CANVAS_KEY = 'xiaomei-open-canvas'
const openCanvasWriters = new Set<() => Promise<void>>()

async function flushCanvasEditors() {
  await Promise.all([...pendingCanvasSaves.values(), ...Array.from(openCanvasWriters, write => write())])
}

const pendingCanvasSaves = new Map<string, Promise<void>>()
let lastCopiedCanvasGraph: string | null = null
let preferInternalGraphPaste = false

// Native WebView2 image copy reads the target <img> source. Canvas nodes show
// cached previews, so resolve the original file before the native menu copies it.
const contextOriginals = new Map<string, string>()
const pendingContextOriginals = new Map<string, Promise<string>>()
function cachedContextOriginal(path: string) {
  const original = contextOriginals.get(path) ?? useWorkbench.getState().imageCache[path]
  if (original) {
    contextOriginals.delete(path)
    contextOriginals.set(path, original)
    if (contextOriginals.size > 8) contextOriginals.delete(contextOriginals.keys().next().value!)
  }
  return original
}
function loadContextOriginal(path: string) {
  const original = cachedContextOriginal(path)
  if (original) return Promise.resolve(original)
  const pending = pendingContextOriginals.get(path)
  if (pending) return pending
  const task = api.canvasOriginalUrl(path).then(url => {
    contextOriginals.set(path, url)
    if (contextOriginals.size > 8) contextOriginals.delete(contextOriginals.keys().next().value!)
    return url
  }).finally(() => pendingContextOriginals.delete(path))
  pendingContextOriginals.set(path, task)
  return task
}
const EMPTY_GROUP_SIZE = { width: 340, height: 286 }
const RENDER_RESULT_WIDTH = 440
const EXPANSION_TASK_WIDTH = 400
const PAINT_FAILURE_WIDTH = 400
const EXPANSION_TASK_HEIGHT = 168
const LAYER_OUTPUT_SIZE = { width: 980, height: 680 }
const LAYER_EXTRACT_SIZE = { width: 280, height: 360 }
const LAYER_OUTPUT_MINIMUM = [720, 480] as const
const LAYER_OUTPUT_GAP = 140
const PROMPT_LLM_MINIMUM = [260, 490] as const
const CHAT_SYSTEM_PLACEHOLDER = '设定身份、规则和输出格式'

function comfyCanvasNode(workflow: { id: string; title: string }, position: XYPosition): Node {
  return { id: crypto.randomUUID(), type: 'specialistNode', position,
    data: { kind: 'comfy_flow', title: workflow.title, workflowId: workflow.id } }
}

function isTextInput(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable ||
    Boolean(target.closest('textarea, input:not([type=range]), select, [contenteditable=true]')))
}

function canvasAcceptsGlobalInput(stage: HTMLElement | null) {
  const { tab, historyOpen } = useWorkbench.getState()
  return tab === 'canvas' && !historyOpen && !document.querySelector('.canvas-codex[open]') && Boolean(stage && !stage.closest('[hidden]'))
}

function replaceUploadData(node: Node, path: string, label = fileName(path)): Node['data'] {
  return { ...node.data, path, label, importedMedia: undefined, uploadImages: undefined, uploadSelection: undefined, uploadFolded: undefined }
}

function pruneUploadEdges(edges: Edge[], id: string, { inputs, outputs }: ReturnType<typeof canvasPorts>) {
  return edges.filter(edge => {
    if (edge.source === id && edge.sourceHandle !== 'archive' && !outputs.some(output => output === portType(edge.sourceHandle ?? 'image'))) return false
    return edge.target !== id || edge.targetHandle === 'archive' || inputs.includes(edge.targetHandle ?? 'image')
  })
}

function isBatchLoopTarget(node: Node | undefined) {
  return node?.type === 'paintNode' || node?.type === 'generatorNode'
    || (node?.type === 'uploadNode' && node.data.batchLoopOutput === true)
}

function buildPaintRequest(data: PaintNodeData, providers: Provider[], prompts: string[], images: string[], referenceSize?: PaintInputSize): TaskInput {
  if (data.doubaoImage) {
    const prompt = [...prompts, data.renderBasePrompt, data.extraPrompt].filter(Boolean).join('\n').trim()
    if (!prompt) throw new Error('请输入豆包提示词或连接提示词节点')
    const referencePaths = paintReferenceImages(data, images)
    return { providerId:'doubao', model:data.doubaoImage.model, prompt, referencePaths,
      kind:referencePaths.length ? 'image2image' : 'text2image', params:{size:data.doubaoImage.ratio,n:1} }
  }
  if (data.providerId === 'dreamina') throw new Error('旧版即梦 CLI 已移除，请重新选择即梦画布 CLI 和图片模型')
  const provider = providers.find(item => item.id === data.providerId) ?? providers[0]
  if (!provider) throw new Error('请先在 API 设置中添加生图平台')
  const prompt = [...prompts, data.renderBasePrompt, data.extraPrompt?.trim()].filter(Boolean).join('\n')
  if (!prompt) throw new Error('请输入绘画提示词或连接提示词节点')
  if (data.smartEdit) {
    const { source, sourceSize, mask, strokes } = data.smartEdit
    const editProvider = canvasImageEditProviders(providers, { includeDreamina: !mask?.length && !strokes?.length })
      .find(item => item.id === data.providerId)
    if (!editProvider) throw new Error('请选择支持图片编辑的 API 平台')
    const model = pickDefaultImageModel(editProvider, data.model)
    if (!model) throw new Error('请选择支持图片编辑的模型')
    const quality = paintCapabilities(editProvider, model).supportsQuality ? data.quality : undefined
    const inputSize = sourceSize ?? referenceSize
    const size = editProvider.transport === 'dreamina_canvas' && data.size === 'auto' && inputSize
      ? smartEditDimensions('2K', inputSize).size : data.size
    return {
      kind: 'image2image', providerId: editProvider.id, model, prompt, referencePaths: [source],
      params: { size, n: 1, ...(quality ? { quality } : {}),
        ...(editProvider.transport === 'doubao_cli' && data.doubaoDispatchModel ? { doubaoDispatchModel: data.doubaoDispatchModel } : {}),
        ...(editProvider.transport === 'dreamina_canvas' ? { dreaminaCanvasResolution: resolvePaintParams(data, editProvider, model, inputSize).canvasResolution } : {}),
        ...(editProvider.transport === 'http' ? { canvasSmartEdit: smartEditTaskParams(data.smartEdit, data.paintResolution) } : {}) },
    }
  }
  if (data.canvasExpansion) {
    if (provider.transport !== 'http' || provider.id !== data.providerId)
      throw new Error('请选择支持图片编辑的 HTTP 生图模型')
    const { source, margins, initialSize } = data.canvasExpansion
    const resolution = data.size !== initialSize && /^\d+x\d+$/.test(data.size)
      ? Math.max(...data.size.split('x').map(Number)) : data.canvasExpansion.resolution
    const model = pickDefaultImageModel(provider, provider.id === data.providerId ? data.model : undefined)
    const quality = paintCapabilities(provider, model).supportsQuality ? data.quality : undefined
    return {
      kind: 'image2image',
      providerId: provider.id,
      model,
      prompt,
      referencePaths: [source],
      params: { size: data.size, n: data.n || 1, ...(quality ? { quality } : {}), canvasExpansion: { margins, resolution } },
    }
  }
  const referencePaths = paintReferenceImages(data, images)
  const model = pickDefaultImageModel(provider, provider.id === data.providerId ? data.model : undefined)
  const caps = paintCapabilities(provider, model)
  const quality = caps.supportsQuality ? data.quality : undefined
  const outputFormat = supportsNanoBanana3Output(provider, model) ? data.outputFormat : undefined
  const selected8K = data.paintResolution === '8K' || (!data.paintResolution && is8KPaintSize(data.size))
  const resolved = caps.isFlow || caps.isDreaminaCanvas || selected8K || referenceSize
    ? resolvePaintParams(data, provider, model, referenceSize) : undefined
  const size = resolved?.size ?? data.size
  return {
    kind: referencePaths.length ? 'image2image' : 'text2image',
    providerId: provider.id,
    model,
    prompt,
    referencePaths,
    params: { size: size || '1024x1024', n: caps.isFlow ? Math.min(data.n || 1, 4) : data.n || 1,
      ...(data.localTypography ? { localTypography: data.localTypography } : {}),
      ...(provider.transport === 'doubao_cli' && data.doubaoDispatchModel ? { doubaoDispatchModel: data.doubaoDispatchModel } : {}),
      ...(resolved?.canvasResolution ? { dreaminaCanvasResolution: resolved.canvasResolution } : {}),
      ...(caps.isFlow && model === 'Nano Banana 3' ? {flowImage: data.flowImage ?? {resolution:'2K',thinking:'medium'}} : {}),
      ...(quality ? { quality } : {}), ...(outputFormat ? { outputFormat } : {}) },
  }
}

function paintSizeSource(data: PaintNodeData, providers: Provider[], images: string[]) {
  if (data.smartEdit) {
    const provider = providers.find(item => item.id === data.providerId)
    return provider?.transport === 'dreamina_canvas' && data.size === 'auto' && !data.smartEdit.sourceSize
      ? data.smartEdit.source : undefined
  }
  if (!data.canvasExpansion && data.paintRatio === 'match_input' && data.paintResolution !== 'custom') {
    return paintReferenceImages(data, images)[0]
  }
}

function cachedPaintSize(path: string | undefined): PaintInputSize | undefined {
  const cached = path ? useWorkbench.getState().canvasPreviewCache[path] : undefined
  return cached?.width && cached.height ? { width: cached.width, height: cached.height } : undefined
}

async function paintRequest(data: PaintNodeData, providers: Provider[], prompts: string[], images: string[]): Promise<TaskInput> {
  const source = paintSizeSource(data, providers, images)
  let size = cachedPaintSize(source)
  if (source && !size) {
    const [width, height] = await api.canvasImageSize(source).catch(error => {
      if (data.smartEdit) throw error
      return [0, 0]
    })
    if (width > 0 && height > 0) size = { width, height }
  }
  return buildPaintRequest(data, providers, prompts, images, size)
}

function paintReferenceImages(data: PaintNodeData, linkedImages = data.linkedImagePaths) {
  return resolveOrderedReferenceImages(linkedImages, data.referencePaths, data.imageOrder, data.excludedLinkedPaths, 'selected-first')
}

function sameExpansion(first: TaskParams['canvasExpansion'], second: TaskParams['canvasExpansion']) {
  if (!first || !second) return first === second
  return first.resolution === second.resolution
    && first.margins.left === second.margins.left && first.margins.right === second.margins.right
    && first.margins.top === second.margins.top && first.margins.bottom === second.margins.bottom
}

function smartEditTaskParams({ mask, strokes }: Pick<SmartEdit, 'mask' | 'strokes'>, resolution?: PaintResolution): NonNullable<TaskParams['canvasSmartEdit']> {
  return { regions: mask ?? [], ...(strokes?.length ? { strokes } : {}),
    ...(resolution === '1K' || resolution === '2K' || resolution === '4K' ? { resolution } : {}) }
}

function sameSmartEdit(first: TaskParams['canvasSmartEdit'], second: TaskParams['canvasSmartEdit']) {
  if (!first || !second) return first === second
  if (Boolean(first.transparentLayer) !== Boolean(second.transparentLayer) || first.resolution !== second.resolution) return false
  const sameRegion = (region?: CanvasRegion, other?: CanvasRegion) => !region || !other ? region === other
    : region.x === other.x && region.y === other.y && region.width === other.width && region.height === other.height
  if (first.regions.length !== second.regions.length || !first.regions.every((region, index) => sameRegion(region, second.regions[index]))) return false
  const strokes = first.strokes ?? [], others = second.strokes ?? []
  return strokes.length === others.length && strokes.every((stroke, index) => {
    const other = others[index]
    return stroke.erase === other.erase && stroke.size === other.size && sameRegion(stroke.region, other.region)
      && stroke.points.length === other.points.length
      && stroke.points.every((point, i) => point.x === other.points[i].x && point.y === other.points[i].y)
  })
}

function samePaintRequest(input: TaskInput, task: Task) {
  return input.kind === task.kind && input.prompt.trim() === task.prompt && input.providerId === task.providerId
    && input.model === task.model && (input.params?.size ?? '1024x1024') === (task.params.size ?? '1024x1024')
    && (input.params?.n ?? 1) === (task.params.n ?? 1)
    && (input.params?.quality ?? 'auto') === (task.params.quality ?? 'auto')
    && input.params?.outputFormat === task.params.outputFormat
    && input.params?.localTypography?.family === task.params.localTypography?.family
    && input.params?.localTypography?.title === task.params.localTypography?.title
    && input.params?.localTypography?.body === task.params.localTypography?.body
    && input.params?.localTypography?.align === task.params.localTypography?.align
    && JSON.stringify(input.params?.localTypography?.area) === JSON.stringify(task.params.localTypography?.area)
    && input.params?.doubaoDispatchModel === task.params.doubaoDispatchModel
    && input.params?.dreaminaCanvasResolution === task.params.dreaminaCanvasResolution
    && input.params?.flowImage?.resolution === task.params.flowImage?.resolution
    && input.params?.flowImage?.thinking === task.params.flowImage?.thinking
    && sameExpansion(input.params?.canvasExpansion, task.params.canvasExpansion)
    && sameSmartEdit(input.params?.canvasSmartEdit, task.params.canvasSmartEdit)
    && JSON.stringify(input.referencePaths ?? []) === JSON.stringify(task.referencePaths)
}

function acceptsReferenceFile(path: string, media: CanvasSelectionMedia) {
  const kind = canvasFileKind(path)
  if (media === 'media') return kind !== 'file'
  if (media === 'image-or-video') return kind === 'image' || kind === 'video'
  return kind === media
}

function selectableCanvasPaths(node: Node, images: ReadonlyMap<string, string[]>, media: CanvasSelectionMedia) {
  const upload = node.type === 'uploadNode' || node.type === 'assetNode'
  const hasAsyncUpload = Boolean(node.data.cloneBatch || node.data.retouchTask)
  if (upload && media === 'media') {
    const items = canvasUploadItems(node.data).map(item => item.path).filter(path => acceptsReferenceFile(path, media))
    if (items.length || !hasAsyncUpload) return items
  }
  const uploaded = upload ? canvasUploadImages(node.data).map(item => item.path) : []
  const imagePaths = media === 'video' ? [] : upload && (uploaded.length || !hasAsyncUpload) ? uploaded : images.get(node.id) ?? []
  if (media === 'image') return imagePaths
  if (upload) return [...imagePaths, ...canvasUploadItems(node.data).filter(item => canvasFileKind(item.path) === 'video').map(item => item.path)]
  const path = node.data.resultPath ?? node.data.path
  return typeof path === 'string' && canvasFileKind(path) !== 'image' && acceptsReferenceFile(path, media) ? [...imagePaths, path] : imagePaths
}

function canvasResultPosition(source: Node, current: Node[], sourceWidth: number, gap = 86, resultSize = RENDER_RESULT_WIDTH, offsetY = 0) {
  const origin = canvasNodePosition(source, current)
  const position = { x: origin.x + (source.measured?.width ?? sourceWidth) + gap, y: origin.y + offsetY }
  const occupied = current.filter(node => !node.hidden && node.id !== source.id).flatMap(node => {
    const { x, y } = canvasNodePosition(node, current)
    const width = node.measured?.width ?? node.width ?? RENDER_RESULT_WIDTH
    const height = node.measured?.height ?? node.height ?? RENDER_RESULT_WIDTH
    return x < position.x + resultSize && x + width > position.x ? [{ y, height }] : []
  }).sort((a, b) => a.y - b.y)
  for (const { y, height } of occupied) {
    if (position.y < y + height + 24 && position.y + resultSize + 24 > y) position.y = y + height + 24
  }
  return position
}

function guardPrompt(node: Node) {
  const mode = node.data.guardMode ?? '光影融合'
  const settings = node.data.guardSettings as GuardSettings | undefined
  const effectiveMode = settings?.allowChanges === false ? '仅换背景' : mode
  const shape = settings?.shapeEnabled !== false
    ? settings?.shapeRules ? settings.shapeRules.join('、') : '保持商品结构和比例'
    : ''
  return [
    `商品保护：按${effectiveMode}处理。`,
    shape && `${shape}。`,
    settings?.allowChanges !== false && settings?.changeScope && `改动范围仅限${settings.changeScope}。`,
    settings?.productEnabled !== false && settings?.category && `商品类目：${settings.category}。`,
    settings?.productEnabled !== false && settings?.shape && settings.shape !== '不指定形状' && `商品外形：${settings.shape}。`,
    node.data.keepMarks !== false ? '保留原有文字及花纹。' : '',
    settings?.allowChanges !== false && (settings?.angleEnabled ?? mode === '换拍摄角度') &&
      node.data.guardAngle ? `拍摄角度：${node.data.guardAngle}。` : '',
    node.data.physicalSize && node.data.guardIncludeSize !== false ? `商品尺寸：${node.data.physicalSize}。` : '',
  ].join('')
}

function extractGhostPosition(x: number, y: number) {
  const left = Math.max(0, Math.min(x + 14, window.innerWidth - 236))
  const top = Math.max(0, Math.min(y + 14, window.innerHeight - 68))
  return 'translate3d(' + left + 'px,' + top + 'px,0)'
}

function collectOutputImages(
  node: Node, nodes: Node[], edges: Edge[], pathsByNode: Map<string, string[]>, visited = new Set<string>(),
): string[] {
  if (visited.has(node.id)) return []
  if (node.type === 'group') {
    visited.add(node.id)
    const grouped = nodes.filter(child => child.parentId === node.id).flatMap(child =>
      child.type === 'uploadNode' || child.type === 'assetNode'
        ? canvasUploadImages(child.data).map(item => item.path)
        : collectOutputImages(child, nodes, edges, pathsByNode, visited))
    visited.delete(node.id)
    return [...new Set(grouped)]
  }
  const kind = node.data.kind
  const isChat = node.type === 'chatNode'
  const forwardsAnalysis = isChat || kind === 'expert_team'
  const forwardsReference = kind === 'camera_control' || kind === 'product_guard'
  if (!forwardsAnalysis && !forwardsReference) return pathsByNode.get(node.id) ?? []
  if (forwardsAnalysis && (node.data.downstreamMode ?? (isChat ? 'text_and_image' : 'text_only')) !== 'text_and_image') return []

  visited.add(node.id)
  const inputs = edges.filter(edge => edge.target === node.id && edge.targetHandle !== 'archive' &&
    ((portType(edge.sourceHandle) ?? 'image') === 'image' || portType(edge.sourceHandle) === 'mixed'))
    .flatMap(edge => {
      const source = nodes.find(item => item.id === edge.source)
      return source ? collectOutputImages(source, nodes, edges, pathsByNode, visited) : []
    })
  visited.delete(node.id)
  if (forwardsAnalysis) {
    const cData = node.data as ChatNodeData
    return resolveOrderedReferenceImages(inputs, cData.referencePaths, cData.imageOrder, cData.excludedLinkedPaths)
  }
  const original = inputs.length ? inputs : (node.data.slotPaths as ConnectedInputs | undefined)?.image ?? []
  const reference = node.data.resultSource === original[0] ? pathsByNode.get(node.id) ?? [] : []
  const settings = node.data.guardSettings as GuardSettings | undefined
  const details = kind === 'product_guard' && node.data.keepMarks !== false && settings?.detailMode && settings.detailMode !== '只用商品原图'
    ? settings.detailPaths ?? [] : []
  const angles = kind === 'product_guard' && settings?.allowChanges !== false &&
    (settings?.angleEnabled ?? node.data.guardMode === '换拍摄角度') ? settings?.anglePaths ?? [] : []
  return [...new Set([...original, ...reference, ...details, ...angles])]
}

const EMPTY_LOOP_POSITION_MAP = new Map<string, string[]>()

function sameStringListMap(a: Map<string, string[]>, b: Map<string, string[]>) {
  if (a.size !== b.size) return false
  for (const [key, listA] of a) {
    const listB = b.get(key)
    if (!listB || listA.length !== listB.length) return false
    for (let i = 0; i < listA.length; i += 1) {
      if (listA[i] !== listB[i]) return false
    }
  }
  return true
}

function sortByCanvasReadingOrder<T extends { x: number; y: number }>(items: T[]): T[] {
  return [...items].sort((a, b) => (Math.abs(a.y - b.y) > 48 ? a.y - b.y : a.x - b.x))
}

function collectBatchLoopPositionImages(
  batchId: string,
  nodes: Node[],
  edges: Edge[],
  pathsByNode: Map<string, string[]>,
  nodeById?: Map<string, Node>,
  incomingByTarget?: Map<string, Edge[]>,
): string[] {
  const incoming = (incomingByTarget ? incomingByTarget.get(batchId) ?? [] : edges.filter(edge => edge.target === batchId))
    .filter(edge => edge.sourceHandle !== 'archive' && edge.targetHandle !== 'archive')
  const batch = nodeById ? nodeById.get(batchId) : nodes.find(node => node.id === batchId)
  const entries: { x: number; y: number; paths: string[] }[] = []
  for (const edge of incoming) {
    const sourcePort = portType(edge.sourceHandle) ?? 'image'
    if (sourcePort !== 'image' && sourcePort !== 'mixed') continue
    const src = nodeById ? nodeById.get(edge.source) : nodes.find(node => node.id === edge.source)
    if (!src) continue
    if (src.type === 'group') {
      const members = nodes.filter(child => child.parentId === src.id)
      for (const child of members) {
        const paths = child.type === 'uploadNode' || child.type === 'assetNode'
          ? canvasUploadImages(child.data).map(item => item.path)
          : collectOutputImages(child, nodes, edges, pathsByNode)
        if (!paths.length) continue
        const pos = canvasNodePosition(child, nodes)
        entries.push({ x: pos.x, y: pos.y, paths })
      }
    } else {
      const paths = linkedGalleryPaths(src, batch) ?? collectOutputImages(src, nodes, edges, pathsByNode)
      if (!paths.length) continue
      const pos = canvasNodePosition(src, nodes)
      entries.push({ x: pos.x, y: pos.y, paths })
    }
  }
  return [...new Set(sortByCanvasReadingOrder(entries).flatMap(entry => entry.paths))]
}

type ResizeGroup = (dx: number, dy: number) => void

const GroupNodeCard = memo(function GroupNodeCard({ id, data, selected }: NodeProps) {
  const pushToast = useWorkbench(state => state.pushToast)
  const change = data.onChange as ((id: string, patch: Record<string, unknown>) => void) | undefined
  const onArrange = data.onArrange as ((id: string) => void) | undefined
  const startResize = data.onStartGroupResize as (id: string) => ResizeGroup | undefined
  const resize = useRef<{ pointerId: number; x: number; y: number; zoom: number; apply: ResizeGroup } | null>(null)
  const onUngroup = data.onUngroup as ((ids: string[]) => void) | undefined
  const onDeleteGroup = data.onDeleteGroup as ((id: string) => void) | undefined
  const onImport = data.onImportGroupImages as ((id: string) => Promise<void>) | undefined
  const removeBackground = data.onRemoveGroupBackground as ((id: string, paths: string[]) => Promise<void>) | undefined
  const outputGrid = data.onOutputGroupGrid as ((id: string, paths: string[], layout?: CanvasGridLayout) => void) | undefined
  const addFromGroup = data.onAddFromGroup as ((id: string, x: number, y: number) => void) | undefined
  const paths = data.groupImages as string[] | undefined ?? []
  const gridLayout = data.gridLayout as CanvasGridLayout | undefined
  const grid = typeof data.gridResult === 'string' ? data.gridResult : undefined
  const action = useNodeAction()
  const updateNodeInternals = useUpdateNodeInternals()
  const zoom = useStore(state => selected ? state.transform[2] : 1)
  const safeZoom = Math.max(0.25, zoom)
  const groupToolbarStyle: CSSProperties = {
    left: '50%',
    bottom: `calc(100% + ${12 / safeZoom}px)`,
    transform: `translateX(-50%) scale(${1 / safeZoom})`,
    transformOrigin: 'bottom center',
  }
  const count = Number(data.memberCount) || 0
  const collapsed = Boolean(data.collapsed)
  useEffect(() => { updateNodeInternals(id) }, [id, collapsed, count, updateNodeInternals])
  const isImageGroup = Boolean(data.imageGroup)
  const isFoldedStack = collapsed && paths.length > 0
  const title = typeof data.title === 'string' && data.title !== '分组' ? data.title : ''
  const defaultPlaceholder = !count ? '双击或拖入图片' : isImageGroup ? `${count} 图片` : `${count} 个节点`
  const modifier = [
    !count && 'is-empty',
    isImageGroup && !collapsed && 'is-image-group',
    collapsed && 'is-collapsed',
    isFoldedStack && 'is-folded-stack',
    data.dropTarget && 'is-drop-target',
  ].filter(Boolean).join(' ')

  function toggleCollapsed() {
    const next = !collapsed
    change?.(id, { collapsed: next })
    pushToast({
      title: next ? `已折叠 ${paths.length || count} 张图片` : '已取消折叠',
      body: '',
      tone: 'success',
    })
  }

  return <div className={`canvas-group-card${modifier ? ` ${modifier}` : ''}`}>
    {selected && (collapsed ? (
      <div className="canvas-group-toolbar is-folded-toolbar nodrag nopan" role="group" aria-label="折叠图片操作" style={groupToolbarStyle}>
        <button type="button" aria-expanded={false} onClick={toggleCollapsed}>
          <IconLayers size={13} />取消折叠
        </button>
        <button type="button" aria-label="批量下载" title="下载" disabled={!paths.length || action.busy}
          onClick={() => void action.run(async () => { await api.saveCanvasFiles(paths) })}>
          <IconImageTool tool="download" size={13} />
        </button>
        <button type="button" aria-label="删除分组" title="删除" onClick={() => onDeleteGroup?.(id)}>
          <IconTrash size={13} />
        </button>
      </div>
    ) : (
      <div className="canvas-group-toolbar nodrag nopan" role="group" aria-label="分组操作" style={groupToolbarStyle}>
        <button type="button" disabled={!count} onClick={() => onArrange?.(id)}>
          <IconImageTool tool="grid" size={13} />整理排列
        </button>
        <NodeDialog title="分组图片" button="预览" disabled={!paths.length} icon={<IconImage size={13} />}>
          <div className="canvas-group-images">{paths.map((path, i) => <NodeImage key={path} path={path} label={`分组图片 ${i + 1}`} />)}</div>
        </NodeDialog>
        <button type="button" disabled={count < 2} aria-expanded={!collapsed} onClick={toggleCollapsed}>
          <IconLayers size={13} />折叠
        </button>
        <button type="button" disabled={!paths.length || !!data.groupCutoutBusy || action.busy}
          onClick={() => { if (removeBackground) void action.run(() => removeBackground(id, paths)) }}>
          <IconImageTool tool="eraser" size={13} />{paths.length > 1 ? '批量去背景' : '去背景'}
        </button>
        <CanvasGroupGrid paths={paths} layout={gridLayout} recent={grid}
          onOutput={(path, layout) => outputGrid?.(id, [path], layout)}
          onSplit={splitPaths => outputGrid?.(id, splitPaths)} />
        <button type="button" disabled={!paths.length || action.busy}
          onClick={() => void action.run(async () => { await api.saveCanvasFiles(paths) })}>
          <IconImageTool tool="download" size={13} />批量下载
        </button>
        <button type="button" onClick={() => onUngroup?.([id])}><IconLink size={13} />解散分组</button>
      </div>
    ))}

    {isFoldedStack ? (
      <div className="canvas-group-folded-stack" onDoubleClick={event => { event.stopPropagation(); toggleCollapsed() }}>
        {paths.slice(1, 3).reverse().map((path, idx) => (
          <div key={`${path}-${idx}`} className={`canvas-group-stack-layer layer-${idx + 1}`} aria-hidden="true">
            <NodeImage path={path} label="" decoding="sync" />
          </div>
        ))}
        <div className="canvas-group-stack-cover">
          <NodeImage path={paths[0]} label={title || `${paths.length} 张折叠图片`} decoding="sync" />
        </div>
      </div>
    ) : (
      <>
        <div className="canvas-group-heading">
          <IconImageTool tool="groupFrame" size={13} />
          <input className="nodrag" aria-label="分组名称" value={title}
            placeholder={defaultPlaceholder}
            onChange={event => change?.(id, { title: event.target.value })} />
          {selected && (
            <button type="button" className="canvas-group-delete nodrag nopan" aria-label="删除分组" title="删除分组"
              onClick={event => { event.stopPropagation(); onDeleteGroup?.(id) }}>
              <IconTrash size={11} />
            </button>
          )}
        </div>
        <NodeError error={action.error} />
        {!collapsed && !count && <button type="button" className="canvas-group-empty nodrag" aria-label="导入图片到分组"
          disabled={action.busy} onDoubleClick={event => {
            event.stopPropagation()
            if (onImport) void action.run(() => onImport(id))
          }} onClick={event => { if (event.detail === 0 && onImport) void action.run(() => onImport(id)) }}>
          <span aria-hidden="true">＋</span><strong>拖入图片自动收进分组</strong>
        </button>}
      </>
    )}

    <Handle type="target" position={Position.Left} id="image" title="输入图片"
      className="xm-handle canvas-group-hidden-handle" />
    <Handle type="source" position={Position.Right} id="image" title="输出图片"
      className={selected && !collapsed ? 'xm-handle canvas-output-shortcut' : 'xm-handle canvas-group-hidden-handle'}>
      {selected && !collapsed && <CanvasMagneticAddButton ariaLabel="从分组添加下游节点"
        onClick={event => {
          event.stopPropagation()
          const point = event.currentTarget.getBoundingClientRect()
          addFromGroup?.(id, point.right + 24, point.top + point.height / 2)
        }} />}
    </Handle>
    {selected && !collapsed && <button type="button"
      className="canvas-group-corner-grip canvas-node-resize-control canvas-node-size-grip nodrag nopan"
      aria-label="调整分组大小" title="拖动右下角或使用方向键调整分组大小"
      style={{ scale: 1 / Math.min(1, safeZoom) }}
      onPointerDown={event => {
        if (event.button !== 0 || resize.current) return
        const apply = startResize(id)
        if (!apply) return
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        resize.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, zoom, apply }
      }}
      onPointerMove={event => {
        const drag = resize.current
        if (drag?.pointerId !== event.pointerId) return
        drag.apply((event.clientX - drag.x) / drag.zoom, (event.clientY - drag.y) / drag.zoom)
      }}
      onLostPointerCapture={event => {
        if (resize.current?.pointerId === event.pointerId) resize.current = null
      }}
      onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        const dx = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0
        const dy = event.key === 'ArrowDown' ? 16 : event.key === 'ArrowUp' ? -16 : 0
        if (!dx && !dy) return
        event.preventDefault()
        event.stopPropagation()
        startResize(id)?.(dx, dy)
      }}><span aria-hidden="true" /></button>}
  </div>
}, areCanvasNodePropsEqual)

type PickerConnection = {
  nodeId: string
  handleId: string | null
  type: 'source' | 'target'
}

type MultiResizePatch = {
  id: string
  x: number
  y: number
  width: number
  height: number
}

type MultiConnectSource = {
  nodeId: string
  handleId: string
  anchorX: number
  anchorY: number
}

type MultiConnectTargetMatch = {
  targetId: string
  targetTitle: string
  edges: Connection[]
}

const CARD_SNAP_PX = 64
const CardTargetContext = createContext(false)

// Use screen pixels at every zoom level. A direct hit takes precedence over nearby cards.
function useConnectionCandidates() {
  const store = useStoreApi()
  return useCallback((clientX: number, clientY: number) => {
    const { domNode, nodeLookup, transform: [tx, ty, zoom] } = store.getState()
    const hit = document.elementFromPoint(clientX, clientY)
    if (!hit || !domNode?.contains(hit)) return []
    const direct = hit.closest<HTMLElement>('.react-flow__node')?.dataset.id
    function candidate(id: string) {
      const exact = hit?.closest<HTMLElement>('.react-flow__handle.target')?.dataset.handleid
      const kind = nodeLookup.get(id)?.data.kind
      if (exact || (kind !== 'batch_gen' && kind !== 'one_click_clone')) return { id, preferred: exact }
      // The image rows can wrap. Use their rendered bounds, including at low zoom.
      const card = domNode?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
      let preferred: string | undefined
      let distance = 12
      const rows = kind === 'one_click_clone' ? '.canvas-image-slots.is-clone > .canvas-image-slot' : '.canvas-batch-slot-row'
      for (const row of card?.querySelectorAll(rows) ?? []) {
        const rect = row.getBoundingClientRect()
        if (!rect.height || clientX > rect.right + 12) continue
        const gap = Math.max(0, rect.top - clientY, clientY - rect.bottom)
        if (gap >= distance) continue
        preferred = row.querySelector<HTMLElement>('.react-flow__handle.target')?.dataset.handleid
        distance = gap
      }
      return { id, preferred }
    }
    if (direct) return [candidate(direct)]
    if (!hit.closest('.react-flow__pane, .react-flow__edge')) return []
    const rect = domNode.getBoundingClientRect()
    const x = (clientX - rect.left - tx) / zoom
    const y = (clientY - rect.top - ty) / zoom
    const nearby: { id: string; distance: number }[] = []
    for (const node of nodeLookup.values()) {
      const { width, height } = node.measured
      if (node.hidden || !width || !height) continue
      const pos = node.internals.positionAbsolute
      const dx = Math.max(0, pos.x - x, x - pos.x - width)
      const dy = Math.max(0, pos.y - y, y - pos.y - height)
      const distance = dx * dx + dy * dy
      if (distance <= (CARD_SNAP_PX / zoom) ** 2) nearby.push({ id: node.id, distance })
    }
    return nearby.sort((a, b) => a.distance - b.distance).map(node => candidate(node.id))
  }, [store])
}

function selectionNodeMinSize(node: Node): readonly [number, number] {
  if (node.type === 'uploadNode' || node.type === 'assetNode') {
    return canvasUploadItems(node.data).length > 1 ? [160, 120] : [48, 48]
  }
  if (node.type === 'layerOutputNode') return LAYER_OUTPUT_MINIMUM
  if (node.type === 'paintNode' || node.type === 'generatorNode') return [128, 128]
  const defined = canvasNodeMinimumSize(node.data.kind ?? node.type)
  if (defined) return [Math.max(48, defined[0]), Math.max(90, defined[1])]
  return [120, 90]
}

function CanvasSelectionOverlay({
  nodes,
  imagePaths,
  canFold,
  onArrange,
  onGroup,
  onFold,
  onRetouch,
  onDownload,
  onResizeStart,
  onResizeSelection,
  onResolveMultiConnect,
  onHoverMultiConnectTarget,
  onCommitMultiConnect,
  onOpenMultiPicker,
}: {
  nodes: Node[]
  imagePaths: string[]
  canFold: boolean
  onArrange: () => void
  onGroup: () => void
  onFold: () => void
  onRetouch: () => void
  onDownload: () => void
  onResizeStart: () => void
  onResizeSelection: (patches: MultiResizePatch[]) => void
  onResolveMultiConnect: (
    sources: PickerConnection[],
    targetNodeId: string,
    preferredHandleId?: string | null,
  ) => MultiConnectTargetMatch | null
  onHoverMultiConnectTarget: (targetId: string | null) => void
  onCommitMultiConnect: (edges: Connection[], targetTitle: string) => void
  onOpenMultiPicker: (left: number, top: number, sources: PickerConnection[]) => void
}) {
  const [vx, vy, zoom] = useStore(state => state.transform)
  const connectionCandidates = useConnectionCandidates()
  const [collapsedBar, setCollapsedBar] = useState(false)
  const [resizeScale, setResizeScale] = useState<number | null>(null)
  const [connectDrag, setConnectDrag] = useState<{
    sources: MultiConnectSource[]
    pointer: XYPosition
    match: MultiConnectTargetMatch | null
  } | null>(null)
  const action = useNodeAction()
  const overlayRef = useRef<HTMLDivElement>(null)

  const resizeSession = useRef<{
    pointerId: number
    startX: number
    startY: number
    zoom: number
    originLeft: number
    originTop: number
    originWidth: number
    originHeight: number
    minScale: number
    recorded: boolean
    items: Array<{ id: string; x: number; y: number; width: number; height: number; minW: number; minH: number }>
  } | null>(null)

  const connectSession = useRef<{
    pointerId: number
    startX: number
    startY: number
    active: boolean
    sources: MultiConnectSource[]
    pickerSources: PickerConnection[]
  } | null>(null)

  useEffect(() => () => {
    onHoverMultiConnectTarget(null)
  }, [onHoverMultiConnectTarget])

  if (nodes.length < 2) return null

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const size = canvasNodeFrameSize(node)
    minX = Math.min(minX, node.position.x)
    minY = Math.min(minY, node.position.y)
    maxX = Math.max(maxX, node.position.x + size.width)
    maxY = Math.max(maxY, node.position.y + size.height)
  }
  if (!Number.isFinite(minX)) return null

  const orderedNodes = [...nodes].sort((a, b) => {
    const rowDiff = Math.round(a.position.y / 90) - Math.round(b.position.y / 90)
    return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
  })
  const connectSources: MultiConnectSource[] = []
  for (const node of orderedNodes) {
    const outputs = canvasPorts(node).outputs
    if (!outputs.length) continue
    const handleId = outputs.includes('image') ? 'image' : outputs[0]
    const size = canvasNodeFrameSize(node)
    connectSources.push({
      nodeId: node.id,
      handleId,
      anchorX: (node.position.x + size.width) * zoom + vx,
      anchorY: (node.position.y + size.height / 2) * zoom + vy,
    })
  }
  const pickerConnections: PickerConnection[] = connectSources.map((src) => ({
    nodeId: src.nodeId,
    handleId: src.handleId,
    type: 'source',
  }))

  const pad = 12
  const left = minX * zoom + vx - pad
  const top = minY * zoom + vy - pad
  const width = (maxX - minX) * zoom + pad * 2
  const height = (maxY - minY) * zoom + pad * 2
  const centerX = left + width / 2
  const toolbarTop = Math.max(54, top - 44)

  function buildResizeSnapshot() {
    const items = nodes.map((node) => {
      const size = canvasNodeFrameSize(node)
      const [minW, minH] = selectionNodeMinSize(node)
      return {
        id: node.id,
        x: node.position.x,
        y: node.position.y,
        width: size.width,
        height: size.height,
        minW,
        minH,
      }
    })
    const minScale = Math.min(
      1,
      Math.max(
        0.2,
        ...items.map((item) => Math.max(item.minW / Math.max(1, item.width), item.minH / Math.max(1, item.height))),
      ),
    )
    return { items, minScale }
  }

  function applyScaleFromSnapshot(
    originLeft: number,
    originTop: number,
    items: Array<{ id: string; x: number; y: number; width: number; height: number; minW: number; minH: number }>,
    scale: number,
  ) {
    const patches: MultiResizePatch[] = items.map((item) => ({
      id: item.id,
      x: Math.round(originLeft + (item.x - originLeft) * scale),
      y: Math.round(originTop + (item.y - originTop) * scale),
      width: Math.max(item.minW, Math.round(item.width * scale)),
      height: Math.max(item.minH, Math.round(item.height * scale)),
    }))
    onResizeSelection(patches)
  }

  function handleResizePointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const { items, minScale } = buildResizeSnapshot()
    resizeSession.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      zoom: Math.max(0.15, zoom),
      originLeft: minX,
      originTop: minY,
      originWidth: Math.max(1, maxX - minX),
      originHeight: Math.max(1, maxY - minY),
      minScale,
      recorded: false,
      items,
    }
    setResizeScale(1)
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 忽略部分环境下 pointer capture 不可用
    }
  }

  function handleResizePointerMove(event: PointerEvent<HTMLButtonElement>) {
    const session = resizeSession.current
    if (!session || session.pointerId !== event.pointerId) return
    event.stopPropagation()
    const dx = event.clientX - session.startX
    const dy = event.clientY - session.startY
    if (!session.recorded && Math.hypot(dx, dy) < 1) return
    if (!session.recorded) {
      session.recorded = true
      onResizeStart()
    }
    const flowDx = dx / session.zoom
    const flowDy = dy / session.zoom
    const scaleX = (session.originWidth + flowDx) / session.originWidth
    const scaleY = (session.originHeight + flowDy) / session.originHeight
    const rawScale = Math.abs(scaleX - 1) >= Math.abs(scaleY - 1) ? scaleX : scaleY
    const scale = Math.max(session.minScale, Math.min(5, rawScale))
    setResizeScale(scale)
    applyScaleFromSnapshot(session.originLeft, session.originTop, session.items, scale)
  }

  function finishResize(event: PointerEvent<HTMLButtonElement>) {
    const session = resizeSession.current
    if (!session || session.pointerId !== event.pointerId) return
    event.stopPropagation()
    resizeSession.current = null
    setResizeScale(null)
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // 忽略释放失败
    }
  }

  function handleResizeKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    const grow = event.key === 'ArrowRight' || event.key === 'ArrowDown'
    const shrink = event.key === 'ArrowLeft' || event.key === 'ArrowUp'
    if (!grow && !shrink) return
    event.preventDefault()
    event.stopPropagation()
    const { items, minScale } = buildResizeSnapshot()
    const scale = Math.max(minScale, Math.min(5, grow ? 1.1 : 0.9))
    onResizeStart()
    applyScaleFromSnapshot(minX, minY, items, scale)
  }

  function toOverlayPoint(clientX: number, clientY: number): XYPosition {
    const rect = overlayRef.current?.getBoundingClientRect()
    if (!rect) return { x: clientX, y: clientY }
    return { x: clientX - rect.left, y: clientY - rect.top }
  }

  function hitTestConnectTarget(
    clientX: number,
    clientY: number,
    sources: PickerConnection[],
  ): MultiConnectTargetMatch | null {
    for (const { id, preferred } of connectionCandidates(clientX, clientY)) {
      const match = onResolveMultiConnect(sources, id, preferred)
      if (match) return match
    }
    return null
  }

  function handleAddPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !connectSources.length) return
    event.preventDefault()
    event.stopPropagation()
    connectSession.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      sources: connectSources,
      pickerSources: pickerConnections,
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 忽略捕获不可用
    }
  }

  function handleAddPointerMove(event: PointerEvent<HTMLButtonElement>) {
    const session = connectSession.current
    if (!session || session.pointerId !== event.pointerId) return
    event.stopPropagation()
    if (!session.active && Math.hypot(event.clientX - session.startX, event.clientY - session.startY) < 5) return
    session.active = true
    const match = hitTestConnectTarget(event.clientX, event.clientY, session.pickerSources)
    onHoverMultiConnectTarget(match?.targetId ?? null)
    setConnectDrag({
      sources: session.sources,
      pointer: toOverlayPoint(event.clientX, event.clientY),
      match,
    })
  }

  function handleAddPointerUp(event: PointerEvent<HTMLButtonElement>) {
    const session = connectSession.current
    if (!session || session.pointerId !== event.pointerId) return
    event.stopPropagation()
    connectSession.current = null
    onHoverMultiConnectTarget(null)
    setConnectDrag(null)
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // 忽略释放失败
    }

    if (!session.active) {
      const rect = event.currentTarget.getBoundingClientRect()
      onOpenMultiPicker(rect.right + 24, rect.top + rect.height / 2, session.pickerSources)
      return
    }

    const finalMatch = hitTestConnectTarget(event.clientX, event.clientY, session.pickerSources)
    if (finalMatch && finalMatch.edges.length > 0) {
      onCommitMultiConnect(finalMatch.edges, finalMatch.targetTitle)
    } else {
      onOpenMultiPicker(event.clientX, event.clientY, session.pickerSources)
    }
  }

  function handleAddPointerCancel(event: PointerEvent<HTMLButtonElement>) {
    const session = connectSession.current
    if (!session || session.pointerId !== event.pointerId) return
    connectSession.current = null
    onHoverMultiConnectTarget(null)
    setConnectDrag(null)
  }

  const dragTargetPoint = connectDrag?.pointer

  return (
    <div ref={overlayRef} className="canvas-selection-overlay">
      <div className={`canvas-selection-frame${resizeScale !== null ? ' is-resizing' : ''}`} style={{ left, top, width, height }}>
        <button
          type="button"
          className="canvas-selection-corner nodrag nopan"
          aria-label="一起缩放选中的节点"
          title="拖动右下角一起放大或缩小选中节点，也可用方向键"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={finishResize}
          onPointerCancel={finishResize}
          onLostPointerCapture={finishResize}
          onKeyDown={handleResizeKeyDown}
        >
          <span aria-hidden="true">⌟</span>
        </button>
        {resizeScale !== null && (
          <span className="canvas-selection-scale-badge" role="status">
            {Math.round(resizeScale * 100)}%
          </span>
        )}
      </div>

      <div
        className={`canvas-selection-toolbar nodrag nopan${collapsedBar ? ' is-collapsed' : ''}`}
        role="toolbar"
        aria-label="多选节点操作"
        style={{ left: centerX, top: toolbarTop }}
      >
        {collapsedBar ? (
          <button type="button" className="canvas-selection-toggle" aria-label="展开多选操作栏" title="展开操作栏"
            onClick={() => setCollapsedBar(false)}>›</button>
        ) : (
          <>
            <button type="button" onClick={onArrange}><IconImageTool tool="grid" size={13} />整理</button>
            <button type="button" onClick={onGroup}><IconImageTool tool="groupFrame" size={13} />打组</button>
            <button type="button" disabled={!canFold} onClick={onFold}><IconLayers size={13} />折叠</button>
            <button type="button" disabled={!imagePaths.length} onClick={onRetouch}>
              <IconImageTool tool="generate" size={13} />产品精修
            </button>
            <button type="button" disabled={!imagePaths.length || action.busy}
              onClick={() => void action.run(async () => { await Promise.resolve(onDownload()) })}>
              <IconImageTool tool="download" size={13} />下载
            </button>
            <button type="button" className="canvas-selection-toggle" aria-label="收起多选操作栏" title="收起操作栏"
              onClick={() => setCollapsedBar(true)}>‹</button>
          </>
        )}
      </div>

      {connectSources.length > 0 && (
        <CanvasMagneticAddButton
          buttonClassName={`canvas-selection-add${connectDrag ? ' is-dragging' : ''}`}
          zoneClassName="canvas-selection-add-zone"
          ariaLabel={`从 ${connectSources.length} 个选中节点一起拖出连线或添加下游节点`}
          title={`按住拖出 ${connectSources.length} 条连线，或点击添加下游节点`}
          zoneStyle={{ left: left + width + 34, top: top + height / 2 }}
          dragging={Boolean(connectDrag)}
          onPointerDown={handleAddPointerDown}
          onPointerMove={handleAddPointerMove}
          onPointerUp={handleAddPointerUp}
          onPointerCancel={handleAddPointerCancel}
          onClick={(event) => {
            if (event.detail !== 0) return
            event.stopPropagation()
            const rect = event.currentTarget.getBoundingClientRect()
            onOpenMultiPicker(rect.right + 24, rect.top + rect.height / 2, pickerConnections)
          }}
        />
      )}

      {connectDrag && dragTargetPoint && (
        <div className="canvas-multi-connect-layer" aria-hidden="true">
          <svg className="canvas-multi-connect-svg">
            {connectDrag.sources.map((src) => {
              const [edgePath] = getBezierPath({
                sourceX: src.anchorX,
                sourceY: src.anchorY,
                sourcePosition: Position.Right,
                targetX: dragTargetPoint.x,
                targetY: dragTargetPoint.y,
                targetPosition: Position.Left,
              })
              return (
                <g key={src.nodeId}>
                  <path
                    d={edgePath}
                    className={`canvas-multi-connect-path${connectDrag.match ? ' is-snapped' : ''}`}
                  />
                  <circle cx={src.anchorX} cy={src.anchorY} r={4} className="canvas-multi-connect-dot" />
                </g>
              )
            })}
            <circle
              cx={dragTargetPoint.x}
              cy={dragTargetPoint.y}
              r={connectDrag.match ? 6 : 4.5}
              className={`canvas-multi-connect-tip${connectDrag.match ? ' is-snapped' : ''}`}
            />
          </svg>
          <span
            className={`canvas-multi-connect-badge${connectDrag.match ? ' is-snapped' : ''}`}
            style={{
              transform: `translate3d(${connectDrag.pointer.x + 14}px, ${connectDrag.pointer.y - 14}px, 0)`,
            }}
          >
            {connectDrag.match
              ? `松手连接 ${connectDrag.match.edges.length} 条线 → ${connectDrag.match.targetTitle}`
              : `已拖出 ${connectDrag.sources.length} 条连线 · 拖到目标节点或松手新建`}
          </span>
        </div>
      )}
    </div>
  )
}

export type BlueprintKind =
  | 'upload'
  | 'paint'
  | 'video'
  | 'ai_render'
  | 'one_click_clone'
  | 'color_restore'
  | 'camera_control'
  | 'group_box'
  | 'prompt_text'
  | 'reverse_prompt'
  | 'smart_storyboard'
  | 'batch_gen'
  | 'batch_loop'
  | 'smart_chat'
  | 'expert_team'
  | 'compare_slider'
  | 'sketch_board'
  | 'comfy_flow'
  | 'multi_table'
  | 'video_timeline'
  | 'product_guard'
  | 'local_fusion'
  | 'product_retouch'

export interface NodeCatalogEntry {
  kind: BlueprintKind
  icon: string
  title: string
  subtitle: string
  accent?: string
  engineType:
    | 'uploadNode'
    | 'paintNode'
    | 'chatNode'
    | 'promptNode'
    | 'group'
    | 'specialistNode'
}

function renderCatalogIcon(kind: BlueprintKind) {
  switch (kind) {
    case 'upload': return <IconUpload size={16} />
    case 'paint': return <IconPalette size={16} />
    case 'video': return <IconImageTool tool="video" size={16} />
    case 'ai_render': return <IconImageTool tool="generate" size={16} />
    case 'one_click_clone': return <IconImageTool tool="copy" size={16} />
    case 'color_restore': return <IconPalette size={16} />
    case 'camera_control': return <IconImageTool tool="camera" size={16} />
    case 'group_box': return <IconImageTool tool="groupFrame" size={16} />
    case 'prompt_text': return <IconImageTool tool="promptCursor" size={16} />
    case 'reverse_prompt': return <IconImageTool tool="scanText" size={16} />
    case 'smart_storyboard': return <IconImageTool tool="table" size={16} />
    case 'batch_gen': return <IconImageTool tool="copy" size={16} />
    case 'batch_loop': return <IconImageTool tool="batchQueue" size={16} />
    case 'smart_chat': return <IconImageTool tool="robot" size={16} />
    case 'expert_team': return <IconImageTool tool="flow" size={16} />
    case 'compare_slider': return <IconImageTool tool="compare" size={16} />
    case 'sketch_board': return <IconImageTool tool="pencil" size={16} />
    case 'comfy_flow': return <IconImageTool tool="workflow" size={16} />
    case 'multi_table': return <IconImageTool tool="table" size={16} />
    case 'video_timeline': return <IconImageTool tool="video" size={16} />
    case 'product_guard': return <IconImageTool tool="shield" size={16} />
    case 'local_fusion': return <IconImageTool tool="repair" size={16} />
    case 'product_retouch': return <IconImageTool tool="generate" size={16} />
  }
}

const NODE_CATALOG: NodeCatalogEntry[] = [
  {
    kind: 'upload',
    icon: '☁️',
    title: '上传节点',
    subtitle: '图片、影音、WPS / Office、PDF、XMind',
    engineType: 'uploadNode',
  },
  {
    kind: 'paint',
    icon: '🎨',
    title: '绘画',
    subtitle: '使用模型生成或编辑图片',
    engineType: 'paintNode',
  },
  {
    kind: 'video',
    icon: '🎞️',
    title: '视频',
    subtitle: '文生视频、图生视频和参考视频',
    accent: 'light-dark(#7c3aed, #c4a7ff)',
    engineType: 'specialistNode',
  },
  {
    kind: 'ai_render',
    icon: '✨',
    title: 'AI 渲染',
    subtitle: '白模、风格和产品参考，生成电商视觉',
    engineType: 'specialistNode',
  },
  {
    kind: 'one_click_clone',
    icon: '❐',
    title: '一键复刻',
    subtitle: '用商品图替换版式模板中的商品',
    engineType: 'specialistNode',
  },
  {
    kind: 'color_restore',
    icon: '🎨',
    title: '色彩还原',
    subtitle: '参考图调色，保留原有明暗',
    accent: 'light-dark(#0891b2, #67e8f9)',
    engineType: 'specialistNode',
  },
  {
    kind: 'camera_control',
    icon: '⌖',
    title: '视角控制',
    subtitle: '内置相机控制，参考图可传递到绘画',
    engineType: 'specialistNode',
  },
  {
    kind: 'group_box',
    icon: '⊞',
    title: '分组',
    subtitle: '把提示词、图片、循环收进同一组',
    engineType: 'group',
  },
  {
    kind: 'prompt_text',
    icon: '¶',
    title: '提示词',
    subtitle: '手写或用 LLM 生成文本',
    engineType: 'promptNode',
  },
  {
    kind: 'reverse_prompt',
    icon: '✦',
    title: '反推提示词',
    subtitle: '连接图片，一键生成生图提示词',
    engineType: 'specialistNode',
  },
  {
    kind: 'smart_storyboard',
    icon: '▦',
    title: '智能分镜',
    subtitle: '漫画、影视、绘本、电商与九宫格',
    engineType: 'specialistNode',
  },
  {
    kind: 'batch_gen',
    icon: '▤',
    title: '一键详情',
    subtitle: '规划并生成商品详情页、主图和 SKU 图',
    engineType: 'specialistNode',
  },
  {
    kind: 'batch_loop',
    icon: '⇄',
    title: '批量执行',
    subtitle: '循环执行绘画节点，生成多张图片',
    engineType: 'specialistNode',
  },
  {
    kind: 'smart_chat',
    icon: '🤖',
    title: '智能对话',
    subtitle: '持久分析节点；仅用于高级工作流',
    engineType: 'chatNode',
  },
  {
    kind: 'expert_team',
    icon: '品',
    title: '专家协作',
    subtitle: '在一个节点内连接多位 Skill 专家',
    engineType: 'specialistNode',
  },
  {
    kind: 'compare_slider',
    icon: '◫',
    title: '对比',
    subtitle: '滑动对比两张图片',
    engineType: 'specialistNode',
  },
  {
    kind: 'sketch_board',
    icon: '✒️',
    title: '手绘板',
    subtitle: '支持鼠绘、手写和数位板压感',
    engineType: 'specialistNode',
  },
  {
    kind: 'comfy_flow',
    icon: '☍',
    title: 'ComfyUI',
    subtitle: '调用本地工作流，接入上游素材',
    accent: 'light-dark(#ea580c, #ffad73)',
    engineType: 'specialistNode',
  },
  {
    kind: 'multi_table',
    icon: '田',
    title: '多维表格',
    subtitle: '整理商品、镜头和提示词数据',
    engineType: 'specialistNode',
  },
  {
    kind: 'video_timeline',
    icon: '🎬',
    title: '视频时间线',
    subtitle: VIDEO_TIMELINE_DESCRIPTION,
    engineType: 'specialistNode',
  },
  {
    kind: 'product_guard',
    icon: '🛡️',
    title: '产品保护',
    subtitle: '保护产品形状、文字和花纹',
    engineType: 'specialistNode',
  },
  {
    kind: 'local_fusion',
    icon: '⬚',
    title: '智能局部融合',
    subtitle: '修好局部，再无缝融回完整原图',
    engineType: 'specialistNode',
  },
  {
    kind: 'product_retouch',
    icon: '✦',
    title: '产品精修',
    subtitle: '连接商品图，优化材质、光影与清晰度',
    engineType: 'specialistNode',
  },
]

export interface RetouchUploadTask {
  input: TaskInput
  startedAt: number
  finishedAt?: number
  originalPath?: string
}

export interface UploadNodeData extends Record<string, unknown>, CanvasNodeResizeData {
  videoFrameSlot?: 'first' | 'last'
  groupImageSize?: typeof GROUP_IMAGE_SIZE
  path: string
  label: string
  cloneBatch?: CloneRun
  cloneResult?: CloneRunState
  retouchRunId?: string
  lastTaskId?: string
  retouchSubmissionError?: string
  retouchTask?: RetouchUploadTask
  running?: boolean
  onViewRetouch?: () => void
  onRetryRetouch?: () => void
  resultReplacements?: Record<string, string>
  onReplaceCloneResult?: (id: string, original: string, replacement: string) => void
  importedMedia?: ImportedMedia[]
  canDragImage?: boolean
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onDelete?: (id: string) => void
  onCrop?: (id: string, path: string, region: CanvasRegion) => Promise<void>
  onCreateMask?: (id: string, path: string, strokes: CanvasMaskStroke[]) => Promise<void>
  onEraseRegion?: (id: string, path: string, strokes: CanvasMaskStroke[]) => Promise<void>
  onExpandImage?: (id: string, path: string, input: CanvasExpansion) => Promise<void>
  onOpenOcr?: (id: string, path: string) => void
  onOpenSmartEdit?: (id: string, path: string) => void
  onRefineImage?: (id: string, path: string) => void
  onOpenLayers?: (id: string, path: string) => void
  onOpenLongSlices?: (id: string, path: string) => void
  onRemoveImageBackground?: (id: string, path: string) => Promise<void>
  onOutputImageGrid?: (id: string, paths: string[], layout?: CanvasGridLayout, splitGap?: number) => void
  onSaveBrush?: (id: string, path: string) => void
  onDetailRepair?: (id: string, path: string) => void
  onEditImage?: (id: string, path: string, repair: CanvasPerspectiveRepair) => Promise<void>
  canvasImages?: { path: string; label: string }[]
  onAddFromResult?: (id: string, left: number, top: number, sourceHandle?: string) => void
  composerInsets?: typeof DEFAULT_COMPOSER_INSETS
  uploadImages?: CanvasUploadItem[]
  uploadSelection?: string[]
  uploadLayout?: 'grid' | 'horizontal' | 'vertical'
  uploadFolded?: boolean
  dropTarget?: boolean
  groupCutoutBusy?: boolean
  onAppendUploads?: (id: string, paths: string[]) => void
  onManageUploads?: (id: string, patch: Partial<UploadNodeData>, resetSize?: boolean) => void
  onRemoveGroupBackground?: (id: string, paths: string[]) => Promise<void>
  onRetouchUploads?: (id: string) => void
}

export interface PromptNodeData extends Record<string, unknown>, CanvasNodeResizeData {
  text: string
  upstreamText?: string
  linkedImagePaths?: string[]
  referencePaths?: string[]
  pickCanvasImages?: PickCanvasImages
  collapsed?: boolean
  request?: string
  systemPrompt?: string
  textModel?: ModelConfig
  running?: boolean
  promptRunSignature?: string
  onRunPrompt?: (id: string) => Promise<void>
  onCancelPrompt?: (id: string) => void
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onDelete?: (id: string) => void
  onAddFromResult?: (id: string, left: number, top: number, sourceHandle?: string) => void
}

export interface ChatNodeData extends Record<string, unknown>, CanvasNodeResizeData {
  title?: string
  systemPrompt: string
  skillId?: string
  chatRun?: { status: 'succeeded' | 'failed' | 'cancelled'; seconds: number }
  chatStartedAt?: number
  activeRunId?: string
  chatRunSignature?: string
  userPrompt: string
  outputText: string
  reasoningText?: string
  thinkingActive?: boolean
  downstreamMode: 'text_and_image' | 'text_only'
  providerId: string
  model: string
  running?: boolean
  upstreamWaitingLabel?: string
  pendingUpstreamNames?: string[]
  linkedImagePaths?: string[]
  referencePaths?: string[]
  imageOrder?: string[]
  excludedLinkedPaths?: string[]
  multiTurn?: boolean
  maxContextTurns?: number
  temperature?: number
  maxTokens?: number
  turns?: ChatConversationTurn[]
  connected?: ConnectedInputs
  pickCanvasImages?: PickCanvasImages
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onAddFromResult?: (id: string, left: number, top: number, sourceHandle?: string) => void
  onRunChat?: (id: string) => void
  onCancelChat?: (id: string) => void
  onSpawnPaintFromChat?: (id: string) => void
  onDelete?: (id: string) => void
}

export interface PaintNodeData extends Record<string, unknown> {
  localTypography?: TaskParams['localTypography']
  groupImageSize?: typeof GROUP_IMAGE_SIZE
  title?: string
  subtitle?: string
  providerId: string
  model: string
  size: string
  ratioLabel?: string
  paintResolution?: PaintResolution
  doubaoDispatchModel?: string
  dreaminaCanvasResolution?: string
  flowImage?: TaskParams['flowImage']
  doubaoImage?: {model: string; ratio: string}
  paintRatio?: PaintRatioKey
  paintCustomWidth?: number
  paintCustomHeight?: number
  paintRatioW?: number
  paintRatioH?: number
  outputFormat?: TaskParams['outputFormat']
  n: number
  extraPrompt: string
  lastTaskId?: string
  activeTaskIds?: string[]
  batchPending?: boolean
  batchLoopSource?: BatchLoopSourceSummary
  onRunBatchLoop?: (batchId: string) => void
  onFocusNode?: (nodeId: string) => void
  // Only older saved canvases have separate result cards. Keep their positions and links.
  resultSplitTaskId?: string
  resultSplitNodeIds?: string[]
  resultTaskIndex?: number
  resultSplitFrom?: string
  renderResult?: boolean
  renderBasePrompt?: string
  retouchRunId?: string
  retouchSubmissionError?: string
  canvasExpansion?: NonNullable<TaskParams['canvasExpansion']> & { source: string; initialSize: string }
  paintSubmissionError?: string
  smartEdit?: Pick<SmartEdit, 'mask' | 'strokes'> & { source: string; aspectRatio: number; sourceSize?: PaintInputSize }
  gridSlices?: string[]
  gridSlicesFolded?: boolean
  gridSliceGap?: number
  expansionSubmissionError?: string
  comfyOutcome?: ComfyOutcome
  onUpdateComfyOutcome?: (next: ComfyOutcome) => void
  onRetryComfy?: () => void
  running?: boolean
  upstreamWaitingLabel?: string
  pendingUpstreamNames?: string[]
  referencePaths?: string[]
  imageOrder?: string[]
  excludedLinkedPaths?: string[]
  importedMedia?: ImportedMedia[]
  canDragImage?: boolean
  linkedImagePaths?: string[]
  canvasImages?: { path: string; label: string }[]
  pickCanvasImages?: PickCanvasImages
  upstreamText?: string
  quality?: TaskParams['quality']
  resultPath?: string
  resultReplacements?: Record<string, string>
  resultDisplayWidth?: number
  composerInsets?: typeof DEFAULT_COMPOSER_INSETS
  onCrop?: (id: string, path: string, region: CanvasRegion) => Promise<void>
  onCreateMask?: (id: string, path: string, strokes: CanvasMaskStroke[]) => Promise<void>
  onEraseRegion?: (id: string, path: string, strokes: CanvasMaskStroke[]) => Promise<void>
  onExpandImage?: (id: string, path: string, input: CanvasExpansion) => Promise<void>
  onOpenOcr?: (id: string, path: string) => void
  onOpenSmartEdit?: (id: string, path: string) => void
  onRefineImage?: (id: string, path: string) => void
  onOpenLayers?: (id: string, path: string) => void
  onOpenLongSlices?: (id: string, path: string) => void
  onRemoveImageBackground?: (id: string, path: string) => Promise<void>
  onOutputImageGrid?: (id: string, paths: string[], layout?: CanvasGridLayout, splitGap?: number) => void
  onSaveBrush?: (id: string, path: string) => void
  onDetailRepair?: (id: string, path: string) => void
  onEditImage?: (id: string, path: string, repair: CanvasPerspectiveRepair) => Promise<void>
  onAddFromResult?: (id: string, left: number, top: number) => void
  onViewRetouch?: () => void
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onRun?: (id: string) => void
  onDelete?: (id: string) => void
}

export interface SpecialistNodeData extends Record<string, unknown>, CanvasComfyData, CanvasComfyActions, CanvasNodeResizeData {
  kind: BlueprintKind
  title: string
  subtitle: string
  icon: string
  note: string
  hasComfyOutput?: boolean
  compareValue?: number
  linkedImagePaths?: string[]
  importedMedia?: ImportedMedia[]
  canDragImage?: boolean
  path?: string
  sketch?: import('./CanvasSketchBoard').Sketch
  onChange?: (id: string, patch: Record<string, unknown>, undoable?: boolean) => void
  onDelete?: (id: string) => void
}

export interface StoryboardScreenItem {
  code: string
  headline: string
  subline: string
  prompt: string
  ratio: string
  taskId?: string
}

export interface StoryboardNodeData extends Record<string, unknown> {
  title?: string
  screens: StoryboardScreenItem[]
  canDragImage?: boolean
  onChange?: (id: string, patch: Record<string, unknown>) => void
  onRunScreen?: (nodeId: string, screenIndex: number) => void
  onSpawnPaintFromScreen?: (nodeId: string, screenIndex: number) => void
  onDuplicateGroup?: (nodeId: string) => void
  onDelete?: (id: string) => void
}

const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

// One snapshot per image, even when several images came from the same gallery.
function screenInputEdges(graph: CanvasGraph, paths: Map<string, string[]>, batch: Node, target: string, images: string[], result?: string) {
  const origins = new Map<string, Edge>()
  for (const edge of graph.edges) {
    if (edge.target !== batch.id || edge.sourceHandle === 'archive' || edge.targetHandle === 'archive') continue
    const port = portType(edge.sourceHandle) ?? 'image'
    if (port !== 'image' && port !== 'mixed') continue
    const source = graph.nodes.find(node => node.id === edge.source)
    if (!source) continue
    const outputs = linkedGalleryPaths(source, batch) ?? collectOutputImages(source, graph.nodes, graph.edges, paths)
    for (const path of outputs) if (!origins.has(path)) origins.set(path, edge)
  }
  return [...new Set(images.map(path => path.trim()).filter(Boolean))].map((path): ScreenInputEdge => {
    const origin = path === result ? undefined : origins.get(path)
    return {
      id: crypto.randomUUID(), type: 'removable', screenInputPath: path,
      source: origin?.source ?? batch.id, sourceHandle: origin ? origin.sourceHandle : 'archive',
      target, targetHandle: 'archive',
    }
  })
}

const RemovableEdge = memo(function RemovableEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  data,
}: EdgeProps<Edge<{ onRemove: (edgeId: string) => void; dragging: boolean; offset?: number }>>) {
  const endpoints = { sourceX, sourceY, targetX, targetY }
  const offset = data?.offset ?? 0
  const bend = Math.max(60, (targetX - sourceX) / 2)
  const [edgePath, labelX, labelY] = offset
    ? [`M${sourceX},${sourceY} C${sourceX + bend},${sourceY + offset} ${targetX - bend},${targetY + offset} ${targetX},${targetY}`,
      (sourceX + targetX) / 2, (sourceY + targetY) / 2 + offset * 0.75]
    : data?.dragging
    ? getStraightPath(endpoints)
    : getBezierPath({ ...endpoints, sourcePosition, targetPosition })

  return (
    <>
      <BaseEdge path={edgePath} markerEnd={markerEnd} style={style} />
      <EdgeLabelRenderer>
        <button
          type="button"
          className="edge-remove-btn nodrag nopan"
          data-edge-id={id}
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
          }}
          title="断开连线"
          onClick={(e) => {
            e.stopPropagation()
            data?.onRemove(id)
          }}
        >
          ×
        </button>
      </EdgeLabelRenderer>
    </>
  )
})

function CanvasConnectionLine({ fromX, fromY, fromPosition, toX, toY, toPosition, connectionStatus }: ConnectionLineComponentProps) {
  const hasCardTarget = useContext(CardTargetContext)
  const [path] = getBezierPath({ sourceX: fromX, sourceY: fromY, sourcePosition: fromPosition,
    targetX: toX, targetY: toY, targetPosition: toPosition })
  const snapped = connectionStatus === 'valid' || hasCardTarget
  return <g className="canvas-connection-preview" aria-hidden="true">
    <path d={path} className={`react-flow__connection-path${snapped ? ' is-snapped' : ''}`} />
    {!snapped && <g transform={`translate(${toX}, ${toY})`}>
      <circle r={6} />
      <path d="M -2.5 0 H 2.5 M 0 -2.5 V 2.5" />
    </g>}
  </g>
}

const IMPORTED_IMAGE_EDGE = 520
const STITCH_RESULT_GAP = 40
const UPLOAD_IMAGE_MINIMUM = [48, 48] as const
const LONG_IMAGE_MIN_ASPECT = 1.8
const IMAGE_OUTPUT_HOVER_REACH = 80
const IMAGE_OUTPUT_HOVER_HALF_HEIGHT = 56

function uploadedImagePreviewSize(ratio: number, edge = IMPORTED_IMAGE_EDGE) {
  return {
    width: Math.max(UPLOAD_IMAGE_MINIMUM[0], Math.round(Math.min(edge, edge * ratio))),
    height: Math.max(UPLOAD_IMAGE_MINIMUM[1], Math.round(Math.min(edge, edge / ratio))),
  }
}

type RotationPreview = { path: string; rotation: CanvasImageRotation }
const emptyRotation: CanvasImageRotation = { quarterTurns: 0, flipHorizontal: false, flipVertical: false }

function imageRotationStyle(path: string, aspect: number, preview?: RotationPreview) {
  if (preview?.path !== path) return
  const { quarterTurns, flipHorizontal, flipVertical } = preview.rotation
  const scale = quarterTurns % 2 ? Math.min(aspect, 1 / aspect) : 1
  return { transform: `scale(${scale * (flipHorizontal ? -1 : 1)}, ${scale * (flipVertical ? -1 : 1)}) rotate(${quarterTurns * 90}deg)` }
}

function ImageOutputPort({ id, onAdd, empty }: {
  id: string
  onAdd?: UploadNodeData['onAddFromResult']
  empty?: boolean
}) {
  return <Handle id="image" type="source" position={Position.Right} title="输出图片"
    className={onAdd ? 'xm-handle canvas-image-output' : empty ? 'xm-handle canvas-comfy-unfilled-output' : 'xm-handle'}>
    {onAdd && <CanvasMagneticAddButton ariaLabel="从图片添加下游节点" onClick={event => {
      event.stopPropagation()
      const point = event.currentTarget.getBoundingClientRect()
      onAdd(id, point.right + 24, point.top + point.height / 2)
    }} />}
  </Handle>
}

function UploadedImageToolsOverlay({ id, path, originalPath, data, dragging, tallImage, onReplace, onPreviewRotation, partialResult }: {
  id: string
  path: string
  originalPath?: string
  data: UploadNodeData
  dragging?: boolean
  tallImage: boolean
  onReplace: (path: string) => void
  onPreviewRotation: (preview?: RotationPreview) => void
  partialResult?: boolean
}) {
  const { zoom } = useFloatingNodeMetrics(id, dragging)
  const safeZoom = Math.max(0.25, zoom)
  const gapPx = partialResult ? 10 : 12

  return <PaintResultTools key={path} id={id} path={path} originalPath={originalPath} data={data} tallImage={tallImage}
    onPreviewRotation={onPreviewRotation}
    style={{
      left: '50%',
      bottom: `calc(100% + ${gapPx / safeZoom}px)`,
      transform: `translateX(-50%) scale(${1 / safeZoom})`,
      transformOrigin: 'bottom center',
    }}
    onReplace={onReplace} />
}

function nodePreviewRequest(
  storeApi: ReturnType<typeof useStoreApi>,
  id: string,
  fallbackWidth: number,
  fallbackHeight: number,
  selected?: boolean,
  initialHint?: CanvasInitialViewportHint | null,
): { priority: CanvasPreviewPriority; maxEdge: number } {
  const state = storeApi.getState()
  const internal = state.nodeLookup.get(id)
  const width = internal?.measured.width ?? fallbackWidth
  const height = internal?.measured.height ?? fallbackHeight
  const useInitial = Boolean(initialHint && !initialHint.readyRef.current)
  const zoom = useInitial ? initialHint!.zoom : state.transform[2]
  const transform = useInitial && initialHint?.transform ? initialHint.transform : state.transform
  const maxEdge = pickCanvasPreviewEdge({
    displayWidth: width,
    displayHeight: height,
    zoom,
    devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
    selected,
  })
  if (selected) return { priority: 'high', maxEdge }
  if (!internal) return { priority: 'normal', maxEdge }
  const pos = internal.internals.positionAbsolute
  const viewportWidth = state.width || (typeof window !== 'undefined' ? window.innerWidth : 0)
  const viewportHeight = state.height || (typeof window !== 'undefined' ? window.innerHeight : 0)
  const inView = isFlowRectInViewport(
    { x: pos.x, y: pos.y, width, height },
    transform,
    { width: viewportWidth, height: viewportHeight },
    0,
  )
  return inView ? { priority: 'high', maxEdge } : { priority: 'low', maxEdge: CANVAS_PREVIEW_THUMB_EDGE }
}

function UploadedImageCard({ id, data, selected, dragging, parentId, baseSize, originalPath, onReplaceImage, onPreviewImage, deleteLabel = '删除上传节点' }:
  NodeProps<Node<UploadNodeData>> & {
    baseSize?: { width: number; height: number }; originalPath?: string; onReplaceImage?: (path: string) => void
    onPreviewImage?: (path: string) => void; deleteLabel?: string
  }) {
  const [rotationPreview, setRotationPreview] = useState<RotationPreview>()
  const cachedPreview = useWorkbench(state => state.canvasPreviewCache[data.path])
  const fallbackUrl = useWorkbench(state => state.imageCache[data.path])
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const storeApi = useStoreApi()
  const initialViewportHint = useContext(CanvasInitialViewportContext)
  const url = cachedPreview?.url ?? fallbackUrl
  const [preview, setPreview] = useState<{ path: string; dimensions?: [number, number]; failed?: boolean; failedUrl?: string }>()
  const action = useNodeAction()
  const updateNodeInternals = useUpdateNodeInternals()
  const dimensions: readonly [number, number] | undefined = cachedPreview?.width && cachedPreview?.height
    ? [cachedPreview.width, cachedPreview.height]
    : (preview?.path === data.path ? preview.dimensions : undefined)
  const failed = preview?.path === data.path && preview.failed && preview.failedUrl === url
  const ratio = dimensions ? dimensions[0] / dimensions[1] : 4 / 3
  const edge = data.videoFrameSlot ? 280 : data.cloneResult ? cloneResultSize(1).width : IMPORTED_IMAGE_EDGE
  const { width: defaultWidth, height: defaultHeight } = baseSize ?? (parentId ? data.groupImageSize ?? GROUP_IMAGE_SIZE : uploadedImagePreviewSize(ratio, edge))
  const label = data.label || fileName(data.path)
  const replace = onReplaceImage ?? ((path: string) => data.onChange?.(id, { path, label: fileName(path), importedMedia: undefined }))

  useEffect(() => {
    const request = nodePreviewRequest(storeApi, id, defaultWidth, defaultHeight, selected, initialViewportHint)
    if (previewSatisfiesEdge(cachedPreview, request.maxEdge)) return
    let active = true
    void ensureCanvasPreview(data.path, 'image', request).then(() => {
      const state = useWorkbench.getState()
      if (active && !state.canvasPreviewCache[data.path] && !state.imageCache[data.path]) setPreview({ path: data.path, failed: true })
    })
    return () => { active = false }
  }, [cachedPreview, data.path, defaultHeight, defaultWidth, ensureCanvasPreview, id, initialViewportHint, selected, storeApi])
  const inGroup = Boolean(parentId)
  useEffect(() => { updateNodeInternals(id) }, [id, selected, inGroup, updateNodeInternals])

  const picture = url && !failed && <CanvasZoomImage key={data.path} path={data.path} preview={cachedPreview}
    src={url} alt={label} className="upload-preview-img" draggable={false} decoding="async"
    data-canvas-image={data.canDragImage ? data.path : undefined}
    style={imageRotationStyle(data.path, ratio, selected ? rotationPreview : undefined)}
    onLoad={event => {
      if (cachedPreview?.width && cachedPreview?.height) return
      const { naturalWidth, naturalHeight } = event.currentTarget
      if (naturalWidth && naturalHeight) setPreview({ path: data.path, dimensions: [naturalWidth, naturalHeight] })
    }}
    onError={() => setPreview({ path: data.path, failed: true, failedUrl: url })} />
  const inMultiSelection = Boolean((data as Record<string, unknown>).inMultiSelection)
  const showSingleChrome = Boolean(selected && !inGroup && !inMultiSelection)
  return <div className={`paint-node-wrapper canvas-uploaded-image${data.cloneResult ? ' canvas-clone-result' : ''}${inGroup ? ' is-in-group' : ''}`}
    data-status={data.cloneResult?.state}
    style={data.cardSized && !inGroup ? undefined : { width: defaultWidth, height: defaultHeight }}>
    {data.cloneResult && <CloneRunBadge run={data.cloneResult} />}
    <ArchivedConnectionPorts data={data} />
    {!inGroup && <Handle id="image" type="target" position={Position.Left} title="输入图片" className="xm-handle" />}
    <div className="canvas-uploaded-surface">
      {data.videoFrameSlot && <span className="video-input-caption">{data.videoFrameSlot === 'first' ? '首帧' : '尾帧'}</span>}
      {picture ? onPreviewImage ? <button type="button" className="canvas-uploaded-preview-button"
        aria-label={`预览 ${label}`} aria-haspopup="dialog" data-preview-path={data.path}
        onClick={event => { if (event.detail === 0) onPreviewImage(data.path) }}
        onDoubleClick={event => { event.stopPropagation(); onPreviewImage(data.path) }}>{picture}</button> : picture
        : <div className="canvas-upload-preview-status nodrag">
          <span role="status">{failed ? '图片无法预览' : '正在读取图片…'}</span>
          {failed && <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
            const [path] = await api.pickCanvasFiles(false)
            if (path) replace(path)
          })}>更换素材</button>}
          <NodeError error={action.error} />
        </div>}
      {selected && picture && dimensions && !inMultiSelection &&
        <CanvasImageInfo path={data.path} width={dimensions[0]} height={dimensions[1]} />}
      {data.onViewRetouch && !inGroup && !inMultiSelection && <button type="button" className="canvas-retouch-result-origin nodrag nopan"
        title="查看产品精修节点" aria-label="查看产品精修节点" onClick={event => {
          event.stopPropagation()
          data.onViewRetouch?.()
        }}>产品精修</button>}
      {picture && onPreviewImage && !inMultiSelection && <button type="button"
        className={`canvas-uploaded-preview-btn nodrag nopan${selected ? ' has-delete' : ''}`}
        title="放大预览" aria-label={`放大预览 ${label}`} aria-haspopup="dialog"
        onClick={event => {
          event.stopPropagation()
          onPreviewImage(data.path)
        }}><IconImageTool tool="expand" size={12} /></button>}
      {selected && !inMultiSelection && <button type="button" className="canvas-uploaded-delete nodrag" aria-label={deleteLabel}
        onClick={() => data.onDelete?.(id)}><IconTrash size={12} /></button>}
    </div>
    {selected && <span className="canvas-uploaded-name" title={label}>{label}</span>}
    {!inGroup && <ImageOutputPort id={id} onAdd={inMultiSelection ? undefined : data.onAddFromResult} />}
    {showSingleChrome && url && !failed && <UploadedImageToolsOverlay id={id} path={data.path} originalPath={originalPath} data={data}
      dragging={dragging}
      tallImage={ratio <= 1 / LONG_IMAGE_MIN_ASPECT}
      onReplace={replace} onPreviewRotation={setRotationPreview} />}
    {showSingleChrome && data.onFirstResize && data.onSizeChange &&
      <CanvasNodeResize id={id} minimum={UPLOAD_IMAGE_MINIMUM} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}

const LayerOutputCard = memo(function LayerOutputCard(props: NodeProps<Node<CanvasLayerOutputData & Partial<UploadNodeData>>>) {
  const { id, data, selected } = props
  return (
    <div className={`canvas-layer-node-shell${selected ? ' is-selected' : ''}`} style={{ width: '100%', height: '100%' }}>
      <CanvasLayerOutput id={id} data={data} />
      {selected && data.onFirstResize && data.onSizeChange && (
        <CanvasNodeResize
          id={id}
          minimum={LAYER_OUTPUT_MINIMUM}
          onFirstChange={data.onFirstResize}
          onSizeChange={data.onSizeChange}
        />
      )}
    </div>
  )
}, areCanvasNodePropsEqual)

function PendingCloneUpload({ id, data, run, selected, dragging, onPreview }: NodeProps<Node<UploadNodeData>> & {
  run: CloneRunState; onPreview: (path: string) => void
}) {
  const [rotation, setRotation] = useState<RotationPreview>()
  const images = run.rows.flatMap(row => row.paths)
  const picked = data.uploadSelection?.find(path => images.includes(path))
  const active = picked ?? images[0]
  const original = run.rows.flatMap(row => row.task?.resultPaths ?? [])
    .find(path => (data.resultReplacements?.[path] ?? path) === active)
  function select(path: string) {
    data.onManageUploads?.(id, { uploadSelection: [path] })
  }
  return <CanvasClonePendingResult id={id} run={run} canDrag={data.canDragImage} onDelete={() => data.onDelete?.(id)}
    picked={picked} cardSized={data.cardSized} onSelect={select} onPreview={path => { select(path); onPreview(path) }}
    imageStyle={(path, aspect) => imageRotationStyle(path, aspect, selected ? rotation : undefined)}
    onAddOutput={data.onAddFromResult && ((x, y) => data.onAddFromResult?.(id, x, y))}>
    {selected && active && original && <UploadedImageToolsOverlay id={id} path={active} data={data} dragging={dragging}
      partialResult tallImage={false}
      onReplace={replacement => data.onReplaceCloneResult?.(id, original, replacement)} onPreviewRotation={setRotation} />}
    {selected && data.onFirstResize && data.onSizeChange && <CanvasNodeResize id={id} minimum={[320, 240]}
      onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </CanvasClonePendingResult>
}

function PendingRetouchUpload({ id, data, selected }: NodeProps<Node<UploadNodeData>>) {
  const task = useWorkbench(state => data.lastTaskId ? state.tasksById[data.lastTaskId] : undefined)
  const updateNodeInternals = useUpdateNodeInternals()
  const resubmitting = Boolean(data.running)
  const submissionError = retouchSubmissionErrorOf(data)
  const error = submissionError || task?.error
  const failed = !resubmitting && (task?.status === 'failed' || Boolean(submissionError))
  const cancelled = !resubmitting && task?.status === 'cancelled'
  const retryable = !resubmitting && (failed || cancelled || task?.status === 'succeeded')
  const waiting = !failed && !cancelled && (resubmitting || !task || task.status === 'queued' || task.status === 'running')
  const [nowMs, setNowMs] = useState(Date.now)
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [waiting])
  useEffect(() => { updateNodeInternals(id) }, [id, selected, failed, updateNodeInternals])

  const startedSec = task?.startedAt ?? data.retouchTask?.startedAt ?? Math.floor(nowMs / 1000)
  const runningSeconds = waiting ? Math.max(0, Math.floor(nowMs / 1000 - startedSec)) : 0
  const finishedElapsed = task?.startedAt ? Math.max(0, task.updatedAt - task.startedAt) : 0
  const elapsedMinutes = finishedElapsed >= 60 ? `${Math.floor(finishedElapsed / 60)}分` : ''
  const statusText = failed ? '生成失败'
    : resubmitting ? '正在提交精修…'
      : !task ? '正在读取任务…'
        : task.status === 'succeeded' ? '任务未返回图片'
          : task.status === 'running' ? '正在生成…'
            : STATUS_LABEL[task.status]
  const model = data.retouchTask?.input.model
  const inMultiSelection = Boolean((data as Record<string, unknown>).inMultiSelection)
  const showSingleChrome = Boolean(selected && !inMultiSelection)

  return <div
    className={`nx-node canvas-render-task-card is-retouch-result canvas-retouch-upload-pending${failed ? ' has-failed' : ''}`}
    style={data.cardSized ? undefined : { width: RENDER_RESULT_WIDTH, minHeight: RENDER_RESULT_WIDTH }}
    role="group"
    aria-label="产品精修上传节点"
  >
    <Handle id="image" type="target" position={Position.Left} title="精修来源" className="xm-handle" />
    <Handle id="image" type="source" position={Position.Right} title="输出图片"
      className={showSingleChrome ? 'xm-handle canvas-output-shortcut' : 'xm-handle'}>
      {showSingleChrome && <CanvasMagneticAddButton ariaLabel="从图片添加下游节点"
        onClick={event => {
          event.stopPropagation()
          const point = event.currentTarget.getBoundingClientRect()
          data.onAddFromResult?.(id, point.right + 24, point.top + point.height / 2)
        }} />}
    </Handle>
    <button type="button" className="node-close nodrag" aria-label="删除精修结果节点" onClick={() => data.onDelete?.(id)}>
      <IconTrash size={12} />
    </button>
    {failed && <span className="canvas-render-task-state">
      <IconImageTool tool="info" size={12} />
      运行失败 · {elapsedMinutes}{finishedElapsed % 60}秒
    </span>}
    {waiting ? <div className="canvas-comfy-elapsed">
      <progress aria-label={statusText} />
      <span aria-hidden="true">{runningSeconds}s</span>
    </div> : <span className="canvas-render-task-icon">
      {failed ? <IconX size={18} /> : <IconUpload size={18} />}
    </span>}
    <strong role="status">{statusText}</strong>
    {model && <span className="canvas-render-task-model">{model}</span>}
    {waiting && <small className="canvas-retouch-upload-hint">完成后自动转为上传图片节点</small>}
    <NodeError error={resubmitting ? undefined : error || undefined} />
    {retryable && data.onRetryRetouch && <>
      <small>可在原节点重试，或返回产品精修修改方案与模型</small>
      <button type="button" className="canvas-render-task-retry nodrag" disabled={resubmitting}
        onClick={() => data.onRetryRetouch?.()}>
        <IconRefresh size={16} />重新生成
      </button>
    </>}
    {data.onViewRetouch && !inMultiSelection && <button type="button" className="canvas-retouch-result-origin nodrag nopan"
      title="查看产品精修节点" aria-label="查看产品精修节点" onClick={event => {
        event.stopPropagation()
        data.onViewRetouch?.()
      }}>产品精修</button>}
    {showSingleChrome && data.onFirstResize && data.onSizeChange && <CanvasNodeResize id={id} minimum={[260, 260]}
      onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}

const UploadNodeCard = memo(function UploadNodeCard(props: NodeProps<Node<UploadNodeData>>) {
  const { id, data } = props
  const [preview, setPreview] = useState<string>()
  const previewFrom = useRef<string | undefined>(undefined)
  const items = canvasUploadItems(data)
  const partial = Boolean(data.cloneResult && data.cloneBatch?.finishedAt === undefined)
  const previewPaths = partial && data.cloneResult
    ? data.cloneResult.rows.flatMap(row => row.paths)
    : items.filter(item => canvasFileKind(item.path) === 'image').map(item => item.path)

  function originalOf(path: string) {
    return Object.entries(data.resultReplacements ?? {}).find(([, replacement]) => replacement === path)?.[0]
  }
  function openPreview(path: string) {
    previewFrom.current = path
    setPreview(path)
  }
  function closePreview() {
    setPreview(undefined)
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body || !previewFrom.current) return
      const node = document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
      const path = CSS.escape(previewFrom.current)
      node?.querySelector<HTMLButtonElement>(`button[data-preview-path="${path}"], button[data-canvas-image="${path}"]`)
        ?.focus({ preventScroll: true })
    })
  }

  const previewModal = preview && previewPaths.includes(preview) ? <CanvasNodeImageEditor id={id} data={data} path={preview}
    originalPath={originalOf(preview) ?? data.retouchTask?.originalPath}
    galleryPreview={{ paths: previewPaths, onSelect: setPreview, onClose: closePreview }} /> : null

  if (data.cloneResult) {
    const run = data.cloneResult
    return <>
      {partial ? <PendingCloneUpload {...props} run={run} onPreview={openPreview} />
        : items.length > 1 ? <CanvasUploadGallery {...props} items={items} onPreviewImage={openPreview} />
          : <UploadedImageCard {...props} onPreviewImage={openPreview} originalPath={originalOf(data.path)}
            onReplaceImage={replacement => data.onReplaceCloneResult?.(id, originalOf(data.path) ?? data.path, replacement)} />}
      {previewModal}
    </>
  }
  if (data.retouchTask && !data.path) {
    return <PendingRetouchUpload {...props} />
  }
  if (items.length > 1) return <>
    <CanvasUploadGallery {...props} items={items} onPreviewImage={openPreview} />
    {previewModal}
  </>
  if (data.path && canvasFileKind(data.path) === 'file') return <CanvasDocumentCard key={data.path} {...props} />
  if (data.path && canvasFileKind(data.path) === 'image' && !data.importedMedia?.length) {
    return <>
      <UploadedImageCard {...props} onPreviewImage={openPreview} originalPath={data.retouchTask?.originalPath} />
      {previewModal}
    </>
  }
  return <UploadPlaceholderCard {...props} />
}, areCanvasNodePropsEqual)

function UploadPlaceholderCard({ id, data }: NodeProps<Node<UploadNodeData>>) {
  const preview = useWorkbench(state => data.path ? state.canvasPreviewCache[data.path] : undefined)
  const fallback = useWorkbench(state => data.path ? state.imageCache[data.path] : undefined)
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const previewUrl = preview?.url ?? fallback
  const action = useNodeAction()
  const [selection, setSelection] = useState<{ path: string; region: CanvasRegion | null }>()
  const updateNodeInternals = useUpdateNodeInternals()
  const kind = data.path ? canvasFileKind(data.path) : 'image'
  useEffect(() => { updateNodeInternals(id) }, [id, kind, updateNodeInternals])
  const imported = data.importedMedia?.find((media) => media.path && media.path === data.path) ??
    (!data.path ? data.importedMedia?.[0] : undefined)
  const hasImage = kind === 'image' && Boolean(data.path || imported?.previewPath)
  const frameLabel = data.videoFrameSlot === 'first' ? '首帧' : data.videoFrameSlot === 'last' ? '尾帧' : ''
  const uploadHint = frameLabel ? '点击选择或拖入图片' : '点击 / 拖入图片、影音或策划文件'

  useEffect(() => {
    if (data.path && !imported && kind === 'image') {
      void ensureCanvasPreview(data.path)
    }
  }, [data.path, imported, ensureCanvasPreview, kind])

  async function handlePick() {
    const [first, ...rest] = frameLabel ? await api.pickImageFiles(false) : await api.pickCanvasFiles(!data.path && !imported)
    if (!first) return
    if (rest.length && data.onAppendUploads) data.onAppendUploads(id, [first, ...rest])
    else data.onChange?.(id, { path: first, label: fileName(first), importedMedia: undefined })
  }

  return (
    <div className="nx-node upload-node-card">
      <ArchivedConnectionPorts data={data} />
      {!data.path && (!imported || imported.missing) && (
        <Handle type="target" position={Position.Left} id="image" title="连接输入" className="xm-handle" />
      )}
      <div className="nx-node-header">
        <span>{frameLabel || '上传节点'}</span>
        <button
          type="button"
          className="node-close nodrag"
          aria-label="删除上传节点"
          title="删除上传节点"
          onClick={() => data.onDelete?.(id)}
        >
          <IconTrash size={12} />
        </button>
      </div>

      {data.path && kind !== 'image' && <div className="nodrag nopan"><NodeMedia path={data.path} /></div>}
      <button type="button" className={kind === 'image' ? `upload-dropzone nodrag nopan${hasImage ? ' has-image' : ''}` : 'canvas-upload-replace nodrag nopan'}
        onClick={() => void action.run(handlePick)} aria-label={hasImage || data.path ? '更换素材' : '选择素材'}>
        {kind !== 'image' ? '更换素材' :
        imported ? <CanvasImportedImage media={imported} className="upload-preview-img" canDrag={data.canDragImage} /> : data.path && previewUrl ? (
          <img src={previewUrl} alt={data.label} className="upload-preview-img" draggable={false} decoding="async"
            data-original-image={data.path} data-canvas-image={data.canDragImage ? data.path : undefined} />
        ) : hasImage ? <span>图片预览</span> : (
          <>
            <span className="upload-circle-icon"><IconUpload size={22} /></span>
            <strong>{frameLabel ? '添加' + frameLabel : '上传节点'}</strong>
            <span>{uploadHint}</span>
          </>
        )}
      </button>

      <div className="nx-node-foot" title={hasImage ? data.label || imported?.name : undefined}>
        {hasImage ? 'Image' : data.label || uploadHint}
      </div>
      {data.path && <div className="canvas-tool-row canvas-node-tools nodrag nopan">
        {kind === 'image' && <NodeDialog title="裁剪图片" button="裁剪">
          <div className="canvas-node-tools">
            <RegionPicker path={data.path} value={selection?.path === data.path ? selection.region ?? undefined : undefined}
              onChange={region => setSelection({ path: data.path, region })} />
            <button type="button" disabled={action.busy || selection?.path !== data.path || !selection.region}
              onClick={() => void action.run(async () => {
                if (selection?.region) await data.onCrop?.(id, data.path, selection.region)
              })}>生成裁剪图</button>
            <NodeError error={action.error} />
          </div>
        </NodeDialog>}
        <button type="button" disabled={action.busy} onClick={() => void action.run(async () => { await api.saveCanvasFiles([data.path]) })}>下载素材</button>
      </div>}
      <NodeError error={action.error} />
      {!!data.importedMedia?.length && (data.importedMedia.length > 1 || !imported) &&
        <details className="canvas-imported-details nodrag nopan">
          <summary>旧版素材 · {data.importedMedia.length}</summary>
          <CanvasImportedGallery media={data.importedMedia} canDrag={data.canDragImage} />
        </details>}

      {(data.path || imported || data.workflowImageOutput === true) && <Handle
        type="source"
        position={Position.Right}
        id={kind}
        className="xm-handle"
      />}
    </div>
  )
}

function CanvasSkillPicker({ onUse, button = 'Skill 库' }: { onUse: (prompt: string) => void; button?: string }) {
  const skills = useWorkbench(state => state.skills)
  const [query, setQuery] = useState('')
  const matches = skills.filter(skill => (skill.name + skill.description).toLowerCase().includes(query.trim().toLowerCase()))
  return <NodeDialog title="Skill 库" button={button} icon={<IconLibrary size={14} />}>
    <div className="canvas-node-tools">
      <input type="search" aria-label="搜索 Skill" placeholder="搜索 Skill" value={query} onChange={event => setQuery(event.target.value)} />
      <div className="paint-template-list">
        {matches.map(skill => <details key={skill.id}>
          <summary>{skill.name}</summary>
          {skill.description && <p>{skill.description}</p>}
          <pre>{skill.systemPrompt}</pre>
          <form method="dialog"><button type="submit" onClick={() => onUse(skill.systemPrompt)}>使用 Skill</button></form>
        </details>)}
        {!matches.length && <p className="muted">{skills.length ? '没有匹配的 Skill' : 'Skill 库为空'}</p>}
      </div>
    </div>
  </NodeDialog>
}

function CanvasSkillInstaller({ onInstalled }: { onInstalled: (systemPrompt: string, skillId: string) => void }) {
  const createSkill = useWorkbench(state => state.createSkill)
  const input = useRef<HTMLInputElement>(null)
  const action = useNodeAction()

  async function install(files: File[]) {
    const sources = files.filter(file => file.name.toLowerCase() === 'skill.md')
    if (!sources.length) throw new Error('所选文件夹没有 SKILL.md，请选择 Skill 所在的文件夹')
    const skills = await Promise.all(sources.map(async file => {
      if (file.size > 1024 * 1024) throw new Error(`${file.webkitRelativePath || file.name} 超过 1 MB`)
      const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      const header = source.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
      const name = header?.[1].match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^['"]|['"]$/g, '')
        || file.webkitRelativePath.split('/').at(-2) || '自定义 Skill'
      const description = header?.[1].match(/^description:\s*(.+)$/m)?.[1].trim().replace(/^['"]|['"]$/g, '')
      const systemPrompt = (header ? source.slice(header[0].length) : source).trim()
      if (!systemPrompt) throw new Error(`${name} 的 SKILL.md 缺少指令内容`)
      return { name, description, systemPrompt }
    }))
    let first: Skill | undefined
    for (const skill of skills) {
      const installed = await createSkill(skill)
      if (!installed) throw new Error(`无法安装 ${skill.name}，请查看应用提示后重试`)
      first ??= installed
    }
    if (first) onInstalled(first.systemPrompt, first.id)
  }

  return <>
    <input ref={input} type="file" hidden multiple {...({ webkitdirectory: '' } as Record<string, string>)}
      onChange={event => {
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        if (files.length) void action.run(() => install(files))
      }} />
    <button type="button" disabled={action.busy} className="tool-pill-btn" onClick={() => input.current?.click()}>
      <IconImageTool tool="replace" size={14} />{action.busy ? '安装中…' : '安装 Skill'}
    </button>
    <NodeError error={action.error} />
  </>
}

const PromptNodeCard = memo(function PromptNodeCard({ id, data, selected }: NodeProps<Node<PromptNodeData>>) {
  const prompts = useWorkbench(state => state.prompts)
  const providers = useWorkbench(state => state.providers)
  const skills = useWorkbench(state => state.skills)
  const [showLlm, setShowLlm] = useState(() => !!(data.request || data.systemPrompt))
  const [showSystem, setShowSystem] = useState(false)
  const [showSearch, setShowSearch] = useState(false)
  const [search, setSearch] = useState('')
  const [searchIndex, setSearchIndex] = useState(-1)
  const searchInput = useRef<HTMLInputElement>(null)
  const textArea = useRef<HTMLTextAreaElement>(null)
  const textId = useId()
  const action = useNodeAction()
  const chat = canvasChatOptions(providers, data.textModel)
  const running = action.busy || data.running
  const cancelButton = <button type="button" className="btn small" title="取消生成" aria-label="取消生成"
    onClick={() => data.onCancelPrompt?.(id)}>取消</button>
  const minimum = showLlm ? PROMPT_LLM_MINIMUM : canvasNodeMinimumSize('promptNode')
  const change = (patch: Partial<PromptNodeData>) => data.onChange?.(id, patch)
  const references = [...new Set([...(data.linkedImagePaths ?? []), ...(data.referencePaths ?? [])])]
  const skillName = skills.find(skill => skill.systemPrompt === data.systemPrompt)?.name
  const lower = (data.text ?? '').toLocaleLowerCase()
  const query = search.toLocaleLowerCase()
  const matches: number[] = []
  for (let at = query ? lower.indexOf(query) : -1; at >= 0; at = lower.indexOf(query, at + query.length)) matches.push(at)

  function moveMatch(step: number) {
    if (!matches.length || !textArea.current) return
    const next = searchIndex < 0 ? (step < 0 ? matches.length - 1 : 0) : (searchIndex + step + matches.length) % matches.length
    setSearchIndex(next)
    textArea.current.focus({ preventScroll: true })
    textArea.current.setSelectionRange(matches[next], matches[next] + search.length)
  }

  return <div className={`nx-node nx-prompt-node-card${showLlm && !data.collapsed ? ' is-llm' : ''}`}>
    <ArchivedConnectionPorts data={data} />
    <NodePorts inputs={['prompt-input']} outputs={['prompt']}
      onAddImageOutput={selected && data.onAddFromResult ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined} />
    <div className="canvas-prompt-fold-bar nodrag nopan" data-visible={selected || undefined}>
      <button type="button" className="canvas-prompt-fold" aria-expanded={!data.collapsed}
        onClick={() => change({ collapsed: !data.collapsed })}>
        <IconLayers size={14} />{data.collapsed ? '展开' : '收起'}
      </button>
      {data.collapsed && <button type="button" className="canvas-prompt-fold is-danger" aria-label="删除提示词节点"
        onClick={() => data.onDelete?.(id)}>
        <IconTrash size={13} />删除
      </button>}
    </div>
    <div className="nx-node-header">
      <span>提示词</span>
      <div className="canvas-tool-row nodrag">
        {running && (data.collapsed || !showLlm) && cancelButton}
        {!data.collapsed && <button type="button" className="btn small" aria-label="从画布选择参考图" onClick={() =>
          data.pickCanvasImages?.(data.referencePaths ?? [], 20, referencePaths => change({ referencePaths }))}>从画布选择</button>}
        <button type="button" className="node-close canvas-prompt-delete nodrag" aria-label="删除提示词节点" title="删除提示词节点"
          onClick={() => data.onDelete?.(id)}><IconTrash size={12} /></button>
      </div>
    </div>
    {data.collapsed ? <div className="canvas-prompt-summary">{data.text?.trim() || '提示词已收起'}</div>
      : <div className={`canvas-node-tools nodrag nopan${data.cardSized ? ' nowheel' : ''}`}>
      <div className="canvas-tool-row canvas-text-tools">
        <CanvasTemplatePicker label="模板库" templates={prompts} onUse={text => change({ text })} icon={<IconLibrary size={14} />} />
        <CanvasSkillPicker button={skillName || 'Skill 库'} onUse={systemPrompt => { change({ systemPrompt }); setShowLlm(true) }} />
        <CanvasSkillInstaller onInstalled={systemPrompt => { change({ systemPrompt }); setShowLlm(true) }} />
        <div className="canvas-tool-row canvas-prompt-actions">
          <button type="button" aria-expanded={showLlm} onClick={() => setShowLlm(value => !value)}>
            <IconImageTool tool="generate" size={13} />LLM
          </button>
          {showLlm && <button type="button" aria-expanded={showSystem} onClick={() => setShowSystem(value => !value)}>系统提示词</button>}
          <button type="button" aria-expanded={showSearch} onClick={() => setShowSearch(value => !value)}>
            <IconImageTool tool="search" size={13} />查找
          </button>
        </div>
      </div>
      {!!references.length && <div className="paint-ref-strip" aria-label="提示词参考图">
        {references.map((path, index) => <span key={path}><NodeImage path={path} label={`参考图 ${index + 1}`} />
          {data.referencePaths?.includes(path) && <button type="button" aria-label={`移除参考图 ${index + 1}`}
            onClick={() => change({ referencePaths: data.referencePaths?.filter(item => item !== path) })}>×</button>}</span>)}
      </div>}
      {showLlm && showSystem && <label>系统提示词<textarea value={data.systemPrompt ?? ''} rows={2}
        onChange={event => change({ systemPrompt: event.target.value })} /></label>}
      {showLlm && <label>处理要求<textarea value={data.request ?? ''} rows={2} placeholder="说明如何处理上游文本"
        onChange={event => change({ request: event.target.value })} /></label>}
      <div className="canvas-prompt-output">
        <label htmlFor={textId}>输出提示词</label>
        {showSearch && <div className="canvas-prompt-search">
          <IconImageTool tool="search" size={13} />
          <input ref={searchInput} type="search" aria-label="查找提示词内容" placeholder="查找提示词内容" autoFocus value={search}
            onChange={event => { setSearch(event.target.value); setSearchIndex(-1) }}
            onKeyDown={event => {
              if (event.key === 'Enter') { event.preventDefault(); moveMatch(event.shiftKey ? -1 : 1) }
              if (event.key === 'Escape') { event.stopPropagation(); setShowSearch(false) }
            }} />
          {query && <output aria-live="polite">{searchIndex >= 0 ? `${searchIndex + 1}/` : ''}{matches.length}</output>}
          <button type="button" aria-label="上一个匹配" title="上一个匹配" disabled={!matches.length} onClick={() => moveMatch(-1)}>↑</button>
          <button type="button" aria-label="下一个匹配" title="下一个匹配" disabled={!matches.length} onClick={() => moveMatch(1)}>↓</button>
          <button type="button" aria-label="清空查找" title="清空查找" onClick={() => {
            setSearch(''); setSearchIndex(-1); searchInput.current?.focus()
          }}><IconImageTool tool="eraser" size={12} /></button>
          <button type="button" aria-label="关闭查找" title="关闭查找" onClick={() => setShowSearch(false)}>×</button>
        </div>}
        <textarea id={textId} ref={textArea} rows={showLlm ? 7 : 3} value={data.text ?? ''}
          onChange={event => { change({ text: event.target.value, promptRunSignature: undefined }); setSearchIndex(-1) }} placeholder="输入提示词…" />
      </div>
      {showLlm && <div className="canvas-prompt-run">
        <ModelFields label="文本" layout="compact" providers={chat.providers} value={chat.selection} onChange={textModel => change({ textModel })} />
        {running ? cancelButton : <button type="button" className="primary"
          onClick={() => void action.run(async () => { await data.onRunPrompt?.(id) })}>运行</button>}
      </div>}
      <NodeError error={action.error} />
    </div>}
    {!data.collapsed && minimum && selected && data.onFirstResize && data.onSizeChange &&
      <CanvasNodeResize id={id} minimum={minimum} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}, areCanvasNodePropsEqual)

const ChatNodeCard = memo(function ChatNodeCard({ id, data, selected }: NodeProps<Node<ChatNodeData>>) {
  const allProviders = useWorkbench(state => state.providers)
  const skills = useWorkbench(state => state.skills)
  const [skillOpen, setSkillOpen] = useState(false)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const outputRef = useRef<HTMLTextAreaElement>(null)
  const activeSkill = skills.find(skill => skill.id === data.skillId)
  const selectSkill = (skillId?: string) => data.onChange?.(id, { skillId })
  const outputText = chatReplyText(data.outputText ?? '')
  const imageOnly = !outputText.trim() && Boolean(data.outputText?.trim())
  const chatStatus = data.running ? 'running' : imageOnly ? 'failed' : data.chatRun?.status
  const { providers, selection } = canvasChatOptions(allProviders, data)
  const activeProvider = providers.find(provider => provider.id === selection.providerId)
  const models = activeProvider?.models ?? []
  const orderedImages = useMemo(
    () =>
      resolveOrderedReferenceImages(
        data.linkedImagePaths,
        data.referencePaths,
        data.imageOrder,
        data.excludedLinkedPaths,
      ),
    [data.linkedImagePaths, data.referencePaths, data.imageOrder, data.excludedLinkedPaths],
  )
  const mode = data.downstreamMode ?? 'text_and_image'
  const files = data.connected?.file ?? []
  const connectedVideos = data.connected?.video ?? []
  const minimum = canvasNodeMinimumSize('chatNode')
  const multiTurn = Boolean(data.multiTurn)
  const maxContextTurns = data.maxContextTurns ?? DEFAULT_CHAT_CONTEXT_TURNS
  const turns = useMemo(() => (data.turns ?? []).map(turn => ({
    ...turn, reply: chatReplyText(turn.reply), reasoning: turn.reasoning && chatReplyText(turn.reasoning),
  })), [data.turns])
  const reasoningText = chatReplyText(data.reasoningText ?? '')
  const thinkingActive = Boolean(data.thinkingActive && data.running)

  useEffect(() => {
    if (!data.running) return
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [data.running])
  const elapsedSeconds =
    data.running && data.chatStartedAt ? Math.max(0, Math.floor((nowTick - data.chatStartedAt) / 1000)) : 0

  useEffect(() => {
    if (!data.running) return
    const el = outputRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [data.running, data.outputText])

  const handleRemoveImage = (targetPath: string) => {
    const nextRefs = (data.referencePaths ?? []).filter((path) => path !== targetPath)
    const isLinked = (data.linkedImagePaths ?? []).includes(targetPath)
    const nextExcluded = isLinked
      ? [...new Set([...(data.excludedLinkedPaths ?? []), targetPath])]
      : data.excludedLinkedPaths
    const nextOrder = orderedImages.filter((path) => path !== targetPath)
    data.onChange?.(id, {
      referencePaths: nextRefs,
      excludedLinkedPaths: nextExcluded,
      imageOrder: nextOrder,
    })
  }

  const handlePickCanvasImages = () => {
    data.pickCanvasImages?.(data.referencePaths ?? [], 20, (referencePaths) => {
      const pickedSet = new Set(referencePaths)
      const nextExcluded = (data.excludedLinkedPaths ?? []).filter((p) => !pickedSet.has(p))
      data.onChange?.(id, {
        referencePaths,
        excludedLinkedPaths: nextExcluded,
      })
    })
  }

  const handleClearOutput = () => {
    data.onChange?.(id, {
      outputText: '',
      reasoningText: '',
      thinkingActive: false,
      chatRunSignature: undefined,
    })
  }

  const handleClearHistory = () => {
    data.onChange?.(id, {
      turns: [],
      chatRunSignature: undefined,
    })
  }

  return (
    <div
      className={`nx-node chat-node-card${skillOpen ? ' is-skill-open' : ''}${activeSkill ? ' has-active-skill' : ''}`}
      data-chat-status={chatStatus}
    >
      {data.running && <span className="canvas-activity-border" aria-hidden="true" />}
      <ArchivedConnectionPorts data={data} />
      <NodePorts
        inputs={['chat-input']}
        outputs={['mixed']}
        separateOutputShortcut="mixed"
        onAddImageOutput={
          selected && data.onAddFromResult ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined
        }
      />

      <div className="nx-node-header">
        <div className="row chat-header-left">
          <span className="canvas-chat-heading">
            <IconChat size={15} />
            {data.title || '智能对话'}
          </span>
          {multiTurn && (
            <span className="chat-mode-tag" title={`多轮对话已开启（最多携带 ${maxContextTurns} 轮上下文）`}>
              {turns.length > 0 ? `多轮 · ${turns.length}` : '多轮'}
            </span>
          )}
        </div>
        <div className="row chat-header-right">
          {data.running ? (
            <div className="canvas-chat-run-status is-live" role="status" aria-live="polite">
              <i className="chat-live-dot" aria-hidden="true" />
              <span>
                {data.upstreamWaitingLabel
                  ? `${data.upstreamWaitingLabel} · ${formatChatElapsed(elapsedSeconds)}`
                  : `运行中 · ${formatChatElapsed(elapsedSeconds)}`}
              </span>
              <button
                type="button"
                className="chat-inline-stop nodrag"
                title="停止当前对话"
                aria-label="停止当前对话"
                onClick={() => data.onCancelChat?.(id)}
              >
                停止
              </button>
            </div>
          ) : (
            <>
              {chatStatus && (
                <span className="canvas-chat-run-status" role="status">
                  {chatStatus === 'succeeded' ? <IconCheck size={12} /> : <IconImageTool tool="info" size={12} />}
                  {chatStatus === 'succeeded'
                    ? `已完成 · ${formatChatElapsed(data.chatRun?.seconds ?? 0)}`
                    : chatStatus === 'cancelled'
                      ? `已停止 · ${formatChatElapsed(data.chatRun?.seconds ?? 0)}`
                      : `失败 · ${formatChatElapsed(data.chatRun?.seconds ?? 0)}`}
                </span>
              )}
              <button
                type="button"
                className="tool-pill-btn nodrag"
                aria-label="从画布选择参考图"
                onClick={handlePickCanvasImages}
              >
                从画布选择
              </button>
              <ChatParamsPopover
                multiTurn={multiTurn}
                maxContextTurns={maxContextTurns}
                temperature={data.temperature}
                maxTokens={data.maxTokens}
                onChange={(patch) => data.onChange?.(id, patch)}
              />
            </>
          )}
          <button
            type="button"
            className="node-close nodrag"
            aria-label="删除智能对话节点"
            title="删除智能对话节点"
            onClick={() => data.onDelete?.(id)}
          >
            <IconTrash size={12} />
          </button>
        </div>
      </div>

      <div className={`canvas-chat-fields${data.cardSized || skillOpen || activeSkill ? ' nowheel nopan nodrag' : ''}`}>
        {orderedImages.length > 0 && (
          <CanvasReferenceStrip
            images={orderedImages}
            onReorder={(imageOrder) => data.onChange?.(id, { imageOrder })}
            onRemove={handleRemoveImage}
          />
        )}
        {(files.length > 0 || connectedVideos.length > 0) && (
          <div className="canvas-tool-row chat-file-strip" aria-label="已连接文件与视频">
            {connectedVideos.map((path) => (
              <span key={path} title={`视频（运行时按时间抽帧分析）：${path}`}>
                视频 · {fileName(path)}
              </span>
            ))}
            {files.map((path) => (
              <span key={path} title={path}>
                {fileName(path)}
              </span>
            ))}
          </div>
        )}

        <div className="chat-tool-pills nodrag">
          <CanvasChatPromptLibrary
            current={data.systemPrompt === CHAT_SYSTEM_PLACEHOLDER ? '' : data.systemPrompt ?? ''}
            onApply={(systemPrompt) => data.onChange?.(id, { systemPrompt })}
          />

          <button
            type="button"
            className="tool-pill-btn"
            aria-expanded={skillOpen}
            onClick={() => setSkillOpen((open) => !open)}
          >
            <IconLibrary size={14} />Skill 库
          </button>

          <CanvasSkillInstaller onInstalled={(_systemPrompt, skillId) => selectSkill(skillId)} />
        </div>

        {skillOpen && <CanvasChatSkillLibrary activeId={data.skillId} onUse={selectSkill} />}
        {activeSkill && (
          <div className="canvas-chat-active-skill">
            <IconImageTool tool="flow" size={13} />
            <span>{activeSkill.name}</span>
            <button type="button" aria-label={`取消调用 ${activeSkill.name}`} onClick={() => selectSkill()}>
              ×
            </button>
          </div>
        )}

        {multiTurn && turns.length > 0 && (
          <ChatHistoryDisclosure
            turns={turns}
            onClear={handleClearHistory}
            onReusePrompt={(prompt) => data.onChange?.(id, { userPrompt: prompt })}
          />
        )}

        <label className="xm-field chat-meta-field">
          <span>元提示词</span>
          <textarea
            className="nodrag gray-box"
            rows={2}
            value={data.systemPrompt === CHAT_SYSTEM_PLACEHOLDER ? '' : data.systemPrompt ?? ''}
            onChange={(e) => data.onChange?.(id, { systemPrompt: e.target.value })}
            placeholder={CHAT_SYSTEM_PLACEHOLDER}
          />
        </label>

        <label className="xm-field chat-request-field">
          <span>{multiTurn && turns.length > 0 ? '继续追问 / 用户要求' : '用户要求'}</span>
          <textarea
            className="nodrag gray-box"
            rows={2}
            value={data.userPrompt ?? ''}
            onChange={(e) => data.onChange?.(id, { userPrompt: e.target.value })}
            placeholder={
              multiTurn && turns.length > 0
                ? '输入追问内容，将自动结合上文继续对话…'
                : '输入要求，或连接文件 / 提示词 / 智能对话节点'
            }
          />
        </label>

        {(reasoningText.trim() || thinkingActive) && (
          <ChatReasoningDisclosure reasoning={reasoningText} thinkingActive={thinkingActive} />
        )}

        <div className="xm-field chat-result-field">
          <div className="chat-field-header">
            <label htmlFor={`chat-output-${id}`}>输出内容</label>
            <ChatOutputToolbar
              outputText={outputText}
              reasoning={reasoningText}
              running={Boolean(data.running)}
              onClear={handleClearOutput}
              onSpawnPaint={data.onSpawnPaintFromChat ? () => data.onSpawnPaintFromChat?.(id) : undefined}
            />
          </div>
          <textarea
            ref={outputRef}
            id={`chat-output-${id}`}
            className="nodrag white-box"
            rows={6}
            value={imageOnly ? '' : outputText}
            onChange={(e) => data.onChange?.(id, { outputText: e.target.value, chatRunSignature: undefined })}
            placeholder={data.running ? '正在流式生成中…' : imageOnly ? CHAT_IMAGE_ONLY : '运行后输出到这里'}
          />
        </div>

        <div className="row between canvas-chat-output">
          <div className="row">
            <span className="muted">下游输出</span>
            <div className="mode-toggle nodrag">
              <button
                type="button"
                className={mode === 'text_and_image' ? 'active' : ''}
                aria-pressed={mode === 'text_and_image'}
                onClick={() => data.onChange?.(id, { downstreamMode: 'text_and_image' })}
              >
                文本 + 图片
              </button>
              <button
                type="button"
                className={mode === 'text_only' ? 'active' : ''}
                aria-pressed={mode === 'text_only'}
                onClick={() => data.onChange?.(id, { downstreamMode: 'text_only' })}
              >
                T 仅文本
              </button>
            </div>
          </div>
          <span className="muted">
            {orderedImages.length > 0 ? `参考图 ${orderedImages.length} 张` : '当前无可传图片'}
          </span>
        </div>

        <div className="chat-bottom-bar nodrag">
          <select
            aria-label="对话平台"
            value={activeProvider?.id ?? ''}
            disabled={!providers.length || data.running}
            onChange={(e) => {
              const p = providers.find((item) => item.id === e.target.value)
              data.onChange?.(id, {
                providerId: e.target.value,
                model: p?.models[0] ?? '',
              })
            }}
          >
            {providers.length === 0 && <option value="">选择平台…</option>}
            <ProviderSelectOptions providers={providers} />
          </select>

          {models.length > 0 ? (
            <select
              aria-label="对话模型"
              value={selection.model}
              disabled={data.running}
              onChange={(e) => data.onChange?.(id, { model: e.target.value })}
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          ) : (
            <input
              aria-label="对话模型"
              value={selection.model}
              disabled={!activeProvider || data.running}
              onChange={(e) => data.onChange?.(id, { model: e.target.value })}
              placeholder="模型名称"
            />
          )}

          {data.running ? (
            <button
              type="button"
              className="btn chat-stop-btn"
              title="停止当前运行"
              onClick={() => data.onCancelChat?.(id)}
            >
              ■ 停止
            </button>
          ) : (
            <button
              type="button"
              className="btn dark-run"
              title="运行智能对话（Ctrl+Enter）"
              onClick={() => data.onRunChat?.(id)}
            >
              ▷ 运行
            </button>
          )}
        </div>
      </div>

      {minimum && data.onFirstResize && data.onSizeChange && (
        <CanvasNodeResize id={id} minimum={minimum} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />
      )}
    </div>
  )
}, areCanvasNodePropsEqual)

function PaintResultTools({ id, path, originalPath, data, onReplace, onPreviewRotation, style, tallImage, gridImages, gridFold, downloadPaths, svgPath }: {
  id: string; path: string; originalPath?: string
  data: Pick<PaintNodeData, 'canvasImages' | 'onChange' | 'onCrop' | 'onCreateMask' | 'onDetailRepair' | 'onEditImage' | 'onSaveBrush' | 'onEraseRegion' | 'onExpandImage' | 'onOpenOcr' | 'onOpenSmartEdit' | 'onRefineImage' | 'onOpenLayers' | 'onOpenLongSlices' | 'onRemoveImageBackground' | 'onOutputImageGrid' | 'gridSliceGap'>
    & { providerId?: string; model?: string; groupCutoutBusy?: boolean }
  onReplace: (path: string) => void
  onPreviewRotation: (preview?: RotationPreview) => void
  style: CSSProperties
  tallImage: boolean
  gridImages?: string[]
  gridFold?: { folded: boolean; toggle: () => void }
  downloadPaths?: string[]
  svgPath?: string
}) {
  const toolbar = useRef<HTMLDivElement>(null)
  const imageEditor = useRef<CanvasImageEditorHandle>(null)
  const settings = useRef<HTMLDialogElement>(null)
  const settingsTrigger = useRef<HTMLButtonElement>(null)
  const settingsId = useId()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [compressionOpen, setCompressionOpen] = useState(false)
  const [vectorOpen, setVectorOpen] = useState(false)
  const [rotation, setRotation] = useState<CanvasImageRotation>()
  const rotating = !!rotation
  const showLongSlices = tallImage && !!data.onOpenLongSlices
  const action = useNodeAction()
  const pushToast = useWorkbench(state => state.pushToast)

  useEffect(() => {
    const bar = toolbar.current
    if (!bar || 'focusGroup' in HTMLElement.prototype) return
    const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>(':scope > button'))
    function focusButton(active: HTMLButtonElement) {
      for (const button of buttons) button.tabIndex = button === active ? 0 : -1
    }
    function handleFocus(event: FocusEvent) {
      if (event.target instanceof HTMLButtonElement && buttons.includes(event.target)) focusButton(event.target)
    }
    function handleKey(event: globalThis.KeyboardEvent) {
      const current = buttons.indexOf(event.target as HTMLButtonElement)
      if (current === -1) return
      const direction = bar && getComputedStyle(bar).direction === 'rtl' ? -1 : 1
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
        event.key === 'ArrowLeft' ? current - direction : event.key === 'ArrowRight' ? current + direction : undefined
      if (index === undefined) return
      event.preventDefault()
      event.stopPropagation()
      buttons[(index + buttons.length) % buttons.length].focus()
    }
    if (buttons[0]) focusButton(buttons[0])
    bar.addEventListener('focusin', handleFocus)
    bar.addEventListener('keydown', handleKey)
    return () => {
      bar.removeEventListener('focusin', handleFocus)
      bar.removeEventListener('keydown', handleKey)
    }
  }, [rotating, showLongSlices])

  useEffect(() => () => onPreviewRotation(undefined), [onPreviewRotation])

  function startTool(run: () => void) {
    const panel = settings.current
    if (panel?.open) panel.close()
    else panel?.hidePopover()
    settingsTrigger.current?.focus({ preventScroll: true })
    run()
  }

  function openEditor(mode: CanvasImageEditorMode) {
    startTool(() => imageEditor.current?.open(mode))
  }

  function editRotation(next?: CanvasImageRotation) {
    setRotation(next)
    onPreviewRotation(next ? { path, rotation: next } : undefined)
  }

  const rotationButtons = rotation && [
    { label: '上下镜像', icon: 'flipVertical', next: { ...rotation, flipVertical: !rotation.flipVertical } },
    { label: '左右镜像', icon: 'flipHorizontal', next: { ...rotation, flipHorizontal: !rotation.flipHorizontal } },
    { label: '向左 90°', icon: 'rotateLeft', next: { quarterTurns: (rotation.quarterTurns + 3) % 4, flipHorizontal: rotation.flipVertical, flipVertical: rotation.flipHorizontal } },
    { label: '向右 90°', icon: 'rotateRight', next: { quarterTurns: (rotation.quarterTurns + 1) % 4, flipHorizontal: rotation.flipVertical, flipVertical: rotation.flipHorizontal } },
  ] as const

  return <div className="paint-result-actions nodrag nopan nowheel" style={style}>
    <div className={`paint-result-toolbar${gridFold ? ' is-grid-slice-toolbar' : ''}${rotating ? ' canvas-rotation-toolbar' : ''}`}
      ref={toolbar} role="toolbar" aria-label={rotating ? '旋转图片' : '图片操作'} {...{ focusgroup: 'toolbar wrap' }}
      onKeyDown={event => {
        if (rotating && event.key === 'Escape') {
          event.stopPropagation()
          if (!action.busy) editRotation()
          return
        }
        if (event.target instanceof HTMLButtonElement && event.target.parentElement === event.currentTarget &&
          ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key)) event.stopPropagation()
      }}>
      {rotation && rotationButtons ? <>
        <button type="button" aria-label="关闭旋转" title="关闭旋转" autoFocus disabled={action.busy} onClick={() => editRotation()}><IconX size={15} /></button>
        {rotationButtons.map(({ label, icon, next }) => <button type="button" key={label} aria-label={label} title={label}
          disabled={action.busy} onClick={() => editRotation(next)}><IconImageTool tool={icon} /></button>)}
        <button type="button" className="canvas-rotation-save" disabled={action.busy} onClick={() => void action.run(async () => {
          const result = await api.editCanvasImage({ operation: 'rotate', source: path, ...rotation })
          editRotation()
          onReplace(result)
          pushToast({ title: '已保存旋转结果', body: '', tone: 'success' })
        })}><IconImageTool tool="save" />{action.busy ? '保存中…' : '保存'}</button>
      </> : <>
      {gridFold && <button type="button" aria-expanded={!gridFold.folded} onClick={gridFold.toggle}>
        <IconLayers size={14} />{gridFold.folded ? '展开' : '折叠'}</button>}
      <button type="button" aria-disabled={action.busy} onClick={() => void action.run(async () => {
        const [replacement] = await api.pickImageFiles(false)
        if (replacement) onReplace(replacement)
      })}><IconImageTool tool="replace" />替换</button>
      <CanvasNodeImageEditor id={id} data={data} path={path} originalPath={originalPath} editorRef={imageEditor}
        gridImages={gridImages} gridGap={data.gridSliceGap}
        preferred={{ providerId: data.providerId, model: data.model }} />
      {showLongSlices && <button type="button" aria-haspopup="dialog" onClick={() => data.onOpenLongSlices?.(id, path)}>
        <IconImageTool tool="crop" />长图切片</button>}
      <button type="button" disabled={!data.onDetailRepair || action.busy} onClick={() => data.onDetailRepair?.(id, path)}>
        <IconImageTool tool="repair" />局部修复</button>
      <button type="button" aria-haspopup="dialog" disabled={!data.onOpenSmartEdit || action.busy}
        onClick={() => data.onOpenSmartEdit?.(id, path)}><IconImageTool tool="edit" />智能改图</button>
      <button ref={settingsTrigger} type="button" popoverTarget={settingsId} aria-expanded={settingsOpen} aria-haspopup="dialog"
        onClick={() => {
          const panel = settings.current
          if (panel && typeof panel.showPopover !== 'function') { panel.showModal(); setSettingsOpen(true) }
        }}><IconImageTool tool="settings" />设置</button>
      <button type="button" aria-disabled={action.busy} onClick={() => void action.run(async () => {
        await api.saveCanvasFiles(downloadPaths ?? [path])
      })}><IconImageTool tool="download" />下载</button>
      {svgPath && <button type="button" aria-disabled={action.busy} title="下载分层 SVG"
        aria-label="下载分层 SVG" onClick={() => void action.run(async () => {
          await api.saveCanvasFiles([svgPath])
        })}><IconImageTool tool="download" />SVG</button>}
      </>}
    </div>
    <dialog ref={settings} id={settingsId} popover="auto" aria-label="图片设置" className="canvas-image-settings nodrag nopan nowheel"
      onBeforeToggle={event => setSettingsOpen(event.newState === 'open')} onClose={() => setSettingsOpen(false)}
      onKeyDown={event => event.stopPropagation()}>
      <button type="button" disabled={!data.onRemoveImageBackground || action.busy || data.groupCutoutBusy}
        onClick={() => startTool(() => void action.run(async () => { await data.onRemoveImageBackground?.(id, path) }))}>
        <IconImageTool tool="eraser" />去背景</button>
      <button type="button" onClick={() => startTool(() => data.onRefineImage?.(id, path))} disabled={!data.onRefineImage}>
        <IconImageTool tool="edit" />产品精修</button>
      <button type="button" onClick={() => startTool(() => setCompressionOpen(true))} aria-haspopup="dialog">
        <IconImageTool tool="compress" />压缩体积</button>
      <button type="button" onClick={() => startTool(() => data.onOpenLongSlices?.(id, path))} disabled={!data.onOpenLongSlices} aria-haspopup="dialog">
        <IconImageTool tool="crop" />长图切片</button>
      <button type="button" onClick={() => startTool(() => editRotation(emptyRotation))}><IconImageTool tool="rotateRight" />旋转</button>
      <button type="button" onClick={() => openEditor('expand')} disabled={!data.onExpandImage}><IconImageTool tool="expand" />扩图</button>
      <button type="button" onClick={() => startTool(() => data.onOpenLayers?.(id, path))} disabled={!data.onOpenLayers}><IconLayers size={15} />AI 分层</button>
      <button type="button" onClick={() => openEditor('erase')} disabled={!data.onEraseRegion}><IconImageTool tool="eraser" />抹除</button>
      <button type="button" onClick={() => openEditor('mask')} disabled={!data.onCreateMask}><IconImageTool tool="repair" />蒙版</button>
      <button type="button" onClick={() => startTool(() => data.onOpenOcr?.(id, path))}
        disabled={!data.onOpenOcr}><IconImageTool tool="text" />OCR 改字</button>
      <button type="button" onClick={() => openEditor('brush')} disabled={!data.onSaveBrush}><IconImageTool tool="brush" />画笔</button>
      <button type="button" onClick={() => openEditor('grid')} disabled={!data.onOutputImageGrid}><IconImageTool tool="grid" />宫格切分</button>
      <button type="button" onClick={() => startTool(() => setVectorOpen(true))} aria-haspopup="dialog"><IconImageTool tool="vector" />矢量</button>
    </dialog>
    {compressionOpen && <CanvasImageCompression path={path} onClose={() => setCompressionOpen(false)} onSave={onReplace} />}
    {vectorOpen && <CanvasImageVector path={path} onClose={() => setVectorOpen(false)} />}
    <NodeError error={action.error} />
  </div>
}

function retouchSubmissionErrorOf(data: Pick<PaintNodeData, 'running' | 'retouchRunId' | 'retouchSubmissionError' | 'lastTaskId'>) {
  if (data.running || !data.retouchRunId) return
  return data.retouchSubmissionError || (!data.lastTaskId ? '未能确认精修任务已提交，请重试' : undefined)
}

function paintSubmissionError(data: PaintNodeData) {
  if (data.running) return
  if (data.canvasExpansion) return data.expansionSubmissionError || (!data.lastTaskId ? '未能确认扩图任务已提交，请重试' : undefined)
  return data.paintSubmissionError || retouchSubmissionErrorOf(data)
}

function paintFailureStatus(task?: Task) {
  const label = task?.status === 'cancelled' ? '已取消' : '运行失败'
  if (task?.startedAt == null) return label
  const elapsed = Math.max(0, task.updatedAt - task.startedAt)
  const minutes = elapsed >= 60 ? `${Math.floor(elapsed / 60)}分` : ''
  return `${label} · ${minutes}${elapsed % 60}秒`
}

function RenderTaskCard({ id, data, task, selected, width, resizeControl, grouped }: {
  id: string; data: PaintNodeData; task?: Task; selected?: boolean; width: number; resizeControl?: ReactNode; grouped?: boolean
}) {
  const retouch = Boolean(data.retouchRunId)
  const expansion = Boolean(data.canvasExpansion)
  const smart = data.smartEdit
  const painting = !data.renderResult
  const resubmitting = (retouch || expansion || smart) && data.running
  const submissionError = paintSubmissionError(data)
  const error = submissionError || task?.error
  const failed = !resubmitting && (task?.status === 'failed' || Boolean(submissionError))
  const cancelled = !failed && !resubmitting && task?.status === 'cancelled'
  const paintCancelled = painting && cancelled
  const showError = failed || paintCancelled
  const [imageWidth, imageHeight] = parsePaintSize(submissionError ? data.size : task?.params.size ?? data.size)
  const paintHeight = imageWidth && imageHeight ? Math.min(640, width * imageHeight / imageWidth) : width
  const retryable = !resubmitting && (failed || cancelled || retouch && task?.status === 'succeeded')
  const status = failed ? '生成失败' : resubmitting ? smart ? '正在提交改图…' : expansion ? '正在提交扩图…' : '正在提交精修…'
    : !task ? '正在读取任务…' : task.status === 'succeeded' ? '任务未返回图片'
      : task.status === 'running' ? '正在生成…' : STATUS_LABEL[task.status]
  const elapsed = task?.startedAt ? Math.max(0, task.updatedAt - task.startedAt) : 0
  const compact = expansion || Boolean(smart && failed)
  const elapsedMinutes = !retouch && !compact || elapsed >= 60 ? `${Math.floor(elapsed / 60)}分` : ''
  const waiting = !failed && !cancelled && (resubmitting || !task || task.status === 'queued' || task.status === 'running')
  const renderProgress = usePaintProgress({
    busy: waiting,
    task,
    upstreamWaitingLabel: data.upstreamWaitingLabel,
  })
  const title = data.title ?? (painting ? '绘画' : '渲染结果')
  const model = showError && !submissionError ? task?.model || data.model : data.model
  const failureStatus = painting ? paintFailureStatus(submissionError ? undefined : task)
    : `运行失败${elapsed > 0 || retouch || compact ? ` · ${elapsedMinutes}${elapsed % 60}秒` : ''}`
  return <div className={`nx-node canvas-render-task-card${showError ? ' has-failed' : ''}${retouch ? ' is-retouch-result' : ''}${compact ? ' is-expansion-task' : ''}${painting ? ' is-paint-failure' : ''}${grouped ? ' is-grouped' : ''}${waiting ? ' is-waiting-preview' : ''}${waiting && smart ? ' is-smart-edit-waiting' : ''}`}
    style={{ width, minHeight: painting && !grouped ? Math.max(300, paintHeight) : waiting && smart ? Math.max(168, Math.min(540, width / smart.aspectRatio)) : undefined }} role="group" aria-label={title}>
    {waiting && <span className="canvas-activity-border" aria-hidden="true" />}
    <Handle type="target" position={Position.Left} id="paint-input" className="xm-handle"
      title={retouch ? '精修来源' : '输入图片或提示词'} />
    <button type="button" className="node-close nodrag" aria-label={`删除${title}节点`} onClick={() => data.onDelete?.(id)}>
      <IconTrash size={12} />
    </button>
    {showError && <span className="canvas-render-task-state">
      {(painting || retouch || compact) && <IconImageTool tool="info" size={12} />}
      {failureStatus}
    </span>}
    {waiting ? (
      <PaintProgressPanel progress={renderProgress} />
    ) : (
      <>
        <span className="canvas-render-task-icon">{showError ? <IconX size={18} /> : <IconImageTool tool="generate" size={18} />}</span>
        <strong role={showError ? undefined : 'status'}>{paintCancelled ? '已取消' : status}</strong>
        {model && <span className="canvas-render-task-model">{model}</span>}
        <NodeError error={paintCancelled ? '已取消生图。如果请求已到达平台，平台仍可能继续执行或计费'
          : failed ? imageTaskFailureReason(error) : resubmitting ? undefined : error || undefined} />
        {retryable && <>
          <small>{painting ? '可修改参数后重新生成' : '可修改参数后重新生成，结果会更新到当前节点'}</small>
          <button type="button" className="canvas-render-task-retry nodrag" disabled={data.running}
            onClick={() => data.onRun?.(id)}><IconRefresh size={16} />重新生成</button>
        </>}
      </>
    )}
    {(expansion || smart || painting) && <Handle type="source" position={Position.Right} id="image" title="输出图片"
      className={painting ? 'xm-handle canvas-comfy-unfilled-output' : selected ? 'xm-handle canvas-output-shortcut' : 'xm-handle'}>
      {selected && !painting && <CanvasMagneticAddButton ariaLabel="从图片添加下游节点"
        onClick={event => {
          event.stopPropagation()
          const point = event.currentTarget.getBoundingClientRect()
          data.onAddFromResult?.(id, point.right + 24, point.top + point.height / 2)
        }} />}
    </Handle>}
    {resizeControl}
  </div>
}

function PaintNodeFloatingOverlays({
  id, data, dragging, focused, showComposer, result, originalPath, originals, resultIndex, results, svgPath,
  nodeWidth, tallImage, sliceGallery, pickedSlice, emptyPreview, compactEditTask, smartEditTask,
  refs, references, refsLocked, providers, activeProvider, modelName, inputSize,
  busy, onPreviewRotation,
}: {
  id: string
  data: PaintNodeData
  dragging?: boolean
  focused: boolean
  showComposer: boolean
  result?: string
  originalPath?: string
  originals: string[]
  resultIndex: number
  results: string[]
  svgPath?: string
  nodeWidth: number
  tallImage: boolean
  sliceGallery: boolean
  pickedSlice?: number
  emptyPreview: boolean
  compactEditTask: boolean
  smartEditTask: boolean
  refs: string[]
  references: string[]
  refsLocked: boolean
  providers: Provider[]
  activeProvider?: Provider
  modelName: string
  inputSize?: { width: number; height: number }
  busy: boolean
  onPreviewRotation: (preview?: RotationPreview) => void
}) {
  const prompts = useWorkbench(state => state.prompts)
  const composerRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const findInputRef = useRef<HTMLInputElement>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findMatchIdx, setFindMatchIdx] = useState(0)
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null)
  const promptExpanded = expandedPromptId === id

  const promptText = data.extraPrompt ?? ''
  const pendingUpstream = data.pendingUpstreamNames?.join(' → ')
  const upstreamStatus = !busy && pendingUpstream && !paintSubmissionError(data)
    ? `运行时将先执行上游「${pendingUpstream}」`
    : undefined
  const findMatches = (() => {
    const q = findQuery.trim().toLowerCase()
    if (!q) return [] as number[]
    const lower = promptText.toLowerCase()
    const indices: number[] = []
    let pos = lower.indexOf(q, 0)
    while (pos !== -1) {
      indices.push(pos)
      pos = lower.indexOf(q, pos + Math.max(1, q.length))
    }
    return indices
  })()

  function jumpToFindMatch(step: number) {
    if (!findMatches.length) return
    const nextIdx = (findMatchIdx + step + findMatches.length) % findMatches.length
    setFindMatchIdx(nextIdx)
    const start = findMatches[nextIdx]
    const len = findQuery.trim().length
    const el = textareaRef.current
    if (el) {
      el.focus()
      el.setSelectionRange(start, start + len)
    }
  }
  const { zoom, measuredHeight } = useFloatingNodeMetrics(id, dragging)
  const safeZoom = Math.max(0.2, zoom)
  const nodeHeight = measuredHeight ?? nodeWidth
  // 严格固定在绘画节点正下方水平居中，保持恒定屏幕宽度（664px），不因窗口边界跳到上方或压盖图片
  const composerWidth = 664
  const composerLeft = (nodeWidth * safeZoom - composerWidth) / (2 * safeZoom)
  const composerTop = nodeHeight + 20 / safeZoom
  const resultToolsGap = sliceGallery ? 12 : 14

  function removeReference(path: string) {
    const linked = data.linkedImagePaths?.includes(path)
    data.onChange?.(id, {
      referencePaths: refs.filter(item => item !== path),
      imageOrder: data.imageOrder?.filter(item => item !== path),
      excludedLinkedPaths: linked ? [...new Set([...(data.excludedLinkedPaths ?? []), path])] : data.excludedLinkedPaths,
    })
  }

  function pickReferences() {
    data.pickCanvasImages?.(refs, 20, referencePaths => {
      const selected = new Set(referencePaths)
      data.onChange?.(id, {
        referencePaths,
        excludedLinkedPaths: data.excludedLinkedPaths?.filter(path => !selected.has(path)),
      })
    })
  }

  return (
    <>
      {focused && result && <PaintResultTools key={result} id={id} path={result} originalPath={originalPath} data={data} gridImages={results}
        onPreviewRotation={onPreviewRotation} tallImage={tallImage} svgPath={svgPath}
        gridFold={sliceGallery ? { folded: !!data.gridSlicesFolded, toggle: () => data.onChange?.(id, { gridSlicesFolded: !data.gridSlicesFolded }) } : undefined}
        downloadPaths={sliceGallery && pickedSlice === undefined ? results : undefined}
        style={{
          left: '50%',
          bottom: `calc(100% + ${resultToolsGap / safeZoom}px)`,
          transform: `translateX(-50%) scale(${1 / safeZoom})`,
          transformOrigin: 'bottom center',
        }}
        onReplace={path => data.onChange?.(id, {
          resultReplacements: { ...data.resultReplacements, [originals[resultIndex]]: path },
          ...(sliceGallery ? { referencePaths: refs.map(reference => reference === result ? path : reference) } : {}),
        })} />}

      {showComposer && <div
        ref={composerRef}
        className={'paint-composer nodrag nopan nowheel' +
          (emptyPreview ? ' is-placeholder-composer' : '') + (compactEditTask || smartEditTask ? ' is-expansion-composer' : '') +
          (sliceGallery ? ' is-grid-slice-composer' : '')}
        onBlur={event => {
          const next = event.relatedTarget as HTMLElement | null
          if (next && composerRef.current?.contains(next)) return
          if (composerRef.current?.querySelector(':is(dialog[open], [popover]:popover-open)')) return
          if (findOpen) return
          setExpandedPromptId(null)
        }}
        style={{
          left: composerLeft,
          top: composerTop,
          width: composerWidth,
          transform: `scale(${1 / safeZoom})`,
          transformOrigin: 'top left',
        }}>
        <div className="composer-top-row">
          {data.batchLoopSource && (
            <button
              type="button"
              className="composer-batch-source"
              title={`来自上游「批量执行」· 已选 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}（点击选中批量节点）`}
              aria-label={`批量输入，共 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}，点击定位上游批量执行节点`}
              onClick={() => data.onFocusNode?.(data.batchLoopSource!.id)}
            >
              <IconImageTool tool="batchQueue" size={16} />
              <span>批量</span>
              <em aria-hidden="true">{data.batchLoopSource.count}</em>
            </button>
          )}
          <CanvasReferenceStrip variant="paint" images={references}
            onReorder={refsLocked ? undefined : imageOrder => data.onChange?.(id, { imageOrder })}
            onRemove={refsLocked ? undefined : removeReference} />
          <div className="composer-reference-actions">
            {!!references.length && (
              <span className="muted">
                {data.batchLoopSource ? `+${references.length} 固定参考图` : `${references.length} 输入图`}
              </span>
            )}
            {!refsLocked && <button type="button" className="btn small" onClick={pickReferences}>从画布选择</button>}
          </div>
        </div>

        {data.upstreamText && <details className="paint-upstream">
          <summary>查看上游提示词</summary>
          <pre className="nowheel">{data.upstreamText}</pre>
        </details>}
        {upstreamStatus && (
          <div className="paint-upstream-pending" role="status">
            <IconImageTool tool="flow" size={13} />
            <span>{upstreamStatus}</span>
          </div>
        )}
        <CanvasPromptEditor
          textareaRef={textareaRef}
          ariaLabel="绘画提示词"
          placeholder={data.batchLoopSource
            ? (data.batchLoopSource.rotatePrompts
              ? '输入公共提示词（将与上游批量轮换提示词合并）...'
              : '描述你想生成的图片，将依次应用到批量队列的每一项...')
            : '描述你想生成或编辑的图片...'}
          value={promptText}
          expanded={promptExpanded}
          forceExpanded={findOpen}
          onExpand={() => setExpandedPromptId(id)}
          onCollapse={() => setExpandedPromptId(null)}
          onChange={extraPrompt => data.onChange?.(id, { extraPrompt })}
          onSubmit={data.batchLoopSource
            ? (!busy && !data.batchLoopSource.running && data.batchLoopSource.count > 0
              ? () => data.onRunBatchLoop?.(data.batchLoopSource!.id)
              : undefined)
            : (!busy ? () => data.onRun?.(id) : undefined)}
          actions={
            <CanvasPromptActions mode="library" prompt={promptText} upstream={data.upstreamText}
              templates={prompts} onUse={extraPrompt => data.onChange?.(id, { extraPrompt })} />
          }
        />

        {findOpen && (
          <div className="paint-find-bar" role="search" aria-label="查找提示词内容">
            <input
              ref={findInputRef}
              type="text"
              value={findQuery}
              onChange={event => {
                setFindQuery(event.target.value)
                setFindMatchIdx(0)
              }}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return
                  jumpToFindMatch(event.shiftKey ? -1 : 1)
                } else if (event.key === 'Escape') {
                  event.stopPropagation()
                  setFindOpen(false)
                }
              }}
              placeholder="查找提示词内容"
            />
            {findQuery.trim() && (
              <span className="paint-find-count">
                {findMatches.length ? `${Math.min(findMatchIdx + 1, findMatches.length)}/${findMatches.length}` : '0/0'}
              </span>
            )}
            <button type="button" aria-label="上一个匹配项" title="上一个匹配项"
              disabled={!findMatches.length} onClick={() => jumpToFindMatch(-1)}>⌃</button>
            <button type="button" aria-label="下一个匹配项" title="下一个匹配项"
              disabled={!findMatches.length} onClick={() => jumpToFindMatch(1)}>⌄</button>
            <button type="button" aria-label="清空关键词" title="清空关键词"
              disabled={!findQuery} onClick={() => { setFindQuery(''); setFindMatchIdx(0); findInputRef.current?.focus() }}>
              <IconImageTool tool="eraser" size={13} />
            </button>
            <button type="button" aria-label="关闭查找" title="关闭查找"
              onClick={() => setFindOpen(false)}>×</button>
          </div>
        )}

        <div className="composer-bottom-bar">
          <div className="row composer-controls">
            <CanvasPaintModel providers={providers} activeProvider={activeProvider} model={modelName}
              doubao={!data.doubaoImage || data.smartEdit || data.canvasExpansion ? undefined : { prompt: [data.upstreamText, promptText].filter(Boolean).join('\n').trim(), pending: pendingUpstream,
                value:data.doubaoImage, onSelect:doubaoImage=>data.onChange?.(id,{doubaoImage}) }}
              onSelect={(providerId, model) => data.onChange?.(id, { providerId, model, doubaoImage:undefined })} />
            {data.doubaoImage ? <DoubaoParameters value={data.doubaoImage}
              prompt={[data.upstreamText, promptText].filter(Boolean).join('\n').trim()} pending={pendingUpstream}
              onSelect={doubaoImage=>data.onChange?.(id,{doubaoImage})}/> : <><CanvasPaintParameters
              fields={data}
              activeProvider={activeProvider}
              modelName={modelName}
              inputSize={inputSize}
              allowNativeOptions={!data.smartEdit && !data.canvasExpansion}
              rememberDefaults={!data.renderResult && !data.fusionCropOrigin}
              onPatch={patch => data.onChange?.(id, patch)}
            />
            <CanvasPaintCount
              count={data.n ?? 1}
              max={activeProvider?.transport === 'flow' ? 4 : 8}
              onChange={n => data.onChange?.(id, { n })}
            /></>}
          </div>

          <div className="row composer-actions">
            <button
              type="button"
              className="composer-icon-btn"
              aria-label="查找提示词内容"
              aria-pressed={findOpen}
              title="查找提示词内容"
              onClick={() => {
                setFindOpen(prev => {
                  const next = !prev
                  if (next) {
                    setExpandedPromptId(id)
                    window.setTimeout(() => findInputRef.current?.focus(), 0)
                  }
                  return next
                })
              }}
            >
              <IconImageTool tool="search" size={16} />
            </button>
            <CanvasPromptActions mode="optimize" prompt={promptText} upstream={data.upstreamText}
              templates={prompts} onUse={extraPrompt => data.onChange?.(id, { extraPrompt })} />
            {data.batchLoopSource ? (
              <button
                type="button"
                className="composer-go-btn is-batch-run"
                aria-label={`批量执行 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}（Ctrl/Cmd + Enter）`}
                title={data.batchLoopSource.count === 0
                  ? '请先在批量执行节点中勾选至少 1 张图片'
                  : `批量执行 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}（Ctrl/Cmd + Enter）`}
                disabled={busy || data.batchLoopSource.running || data.batchLoopSource.count === 0}
                onClick={() => data.onRunBatchLoop?.(data.batchLoopSource!.id)}
              >
                <IconImageTool tool="batchQueue" size={15} />
                <span>{busy || data.batchLoopSource.running ? '执行中…' : `执行 ${data.batchLoopSource.count} ${data.batchLoopSource.unit}`}</span>
              </button>
            ) : (
              <button type="button" className="composer-go-btn"
                aria-label={data.doubaoImage ? '使用豆包生成' : '运行（Ctrl/Cmd + Enter）'}
                title={data.doubaoImage ? '使用豆包生成并回传原图' : '运行（Ctrl/Cmd + Enter）'}
                disabled={busy} onClick={() => data.onRun?.(id)}>
                <IconImageTool tool="generate" size={18} />
              </button>
            )}
          </div>
        </div>
      </div>}
    </>
  )
}

const PaintNodeCard = memo(function PaintNodeCard({ id, data, selected, dragging, parentId }: NodeProps<Node<PaintNodeData>>) {
  const allProviders = useWorkbench(state => state.providers)
  const linkedTask = useWorkbench(state => data.lastTaskId ? state.tasksById[data.lastTaskId] : undefined)
  const comfyOutcome = data.comfyOutcome
  const busy = isPaintBusy(data.running || data.batchPending, linkedTask?.status)
  const keepPreviousResult = Boolean(
    !data.renderResult &&
    !comfyOutcome &&
    !linkedTask?.resultPaths.length &&
    busy,
  )
  const fallbackCompletedTask = useWorkbench(state => {
    if (!keepPreviousResult) return undefined
    const ids = Array.isArray(data.taskIds) ? data.taskIds : []
    if (!ids.length) return undefined
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const candidateId = ids[i]
      if (typeof candidateId !== 'string') continue
      const candidate = state.tasksById[candidateId]
      if (candidate?.resultPaths.length) return candidate
    }
    return undefined
  })
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const storeApi = useStoreApi()
  const initialViewportHint = useContext(CanvasInitialViewportContext)
  const imageOptions = data.canvasExpansion || data.smartEdit ? undefined : canvasImageOptions(allProviders)
  const providers = imageOptions?.providers ?? canvasImageEditProviders(allProviders, { includeDreamina: Boolean(data.smartEdit && !data.smartEdit.mask?.length && !data.smartEdit.strokes?.length) })
  const activeProvider =
    providers.find((p) => p.id === data.providerId) ?? (data.providerId === 'dreamina' ? undefined : providers[0])
  const modelName = pickDefaultImageModel(activeProvider, activeProvider?.id === data.providerId ? data.model : undefined)
  const importedMedia = data.importedMedia ?? []
  const archivedResults = importedMedia.flatMap(media =>
    media.path && media.previewPath && !media.missing ? [media.path] : [])
  const submissionError = paintSubmissionError(data)
  const showPaintStatus = !busy && !comfyOutcome && !data.renderResult &&
    (Boolean(submissionError) || linkedTask?.status === 'failed' || linkedTask?.status === 'cancelled')
  const resultTask = linkedTask?.resultPaths.length ? linkedTask : keepPreviousResult ? fallbackCompletedTask : undefined
  const taskResultPaths = resultTask?.resultPaths
  const requestedImages = linkedTask?.params.n ?? 1
  const activeTaskPaths = taskResultPaths
    ? typeof data.resultTaskIndex === 'number'
      ? (taskResultPaths[data.resultTaskIndex] ? [taskResultPaths[data.resultTaskIndex]] : [])
      : data.resultSplitTaskId === resultTask?.id || data.resultSplitNodeIds?.length ? taskResultPaths.slice(0, 1) : taskResultPaths
    : undefined
  const originals = comfyOutcome?.phase === 'finished' ? comfyOutcome.paths
    : activeTaskPaths ? activeTaskPaths :
    data.gridSlices ?? (data.resultPath && canvasFileKind(data.resultPath) === 'image' ? [data.resultPath] : archivedResults)
  const results = originals.map(path => data.resultReplacements?.[path] ?? path)
  const deleteLabel = data.renderResult ? `删除${data.title ?? '结果'}节点` : '删除绘画节点'
  const [activeResult, setActiveResult] = useState(0)
  const [previewResultPath, setPreviewResultPath] = useState<string>()
  const [rotationPreview, setRotationPreview] = useState<RotationPreview>()
  const [pickedSlice, setPickedSlice] = useState<number>()
  const [imageSize, setImageSize] = useState<{ path: string; width: number; height: number }>()
  const [resizeWidth, setResizeWidth] = useState<number>()
  const resizing = useRef<{ x: number; width: number; next: number } | null>(null)
  const updateNodeInternals = useUpdateNodeInternals()
  const resultIndex = Math.min(activeResult, results.length - 1)
  const result = results[resultIndex]
  const svgPath = !comfyOutcome && result && result === originals[resultIndex]
    ? resultTask?.svgPaths?.find(path => path === result.replace(/\.png$/, '.svg'))
    : undefined
  const resultPreview = useWorkbench(state => result ? state.canvasPreviewCache[result] : undefined)
  const resultFallback = useWorkbench(state => result ? state.imageCache[result] : undefined)
  const resultUrl = resultPreview?.url ?? resultFallback
  const originalPath = linkedTask?.status === 'succeeded' && linkedTask.kind === 'image2image'
    && linkedTask.referencePaths.length === 1 && linkedTask.resultPaths.includes(result) && linkedTask.referencePaths[0] !== result
    ? linkedTask.referencePaths[0] : undefined
  const hasResult = Boolean(result)
  const sliceGallery = Boolean(data.gridSlices && data.gridSlices.length > 1 && !linkedTask?.resultPaths.length)
  const showSlices = sliceGallery && !data.gridSlicesFolded
  const singleImageResult = Boolean(result && !sliceGallery)
  const inGroup = Boolean(parentId && singleImageResult)
  const inMultiSelection = Boolean((data as Record<string, unknown>).inMultiSelection)
  const focused = Boolean(selected && result && !showPaintStatus)
  const showResultDelete = Boolean(focused && resultUrl && !showSlices && !busy && !inMultiSelection)
  const showSingleOverlays = Boolean(focused && !busy && !inGroup && !inMultiSelection)
  const retouchOutput = Boolean(data.retouchRunId && result)
  const showComposer = Boolean(selected && !inGroup && !inMultiSelection && !comfyOutcome && !data.retouchRunId)
  const resultName = result && fileName(result)
  const retouchName = resultName && `产品精修${resultName.match(/\.[^.]+$/)?.[0] ?? ''}`
  const emptyPreview = !results.length && !importedMedia.length
  const dimensions = resultPreview?.width && resultPreview?.height
    ? { path: result, width: resultPreview.width, height: resultPreview.height }
    : (imageSize?.path === result ? imageSize : undefined)
  const ratio = dimensions ? dimensions.width / dimensions.height : 1
  const compactEditTask = !hasResult && Boolean(data.canvasExpansion || data.smartEdit && linkedTask?.status === 'failed')
  const smartEditTask = Boolean(data.smartEdit && !hasResult)
  const minimumResultWidth = compactEditTask || smartEditTask ? 320 : 128
  const groupSize = data.groupImageSize ?? GROUP_IMAGE_SIZE
  const preferredWidth = inGroup ? groupSize.width : resizeWidth ?? data.resultDisplayWidth ?? (compactEditTask ? EXPANSION_TASK_WIDTH
    : comfyOutcome ? COMFY_RESULT_SIZE : data.renderResult ? RENDER_RESULT_WIDTH : Math.max(128, Math.min(380, Math.round(354 * ratio))))
  const resultWidth = compactEditTask || smartEditTask ? Math.max(minimumResultWidth, preferredWidth) : preferredWidth
  const nodeWidth = inGroup ? groupSize.width : showPaintStatus ? PAINT_FAILURE_WIDTH
    : singleImageResult || focused || data.renderResult ? resultWidth : emptyPreview ? 300 : 366
  const refs = data.referencePaths ?? []
  const fixedReference = data.smartEdit?.source ?? data.canvasExpansion?.source
  const references = fixedReference ? [fixedReference] : paintReferenceImages(data)
  const firstRefPath = references[0]
  const firstRefPreview = useWorkbench(state => firstRefPath ? state.canvasPreviewCache[firstRefPath] : undefined)
  const paintInputSize = data.smartEdit?.sourceSize ?? (firstRefPreview?.width && firstRefPreview?.height
    ? { width: firstRefPreview.width, height: firstRefPreview.height }
    : (dimensions ? { width: dimensions.width, height: dimensions.height } : undefined))
  const paintProgress = usePaintProgress({
    busy: Boolean(busy && !comfyOutcome && !(data.renderResult && !result)),
    task: linkedTask,
    upstreamWaitingLabel: data.upstreamWaitingLabel,
  })

  useEffect(() => {
    if (!result) return
    const request = nodePreviewRequest(storeApi, id, nodeWidth, nodeWidth, selected, initialViewportHint)
    if (previewSatisfiesEdge(resultPreview, request.maxEdge)) return
    void ensureCanvasPreview(result, 'image', request)
  }, [result, resultPreview, ensureCanvasPreview, id, initialViewportHint, nodeWidth, selected, storeApi])
  useEffect(() => {
    if (firstRefPath && !firstRefPreview) {
      void ensureCanvasPreview(firstRefPath, 'image', {
        priority: 'low',
        maxEdge: CANVAS_PREVIEW_THUMB_EDGE,
      })
    }
  }, [firstRefPath, firstRefPreview, ensureCanvasPreview])
  useEffect(() => { updateNodeInternals(id) }, [id, focused, hasResult, nodeWidth, inGroup, showPaintStatus, updateNodeInternals])

  function resizeResult(event: PointerEvent<HTMLButtonElement>) {
    if (!resizing.current) return
    const { x, width } = resizing.current
    const zoom = storeApi.getState().transform[2]
    const next = Math.max(minimumResultWidth, Math.min(900, Math.round(width + (event.clientX - x) / zoom)))
    resizing.current.next = next
    setResizeWidth(next)
  }

  function finishResize(commit: boolean) {
    if (resizing.current && commit && resizing.current.width !== resizing.current.next) {
      data.onChange?.(id, { resultDisplayWidth: resizing.current.next })
    }
    resizing.current = null
    setResizeWidth(undefined)
  }

  const resizeControl = <button type="button" className="paint-result-resize nodrag nopan" aria-label={compactEditTask || smartEditTask ? '调整节点大小' : '调整图片大小'}
    title={compactEditTask || smartEditTask ? '拖动调整宽度，也可用左右方向键' : '拖动调整图片大小，也可用左右方向键'}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      resizing.current = { x: event.clientX, width: resultWidth, next: resultWidth }
    }}
    onPointerMove={resizeResult} onPointerUp={() => finishResize(true)} onLostPointerCapture={() => finishResize(false)}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.stopPropagation()
      event.preventDefault()
      const offset = event.key === 'ArrowLeft' ? -16 : 16
      data.onChange?.(id, { resultDisplayWidth: Math.max(minimumResultWidth, Math.min(900, Math.round(resultWidth + offset))) })
    }}>⌟</button>

  return (
    <div className="paint-node-wrapper">
      <ArchivedConnectionPorts data={data} />
      {comfyOutcome && !result ? <CanvasComfyResult outcome={comfyOutcome} submitting={data.running}
        onChange={next => data.onUpdateComfyOutcome?.(next)} onRetry={data.onRetryComfy} onDelete={() => data.onDelete?.(id)} />
        : (data.renderResult && !result || showPaintStatus) ? <RenderTaskCard id={id} data={data} task={linkedTask} selected={selected}
          grouped={inGroup} width={showPaintStatus ? nodeWidth : compactEditTask || smartEditTask || data.resultTaskIndex !== undefined ? resultWidth : RENDER_RESULT_WIDTH}
          resizeControl={selected && Boolean(compactEditTask || smartEditTask) && resizeControl} /> :
        <div className={'nx-node paint-node-card' + (data.renderResult ? ' is-render-result' : '') + (retouchOutput ? ' is-retouch-result' : '') +
        (comfyOutcome ? ' is-comfy-result' : '') + (singleImageResult ? ' is-single-result' : '') + (inGroup ? ' is-in-group' : '') +
        (focused ? ' is-focused-result' : emptyPreview ? ' is-placeholder' : '') +
        (busy ? ' is-waiting-preview' : '')}
        style={inGroup ? groupSize : singleImageResult || focused || data.renderResult ? { width: resultWidth } : undefined}>
        {busy && <span className="canvas-activity-border" aria-hidden="true" />}
        {comfyOutcome && result && <span className="canvas-comfy-result-done"><IconCheck size={12} />已完成</span>}
        {!inGroup && <Handle type="target" position={Position.Left} id={comfyOutcome ? 'image' : 'paint-input'}
          title={comfyOutcome ? '输入图片' : '输入图片或提示词'}
          style={{ top: '50%' }} className="xm-handle" />}

        <div className="nx-node-header">
          <span title={focused ? resultName : undefined}>{focused ? retouchOutput ? retouchName : resultName : result ? 'Image' : data.title || '绘画'}</span>
          {!showResultDelete && <button type="button" className="node-close nodrag" aria-label={deleteLabel} title={deleteLabel}
            onClick={() => data.onDelete?.(id)}><IconTrash size={12} /></button>}
        </div>

        <div className={'paint-stage-box' + (result || (!busy && importedMedia.length) ? ' with-results' : '')}>
          {showSlices ? <div className="paint-result-frame canvas-grid-slices-frame">
            <div className="canvas-grid-slices" role="group" aria-label="宫格裁片"
              style={{ gridTemplateColumns: `repeat(${Math.min(3, Math.ceil(Math.sqrt(results.length)))}, minmax(0, 1fr))` }}>
              {results.map((path, index) => <button type="button" key={originals[index]} className="nodrag nopan" data-paint-result={path}
                aria-label={`选择宫格裁片 ${index + 1}`} aria-pressed={pickedSlice === index && focused}
                aria-haspopup="dialog" title={`${fileName(path)}（双击放大预览）`}
                onClick={() => { setActiveResult(index); setPickedSlice(index) }}
                onDoubleClick={event => {
                  event.stopPropagation()
                  setActiveResult(index)
                  setPickedSlice(index)
                  setPreviewResultPath(path)
                }}>
                <NodeImage path={path} label={`宫格裁片 ${index + 1}`} canDrag={data.canDragImage}
                  style={imageRotationStyle(path, ratio, focused ? rotationPreview : undefined)} />
                {pickedSlice === index && focused && !busy && !inMultiSelection && <CanvasImageInfo path={path} />}
              </button>)}
            </div>
            {focused && !busy && resizeControl}
          </div> : result ? (
            <div className="paint-result-frame" data-paint-result={result} data-rotating={focused && rotationPreview?.path === result}>
              {resultUrl ? <button type="button" className="canvas-uploaded-preview-button"
                aria-label={`放大预览 ${resultName}`} aria-haspopup="dialog" aria-disabled={busy || undefined}
                tabIndex={busy ? -1 : undefined} title={busy ? undefined : '双击放大预览'}
                onClick={event => {
                  if (event.detail !== 0 || busy) return
                  event.stopPropagation()
                  setPreviewResultPath(result)
                }}
                onDoubleClick={event => {
                  event.stopPropagation()
                  if (!busy) setPreviewResultPath(result)
                }}>
                <CanvasZoomImage key={result} path={result} preview={resultPreview} src={resultUrl} alt={fileName(result)}
                  className="paint-result-img" draggable={false} decoding="async"
                  data-canvas-image={data.canDragImage ? result : undefined}
                  style={{ aspectRatio: dimensions && !inGroup ? ratio : undefined,
                    ...imageRotationStyle(result, ratio, focused ? rotationPreview : undefined) }}
                  onLoad={event => {
                    if (resultPreview?.width && resultPreview?.height) return
                    const { naturalWidth, naturalHeight } = event.currentTarget
                    if (naturalHeight) setImageSize({ path: result, width: naturalWidth, height: naturalHeight })
                  }} />
              </button> : <span>{fileName(result)}</span>}
              {showResultDelete && <button type="button" className="canvas-uploaded-delete nodrag nopan"
                title={deleteLabel} aria-label={deleteLabel}
                onClick={event => {
                  event.stopPropagation()
                  data.onDelete?.(id)
                }}><IconTrash size={12} /></button>}
              {focused && resultUrl && !busy && !inMultiSelection &&
                <CanvasImageInfo path={result} width={dimensions?.width} height={dimensions?.height} />}
              {data.onViewRetouch && !busy && !inGroup && <button type="button" className="canvas-retouch-result-origin nodrag nopan"
                title="查看产品精修节点" aria-label="查看产品精修节点" onClick={event => {
                  event.stopPropagation()
                  data.onViewRetouch?.()
                }}>产品精修</button>}
              {showSingleOverlays && resizeControl}
            </div>
          ) : busy ? null : importedMedia.length ? <CanvasImportedGallery media={importedMedia} canDrag={data.canDragImage} /> : (
            <>
              <div className="paint-circle-icon"><IconPalette size={22} /></div>
              <strong>{data.title || '绘画'}</strong>
              <span>{data.subtitle || '使用模型生成或编辑图片'}</span>
            </>
          )}
          {busy && <PaintProgressPanel progress={paintProgress}
            count={paintProgress.taskId ? linkedTask?.params.n : data.n} />}
        </div>
        {!busy && !inGroup && !comfyOutcome && linkedTask?.status === 'succeeded' &&
          activeTaskPaths === linkedTask.resultPaths && linkedTask.resultPaths.length < requestedImages &&
          <div className="paint-partial-result" role="status">请求 {requestedImages} 张，仅返回 {linkedTask.resultPaths.length} 张</div>}
        {!busy && results.length > 1 && !sliceGallery && <div className="paint-result-pages nodrag nopan" aria-label="切换绘画结果">
          {results.map((path, index) => <button type="button" key={originals[index]}
            title={fileName(path)} aria-pressed={index === resultIndex} aria-label={'选择绘画结果 ' + (index + 1)}
            onClick={() => setActiveResult(index)}><PaintResultThumbnail path={path} number={index + 1} /></button>)}
        </div>}
        {!busy && !focused && result && !linkedTask && importedMedia.length > archivedResults.length &&
          <details className="canvas-imported-details nodrag nopan">
            <summary>导入素材</summary>
            <CanvasImportedGallery media={importedMedia} canDrag={data.canDragImage} />
          </details>}

        {!busy && !singleImageResult && (!focused || (linkedTask && linkedTask.status !== 'succeeded')) && <div className="nx-node-foot row between">
          {!focused && (
            <span className="paint-foot-caption">
              {data.subtitle || '使用模型生成或编辑图片'}
            </span>
          )}
          {linkedTask && linkedTask.status !== 'succeeded' && (
            <span className={'badge status-' + linkedTask.status}>{STATUS_LABEL[linkedTask.status]}</span>
          )}
        </div>}

        {!inGroup && <ImageOutputPort id={id} empty={emptyPreview && !result}
          onAdd={result && !inMultiSelection ? data.onAddFromResult : undefined} />}
      </div>}

      {(showSingleOverlays || showComposer) && <PaintNodeFloatingOverlays
        id={id} data={data} dragging={dragging} focused={showSingleOverlays} showComposer={showComposer}
        result={result} originalPath={originalPath} originals={originals} resultIndex={resultIndex} results={results} svgPath={svgPath}
        nodeWidth={nodeWidth} tallImage={ratio <= 1 / LONG_IMAGE_MIN_ASPECT} sliceGallery={sliceGallery} pickedSlice={pickedSlice}
        emptyPreview={emptyPreview} compactEditTask={compactEditTask} smartEditTask={smartEditTask}
        refs={refs} references={references} refsLocked={!!fixedReference} providers={imageOptions?.pickerProviders ?? providers} activeProvider={activeProvider}
        modelName={modelName} inputSize={paintInputSize}
        busy={busy} onPreviewRotation={setRotationPreview} />}
      {previewResultPath && results.includes(previewResultPath) && <CanvasNodeImageEditor id={id} data={data} path={previewResultPath}
        originalPath={originalPath}
        galleryPreview={{
          paths: results,
          onSelect: nextPath => {
            setPreviewResultPath(nextPath)
            const nextIndex = results.indexOf(nextPath)
            if (nextIndex >= 0) setActiveResult(nextIndex)
          },
          onClose: () => setPreviewResultPath(undefined),
        }} />}
    </div>
  )
}, areCanvasNodePropsEqual)

const SpecialistNodeCard = memo(function SpecialistNodeCard({ id, data, selected, dragging }: NodeProps<Node<SpecialistNodeData>>) {
  const linked = data.linkedImagePaths ?? []
  const compare = data.compareValue ?? 50
  const sketchBoard = data.kind === 'sketch_board'
  const comparison = data.kind === 'compare_slider'
  const comfy = data.kind === 'comfy_flow'
  const minimum = canvasNodeMinimumSize(data.kind)
  const first = comparison ? linked[0] : undefined
  const second = comparison ? linked[1] : undefined
  const firstPreview = useWorkbench(state => first ? (state.canvasPreviewCache[first]?.url ?? state.imageCache[first]) : undefined)
  const secondPreview = useWorkbench(state => second ? (state.canvasPreviewCache[second]?.url ?? state.imageCache[second]) : undefined)
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const compareCount = Math.min(linked.length, 2)
  const compareLoaded = !!(first && second && firstPreview && secondPreview)
  const compareHint = compareLoaded ? '拖动中间滑块对比' : '连接两张图片后开始对比'
  useEffect(() => {
    if (first) void ensureCanvasPreview(first)
    if (second) void ensureCanvasPreview(second)
  }, [ensureCanvasPreview, first, second])

  if (!sketchBoard && !comparison && !comfy) {
    return <AdvancedNodeCard id={id} data={data as unknown as Parameters<typeof AdvancedNodeCard>[0]['data']}
      selected={selected} dragging={dragging} />
  }

  return (
    <div className={`nx-node specialist-node-card canvas-kind-${data.kind} ${sketchBoard ? 'sketch-node-card' : ''}`}>
      <ArchivedConnectionPorts data={data} />
      {!sketchBoard && <Handle
        type="target"
        position={Position.Left}
        id="image"
        style={{ top: '50%' }}
        className="xm-handle"
      />}

      {!comfy && <div className="nx-node-header">
        {comparison ? <div className="canvas-compare-meta">
          <span><IconImageTool tool="compare" size={13} />已连接 {compareCount}/2 张图片</span><span>{compareHint}</span>
        </div> : <span>{!sketchBoard && data.icon} {data.title}</span>}
        <button
          type="button"
          className="node-close nodrag"
          aria-label={comparison || sketchBoard ? `删除${data.title}节点` : undefined}
          onClick={() => data.onDelete?.(id)}
        >
          {comparison || sketchBoard ? <IconTrash size={11} /> : '×'}
        </button>
      </div>}

      {sketchBoard ? (
        <CanvasSketchBoard sketch={data.sketch} outputPath={data.path} onChange={(patch) => data.onChange?.(id, patch)} />
      ) : comfy ? (
        <CanvasComfyNode data={data} images={linked} canDragImage={data.canDragImage} onDelete={() => data.onDelete?.(id)}
          latestComfyResult={data.latestComfyResult} onBeginComfyResult={data.onBeginComfyResult}
          onUpdateComfyResult={data.onUpdateComfyResult} registerComfyRetry={data.registerComfyRetry}
          onChange={(patch) => data.onChange?.(id, { ...patch }, 'workflowId' in patch)} />
      ) : comparison ? (
        <div className="nodrag nopan canvas-node-tools">
          {compareLoaded && first && second && firstPreview && secondPreview
            ? <CanvasImageComparison first={firstPreview} second={secondPreview} value={compare}
              onChange={compareValue => data.onChange?.(id, { compareValue })} />
            : data.importedMedia?.length ? <CanvasImportedGallery media={data.importedMedia} canDrag={data.canDragImage} />
              : <div className="canvas-compare-empty muted">
                <span className="canvas-compare-symbol"><IconImageTool tool="compare" size={21} /></span>
                <strong>{second ? '正在读取两张图片…' : compareHint}</strong>
                {compareCount < 2 && <span>还需 {2 - compareCount} 张图片</span>}
                <div className="canvas-compare-empty-sources">{[first, second].map((path, index) =>
                  <div key={index}>{path ? <NodeImage path={path} label={`第 ${index + 1} 张图片`} /> : <IconImage size={19} />}
                    <small>第 {index + 1} 张图片</small></div>)}</div>
              </div>}
          {compareLoaded && <div className="canvas-compare-sources">{[first, second].map((path, index) => <div key={index}>
            {path ? <NodeImage path={path} label={`图 ${index + 1}`} /> : <IconImage size={20} />}
            <span><strong>图 {index + 1}</strong><small title={path}>{path ? fileName(path) : '待接入图片'}</small></span>
          </div>)}</div>}
          <div className="canvas-compare-footer">
            <span className="muted">已连接 {compareCount}/2 张图片</span>
            {compareLoaded && first && second && firstPreview && secondPreview ?
              <CanvasComparisonPreview first={{ path: first, url: firstPreview }} second={{ path: second, url: secondPreview }} />
              : <span>{compareHint}</span>}
          </div>
        </div>
      ) : null}
      {selected && minimum && data.onFirstResize && data.onSizeChange &&
        <CanvasNodeResize id={id} minimum={minimum} horizontal={sketchBoard}
          onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
      {!comparison && <Handle
        type="source"
        position={Position.Right}
        id="image"
        style={{ top: '50%' }}
        className={`xm-handle ${(comfy && !data.hasComfyOutput) || (sketchBoard && !data.path) ? 'canvas-comfy-unfilled-output' : ''}`}
      />}
    </div>
  )
}, areCanvasNodePropsEqual)

function useCanvasThumbnail(path?: string) {
  const preview = useWorkbench(state => path ? state.canvasPreviewCache[path] : undefined)
  const fallback = useWorkbench(state => path ? state.imageCache[path] : undefined)
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const url = preview?.url ?? fallback
  useEffect(() => {
    if (path && !preview) {
      void ensureCanvasPreview(path, 'image', { maxEdge: CANVAS_PREVIEW_THUMB_EDGE })
    }
  }, [path, preview, ensureCanvasPreview])
  return url
}

function PaintResultThumbnail({ path, number }: { path: string; number: number }) {
  const url = useCanvasThumbnail(path)
  return <>
    {url && <img src={url} alt="" draggable={false} decoding="async" />}
    <span>{number}</span>
  </>
}

const StoryboardScreenPreviewImage = memo(function StoryboardScreenPreviewImage({ path, headline, subline, canDrag }: {
  path?: string; headline: string; subline: string; canDrag?: boolean
}) {
  const url = useCanvasThumbnail(path)
  if (path && url) {
    return <img src={url} alt={headline} draggable={false} decoding="async" data-original-image={path} data-canvas-image={canDrag ? path : undefined} />
  }
  return (
    <div className="sb-placeholder">
      <strong>{headline}</strong>
      <small>{subline}</small>
    </div>
  )
})

const StoryboardGroupCard = memo(function StoryboardGroupCard({
  id,
  data,
}: NodeProps<Node<StoryboardNodeData>>) {
  const tasksById = useWorkbench(state => state.tasksById)
  const screens = data.screens ?? []
  const action = useNodeAction()
  const results = screens.flatMap(screen => (screen.taskId ? tasksById[screen.taskId]?.resultPaths : undefined) ?? [])

  function addScreen() {
    const nextIdx = screens.length + 1
    const code = String(nextIdx).padStart(2, '0')
    const next: StoryboardScreenItem = {
      code,
      headline: `第${nextIdx}屏 · 场景展示`,
      subline: '突出核心材质细节与真实使用场景',
      prompt: '电商详情页高清场景图，柔和自然光，商品主体突出',
      ratio: '1:1',
    }
    data.onChange?.(id, { screens: [...screens, next] })
  }

  return (
    <div className="nx-node storyboard-card">
      <ArchivedConnectionPorts data={{ hasArchivedOutput: true }} />
      <Handle
        type="target"
        position={Position.Left}
        id="image"
        style={{ top: '30%' }}
        className="xm-handle"
      />

      {/* 第一张截图左上角同款工具栏：复制整组 / + 添加屏 / 下载 / 拼接 / 删除 */}
      <div className="storyboard-topbar nodrag">
        <button
          type="button"
          className="sb-tool-btn"
          onClick={() => data.onDuplicateGroup?.(id)}
        >
          ❐ 复制整组
        </button>
        <button type="button" className="sb-tool-btn" onClick={addScreen}>
          ＋ 添加屏
        </button>
        <button
          type="button"
          className="sb-tool-btn"
          disabled={!results.length || action.busy}
          onClick={() => void action.run(async () => { await api.saveCanvasFiles(results) })}
        >
          ↓ 下载
        </button>
        <button
          type="button"
          className="sb-tool-btn"
          disabled={!results.length || action.busy}
          onClick={() => void action.run(async () => {
            const path = await api.editCanvasImage({ operation: 'grid', sources: results, columns: 1 })
            await api.saveCanvasFiles([path])
          })}
        >
          ◫ 拼接
        </button>
        <button
          type="button"
          className="sb-tool-btn danger"
          onClick={() => data.onDelete?.(id)}
        >
          🗑️ 删除
        </button>
      </div>
      <NodeError error={action.error} />

      <div className="storyboard-grid nodrag">
        {screens.map((sc, idx) => {
          const linked = sc.taskId ? tasksById[sc.taskId] : undefined
          const firstImg = linked?.resultPaths[0]
          const statusText = linked
            ? STATUS_LABEL[linked.status]
            : '待生成'

          return (
            <div key={sc.code + idx} className="sb-screen-card">
              <div className="sb-screen-preview">
                <span className="sb-code-badge">{sc.code}</span>
                <span className="sb-state-badge">{statusText}</span>
                <StoryboardScreenPreviewImage path={firstImg} headline={sc.headline} subline={sc.subline} canDrag={data.canDragImage} />
              </div>

              <div className="sb-screen-meta">
                <strong>
                  {sc.headline}：{sc.subline}
                </strong>
                <span className="sb-done-dot">{statusText}</span>
                <span className="muted">比例 {sc.ratio}</span>
                <span className="muted">▸ 提示词</span>
              </div>

              <div className="sb-screen-actions">
                <button
                  type="button"
                  className="btn small"
                  onClick={() => data.onSpawnPaintFromScreen?.(id, idx)}
                >
                  在画布中编辑
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => data.onRunScreen?.(id, idx)}
                >
                  ↻ 重生成
                </button>
              </div>
            </div>
          )
        })}
      </div>

      <div className="nx-node-foot row between">
        <span>分屏策划组 · 共 {screens.length} 屏</span>
        <span>长图拼接：先把每屏宽度统一为 790px</span>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        id="image"
        style={{ top: '50%' }}
        className="xm-handle"
      />
    </div>
  )
}, areCanvasNodePropsEqual)

function CanvasSingleCutoutStatus({ startedAt, preparing }: { startedAt: number; preparing: boolean }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])
  return <div className="canvas-group-cutout-status canvas-single-cutout-status" role="status">
    <strong><i aria-hidden="true" />{preparing ? '准备本地抠图模型' : '正在去背景'}</strong>
    <small aria-hidden="true">已用时 {seconds} 秒</small>
    <progress aria-label="去背景处理进度" />
  </div>
}

function useStableNodes(nodes: Node[], same: (a: Node, b: Node) => boolean): Node[] {
  const [stable, setStable] = useState(nodes)
  const unchanged = stable === nodes
    || (stable.length === nodes.length && stable.every((item, index) => item === nodes[index] || same(item, nodes[index])))
  if (!unchanged) {
    setStable(nodes)
    return nodes
  }
  return stable
}

function sameContentNode(a: Node, b: Node): boolean {
  return a.id === b.id && a.type === b.type && a.data === b.data && a.parentId === b.parentId && a.hidden === b.hidden
}

function sameStructuralNode(a: Node, b: Node): boolean {
  return sameContentNode(a, b)
    && a.width === b.width
    && a.height === b.height
    && a.style === b.style
    && a.className === b.className
}

function CanvasStageInner({ canvas, initialGraph: storedGraph, visible, onBack }: {
  canvas: CanvasProject
  initialGraph: CanvasGraph
  visible: boolean
  onBack: (pendingSave?: Promise<void>) => void
}) {
  const draftKey = 'xiaomei:reload-graph:' + canvas.id
  const [initialGraph] = useState(() => {
    try {
      const draft = sessionStorage.getItem(draftKey)
      if (draft) return readCanvasGraph(draft)
    } catch (error) { console.error('Unable to restore canvas draft', error) }
    return storedGraph
  })
  const canvasGridStyle = useWorkbench((state) => state.canvasGridStyle)
  const requestedComfyWorkflow = useWorkbench((state) => state.requestedComfyWorkflow)
  const providers = useWorkbench((state) => state.providers)
  const tasks = useWorkbench((state) => state.tasks)
  const refreshTasks = useWorkbench((state) => state.refreshTasks)
  const pushToast = useWorkbench((state) => state.pushToast)
  const promoteCanvasPreviews = useWorkbench((state) => state.promoteCanvasPreviews)
  const [promptRuns] = useState(() => createPromptRuns(api))
  const activeChatRunIdsRef = useRef(new Map<string, string>())
  const chatStreamBuffersRef = useRef(
    new Map<string, { nodeId: string; rawContent: string; explicitReasoning: string; rafId?: number }>(),
  )

  const imageProviders = useMemo(() => canvasImageOptions(providers).providers, [providers])
  const paintNeedsRefresh = useCallback((node: Node, task: Task, prompts: string[], images: string[]) => {
    const data = node.data as PaintNodeData
    try {
      const size = cachedPaintSize(paintSizeSource(data, imageProviders, images))
      return !samePaintRequest(buildPaintRequest(data, imageProviders, prompts, images, size), task)
    } catch {
      return false
    }
  }, [imageProviders])
  const reactFlow = useReactFlow()
  const flowStoreApi = useStoreApi()
  const [initialViewport] = useState(() => readCanvasViewport(canvas.id))
  const viewportReadyRef = useRef(false)
  const initialViewportHint = useMemo<CanvasInitialViewportHint>(() => {
    const viewportSize = typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 }
    return {
      zoom: estimateInitialCanvasZoom(initialViewport, initialGraph.nodes, viewportSize, 1),
      transform: initialViewport ? [initialViewport.x, initialViewport.y, initialViewport.zoom] : undefined,
      readyRef: viewportReadyRef,
    }
  }, [initialViewport, initialGraph.nodes])
  const pendingViewport = useRef<Viewport | undefined>(undefined)
  const saveViewport = useCallback(() => {
    if (!pendingViewport.current) return
    rememberCanvasViewport(canvas.id, pendingViewport.current)
    pendingViewport.current = undefined
  }, [canvas.id])
  const handleViewportMoveEnd = useCallback(() => {
    saveViewport()
    promoteCanvasPreviews(() => {
      const flowState = flowStoreApi.getState()
      const tasksById = useWorkbench.getState().tasksById
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1
      const zoom = flowState.transform[2]
      const visibleItems: CanvasPreviewPromoteTarget[] = []
      for (const internal of flowState.nodeLookup.values()) {
        if (internal.hidden) continue
        const pos = internal.internals.positionAbsolute
        const width = internal.measured.width ?? 360
        const height = internal.measured.height ?? 360
        if (!isFlowRectInViewport(
          { x: pos.x, y: pos.y, width, height },
          flowState.transform,
          { width: flowState.width, height: flowState.height },
        )) continue
        const maxEdge = pickCanvasPreviewEdge({
          displayWidth: width,
          displayHeight: height,
          zoom,
          devicePixelRatio: dpr,
          selected: internal.selected,
        })
        const d = internal.data as Record<string, unknown>
        if (internal.type === 'uploadNode' || internal.type === 'assetNode') {
          const items = canvasUploadItems(d)
          const tileEdge = items.length > 1 ? pickCanvasPreviewEdge({
            displayWidth: 180,
            displayHeight: 180,
            zoom,
            devicePixelRatio: dpr,
          }) : maxEdge
          for (const item of items) {
            if (canvasFileKind(item.path) === 'image') visibleItems.push({ path: item.path, maxEdge: tileEdge })
          }
        } else if (internal.type === 'paintNode' || internal.type === 'generatorNode') {
          const lastTaskId = typeof d.lastTaskId === 'string' ? d.lastTaskId : undefined
          const linked = lastTaskId ? tasksById[lastTaskId] : undefined
          if (linked?.resultPaths.length) {
            const idx = typeof d.resultTaskIndex === 'number' ? d.resultTaskIndex : 0
            const chosen = linked.resultPaths[idx] ?? linked.resultPaths[0]
            if (chosen) visibleItems.push({ path: chosen, maxEdge })
          } else if (typeof d.resultPath === 'string' && d.resultPath) {
            visibleItems.push({ path: d.resultPath, maxEdge })
          } else if (Array.isArray(d.gridSlices) && typeof d.gridSlices[0] === 'string') {
            visibleItems.push({ path: d.gridSlices[0], maxEdge })
          }
        }
      }
      return visibleItems
    })
  }, [flowStoreApi, promoteCanvasPreviews, saveViewport])

  useEffect(() => {
    if (!visible) return
    window.addEventListener('pagehide', saveViewport)
    return () => {
      window.removeEventListener('pagehide', saveViewport)
      saveViewport()
    }
  }, [visible, saveViewport])

  const stageRef = useRef<HTMLDivElement>(null)
  const contextSwap = useRef<{ image: HTMLImageElement; src: string; path: string; original: string } | null>(null)
  const contextMenuTarget = useRef<HTMLImageElement | null>(null)
  const contextHoverTimer = useRef(0)
  const nearbyImageOutput = useRef<HTMLElement | null>(null)
  const topToolbar = useRef<HTMLDivElement>(null)
  const bottomToolbar = useRef<HTMLDivElement>(null)
  const addNodeOrb = useRef<HTMLButtonElement>(null)
  const [composerInsets, setComposerInsets] = useState(DEFAULT_COMPOSER_INSETS)
  const [ocrSource, setOcrSource] = useState<{ id: string; path: string }>()
  const [smartEditSource, setSmartEditSource] = useState<{ id: string; path: string }>()
  const [layerDialog, setLayerDialog] = useState<{ source: CanvasLayerSource; jobId?: string; nodeId?: string }>()
  const [sliceSource, setSliceSource] = useState<{ id: string; path: string }>()
  const [imageSelection, setImageSelection] = useState<{
    nodeId: string; paths: string[]; limit: number; apply: (paths: string[]) => void; media: CanvasSelectionMedia
  }>()
  const imageSelectionRef = useRef(imageSelection)
  imageSelectionRef.current = imageSelection
  const [selectingLocalFiles, setSelectingLocalFiles] = useState(false)
  const groupCutoutRunning = useRef(false)
  const [groupCutout, setGroupCutout] = useState<{ total: number; processed?: number; single?: boolean; startedAt: number }>()
  const groupCutoutBusy = !!groupCutout
  const openImageSelection = useCallback((
    nodeId: string, paths: string[], limit: number, apply: (paths: string[]) => void, media: CanvasSelectionMedia = 'image',
  ) => {
    setImageSelection({ nodeId, paths, limit, apply, media })
    stageRef.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => { stageRef.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    const stage = stageRef.current
    const top = topToolbar.current
    const bottom = bottomToolbar.current
    const orb = addNodeOrb.current
    if (!stage || !top || !bottom || !orb) return
    const measure = () => {
      const rect = stage.getBoundingClientRect()
      const next = {
        top: Math.ceil(top.getBoundingClientRect().bottom - rect.top) + 8,
        bottom: Math.ceil(rect.bottom - bottom.getBoundingClientRect().top) + 8,
        right: Math.ceil(rect.right - orb.getBoundingClientRect().left) + 8,
      }
      setComposerInsets(current => current.top === next.top && current.bottom === next.bottom && current.right === next.right ? current : next)
    }
    const observer = new ResizeObserver(measure)
    for (const element of [stage, top, bottom, orb]) observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])
  const initialNodes = useMemo(() => fitCanvasGroups(initialGraph.nodes), [initialGraph])
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(initialNodes)
  const openImageOcr = useCallback((id: string, path: string) => {
    setOcrSource({ id, path })
    setNodes(current => current.map(node => node.selected ? { ...node, selected: false } : node))
  }, [setNodes])
  const openSmartEdit = useCallback((id: string, path: string) => setSmartEditSource({ id, path }), [])
  const openLongSlices = useCallback((id: string, path: string) => setSliceSource({ id, path }), [])
  const navPrefs = useNavSettings()
  const { followDownstream, alignGuides, snapGrid, autoAvoid, showMap } = navPrefs
  const controls = useSettings()
  const spaceHeld = useRef(false)
  const panGesture = useRef<{ x: number; y: number; origin: { x: number; y: number; zoom: number }; moved: boolean } | null>(null)
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    function release(event: KeyboardEvent | Event) {
      if (event instanceof KeyboardEvent && event.code !== 'Space') return
      spaceHeld.current = false
    }
    function wheel(event: WheelEvent) {
      if (!(event.target instanceof Element) || !event.target.closest('.react-flow__renderer')) return
      if (event.target.closest('.nowheel, dialog')) return
      if (event.target.closest('textarea, input, select, [contenteditable=true], [role=listbox]')) {
        if (!useSettings.getState().wheelPan) event.stopPropagation()
        return
      }
      const p = useSettings.getState()
      if (!p.wheelPan) return
      event.stopPropagation()
      event.preventDefault()
      const v = reactFlow.getViewport()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
      const dx = event.deltaX * unit
      const dy = event.deltaY * unit
      if ((event.ctrlKey || event.metaKey) && (p.ctrlZoom || (event.ctrlKey && Math.abs(dy) < 50))) {
        const rect = event.target.closest('.react-flow__renderer')!.getBoundingClientRect()
        const zoom = Math.max(MIN_CANVAS_ZOOM, Math.min(MAX_CANVAS_ZOOM, v.zoom * 2 ** (-dy * 0.002)))
        const scale = 1 - zoom / v.zoom
        void reactFlow.setViewport({ zoom, x: v.x + (event.clientX - rect.left - v.x) * scale,
          y: v.y + (event.clientY - rect.top - v.y) * scale })
      } else {
        const horizontal = p.shiftPan && event.shiftKey
        void reactFlow.setViewport({ ...v, x: v.x - dx - (horizontal ? dy : 0), y: v.y - (horizontal ? 0 : dy) })
      }
    }
    stage.addEventListener('wheel', wheel, { capture: true, passive: false })
    window.addEventListener('keyup', release)
    window.addEventListener('blur', release)
    return () => {
      stage.removeEventListener('wheel', wheel, true)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', release)
    }
  }, [reactFlow])
  const autoAvoidRef = useRef(autoAvoid)
  const snapGridRef = useRef(snapGrid)
  useEffect(() => {
    autoAvoidRef.current = autoAvoid
    snapGridRef.current = snapGrid
  }, [autoAvoid, snapGrid])

  const resolveAutoAvoid = useCallback((desired: XYPosition, size: { width: number; height: number }, existingNodes: Node[], excludeId?: string): XYPosition => {
    const step = snapGridRef.current ? useSettings.getState().gap : 0
    if (!autoAvoidRef.current) {
      return step > 0
        ? { x: Math.round(desired.x / step) * step, y: Math.round(desired.y / step) * step }
        : desired
    }
    return findNonOverlappingPosition(desired, size, existingNodes, {
      excludeId,
      gap: 28,
      snapStep: step,
    })
  }, [])

  const nodePlacement = useRef(new Map<string, XYPosition>())
  const lastCanvasPointer = useRef<XYPosition | null>(null)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initialGraph.edges)
  const graphRef = useRef<CanvasGraph>({ nodes, edges })
  useLayoutEffect(() => { graphRef.current = { nodes, edges } }, [nodes, edges])
  useEffect(() => trackOpenCanvas(() => graphRef.current), [])
  const { record, undo, redo } = useCanvasUndo({ nodes, edges }, (graph) => {
    setNodes(graph.nodes.map(({ dragging: _dragging, ...node }) => ({
      ...node, data: { ...node.data, running: false },
    })))
    setEdges(graph.edges)
  })
  const recordEdit = useCallback((key?: string) => record(graphRef.current, key), [record])
  const comfyRetries = useRef(new Map<string, (id: string) => void>())

  useEffect(() => {
    if (!visible || !requestedComfyWorkflow || useWorkbench.getState().requestedComfyWorkflow !== requestedComfyWorkflow) return
    const stage = stageRef.current
    if (!stage) return
    const bounds = stage.getBoundingClientRect()
    const center = reactFlow.screenToFlowPosition({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 })
    const position = { x: center.x - 215, y: center.y - 205 }
    const current = graphRef.current.nodes
    const neighbors = current.filter(node => !node.hidden).map(node => {
      const origin = canvasNodePosition(node, current)
      const width = node.measured?.width ?? node.width ?? 430
      const height = node.measured?.height ?? node.height ?? 410
      return { ...origin, width, height }
    }).filter(node => node.y < position.y + 434 && node.y + node.height > position.y - 24)
      .sort((a, b) => a.x - b.x)
    for (const node of neighbors) {
      if (node.x < position.x + 454) position.x = Math.max(position.x, node.x + node.width + 30)
    }
    const node = comfyCanvasNode(requestedComfyWorkflow, position)
    useWorkbench.setState({ requestedComfyWorkflow: undefined })
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), { ...node, selected: true }])
    const end = reactFlow.flowToScreenPosition({ x: position.x + 430, y: position.y + 410 })
    if (end.x > bounds.right - 24 || end.y > bounds.bottom - 42) {
      void reactFlow.fitBounds({ ...position, width: 430, height: 410 }, { padding: 0.25 })
    }
    stage.focus({ preventScroll: true })
  }, [visible, requestedComfyWorkflow, reactFlow, recordEdit, setNodes])

  const measureNewNodes = useCallback((changes: NodeChange<Node>[]) => {
    let hasPendingPlacement = false
    for (const change of changes) {
      if (change.type === 'remove') nodePlacement.current.delete(change.id)
      else if (change.type === 'dimensions' && change.dimensions && nodePlacement.current.has(change.id)) {
        hasPendingPlacement = true
      }
    }
    if (!hasPendingPlacement) {
      onNodesChange(changes)
      return
    }
    const positions: NodeChange<Node>[] = []
    const bounds = stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect()
    if (bounds) {
      const zoom = reactFlow.getZoom()
      for (const change of changes) {
        if (change.type !== 'dimensions' || !change.dimensions) continue
        const origin = nodePlacement.current.get(change.id)
        if (!origin) continue
        nodePlacement.current.delete(change.id)
        const center = reactFlow.flowToScreenPosition(origin)
        const { width, height } = change.dimensions
        const x = Math.max(bounds.left + 12, Math.min(center.x - width * zoom / 2, bounds.right - width * zoom - 12))
        const y = Math.max(bounds.top + composerInsets.top,
          Math.min(center.y - height * zoom / 2, bounds.bottom - height * zoom - composerInsets.bottom))
        const flowPos = reactFlow.screenToFlowPosition({ x, y })
        const placed = resolveAutoAvoid(flowPos, { width, height }, graphRef.current.nodes, change.id)
        positions.push({ id: change.id, type: 'position', position: placed })
      }
    }
    onNodesChange(positions.length ? [...changes, ...positions] : changes)
  }, [composerInsets, onNodesChange, reactFlow, resolveAutoAvoid])

  const setNodeSize = useCallback((id: string, width: number, height: number) => {
    recordEdit(`${id}:size`)
    measureNewNodes([{ id, type: 'dimensions', dimensions: { width, height }, setAttributes: true }])
  }, [measureNewNodes, recordEdit])

  const [showWorkflows, setShowWorkflows] = useState(false)
  const [picker, setPicker] = useState<{
    position: XYPosition
    anchored: boolean
    anchor?: XYPosition
    connection?: PickerConnection
    connections?: PickerConnection[]
  } | null>(null)
  const [multiConnectTargetId, setMultiConnectTargetId] = useState<string | null>(null)
  const pickerPanel = useRef<HTMLDivElement>(null)
  const [pickerPanelSize, setPickerPanelSize] = useState({ width: 0, height: 0 })
  const [showShortcuts, setShowShortcuts] = useState(false)
  const shortcutId = useId()
  const shortcutRef = useRef<HTMLElement>(null)
  const shortcutTrigger = useRef<HTMLButtonElement>(null)
  const logDialog = useRef<HTMLDialogElement>(null)
  const [showFavorites, setShowFavorites] = useState(false)
  const favoritesRef = useRef<HTMLElement>(null)
  const favoritesActions = useRef<CanvasLibraryActions>(null)
  const favoritesTrigger = useRef<HTMLButtonElement>(null)
  const favoritesId = useId()
  useEffect(() => {
    if (!showShortcuts) return
    shortcutRef.current?.querySelector('button')?.focus({ preventScroll: true })
    function dismissOnOutsideClick(event: globalThis.PointerEvent) {
      if (!(event.target instanceof Node) ||
        shortcutRef.current?.contains(event.target) ||
        shortcutTrigger.current?.contains(event.target)) return
      setShowShortcuts(false)
    }
    document.addEventListener('pointerdown', dismissOnOutsideClick, true)
    return () => document.removeEventListener('pointerdown', dismissOnOutsideClick, true)
  }, [showShortcuts])
  const [alignmentLines, setAlignmentLines] = useState<AlignmentGuideLine[]>([])
  const [showPromptQuick, setShowPromptQuick] = useState(false)
  const [agentOpen, setAgentOpen] = useState(false)
  const [networkOpen, setNetworkOpen] = useState(false)
  const [networkProbes, setNetworkProbes] = useState<Record<string, ProviderProbeResult>>({})
  const [networkProbing, setNetworkProbing] = useState(false)
  const dragFollowRef = useRef<{
    rootId: string
    rootOrigin: XYPosition
    downstreamOrigins: Map<string, XYPosition>
  } | null>(null)

  const runNetworkProbe = useCallback(async () => {
    if (networkProbing) return
    const targets = providers.filter((p) => (p.transport === 'http' && p.hasKey) || p.transport !== 'http')
    if (targets.length === 0) return
    setNetworkProbing(true)
    try {
      const entries = await Promise.all(
        targets.map(async (p): Promise<[string, ProviderProbeResult]> => {
          const started = performance.now()
          try {
            if (p.transport === 'http') {
              const list = await api.discoverProviderModels(p.id)
              const ms = Math.max(1, Math.round(performance.now() - started))
              return [p.id, { status: 'ok', latencyMs: ms, detail: `${list.length || p.models.length} 模型` }]
            }
            const cli = await api.detectCli(p.transport)
            const ms = Math.max(1, Math.round(performance.now() - started))
            return [
              p.id,
              cli.loggedIn === false
                ? { status: 'warn', latencyMs: ms, detail: '未登录' }
                : { status: 'ok', latencyMs: ms, detail: cli.version || '就绪' },
            ]
          } catch {
            const ms = Math.max(1, Math.round(performance.now() - started))
            return [p.id, { status: 'warn', latencyMs: ms, detail: '连接异常' }]
          }
        }),
      )
      setNetworkProbes(Object.fromEntries(entries))
    } finally {
      setNetworkProbing(false)
    }
  }, [networkProbing, providers])
  const [returning, setReturning] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [workflowRunners] = useState(()=>new Map<string,Runner>())
  const [mountWorkflow,setMountWorkflow] = useState(false)
  const activeCodexRun = useRef<{done:Set<string>;targets:Set<string>;signal:AbortSignal}|null>(null)
  const runningNodes = useRef(new Set<string>())
  const runningNodePromises = useRef(new Map<string, Promise<boolean>>())
  const eraser = useRef<{
    x: number
    y: number
    bounds: DOMRect
    points: XYPosition[]
    polylines: EdgePolyline[]
    ids: Set<string>
  } | null>(null)
  const [eraserTrail, setEraserTrail] = useState<{ points: XYPosition[]; hitIds: string[] } | null>(null)
  const boxSelection = useRef<{ start: XYPosition; subtract: boolean; replace: boolean } | null>(null)
  const [selectionBox, setSelectionBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const [dropHoverGroupId, setDropHoverGroupId] = useState<string | null>(null)
  const altDrag = useRef<{
    nodes: Node[]
    start: XYPosition
    includeInputs: boolean
    copyOrigins?: Map<string, XYPosition>
  } | null>(null)
  const [draggedNodeIds, setDraggedNodeIds] = useState<Set<string> | null>(null)
  const [altDraggedIds, setAltDraggedIds] = useState<Set<string> | null>(null)
  const suppressAltClick = useRef(false)
  const suppressCopyContextMenu = useRef(false)
  const galleryExtractDrag = useRef<{
    sourceNodeId: string
    items: CanvasUploadItem[]
    hitPath: string
    pointerId: number
    start: XYPosition
    lastClient: XYPosition
    relX: number
    relY: number
    sourceRect: DOMRect
    gridElement: HTMLElement | null
    layout: GalleryLayoutMode
    canReorder: boolean
    active: boolean
    outsideSource: boolean
    reorderPlan: GalleryReorderPlan | null
    tileElements: HTMLElement[]
    autoScrollRaf: number | null
    lastScrollTime: number
  } | null>(null)
  const galleryGhostRef = useRef<HTMLDivElement>(null)
  const galleryDropMarkerRef = useRef<HTMLDivElement>(null)
  const [galleryAnnouncement, setGalleryAnnouncement] = useState('')
  const [galleryDragGhost, setGalleryDragGhost] = useState<{
    leadPath: string
    leadLabel: string
    count: number
    canReorder: boolean
    outsideSource: boolean
    reorderTarget: number | null
    x: number
    y: number
  } | null>(null)
  const imageDrag = useRef<{
    assetId?: string
    dropScope?: string
    path: string
    label: string
    previewUrl?: string
    source: 'canvas' | 'library'
    sourceNodeId?: string
    originPos?: XYPosition
    start: XYPosition
    active: boolean
    capturesPointer: boolean
    dropRect: DOMRect | null
    panelRect: DOMRect | null
    flowRect: DOMRect | null
    overLibrary: boolean
    overFlow: boolean
  } | null>(null)
  const dragPreviewRef = useRef<HTMLDivElement>(null)
  const [libraryDragGhost, setLibraryDragGhost] = useState<{
    dropScope?: string
    dropLabel?: string
    source: 'canvas' | 'library'
    previewUrl?: string
    label: string
    ready: boolean
    x: number
    y: number
  } | null>(null)
  const [dragOverLibrary, setDragOverLibrary] = useState(false)
  const contentNodes = useStableNodes(nodes, sameContentNode)
  const structuralNodes = useStableNodes(nodes, sameStructuralNode)
  const isAnyNodeInteracting = nodes.some(node => node.dragging || node.resizing)
  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks])
  const taskByIdRef = useRef(taskById)
  taskByIdRef.current = taskById
  const cloneRuns = useMemo(() => {
    const batches = new Map<string, CloneRunState>()
    for (const node of contentNodes) {
      const data = node.data as UploadNodeData
      if (node.type === 'uploadNode' && data.cloneBatch?.jobs?.length) {
        batches.set(node.id, cloneRunState(data.cloneBatch, taskById, Boolean(data.running), data.resultReplacements))
      }
    }
    const sources = new Map<string, { id: string; run: CloneRunState }>()
    for (const edge of edges) {
      const run = batches.get(edge.target)
      if (run && edge.sourceHandle === 'image' && edge.targetHandle === 'image' &&
        run.startedAt >= (sources.get(edge.source)?.run.startedAt ?? 0)) sources.set(edge.source, { id: edge.target, run })
    }
    return { batches, sources }
  }, [contentNodes, edges, taskById])
  useEffect(() => {
    const completed = [...cloneRuns.batches].filter(([, run]) => run.state === 'succeeded' && !run.pending)
    const finished = completed.filter(([id]) => (graphRef.current.nodes.find(node => node.id === id)?.data as UploadNodeData)?.cloneBatch?.finishedAt === undefined)
    if (!finished.length) return
    const byId = new Map(finished)
    setNodes(nodes => nodes.map(node => {
      const run = byId.get(node.id)
      const { cloneBatch: batch, resultReplacements } = node.data as UploadNodeData
      if (!run || !batch || batch.finishedAt !== undefined) return node
      const paths = [...new Set(run.rows.flatMap(row => row.task?.resultPaths.map(path => resultReplacements?.[path] ?? path) ?? []))]
      if (!paths.length) return node
      const items = paths.map(path => ({ path, label: fileName(path) }))
      return { ...node, data: {
        ...node.data, ...items[0], uploadImages: items.length > 1 ? items : undefined,
        cloneBatch: { ...batch, finishedAt: run.finishedAt },
      } }
    }))
  }, [cloneRuns, setNodes])
  const comfyResults = useMemo(() => {
    const byId = new Map(contentNodes.map(node => [node.id, node]))
    const latest = new Map<string, Node<PaintNodeData>>()
    const finished = new Map<string, Node<PaintNodeData>>()
    const origins = new Map<string, string>()
    const waiting = new Set<string>()
    for (const edge of edges) {
      if (edge.sourceHandle !== 'image' || edge.targetHandle !== 'image' || byId.get(edge.source)?.data.kind !== 'comfy_flow') continue
      const node = byId.get(edge.target) as Node<PaintNodeData> | undefined
      const outcome = node?.data.comfyOutcome
      if (!node || !outcome) continue
      origins.set(node.id, edge.source)
      if (outcome.phase === 'waiting') waiting.add(node.id)
      if ((latest.get(edge.source)?.data.comfyOutcome?.startedAt ?? 0) <= outcome.startedAt) latest.set(edge.source, node)
      if (outcome.phase === 'finished' && outcome.paths.length &&
        (finished.get(edge.source)?.data.comfyOutcome?.startedAt ?? 0) <= outcome.startedAt) finished.set(edge.source, node)
    }
    return { latest, finished, origins, waiting }
  }, [contentNodes, edges])
  const retouchRuns = useMemo(() => {
    const byId = new Map(contentNodes.map(node => [node.id, node]))
    const runs = new Map<string, RetouchResultState[]>()
    for (const node of contentNodes) {
      if (node.data.kind === 'product_retouch' && node.data.retouchRunId) runs.set(node.id, [])
    }
    for (const edge of edges) {
      const run = runs.get(edge.source)
      if (!run || edge.sourceHandle !== 'image' || (edge.targetHandle !== 'image' && edge.targetHandle !== 'paint-input')) continue
      const target = byId.get(edge.target)
      if (!target || (target.type !== 'uploadNode' && target.type !== 'paintNode')) continue
      const data = target.data as UploadNodeData & Partial<PaintNodeData>
      if (data.retouchRunId !== byId.get(edge.source)?.data.retouchRunId) continue
      const task = taskById.get(data.lastTaskId ?? '')
      const uploadedPath = target.type === 'uploadNode' ? canvasUploadOutput(target.data, 'image') : undefined
      const paths = uploadedPath ? [uploadedPath] : (task?.resultPaths.map(path => data.resultReplacements?.[path] ?? path) ?? [])
      const error = retouchSubmissionErrorOf(data) || task?.error || (task?.status === 'succeeded' && !paths.length ? '任务未返回图片' : undefined)
      const status = data.running ? 'submitting' : uploadedPath ? 'succeeded' : error ? 'failed' : task?.status ?? 'queued'
      run.push({ paths, error, status })
    }
    return runs
  }, [contentNodes, edges, taskById])
  useEffect(() => {
    const ready = contentNodes.flatMap(node => {
      if (node.type !== 'uploadNode') return []
      const data = node.data as UploadNodeData
      if (!data.retouchTask || data.path || !data.lastTaskId) return []
      const task = taskById.get(data.lastTaskId)
      const path = task?.status === 'succeeded' ? task.resultPaths[0] : undefined
      return path ? [{ id: node.id, path, finishedAt: task?.updatedAt || Math.floor(Date.now() / 1000) }] : []
    })
    if (!ready.length) return
    const byId = new Map(ready.map(item => [item.id, item]))
    setNodes(nodes => nodes.map(node => {
      const item = byId.get(node.id)
      const data = node.data as UploadNodeData
      if (!item || data.path || !data.retouchTask) return node
      const ext = fileName(item.path).match(/\.[^.]+$/)?.[0] ?? ''
      return {
        ...node,
        data: {
          ...data,
          path: item.path,
          label: `产品精修${ext}`,
          running: false,
          retouchSubmissionError: undefined,
          retouchTask: { ...data.retouchTask, finishedAt: item.finishedAt },
        },
      }
    }))
  }, [contentNodes, setNodes, taskById])
  useEffect(() => {
    const updates = new Map<string, { data: Node['data']; update: NonNullable<ReturnType<typeof batchGalleryUpdate>> }>()
    for (const node of contentNodes) {
      if (!isBatchLoopTarget(node)) continue
      const { activeTaskIds: ids, resultReplacements } = node.data as PaintNodeData
      if (!ids?.length) continue
      const displayed = node.type === 'uploadNode' ? canvasUploadItems(node.data).map(item => item.path) : []
      const update = batchGalleryUpdate(ids, taskById, Boolean(node.data.running), displayed, resultReplacements)
      if (update) updates.set(node.id, { data: node.data, update })
    }
    if (!updates.size) return
    setNodes(current => current.map(node => {
      const output = updates.get(node.id)
      if (!output || node.data !== output.data) return node
      const { paths, unchanged, activeTaskIds } = output.update
      if (unchanged) return { ...node, data: { ...node.data, activeTaskIds, resultReplacements: undefined } }
      const items = paths.map(path => ({ path, label: fileName(path) }))
      return {
        ...node, type: 'uploadNode', width: undefined, height: undefined, measured: undefined,
        data: {
          ...node.data, ...items[0], batchLoopOutput: true, activeTaskIds,
          uploadImages: items.length > 1 ? items : undefined, uploadSelection: [], uploadFolded: false,
          resultReplacements: activeTaskIds ? node.data.resultReplacements : undefined,
        },
      }
    }))
    setEdges(current => current.map(edge => updates.has(edge.target) && edge.targetHandle === 'paint-input'
      ? { ...edge, targetHandle: 'image' } : edge))
  }, [contentNodes, taskById, setNodes, setEdges])
  const imagePathsByNode = useMemo(() => new Map(contentNodes.map((node) => {
    if (node.data.kind === 'smart_storyboard') return [node.id, (node.data.storyImages as string[] | undefined) ?? []]
    const cloneBatch = cloneRuns.batches.get(node.id)
    if (cloneBatch && (node.data as UploadNodeData).cloneBatch?.finishedAt === undefined) {
      const paths = cloneBatch.rows.flatMap(row => row.paths)
      const selected = (node.data as UploadNodeData).uploadSelection?.find(path => paths.includes(path))
      return [node.id, selected ? [selected] : paths.slice(0, 1)]
    }
    if (node.type === 'uploadNode' || node.type === 'assetNode') {
      const path = canvasUploadOutput(node.data, 'image')
      if (path) return [node.id, [path]]
      const retouchData = node.data as UploadNodeData
      if (retouchData.retouchTask && retouchData.lastTaskId) {
        const retouchPath = taskById.get(retouchData.lastTaskId)?.resultPaths[0]
        if (retouchPath) return [node.id, [retouchPath]]
      }
      return [node.id, []]
    }
    if (node.data.kind === 'sketch_board') {
      const path = (node.data as UploadNodeData).path
      return [node.id, path && canvasFileKind(path) === 'image' ? [path] : []]
    }
    const comfy = node.data.kind === 'comfy_flow' ? comfyResults.finished.get(node.id)?.data : node.data as PaintNodeData
    if (comfy?.comfyOutcome?.phase === 'finished') {
      return [node.id, comfy.comfyOutcome.paths.map(path => comfy.resultReplacements?.[path] ?? path)]
    }
    if (node.data.kind === 'comfy_flow') return [node.id, (node.data as CanvasComfyData).resultPaths ?? []]
    const retouchRun = retouchRuns.get(node.id)
    if (retouchRun) return [node.id, retouchRun.flatMap(result => result.paths)]
    const clone = node.data.kind === 'one_click_clone' && cloneRuns.sources.get(node.id)
    if (clone) {
      const paths = clone.run.rows.flatMap(row => row.paths)
      const output = contentNodes.find(item => item.id === clone.id)
      return [node.id, paths.length || !output ? paths : canvasUploadImages(output.data).map(item => item.path)]
    }
    if (node.data.kind === 'batch_loop') {
      const runs = (node.data.batchLoopTasks as BatchLoopTask[] | undefined) ?? []
      return [node.id, [...new Set(runs.flatMap(entry => taskById.get(entry.taskId)?.resultPaths ?? []))]]
    }
    if (node.data.kind === 'batch_gen' || node.type === 'storyboardNode') {
      const screens = (node.data as StoryboardNodeData).screens ?? []
      const skuItems = (node.data.skuItems as { taskId?: string }[] | undefined) ?? []
      return [node.id, [...new Set([...screens, ...skuItems].flatMap(entry => taskById.get(entry.taskId ?? '')?.resultPaths ?? []))]]
    }
    const aiFusion = node.data.kind === 'local_fusion' && node.data.fusionMode === '双图细节修复'
    const localFusion = node.data.kind === 'local_fusion' && !aiFusion
    if (Array.isArray(node.data.activeTaskIds)) {
      const generated = node.data.activeTaskIds.flatMap(id => taskById.get(String(id))?.resultPaths ?? [])
      if (generated.length && !localFusion) return [node.id, generated]
    }
    const task = taskById.get(String(node.data.lastTaskId ?? ''))
    if (task?.resultPaths.length && !localFusion) {
      const data = node.data as PaintNodeData
      const replacements = data.resultReplacements
      const paths = typeof data.resultTaskIndex === 'number'
        ? (task.resultPaths[data.resultTaskIndex] ? [task.resultPaths[data.resultTaskIndex]] : [])
        : task.resultPaths
      return [node.id, paths.map(path => replacements?.[path] ?? path)]
    }
    const replacements = (node.data as PaintNodeData).resultReplacements
    const slices = (node.data as PaintNodeData).gridSlices
    if (slices?.length) return [node.id, slices.map(path => replacements?.[path] ?? path)]
    if (!aiFusion && typeof node.data.resultPath === 'string' && canvasFileKind(node.data.resultPath) === 'image') {
      return [node.id, [replacements?.[node.data.resultPath] ?? node.data.resultPath]]
    }
    const imported = (node.data.importedMedia as ImportedMedia[] | undefined) ?? []
    return [node.id, imported.flatMap((media) =>
      media.path && media.previewPath ? [replacements?.[media.path] ?? media.path] : [],
    )]
  })), [contentNodes, taskById, retouchRuns, comfyResults, cloneRuns])
  const imagePathsByNodeRef = useRef(imagePathsByNode)
  imagePathsByNodeRef.current = imagePathsByNode
  // Upgrade only the old batch-to-paint provenance wire, never unrelated imported links.
  useEffect(() => {
    const replacements = new Map<string, Edge[]>()
    const upgraded = new Set<string>()
    for (const edge of initialGraph.edges) {
      if (edge.sourceHandle !== 'archive' || edge.targetHandle !== 'paint-input') continue
      const batch = initialGraph.nodes.find(node => node.id === edge.source)
      const paint = initialGraph.nodes.find(node => node.id === edge.target)
      if (batch?.data.kind !== 'batch_gen' || paint?.type !== 'paintNode') continue
      const data = paint.data as PaintNodeData
      if (!data.referencePaths?.length) continue
      replacements.set(edge.id, screenInputEdges(initialGraph, imagePathsByNodeRef.current, batch,
        paint.id, data.referencePaths, data.resultPath))
      upgraded.add(paint.id)
    }
    if (!upgraded.size) return
    setNodes(current => current.map(node => upgraded.has(node.id) ? {
      ...node, data: { ...node.data, hasArchivedInput: true, referencePaths: [],
        imageOrder: node.data.imageOrder ?? node.data.referencePaths },
    } : node))
    setEdges(current => current.flatMap(edge => replacements.get(edge.id) ?? [edge]))
  }, [initialGraph, setEdges, setNodes])
  useEffect(() => {
    if (nodes.some(node => node.dragging || node.resizing)) return
    const fitted = fitCanvasGroups(nodes, imagePathsByNode)
    if (fitted !== nodes) setNodes(fitted)
    setEdges(current => normalizeGroupedImageEdges(fitted, current, imagePathsByNode))
  }, [nodes, imagePathsByNode, setNodes, setEdges])
  const canvasImages = useMemo(() => Array.from(new Set(
    Array.from(imagePathsByNode.values()).flat(),
  )).map((path) => ({ path, label: path.split(/[\\/]/).pop() ?? path })), [imagePathsByNode])
  const canvasTasks = useMemo(() => {
    const ids = new Set<string>()
    for (const node of contentNodes) {
      if (typeof node.data.lastTaskId === 'string') ids.add(node.data.lastTaskId)
      if (Array.isArray(node.data.taskIds)) {
        for (const id of node.data.taskIds) if (typeof id === 'string') ids.add(id)
      }
      for (const job of (node.data as UploadNodeData).cloneBatch?.jobs ?? []) {
        if (job.taskId) ids.add(job.taskId)
      }
      if (node.type === 'storyboardNode' || node.data.kind === 'batch_gen') {
        for (const screen of (node.data as StoryboardNodeData).screens ?? []) {
          if (screen.taskId) ids.add(screen.taskId)
        }
        for (const sku of (node.data.skuItems as { taskId?: string }[] | undefined) ?? []) {
          if (sku.taskId) ids.add(sku.taskId)
        }
      }
    }
    return tasks.filter((task) => ids.has(task.id) && !task.canvasLogHidden)
  }, [contentNodes, tasks])
  const savedGraph = useRef<string | null>(null)
  if (savedGraph.current === null) savedGraph.current = serializeCanvasGraph(storedGraph.nodes, storedGraph.edges)

  const saveGraph = useCallback((json: string) => {
    const previous = pendingCanvasSaves.get(canvas.id) ?? Promise.resolve()
    const save = previous.then(async () => {
      if (json !== savedGraph.current) {
        await api.updateCanvasGraph(canvas.id, json)
        savedGraph.current = json
        window.dispatchEvent(new Event('xiaomei:canvas-graph-saved'))
      }
      try {
        // A restored draft may have been normalized or edited before the first save.
        if (sessionStorage.getItem(draftKey) !== null &&
          json === serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)) {
          sessionStorage.removeItem(draftKey)
        }
      } catch (error) { console.error('Unable to clear canvas draft', error) }
    })
    const settled = save.catch(() => {})
    pendingCanvasSaves.set(canvas.id, settled)
    void settled.then(() => {
      if (pendingCanvasSaves.get(canvas.id) === settled) pendingCanvasSaves.delete(canvas.id)
    })
    return save
  }, [canvas.id, draftKey])

  useLayoutEffect(() => {
    const snapshot = () => serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
    const flush = async () => {
      try {
        let json
        do {
          json = snapshot()
          await saveGraph(json)
        } while (json !== snapshot())
        setSaveError('')
      } catch (error) {
        setSaveError(String(error))
        throw error
      }
    }
    // A page reload can tear down IPC before a queued write starts.
    const backup = () => {
      const json = snapshot()
      try {
        if (json !== savedGraph.current || pendingCanvasSaves.has(canvas.id)) sessionStorage.setItem(draftKey, json)
        else sessionStorage.removeItem(draftKey)
      } catch (error) { console.error('Unable to back up canvas draft', error) }
      void saveGraph(json).catch(console.error)
    }
    openCanvasWriters.add(flush)
    window.addEventListener('pagehide', backup)
    return () => {
      openCanvasWriters.delete(flush)
      window.removeEventListener('pagehide', backup)
    }
  }, [canvas.id, draftKey, saveGraph])

  const addCanvasFiles = useCallback((paths: string[], position: XYPosition, {
    replaceId, groupId, labels, groupUploads, center, firstId, alignedSize,
  }: {
    replaceId?: string
    groupId?: string
    labels?: string[]
    groupUploads?: boolean
    center?: boolean
    firstId?: string
    alignedSize?: { width: number; height: number }
  } = {}) => {
    if (!paths.length) return
    const picked = paths.map((path, i) => ({ path, label: labels?.[i] || fileName(path) }))
    const files = groupUploads ? [...new Map(picked.map(item => [item.path, item])).values()] : picked
    const galleryId = groupUploads && files.length > 1 ? crypto.randomUUID() : undefined
    if (galleryId && center) nodePlacement.current.set(galleryId, position)
    recordEdit()
    setNodes((current) => {
      const group = groupId ? current.find(node => node.id === groupId && node.type === 'group' && !node.data.collapsed) : undefined
      if (group) {
        const members = current.filter(node => node.parentId === group.id)
        const children = files.map((data): Node => ({
          id: crypto.randomUUID(), type: 'uploadNode', parentId: group.id, position: { x: 0, y: 0 }, data,
        }))
        const nextMembers = [...members, ...children]
        const { positions, size, imageGroup } = canvasGroupGrid(nextMembers, imagePathsByNodeRef.current, group)
        return [...current.map(node => {
          if (node.id === group.id) {
            return { ...node, selected: true, width: undefined, height: undefined, style: { ...node.style, ...size } }
          }
          const nextPos = positions.get(node.id)
          if (nextPos) {
            const normalized = imageGroup ? prepareMemberForImageGroup(node) : node
            return { ...normalized, selected: false, position: nextPos }
          }
          return { ...node, selected: false }
        }), ...children.map(node => ({ ...node, position: positions.get(node.id) ?? node.position }))]
      }
      const target = current.find(node => node.id === replaceId)
      const previous = target && groupUploads ? canvasUploadItems(target.data) : []
      const previousPaths = new Set(previous.map(item => item.path))
      const added = files.filter(item => !previousPaths.has(item.path))
      if (!added.length) return current
      const items = [...previous, ...added]
      const galleryData = groupUploads && items.length > 1 ? { ...items[0], uploadImages: items } : undefined
      const replacements = current.map((node) => {
        if (node.id !== target?.id) return { ...node, selected: false }
        if (galleryData) return { ...node, selected: true,
          width: previous.length > 1 ? node.width : undefined,
          height: previous.length > 1 ? node.height : undefined,
          data: { ...node.data, ...galleryData },
        }
        return {
          ...node, selected: true, data: replaceUploadData(node, paths[0], labels?.[0]),
          ...(canvasFileKind(paths[0]) !== canvasFileKind(String(node.data.path ?? '')) && { width: undefined, height: undefined }),
        }
      })
      if (galleryId && galleryData && !target) {
        const galleryPos = resolveAutoAvoid(position, { width: 320, height: 260 }, replacements)
        return [...replacements, {
          id: galleryId, type: 'uploadNode', position: galleryPos, data: { ...galleryData, uploadSelection: [] }, selected: true,
        }]
      }
      const offset = galleryData ? files.length : target ? 1 : 0
      const acc = [...replacements]
      for (const [index, data] of files.slice(offset).entries()) {
        const desired = { x: position.x + (index + offset) * 34, y: position.y + (index + offset) * 30 }
        const placed = alignedSize
          ? findNonOverlappingPosition(desired, alignedSize, acc, { rightOnly: true, gap: STITCH_RESULT_GAP })
          : resolveAutoAvoid(desired, { width: 300, height: 260 }, acc)
        acc.push({
          id: index===0 && firstId ? firstId : crypto.randomUUID(),
          type: 'uploadNode',
          position: placed,
          ...alignedSize,
          data,
          selected: true,
        })
      }
      return acc
    })
    const previous = replaceId && graphRef.current.nodes.find(node => node.id === replaceId)
    if (previous && (!groupUploads || !previous.data.path)) {
      const data = replaceUploadData(previous, paths[0], labels?.[0])
      if (groupUploads && files.length > 1) data.uploadImages = files
      const ports = canvasPorts({ type: previous.type, data })
      setEdges(current => pruneUploadEdges(current, previous.id, ports))
    }
  }, [recordEdit, resolveAutoAvoid, setNodes, setEdges])

  const appendCanvasUploads = useCallback((id: string, paths: string[]) => {
    const { nodes } = graphRef.current
    const target = nodes.find(node => node.id === id)
    if (target) addCanvasFiles(paths, canvasNodePosition(target, nodes), { replaceId: id, groupUploads: true })
  }, [addCanvasFiles])

  const importGroupImages = useCallback(async (id: string) => {
    const paths = await api.pickImageFiles(true)
    const group = graphRef.current.nodes.find(node => node.id === id && node.type === 'group')
    if (group && paths.length) addCanvasFiles(paths, group.position, { groupId: group.id })
  }, [addCanvasFiles])

  const removeGroupBackground = useCallback(async (id: string, paths: string[], single = false) => {
    if (groupCutoutRunning.current || !paths.length) return
    groupCutoutRunning.current = true
    const progress = { total: paths.length, single, startedAt: Date.now() }
    setGroupCutout(progress)
    const results: string[] = []
    const errors: string[] = []
    try {
      await api.prepareCanvasBackground()
      setGroupCutout({ ...progress, processed: 0 })
      for (const [index, path] of paths.entries()) {
        try { results.push(await api.removeCanvasBackground(path)) }
        catch (error) { errors.push(`${fileName(path)}，${String(error)}`) }
        setGroupCutout({ ...progress, processed: index + 1 })
      }
      const current = graphRef.current.nodes
      const group = current.find(node => node.id === id && (single || node.type === 'group' || canvasUploadImages(node.data).length > 1))
      if (group && results.length) {
        const position = single
          ? canvasResultPositionBeside(group, current, { width: IMPORTED_IMAGE_EDGE, height: IMPORTED_IMAGE_EDGE }, 60)
          : canvasNodePosition(group, current)
        const offset = single ? 0 : (group.measured?.width ?? Number(group.style?.width ?? EMPTY_GROUP_SIZE.width)) + 62
        addCanvasFiles(results, { x: position.x + offset, y: position.y })
      }
      if (errors.length) throw new Error(`已输出 ${results.length} 张，${errors.length} 张失败。 ${errors[0]}`)
      if (group) pushToast({ title: single ? '已去除背景' : `已输出 ${results.length} 张透明图片`,
        body: group.type === 'group' ? '结果已添加到分组右侧' : '结果已添加到图片卡右侧', tone: 'success' })
    } finally {
      groupCutoutRunning.current = false
      setGroupCutout(undefined)
    }
  }, [addCanvasFiles, pushToast])

  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return
    const webview = getCurrentWebview()
    let stopped = false
    const listen = webview.onDragDropEvent(({ payload }) => {
      if (stopped || payload.type !== 'drop' || !canvasAcceptsGlobalInput(stageRef.current)) return
      const stage = stageRef.current
      const point = { x: payload.position.x / window.devicePixelRatio, y: payload.position.y / window.devicePixelRatio }
      const target = document.elementFromPoint(point.x, point.y)
      if (!stage || !target || !stage.contains(target)) return
      if (favoritesRef.current?.contains(target)) {
        const images = payload.paths.filter((path) => canvasFileKind(path) === 'image')
        if (images.length) void favoritesActions.current?.saveImages(images, target)
        else pushToast({ title: '无法导入图片', body: '请选择 PNG、JPEG、WebP 或 GIF 图片', tone: 'error' })
        return
      }
      const codexPanel = target.closest('.xm-codex-panel')
      if (!target.closest('.react-flow') && !codexPanel) return
      const paths = payload.paths.filter((path) => canvasFilePattern.test(path))
      if (!paths.length) {
        pushToast({ title: '无法导入素材', body: '请选择图片、影音、Office/WPS、PDF 或 XMind 文件', tone: 'error' })
        return
      }
      if (codexPanel) {
        const rect = stage.getBoundingClientRect()
        const panelRect = codexPanel.getBoundingClientRect()
        const leftPanel = panelRect.left - rect.left < rect.right - panelRect.right
        const centerX = leftPanel ? (panelRect.right+rect.right)/2 : (rect.left+panelRect.left)/2
        const dropPosition = reactFlow.screenToFlowPosition({
          x: centerX,
          y: rect.top + rect.height / 2,
        })
        addCanvasFiles(paths, dropPosition, { center:true, groupUploads: paths.length>1 && paths.every(p=>canvasFileKind(p)==='image') })
        setPicker(null)
        return
      }
      const upload = target.closest('.upload-node-card, .canvas-uploaded-image, .canvas-document-card, .canvas-upload-gallery')?.closest<HTMLElement>('.react-flow__node')
      const group = target.closest<HTMLElement>('.react-flow__node-group')
      const imagesOnly = paths.every(path => canvasFileKind(path) === 'image')
      const groupId = !upload && imagesOnly ? group?.dataset.id : undefined
      const replaces = upload && !upload.querySelector('.canvas-upload-gallery') && paths.length === 1
      addCanvasFiles(paths, reactFlow.screenToFlowPosition(point), { replaceId: upload?.dataset.id, groupId, groupUploads: !replaces && !paths.some(p=>canvasFileKind(p)==='video') })
      setPicker(null)
      stage.focus({ preventScroll: true })
    })
    void listen.catch((error) => console.error('Unable to listen for dropped files', error))
    return () => {
      stopped = true
      void listen.then((unlisten) => unlisten(), () => {})
    }
  }, [addCanvasFiles, pushToast, reactFlow])

  useEffect(() => {
    if (isAnyNodeInteracting) return
    const timer = window.setTimeout(() => {
      const json = serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
      void saveGraph(json).then(() => setSaveError(''), (err) => setSaveError(String(err)))
    }, 500)
    return () => window.clearTimeout(timer)
  }, [nodes, edges, isAnyNodeInteracting, saveGraph])

  useEffect(() => () => {
    const raf = galleryExtractDrag.current?.autoScrollRaf
    if (raf != null) window.cancelAnimationFrame(raf)
    const json = serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
    void saveGraph(json).catch(console.error)
  }, [saveGraph])

  async function returnToWorkspace() {
    setReturning(true)
    try {
      const json = serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
      await saveGraph(json)
      // A result may have arrived during the first write, even if the run has already settled.
      const needsFinalSave = runningNodePromises.current.size > 0
        || json !== serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
      const pendingSave = needsFinalSave ? (async () => {
        while (runningNodePromises.current.size > 0) {
          await Promise.allSettled(runningNodePromises.current.values())
        }
        await saveGraph(serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges))
      })() : undefined
      setReturning(false)
      onBack(pendingSave)
    } catch (err) {
      setSaveError(String(err))
      setReturning(false)
    }
  }

  const nodeTypes = useMemo(
    () => ({
      uploadNode: UploadNodeCard,
      assetNode: UploadNodeCard,
      promptNode: PromptNodeCard,
      layerOutputNode: LayerOutputCard,
      chatNode: ChatNodeCard,
      paintNode: PaintNodeCard,
      generatorNode: PaintNodeCard,
      storyboardNode: StoryboardGroupCard,
      specialistNode: SpecialistNodeCard,
      group: GroupNodeCard,
      archivedNode: ArchivedCanvasNode,
    }),
    [],
  )

  const edgeTypes = useMemo(
    () => ({
      removable: RemovableEdge,
    }),
    [],
  )

  const patchNodeData = useCallback(
    (id: string, patch: Record<string, unknown> | ((data: Node['data']) => Node['data']), undoable = true) => {
      if (undoable) recordEdit(`${id}:${Object.keys(patch).join(',')}`)
      const node = graphRef.current.nodes.find(item => item.id === id)
      if (typeof patch !== 'function' && typeof patch.path === 'string' &&
        (node?.type === 'uploadNode' || node?.type === 'assetNode')) {
        const ports = canvasPorts({ type: node.type, data: { ...node.data, ...patch } })
        setEdges(current => pruneUploadEdges(current, id, ports))
      }
      if (typeof patch !== 'function' && Array.isArray(patch.excludedLinkedPaths) && patch.excludedLinkedPaths.length) {
        const excluded = new Set(patch.excludedLinkedPaths)
        setEdges(current => current.filter((edge: ScreenInputEdge) =>
          edge.target !== id || !edge.screenInputPath || !excluded.has(edge.screenInputPath)))
      }
      const applyPatch = (curr: Node[]) => curr.map(n => {
        if (n.id !== id) return n
        const change = typeof patch === 'function' ? patch(n.data) : patch
        const resetSize = (n.type === 'uploadNode' || n.type === 'assetNode') && typeof change.path === 'string'
          && canvasFileKind(change.path) !== canvasFileKind(String(n.data.path ?? ''))
        return { ...n, ...(resetSize && { width: undefined, height: undefined }), data: { ...n.data, ...change } }
      })
      graphRef.current = { ...graphRef.current, nodes: applyPatch(graphRef.current.nodes) }
      setNodes(applyPatch)
    },
    [recordEdit, setNodes, setEdges],
  )

  const deleteNode = useCallback(
    (id: string) => {
      recordEdit()
      setNodes((curr) => curr.filter((n) => n.id !== id))
      setEdges((curr) =>
        curr.filter((e) => e.source !== id && e.target !== id),
      )
    },
    [recordEdit, setNodes, setEdges],
  )

  const manageUploadGallery = useCallback((id: string, patch: Partial<UploadNodeData>, resetSize = false) => {
    if (Object.keys(patch).some(key => key !== 'uploadSelection')) recordEdit()
    if ('uploadImages' in patch) {
      stageRef.current?.focus({ preventScroll: true })
      const node = graphRef.current.nodes.find(node => node.id === id)
      if (node) {
        const ports = canvasPorts({ type: node.type, data: { ...node.data, ...patch } })
        setEdges(current => pruneUploadEdges(current, id, ports))
      }
    }
    setNodes(current => current.map(node => node.id === id ? {
      ...node, selected: true, ...(resetSize && { width: undefined, height: undefined }), data: { ...node.data, ...patch },
    } : { ...node, selected: false }))
  }, [recordEdit, setEdges, setNodes])

  const replaceCloneResult = useCallback((id: string, original: string, replacement: string) => {
    const node = graphRef.current.nodes.find(item => item.id === id)
    const data = node?.data as UploadNodeData | undefined
    const batch = data?.cloneBatch
    if (!data || !batch) return
    const previous = data.resultReplacements?.[original] ?? original
    if (previous === replacement) return
    const items = canvasUploadItems(data)
    const paths = batch.finishedAt === undefined
      ? cloneRunState(batch, taskByIdRef.current, Boolean(data.running), data.resultReplacements).rows.flatMap(row => row.paths)
      : items.map(item => item.path)
    if (!paths.includes(previous)) return
    if (paths.includes(replacement)) throw new Error('此图片已在当前节点中')
    recordEdit()
    setNodes(current => current.map(node => {
      if (node.id !== id) return node.selected ? { ...node, selected: false } : node
      const latest = node.data as UploadNodeData
      if (!latest.cloneBatch) return node
      const currentPath = latest.resultReplacements?.[original] ?? original
      const next: Partial<UploadNodeData> = {
        resultReplacements: { ...latest.resultReplacements, [original]: replacement },
        uploadSelection: [replacement],
      }
      if (latest.cloneBatch.finishedAt !== undefined) {
        const images = canvasUploadItems(latest)
        if (!images.some(image => image.path === currentPath) || images.some(image => image.path === replacement)) return node
        const updated = images.map(image => image.path === currentPath ? { path: replacement, label: fileName(replacement) } : image)
        Object.assign(next, updated[0], { uploadImages: updated.length > 1 ? updated : undefined })
      }
      return { ...node, selected: true, data: { ...latest, ...next } }
    }))
  }, [recordEdit, setNodes])

  const removeEdgeById = useCallback(
    (edgeId: string) => {
      recordEdit()
      setEdges((curr) => curr.filter((e) => e.id !== edgeId))
    },
    [recordEdit, setEdges],
  )

  const collectUpstreamFrom = useCallback(
    (
      targetId: string,
      sourceNodes: Node[],
      sourceEdges: Edge[],
      pathsByNode: Map<string, string[]>,
      tasksMap: Map<string, Task>,
      nodeById?: Map<string, Node>,
      incomingByTarget?: Map<string, Edge[]>,
      excludeSource?: string,
    ) => {
      const incoming = (incomingByTarget
        ? incomingByTarget.get(targetId) ?? []
        : sourceEdges.filter((e) => e.target === targetId))
        .filter((e) => e.source !== excludeSource)
      const target = nodeById ? nodeById.get(targetId) : sourceNodes.find(node => node.id === targetId)
      const renderResult = target?.data.renderResult
      const comparisonInputs: string[] | undefined = target?.data.kind === 'compare_slider' ? [] : undefined
      const promptParts: string[] = []
      const imagePaths: string[] = []
      const connected: ConnectedInputs = {}
      const linkedCrops: Record<string, CanvasFusionCrop> = {}
      const append = (port: string, paths: string[]) => {
        if (!paths.length) return
        connected[port] = [...new Set([...(connected[port] ?? []), ...paths])]
      }

      for (const edge of incoming) {
        const snapshot = (edge as ScreenInputEdge).screenInputPath
        if (snapshot && (target?.type === 'paintNode' || target?.type === 'chatNode' || (target?.type === 'specialistNode' &&
            ['batch_gen','product_retouch','one_click_clone'].includes(String(target.data.kind)) && portType(edge.targetHandle) === 'image'))) {
          imagePaths.push(snapshot)
          append(target.type === 'specialistNode' ? edge.targetHandle! : 'image', [snapshot])
          append('visual', [snapshot])
          continue
        }
        if (edge.sourceHandle === 'archive' || edge.targetHandle === 'archive') continue
        const src = nodeById ? nodeById.get(edge.source) : sourceNodes.find((n) => n.id === edge.source)
        if (!src) continue
        // Result links identify the source card. The composer keeps the submitted reference images.
        if (target?.data.cloneBatch && src.data.kind === 'one_click_clone') continue
        if (target?.data.retouchRunId && src.data.kind === 'product_retouch') continue
        if (renderResult && (src.data.kind === 'ai_render' || src.data.kind === 'local_fusion'
          || target?.data.comfyOutcome && src.data.kind === 'comfy_flow')) continue
        const sourcePort = portType(edge.sourceHandle) ?? 'image'
        const targetPort = edge.targetHandle === 'media' || edge.targetHandle === 'table'
          || edge.targetHandle === 'video-input' || edge.targetHandle === 'paint-input'
          || edge.targetHandle === 'prompt-input' || edge.targetHandle === 'chat-input'
          || edge.targetHandle === 'fusion-input'
          ? (sourcePort === 'mixed' ? 'image' : sourcePort) : edge.targetHandle ?? (sourcePort === 'mixed' ? 'image' : sourcePort)
        if (sourcePort === 'image' || sourcePort === 'mixed') {
          const kind = src.data.kind
          const forwarded = src.data.batchLoopOutput && Array.isArray(src.data.activeTaskIds)
            ? pathsByNode.get(src.id) ?? []
            : kind === 'smart_storyboard' && target?.data.frameSource === src.id
            ? (target.data.videoKeyframes as string[] ?? [])
            : linkedGalleryPaths(src, target) ?? collectOutputImages(src, sourceNodes, sourceEdges, pathsByNode)
          imagePaths.push(...forwarded)
          if (target?.data.kind === 'video' && (src.data.videoFrameSlot === 'first' || src.data.videoFrameSlot === 'last')) {
            append('frame:' + src.data.videoFrameSlot, forwarded.slice(0, 1))
          }
          if (comparisonInputs && forwarded.length) {
            comparisonInputs.push(forwarded[0])
            // Keep the selected image first, then allow a single gallery to supply both slots.
            if (src.type === 'uploadNode' || src.type === 'assetNode') {
              imagePaths.push(...canvasUploadImages(src.data).map(item => item.path))
            }
          }
          if (target?.data.kind === 'local_fusion' && edge.targetHandle === 'fusion-input') {
            if (src.data.fusionCropOrigin) {
              append('image:patch', forwarded)
            } else {
              append('image', forwarded)
            }
          } else {
            append(targetPort, forwarded)
          }
          append('visual', forwarded)
          if (target?.data.kind === 'local_fusion' && (targetPort === 'image:patch' || edge.targetHandle === 'fusion-input') && src.data.fusionCropOrigin) {
            const crop = src.data.fusionCropOrigin as CanvasFusionCrop
            const task = tasksMap.get(String(src.data.lastTaskId ?? ''))
            if (task?.referencePaths.includes(crop.preview)) {
              for (const path of forwarded) {
                if (task.resultPaths.includes(path)) linkedCrops[path] = crop
              }
            }
          }
          if (kind === 'camera_control') promptParts.push(cameraPrompt(src.data.camera as Camera | undefined))
          if (kind === 'product_guard') promptParts.push(guardPrompt(src))
          if (kind === 'expert_team') {
            const expert = src.data as ChatNodeData
            if (expert.outputText) promptParts.push(expert.outputText)
          }
        }
        if (sourcePort === 'audio' || sourcePort === 'file' || sourcePort === 'video') {
          const path = src.type === 'uploadNode' || src.type === 'assetNode'
            ? canvasUploadOutput(src.data, sourcePort) : src.data.resultPath ?? src.data.path
          if (typeof path === 'string' && canvasFileKind(path) === sourcePort) {
            append(targetPort, [path])
            if (sourcePort === 'video') append('visual', [path])
          }
        }
        if (src.type === 'promptNode') {
          const t = String((src.data as PromptNodeData).text ?? '').trim()
          if (t) promptParts.push(t)
        } else if (src.type === 'specialistNode') {
          if (sourcePort !== 'prompt' && sourcePort !== 'mixed') continue
          const note = String(src.data.outputText ?? src.data.note ?? '').trim()
          if (src.data.kind === 'camera_control') promptParts.push(cameraPrompt(src.data.camera as Camera | undefined))
          else if (src.data.kind === 'product_guard') promptParts.push(guardPrompt(src))
          else if (src.data.kind === 'multi_table' && src.data.table) {
            const output = tableText(src.data.table as Table)
            if (output) promptParts.push(output)
          } else if (note) promptParts.push(note)
        } else if (src.type === 'chatNode') {
          const cData = src.data as ChatNodeData
          const out = chatReplyText(String(cData.outputText || '')).trim()
          if (out) promptParts.push(out)
        }
      }
      if (target?.data.kind === 'local_fusion') {
        const allImages = connected.image ?? []
        if (!(connected['image:patch']?.length) && allImages.length > 1) {
          connected['image:patch'] = allImages.slice(1)
        }
      }
      const paths = comparisonInputs && comparisonInputs.length >= 2
        ? comparisonInputs.slice(0, 2) : [...new Set(imagePaths)]
      return { promptParts: [...new Set(promptParts)], imagePaths: paths, connected, linkedCrops }
    },
    [],
  )

  const collectUpstreamForNode = useCallback(
    (targetId: string, excludeSource?: string) => {
      const { nodes: currentNodes, edges: currentEdges } = graphRef.current
      return collectUpstreamFrom(
        targetId,
        currentNodes,
        currentEdges,
        imagePathsByNodeRef.current,
        taskByIdRef.current,
        undefined,
        undefined,
        excludeSource,
      )
    },
    [collectUpstreamFrom],
  )

  useEffect(() => {
    const buffers = chatStreamBuffersRef.current
    const handleStreamPayload = (payload: CanvasChatStreamEvent) => {
      const buf = buffers.get(payload.runId)
      if (!buf) return
      if (payload.kind === 'reasoning') {
        buf.explicitReasoning += payload.text
      } else {
        buf.rawContent += payload.text
      }
      if (buf.rafId !== undefined) return
      buf.rafId = window.requestAnimationFrame(() => {
        buf.rafId = undefined
        const current = buffers.get(payload.runId)
        if (!current) return
        const split = splitStreamingThinkContent(current.rawContent, current.explicitReasoning)
        patchNodeData(
          current.nodeId,
          {
            outputText: split.content,
            reasoningText: split.reasoning,
            thinkingActive: split.thinkingActive || (payload.kind === 'reasoning' && !split.content),
          },
          false,
        )
      })
    }

    let unlisten: (() => void) | undefined
    let disposed = false
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void listen<CanvasChatStreamEvent>('canvas-chat:stream', (event) => {
        if (!disposed && event.payload) handleStreamPayload(event.payload)
      })
        .then((fn) => {
          if (disposed) fn()
          else unlisten = fn
        })
        .catch(() => {})
    }
    const onBrowserStream = (event: Event) => {
      const detail = (event as CustomEvent<CanvasChatStreamEvent>).detail
      if (detail) handleStreamPayload(detail)
    }
    window.addEventListener('xiaomei:canvas-chat-stream', onBrowserStream)
    return () => {
      disposed = true
      unlisten?.()
      window.removeEventListener('xiaomei:canvas-chat-stream', onBrowserStream)
      for (const buf of buffers.values()) {
        if (buf.rafId !== undefined) window.cancelAnimationFrame(buf.rafId)
      }
    }
  }, [patchNodeData])

  const cancelChatNode = useCallback(
    async (chatId: string) => {
      const runId = activeChatRunIdsRef.current.get(chatId)
      if (!runId) return
      try {
        await api.cancelCanvasChat(runId)
      } catch {
        // 忽略后端已完成时产生的取消错误
      }
    },
    [],
  )

  const spawnPaintFromChat = useCallback(
    (chatId: string) => {
      const current = graphRef.current.nodes
      const target = current.find((n) => n.id === chatId)
      if (!target) return
      const cData = target.data as ChatNodeData
      const outputText = chatReplyText(String(cData.outputText ?? '')).trim()
      if (!outputText) {
        pushToast({ title: '暂无输出内容可发送到绘画节点', body: '', tone: 'error' })
        return
      }
      const position = canvasResultPosition(target, current, 430)
      const paintId = crypto.randomUUID()
      const defaults = newCanvasPaintDefaults(imageProviders[0])
      recordEdit()
      setNodes((curr) => [
        ...curr.map((node) => (node.selected ? { ...node, selected: false } : node)),
        {
          id: paintId,
          type: 'paintNode',
          position,
          selected: true,
          data: {
            title: '绘画',
            ...defaults,
            n: 1,
            extraPrompt: '',
          },
        },
      ])
      setEdges((curr) =>
        addEdge(
          {
            id: `e-${chatId}-${paintId}`,
            source: chatId,
            sourceHandle: 'mixed',
            target: paintId,
            targetHandle: 'paint-input',
            type: 'removable',
          },
          curr,
        ),
      )
      pushToast({ title: '已创建并连接下游绘画节点', body: '可直接调整比例和张数并运行', tone: 'success' })
    },
    [imageProviders, pushToast, recordEdit, setEdges, setNodes],
  )

  const executeChatNodeOnly = useCallback(
    async (chatId: string, freshPathsByNode?: Map<string, string[]>): Promise<boolean> => {
      const existing = runningNodePromises.current.get(chatId)
      if (existing) return existing
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === chatId)
        if (!target) return false
        const cData = target.data as ChatNodeData
        const { nodes: currentNodes, edges: currentEdges } = graphRef.current
        const pathsMap = freshPathsByNode ?? imagePathsByNodeRef.current
        const { promptParts, imagePaths, connected } = collectUpstreamFrom(
          chatId,
          currentNodes,
          currentEdges,
          pathsMap,
          taskByIdRef.current,
        )
        const { providerId, model } = canvasChatOptions(providers, cData).selection
        const startedAt = Date.now()
        const outcome = (status: 'succeeded' | 'failed' | 'cancelled') => ({
          status,
          seconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
        })
        const chatFailure = (reason: unknown) =>
          new Error(`「${nodeDisplayName(target)}」运行失败：${reason instanceof Error ? reason.message : String(reason)}`)
        const orderedImages = resolveOrderedReferenceImages(
          imagePaths,
          cData.referencePaths,
          cData.imageOrder,
          cData.excludedLinkedPaths,
        )
        const rawUserInput = (cData.userPrompt ?? '').trim()
        let combinedUserPrompt = [...promptParts, rawUserInput]
          .map((s) => s.trim())
          .filter(Boolean)
          .join('\n')
        if (!providerId || !model) {
          patchNodeData(chatId, { chatRun: outcome('failed') }, false)
          throw chatFailure('请在 API 设置中添加对话平台并选择模型')
        }
        if (!combinedUserPrompt && !connected.file?.length && !connected.video?.length && !orderedImages.length) {
          patchNodeData(chatId, { chatRun: outcome('failed') }, false)
          throw chatFailure('请输入要求或连接提示词节点')
        }
        const runId = crypto.randomUUID()
        const previousOutput = cData.outputText ?? ''
        const previousReasoning = cData.reasoningText ?? ''
        const opts = normalizeChatOptions({
          temperature: cData.temperature,
          maxTokens: cData.maxTokens,
          maxContextTurns: cData.maxContextTurns,
        })
        const history = buildChatHistoryPayload(cData.turns, Boolean(cData.multiTurn), opts.maxContextTurns)

        runningNodes.current.add(chatId)
        activeChatRunIdsRef.current.set(chatId, runId)
        chatStreamBuffersRef.current.set(runId, { nodeId: chatId, rawContent: '', explicitReasoning: '' })
        patchNodeData(
          chatId,
          {
            running: true,
            chatStartedAt: startedAt,
            activeRunId: runId,
            outputText: '',
            reasoningText: '',
            thinkingActive: false,
          },
          false,
        )
        try {
          const videos = connected.video ?? []
          if (target.data.videoAnalysis && !videos.length) throw Error('请接入有可用视频的素材或视频节点')
          if (videos.length && !combinedUserPrompt) combinedUserPrompt = videoBrief
          for (const path of videos) {
            const sheet = await videoSheet(path)
            if (activeCodexRun.current?.targets.has(chatId)) activeCodexRun.current.signal.throwIfAborted()
            orderedImages.push(sheet.path)
            combinedUserPrompt += '\n附件 '+orderedImages.length+' 是视频采样图。'+sheet.note
          }
          const files = await Promise.all(
            (connected.file ?? []).map(async (path) => {
              if (/\.(csv|tsv|txt)$/i.test(path)) return `${fileName(path)}\n${await api.readCanvasTableFile(path)}`
              try {
                const { text } = await api.inspectCanvasDocument(path)
                if (!text) throw new Error('没有可读取的文字')
                return `${fileName(path)}\n${text}`
              } catch (error) {
                throw new Error(`${fileName(path)}，${error instanceof Error ? error.message : String(error)}`)
              }
            }),
          )
          combinedUserPrompt = [combinedUserPrompt, ...files].filter(Boolean).join('\n\n')
          const voice = cData.systemPrompt === CHAT_SYSTEM_PLACEHOLDER ? '' : cData.systemPrompt?.trim()
          const skill = useWorkbench.getState().skills.find((item) => item.id === cData.skillId)
          const response = await api.runCanvasChatStream({
            providerId,
            model,
            systemPrompt: [voice, skill?.systemPrompt].filter(Boolean).join('\n\n'),
            userPrompt: combinedUserPrompt || '请分析参考图。',
            imagePaths: orderedImages,
            runId,
            history,
            temperature: opts.temperature,
            maxTokens: opts.maxTokens,
          })
          const res = {
            ...response,
            reply: chatReplyText(response.reply),
            reasoning: response.reasoning && chatReplyText(response.reasoning),
          }
          if (!res.cancelled && videos.length && !res.reply.trim()) throw Error('视频分析未返回文字，请检查识图模型')
          if (!res.cancelled && !res.reply.trim() && response.reply.trim()) throw new Error(CHAT_IMAGE_ONLY)
          const finalSeconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
          if (res.cancelled) {
            const keptReply = res.reply || previousOutput
            const keptReasoning = res.reasoning ?? (res.reply ? '' : previousReasoning)
            patchNodeData(
              chatId,
              {
                outputText: keptReply,
                reasoningText: keptReasoning,
                thinkingActive: false,
                chatRun: { status: 'cancelled', seconds: finalSeconds },
              },
              false,
            )
            pushToast({ title: '已停止本次对话', body: res.reply ? '已保留流式生成的部分内容' : '', tone: 'success' })
            return false
          }
          const latestTurns = Array.isArray(cData.turns) ? cData.turns : []
          const nextTurns = cData.multiTurn
            ? [
                ...latestTurns,
                {
                  id: runId,
                  userPrompt: rawUserInput || combinedUserPrompt || '请分析参考图。',
                  reply: res.reply,
                  reasoning: res.reasoning || undefined,
                  imageCount: orderedImages.length,
                  model: res.model || model,
                  seconds: finalSeconds,
                  createdAt: Date.now(),
                },
              ].slice(-30)
            : latestTurns
          const completedPrompt = cData.multiTurn ? '' : cData.userPrompt
          patchNodeData(
            chatId,
            current => ({
              outputText: res.reply,
              reasoningText: res.reasoning ?? '',
              thinkingActive: false,
              chatRun: { status: 'succeeded', seconds: finalSeconds },
              chatRunSignature: chatNodeInputSignature(
                { ...cData, turns: nextTurns, userPrompt: completedPrompt }, promptParts, imagePaths, [...(connected.file ?? []), ...(connected.video ?? [])],
              ),
              turns: nextTurns,
              ...(cData.multiTurn && current.userPrompt === cData.userPrompt ? { userPrompt: completedPrompt } : {}),
            }),
            false,
          )
          return true
        } catch (error) {
          const buf = chatStreamBuffersRef.current.get(runId)
          const split = buf ? splitStreamingThinkContent(buf.rawContent, buf.explicitReasoning) : null
          patchNodeData(
            chatId,
            {
              outputText: split?.content || previousOutput,
              reasoningText: split?.reasoning || previousReasoning,
              thinkingActive: false,
              chatRun: outcome('failed'),
            },
            false,
          )
          throw chatFailure(error)
        } finally {
          const buf = chatStreamBuffersRef.current.get(runId)
          if (buf?.rafId !== undefined) window.cancelAnimationFrame(buf.rafId)
          chatStreamBuffersRef.current.delete(runId)
          if (activeChatRunIdsRef.current.get(chatId) === runId) {
            activeChatRunIdsRef.current.delete(chatId)
          }
          runningNodes.current.delete(chatId)
          patchNodeData(
            chatId,
            { running: false, chatStartedAt: undefined, activeRunId: undefined, thinkingActive: false },
            false,
          )
        }
      })()
      runningNodePromises.current.set(chatId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(chatId) === promise) {
          runningNodePromises.current.delete(chatId)
        }
      }
    },
    [providers, collectUpstreamFrom, patchNodeData, pushToast],
  )

  const recordPaintTask = useCallback((paintId: string, taskId: string, activeTaskIds?: string[]) => patchNodeData(paintId, data => ({
    lastTaskId: taskId,
    activeTaskIds,
    paintSubmissionError: undefined,
    resultReplacements: undefined,
    resultSplitTaskId: undefined,
    resultSplitNodeIds: undefined,
    resultTaskIndex: undefined,
    resultSplitFrom: undefined,
    taskIds: [...new Set([
      ...(Array.isArray(data.taskIds) ? data.taskIds : []),
      ...(typeof data.lastTaskId === 'string' ? [data.lastTaskId] : []),
      taskId,
    ])],
  }), false), [patchNodeData])

  const executePromptLlmOnly = useCallback(
    async (promptId: string, upstream: Map<string, string[]> | (() => Promise<Map<string, string[]>>)): Promise<boolean> => {
      const existing = runningNodePromises.current.get(promptId)
      if (existing) return existing
      const manual = typeof upstream === 'function'
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === promptId)
        if (!target || target.type !== 'promptNode') return false
        const pData = target.data as PromptNodeData
        runningNodes.current.add(promptId)
        patchNodeData(promptId, { running: true }, false)
        try {
          const output = await promptRuns.run(promptId, async () => {
            const { providerId, model } = canvasChatOptions(providers, pData.textModel).selection
            if (!providerId || !model) throw new Error('请在 API 设置中添加对话平台并选择模型')
            const freshPathsByNode = manual ? await upstream() : upstream
            const { nodes, edges } = graphRef.current
            const { promptParts, imagePaths } = collectUpstreamFrom(
              promptId, nodes, edges, freshPathsByNode, taskByIdRef.current,
            )
            const references = [...new Set([...imagePaths, ...(pData.referencePaths ?? [])])]
            const userPrompt = [pData.request, promptParts.join('\n'), pData.text].filter(Boolean).join('\n').trim()
            if (!userPrompt && !references.length) throw new Error('请填写处理要求或连接参考素材')
            return {
              signature: promptLlmInputSignature(pData, promptParts, references),
              input: {
                providerId, model,
                systemPrompt: pData.systemPrompt || '根据输入生成可直接使用的提示词，只输出提示词正文。',
                userPrompt: userPrompt || '根据参考图生成提示词。',
                imagePaths: references,
              },
            }
          })
          if (!output) {
            if (!manual) useWorkbench.setState({ bannerError: '上游「提示词」已取消，已中止运行当前节点' })
            return false
          }
          patchNodeData(promptId, output, manual)
          return true
        } catch (error) {
          if (manual) throw error
          useWorkbench.setState({ bannerError: `上游「提示词」运行失败：${error instanceof Error ? error.message : String(error)}` })
          return false
        } finally {
          runningNodes.current.delete(promptId)
          patchNodeData(promptId, { running: false }, false)
        }
      })()
      runningNodePromises.current.set(promptId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(promptId) === promise) {
          runningNodePromises.current.delete(promptId)
        }
      }
    },
    [providers, collectUpstreamFrom, patchNodeData, promptRuns],
  )

  const executeReversePromptOnly = useCallback(
    async (reverseId: string, freshPathsByNode: Map<string, string[]>): Promise<boolean> => {
      const existing = runningNodePromises.current.get(reverseId)
      if (existing) return existing
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === reverseId)
        if (!target || target.type !== 'specialistNode' || target.data.kind !== 'reverse_prompt') return false
        const { nodes: currentNodes, edges: currentEdges } = graphRef.current
        const { imagePaths } = collectUpstreamFrom(
          reverseId,
          currentNodes,
          currentEdges,
          freshPathsByNode,
          taskByIdRef.current,
        )
        const localImages = ((target.data.slotPaths as ConnectedInputs | undefined)?.image ?? []).filter(Boolean)
        const sources = imagePaths.length ? imagePaths : localImages
        if (!sources.length) {
          useWorkbench.setState({ bannerError: '上游「反推提示词」节点未连接或选择图片' })
          return false
        }
        const { providerId, model } = canvasChatOptions(providers, target.data.textModel as ModelConfig | undefined).selection
        if (!providerId || !model) {
          useWorkbench.setState({ bannerError: '上游「反推提示词」节点缺少识图模型，请在 API 设置中配置' })
          return false
        }
        const sig = reversePromptInputSignature(target.data, sources)
        runningNodes.current.add(reverseId)
        patchNodeData(reverseId, { running: true }, false)
        try {
          let instruction = typeof target.data.reverseInstruction === 'string' ? target.data.reverseInstruction.trim() : ''
          if (!instruction) {
            const prefs = await api.getAppPreferences().catch(() => null)
            instruction = prefs?.reversePromptTemplate?.trim()
              || '根据参考图片反推可直接用于 AI 生图的中文提示词。具体描述主体外观、数量与位置、构图与机位、背景、主辅色、光线与阴影、材质纹理和视觉风格；直接输出提示词正文。'
          }
          const reply = await api.runMultimodalChat({
            providerId,
            model,
            systemPrompt: instruction,
            userPrompt: '请结合附带图片，直接输出高质量 AI 生图提示词正文，不要输出多余寒暄。',
            imagePaths: sources,
          }, { reversePrompt: true })
          const text = reply.reply.trim()
          if (!text) throw new Error('模型未返回反推提示词')
          patchNodeData(reverseId, { outputText: text, reverseRunSignature: sig }, false)
          return true
        } catch (error) {
          useWorkbench.setState({ bannerError: `上游「反推提示词」运行失败：${error instanceof Error ? error.message : String(error)}` })
          return false
        } finally {
          runningNodes.current.delete(reverseId)
          patchNodeData(reverseId, { running: false }, false)
        }
      })()
      runningNodePromises.current.set(reverseId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(reverseId) === promise) {
          runningNodePromises.current.delete(reverseId)
        }
      }
    },
    [providers, collectUpstreamFrom, patchNodeData],
  )

  const executeExpertTeamOnly = useCallback(
    async (expertNodeId: string, freshPathsByNode: Map<string, string[]>): Promise<boolean> => {
      const existing = runningNodePromises.current.get(expertNodeId)
      if (existing) return existing
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === expertNodeId)
        if (!target || target.type !== 'specialistNode' || target.data.kind !== 'expert_team') return false
        type ExpertEntry = { id: string; name: string; instructions: string; role?: string; skillId?: string; textModel?: ModelConfig; pauseAfter?: boolean }
        const experts = (Array.isArray(target.data.experts) ? target.data.experts : []) as ExpertEntry[]
        if (!experts.length) return false
        const { nodes: currentNodes, edges: currentEdges } = graphRef.current
        const { promptParts, imagePaths } = collectUpstreamFrom(
          expertNodeId,
          currentNodes,
          currentEdges,
          freshPathsByNode,
          taskByIdRef.current,
        )
        const taskText = [promptParts.join('\n'), String(target.data.request ?? '')].map((s) => s.trim()).filter(Boolean).join('\n')
        const skills = useWorkbench.getState().skills
        runningNodes.current.add(expertNodeId)
        patchNodeData(expertNodeId, { running: true }, false)
        try {
          const results: { id: string; name: string; text: string; input: string }[] = []
          for (const expert of experts) {
            const selection = canvasChatOptions(providers, expert.textModel ?? (target.data.textModel as ModelConfig | undefined)).selection
            if (!selection.providerId || !selection.model) {
              throw new Error(`专家「${expert.name || '未命名'}」未配置可用对话模型`)
            }
            const skill = skills.find((item) => item.id === expert.skillId)
            const systemPrompt = [expert.role && `你的角色是：${expert.role}`, skill?.systemPrompt, expert.instructions]
              .filter(Boolean).join('\n\n') || `你是${expert.name || '专业助手'}，按要求输出结果。`
            const userPrompt = [taskText || '分析所连接的参考图。', ...results.map((item) => `${item.name}结果：\n${item.text}`)]
              .filter(Boolean).join('\n\n')
            const reply = await api.runMultimodalChat({
              providerId: selection.providerId,
              model: selection.model,
              systemPrompt,
              userPrompt,
              imagePaths,
            })
            results.push({ id: expert.id, name: expert.name, text: reply.reply, input: userPrompt })
            if (expert.pauseAfter) {
              patchNodeData(expertNodeId, { outputText: reply.reply, expertReview: { nextIndex: results.length, results } }, false)
              throw new Error(`上游「专家协作」在「${expert.name || '专家'}」处已暂停待审阅，请审阅后再运行下游`)
            }
          }
          const finalText = results.at(-1)?.text ?? ''
          patchNodeData(expertNodeId, { outputText: finalText, expertReview: null }, false)
          return Boolean(finalText.trim())
        } catch (error) {
          useWorkbench.setState({ bannerError: error instanceof Error ? error.message : String(error) })
          return false
        } finally {
          runningNodes.current.delete(expertNodeId)
          patchNodeData(expertNodeId, { running: false }, false)
        }
      })()
      runningNodePromises.current.set(expertNodeId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(expertNodeId) === promise) {
          runningNodePromises.current.delete(expertNodeId)
        }
      }
    },
    [providers, collectUpstreamFrom, patchNodeData],
  )

  const executeUpstreamPaintOnly = useCallback(
    async (paintId: string, freshPathsByNode: Map<string, string[]>): Promise<boolean> => {
      const existing = runningNodePromises.current.get(paintId)
      if (existing) return existing
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === paintId)
        if (!target) return false
        const gData = target.data as PaintNodeData
        let task = gData.lastTaskId ? taskByIdRef.current.get(gData.lastTaskId) : undefined
        if (!task || (task.status !== 'queued' && task.status !== 'running')) {
          const { nodes: currentNodes, edges: currentEdges } = graphRef.current
          const { promptParts, imagePaths } = collectUpstreamFrom(
            paintId,
            currentNodes,
            currentEdges,
            freshPathsByNode,
            taskByIdRef.current,
          )
          runningNodes.current.add(paintId)
          patchNodeData(paintId, { running: true }, false)
          try {
            const input = await paintRequest(gData, imageProviders, promptParts, imagePaths)
            if (task?.status === 'succeeded' && task.resultPaths.length && samePaintRequest(input, task)) {
              freshPathsByNode.set(paintId, task.resultPaths)
              return true
            }
            task = await api.createTask(input)
            taskByIdRef.current.set(task.id, task)
            recordPaintTask(paintId, task.id)
            await refreshTasks()
          } catch (error) {
            useWorkbench.setState({ bannerError: `上游「${gData.title || '绘画'}」提交失败：${error instanceof Error ? error.message : String(error)}` })
            return false
          } finally {
            runningNodes.current.delete(paintId)
            patchNodeData(paintId, { running: false }, false)
          }
        }
        const taskId = task.id
        const deadline = Date.now() + 10 * 60 * 1000
        while (task && (task.status === 'queued' || task.status === 'running')) {
          if (Date.now() > deadline) {
            useWorkbench.setState({ bannerError: `等待上游「${gData.title || '绘画'}」超时，请稍后重试` })
            return false
          }
          await new Promise<void>((resolve) => { window.setTimeout(resolve, 700) })
          await refreshTasks()
          task = useWorkbench.getState().tasksById[taskId]
          if (task) taskByIdRef.current.set(taskId, task)
        }
        if (task?.status === 'succeeded' && task.resultPaths.length > 0) {
          freshPathsByNode.set(paintId, task.resultPaths)
          return true
        }
        const reason = task?.error || (task?.status === 'cancelled' ? '任务已取消' : '未生成有效图片')
        useWorkbench.setState({ bannerError: `上游「${gData.title || '绘画'}」未完成：${reason}` })
        return false
      })()
      runningNodePromises.current.set(paintId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(paintId) === promise) {
          runningNodePromises.current.delete(paintId)
        }
      }
    },
    [collectUpstreamFrom, imageProviders, patchNodeData, recordPaintTask, refreshTasks],
  )

  const ensureUpstreamExecuted = useCallback(
    async (targetId: string, waitingNodeId = targetId): Promise<Map<string, string[]>> => {
      const freshPathsByNode = new Map(imagePathsByNodeRef.current)
      const ancestors = collectTopologicalUpstream(targetId, graphRef.current.nodes, graphRef.current.edges)
      if (!ancestors.length) return freshPathsByNode
      try {
        for (const ancestor of ancestors) {
          const workflow = activeCodexRun.current
          if (workflow?.targets.has(targetId)) {
            workflow.signal.throwIfAborted()
            if (workflow.done.has(ancestor.id)) continue
          }
          let latestNode = graphRef.current.nodes.find((item) => item.id === ancestor.id)
          if (!latestNode) continue
          const waitingLabel = `等待上游「${nodeDisplayName(latestNode)}」`
          if (isBatchLoopTarget(latestNode) && (latestNode.data as PaintNodeData).activeTaskIds?.length) {
            // Each loop job has distinct inputs. Replaying the last one would replace the collection.
            const deadline = Date.now() + 10 * 60 * 1000
            let batch = latestNode.data as PaintNodeData
            const ids = batch.activeTaskIds
            if (batch.running || batchPaintPending(batch.activeTaskIds, taskByIdRef.current)) {
              patchNodeData(waitingNodeId, { upstreamWaitingLabel: waitingLabel }, false)
            }
            while (batch.running || batchPaintPending(batch.activeTaskIds, taskByIdRef.current)) {
              if (Date.now() > deadline) throw new Error(`${waitingLabel}超时，请稍后重试`)
              await new Promise(resolve => window.setTimeout(resolve, 700))
              const current = graphRef.current.nodes.find(node => node.id === ancestor.id)
              if (!current) throw new Error('上游批量执行节点已删除')
              batch = current.data as PaintNodeData
            }
            const paths = batch.batchLoopOutput && !batch.activeTaskIds
              ? canvasUploadImages(batch).map(item => item.path)
              : batchPaintPaths(batch.activeTaskIds ?? ids ?? [], taskByIdRef.current, batch.resultReplacements)
            if (!paths.length) throw new Error('上游批量执行没有可用图片，请先重新生成')
            freshPathsByNode.set(ancestor.id, paths)
            continue
          }
          if (latestNode.type === 'specialistNode' && ['batch_gen','one_click_clone','product_retouch'].includes(String(latestNode.data.kind))
              && !freshPathsByNode.get(latestNode.id)?.length && graphRef.current.edges.some(edge =>
                edge.source === ancestor.id && (edge as ScreenInputEdge).commerceInput && (edge.target === targetId || ancestors.some(n => n.id === edge.target)))) {
            throw Error('请先在上游「' + nodeDisplayName(latestNode) + '」完成生成，再运行下游节点')
          }
          const ongoing = runningNodePromises.current.get(latestNode.id)
          if (ongoing) {
            patchNodeData(waitingNodeId, { upstreamWaitingLabel: waitingLabel }, false)
            const ok = await ongoing
            if (!ok) throw new Error(`上游「${nodeDisplayName(latestNode)}」运行失败，已中止运行当前节点`)
            latestNode = graphRef.current.nodes.find(item => item.id === ancestor.id)
            if (!latestNode) continue
            const finishedTask = typeof latestNode.data.lastTaskId === 'string'
              ? taskByIdRef.current.get(latestNode.data.lastTaskId)
              : undefined
            if (finishedTask?.status === 'succeeded' && finishedTask.resultPaths.length) {
              const replacements = (latestNode.data as PaintNodeData).resultReplacements
              freshPathsByNode.set(latestNode.id, finishedTask.resultPaths.map(path => replacements?.[path] ?? path))
            }
          }
          const { promptParts, imagePaths, connected } = collectUpstreamFrom(
            latestNode.id,
            graphRef.current.nodes,
            graphRef.current.edges,
            freshPathsByNode,
            taskByIdRef.current,
          )
          const needsRun = shouldRunUpstreamNode(latestNode, {
            promptParts,
            imagePaths,
            connectedFiles: [...(connected.file ?? []), ...(connected.video ?? [])],
            pathsByNode: freshPathsByNode,
            taskById: taskByIdRef.current,
            paintNeedsRefresh,
          })
          if (!needsRun) continue
          patchNodeData(waitingNodeId, { upstreamWaitingLabel: waitingLabel }, false)
          let ok = true
          if (latestNode.type === 'chatNode') {
            ok = await executeChatNodeOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'promptNode') {
            ok = await executePromptLlmOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'specialistNode' && latestNode.data.kind === 'reverse_prompt') {
            ok = await executeReversePromptOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'specialistNode' && latestNode.data.kind === 'expert_team') {
            ok = await executeExpertTeamOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'paintNode' || latestNode.type === 'generatorNode') {
            ok = await executeUpstreamPaintOnly(latestNode.id, freshPathsByNode)
          }
          if (!ok) {
            const detail = useWorkbench.getState().bannerError
            throw new Error(detail || `上游「${nodeDisplayName(latestNode)}」运行失败，已中止运行当前节点`)
          }
        }
        return freshPathsByNode
      } finally {
        patchNodeData(waitingNodeId, { upstreamWaitingLabel: undefined }, false)
      }
    },
    [
      collectUpstreamFrom,
      executeChatNodeOnly,
      executeExpertTeamOnly,
      executePromptLlmOnly,
      executeReversePromptOnly,
      executeUpstreamPaintOnly,
      patchNodeData,
      paintNeedsRefresh,
    ],
  )

  const ensureUpstreamForInteractiveNode = useCallback(
    async (nodeId: string) => {
      const previous = imagePathsByNodeRef.current
      const freshPathsByNode = await ensureUpstreamExecuted(nodeId)
      const { promptParts, imagePaths, connected } = collectUpstreamFrom(
        nodeId,
        graphRef.current.nodes,
        graphRef.current.edges,
        freshPathsByNode,
        taskByIdRef.current,
      )
      // Track replacements by upstream node and output slot, not flattened product order.
      const replacements = new Map<string, string>()
      if (['batch_gen', 'batch_loop'].includes(String(graphRef.current.nodes.find(node => node.id === nodeId)?.data.kind))) {
        for (const edge of graphRef.current.edges) {
          if (edge.target !== nodeId || (edge.targetHandle !== 'image' && edge.targetHandle !== 'paint-input')) continue
          const fresh = freshPathsByNode.get(edge.source)
          previous.get(edge.source)?.forEach((path, index) => {
            const next = fresh?.[index]
            if (next && next !== path && !connected.image?.includes(path)) replacements.set(path, next)
          })
        }
      }
      return {
        replacements,
        upstreamText: [...new Set(promptParts)].join('\n'),
        imagePaths,
        connected,
      }
    },
    [collectUpstreamFrom, ensureUpstreamExecuted],
  )

  const runChatNode = useCallback(
    async (chatId: string) => {
      const target = graphRef.current.nodes.find((n) => n.id === chatId)
      if (!target || runningNodes.current.has(chatId)) return
      try {
        const freshPathsByNode = await ensureUpstreamExecuted(chatId)
        await executeChatNodeOnly(chatId, freshPathsByNode)
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        useWorkbench.setState({ bannerError: error })
      }
    },
    [ensureUpstreamExecuted, executeChatNodeOnly],
  )

  const runPaintNode = useCallback(
    async (paintId: string, workflow?:WorkflowJob) => {
      const target = graphRef.current.nodes.find((n) => n.id === paintId)
      if (!target || runningNodes.current.has(paintId)) return
      const initialData = target.data as PaintNodeData
      if (initialData.comfyOutcome) return
      const previous = initialData.lastTaskId ? useWorkbench.getState().tasksById[initialData.lastTaskId] : undefined
      if (previous?.status === 'queued' || previous?.status === 'running' || batchPaintPending(initialData.activeTaskIds, taskByIdRef.current)) return
      runningNodes.current.add(paintId)
      patchNodeData(paintId, { running: true, paintSubmissionError: undefined }, false)
      try {
        const freshPathsByNode = await ensureUpstreamExecuted(paintId)
        const latestTarget = graphRef.current.nodes.find((n) => n.id === paintId)
        const gData = (latestTarget?.data ?? initialData) as PaintNodeData
        const { promptParts, imagePaths } = collectUpstreamFrom(
          paintId,
          graphRef.current.nodes,
          graphRef.current.edges,
          freshPathsByNode,
          taskByIdRef.current,
        )
        const input = await paintRequest(gData, imageProviders, promptParts, imagePaths)
        if (gData.retouchRunId && !input.referencePaths?.length) throw new Error('请添加商品原图后再精修')
        const retry = gData.renderResult && previous && ['failed', 'cancelled'].includes(previous.status)
          && samePaintRequest(input, previous)
        workflow?.signal.throwIfAborted()
        const created = retry ? await api.retryTask(previous.id) : await api.createTask(input)
        workflow?.track(created)
        recordPaintTask(paintId, created.id)
        useWorkbench.getState().trackSubmittedTask(created)
        // Release the area under the composer. The user can reselect this card while it runs.
        if (!gData.renderResult) {
          setNodes(current => current.map(node => node.id === paintId && node.selected
            ? { ...node, selected: false } : node))
        }
        if (gData.retouchSubmissionError) patchNodeData(paintId, { retouchSubmissionError: undefined }, false)
        if (gData.expansionSubmissionError) patchNodeData(paintId, { expansionSubmissionError: undefined }, false)
        void refreshTasks()
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        if (initialData.canvasExpansion) patchNodeData(paintId, { expansionSubmissionError: error }, false)
        else if (initialData.retouchRunId) patchNodeData(paintId, { retouchSubmissionError: error }, false)
        else if (!initialData.renderResult) patchNodeData(paintId, { paintSubmissionError: imageTaskFailureReason(error) }, false)
        else useWorkbench.setState({ bannerError: error })
        if (workflow) throw err
      } finally {
        runningNodes.current.delete(paintId)
        patchNodeData(paintId, { running: false }, false)
      }
    },
    [imageProviders, ensureUpstreamExecuted, collectUpstreamFrom, patchNodeData, recordPaintTask, refreshTasks, setNodes],
  )

  const batchLoopControls = useRef(new Map<string, { stop: boolean; submittedIds: string[] }>())
  const [runningBatchLoopIds, setRunningBatchLoopIds] = useState<string[]>([])

  const runCanvasBatchLoop = useCallback(async (batchId: string, run: Parameters<RunBatchLoop>[0]) => {
    const graph = graphRef.current
    const paint = graph.edges.filter(edge => edge.source === batchId && edge.sourceHandle === 'image')
      .map(edge => graph.nodes.find(node => node.id === edge.target))
      .find(isBatchLoopTarget)
    if (!paint) throw new Error('请把批量执行节点连接到下游绘画节点')
    const { id } = paint
    const data = paint.data as PaintNodeData
    const previous = data.lastTaskId ? useWorkbench.getState().tasksById[data.lastTaskId] : undefined
    if (runningNodes.current.has(id) || previous?.status === 'queued' || previous?.status === 'running' || batchPaintPending(data.activeTaskIds, taskByIdRef.current)) {
      throw new Error('下游绘画节点正在生成，请稍后再试')
    }
    runningNodes.current.add(id)
    patchNodeData(id, { running: true, paintSubmissionError: undefined }, false)
    try {
      // Walk both the batch and the paint node's other inputs once before planning any jobs.
      const paths = await ensureUpstreamExecuted(id, batchId)
      const { nodes, edges } = graphRef.current
      const inputs = collectUpstreamFrom(batchId, nodes, edges, paths, taskByIdRef.current)
      const positionImages = collectBatchLoopPositionImages(batchId, nodes, edges, paths)
      const { promptParts, imagePaths } = collectUpstreamFrom(
        id, nodes, edges, paths, taskByIdRef.current, undefined, undefined, batchId,
      )
      const submitted: string[] = []
      await run(async (job, concurrentBatch) => {
        const current = graphRef.current
        if (!current.edges.some(edge => edge.source === batchId && edge.sourceHandle === 'image' && edge.target === id)) {
          throw new Error('下游绘画节点的连线已断开')
        }
        const input = await paintRequest(data, imageProviders, [...promptParts, job.prompt], [...job.paths, ...imagePaths])
        const created = await api.createTask(concurrentBatch
          ? { ...input, params: { ...input.params, concurrentBatch } }
          : input)
        submitted.push(created.id)
        recordPaintTask(id, created.id, [...submitted])
        return created
      }, { ...inputs, positionImages })
    } finally {
      runningNodes.current.delete(id)
      patchNodeData(id, { running: false }, false)
    }
  }, [collectUpstreamFrom, ensureUpstreamExecuted, imageProviders, patchNodeData, recordPaintTask])

  const stopCanvasBatchLoop = useCallback((batchId: string) => {
    const control = batchLoopControls.current.get(batchId)
    if (control) control.stop = true
    const batchNode = graphRef.current.nodes.find(node => node.id === batchId)
    const loopTasks = (batchNode?.data.batchLoopTasks as BatchLoopTask[] | undefined) ?? []
    const currentTasksById = useWorkbench.getState().tasksById
    const activeIds = [...new Set([
      ...(control?.submittedIds ?? []),
      ...loopTasks.map(entry => entry.taskId),
    ])].filter(taskId => {
      const task = currentTasksById[taskId]
      return !task || task.status === 'queued' || task.status === 'running'
    })
    const cancel = useWorkbench.getState().cancelTask
    void Promise.all(activeIds.map(cancel))
  }, [])

  const triggerCanvasBatchLoop = useCallback(async (batchId: string, fromPaintId?: string, workflow?:WorkflowJob) => {
    if (batchLoopControls.current.has(batchId)) return
    const control = { stop: false, submittedIds: [] as string[] }
    batchLoopControls.current.set(batchId, control)
    setRunningBatchLoopIds(prev => (prev.includes(batchId) ? prev : [...prev, batchId]))
    try {
      await runCanvasBatchLoop(batchId, async (submit, { connected, promptParts, positionImages }) => {
        const batchNode = graphRef.current.nodes.find(node => node.id === batchId)
        if (!batchNode) throw new Error('批量执行节点已删除')
        const bData = batchNode.data as {
          batchLoop?: BatchLoopSettings
          batchOrder?: '同时生成' | '按顺序生成'
          slotPaths?: ConnectedInputs
          request?: string
          taskIds?: string[]
          guardMask?: { source?: string; strokes?: CanvasMaskStroke[] }
        }
        const loop = bData.batchLoop ?? {}
        const sequential = bData.batchOrder === '按顺序生成'
        const slot = (port: string) => connected[port]?.length ? connected[port] : bData.slotPaths?.[port] ?? []
        const products = slot('image')
        const references = slot('image:reference')
        const gifts = slot('image:gift')
        const connectedImages = [...new Set([...products, ...references, ...gifts])]
        const images = resolveBatchLoopImages({
          connectedImages,
          positionImages,
          extraImages: loop.extraImages,
          sortByPosition: loop.sortByPosition,
          reverseOrder: loop.reverseOrder,
        })
        const upstreamText = [...new Set(promptParts)].join('\n')
        const jobs = planBatchLoop(loop, images, [bData.request, upstreamText].filter(Boolean).join('\n').trim())
        if (!jobs.length) {
          throw new Error(loop.swapImages ?? true ? '请先在批量执行节点中勾选至少 1 张图片' : '请选择每轮需要切换的内容')
        }
        const product = products[0]
        const strokes = bData.guardMask?.source === product ? bData.guardMask?.strokes ?? [] : []
        const protection = product && jobs.some(job => job.paths.includes(product)) && strokes.some(stroke => !stroke.erase)
          ? await api.editCanvasImage({ operation: 'protect', source: product, strokes })
          : undefined
        const ids = [...(bData.taskIds ?? [])]
        const updated: BatchLoopTask[] = []
        if (fromPaintId) {
          setNodes(current => current.map(node => node.id === fromPaintId && node.selected
            ? { ...node, selected: false } : node))
        }
        for (const job of jobs) {
          if (control.stop) break
          const prepared = protection && job.paths.includes(product)
            ? { paths: [...job.paths, protection], prompt: `${job.prompt}\n最后一张图是商品保护参考，保留标记区域的结构和细节。` }
            : job
          workflow?.signal.throwIfAborted()
          const task = await submit(prepared, !sequential && jobs.length > 1)
          workflow?.track(task)
          control.submittedIds.push(task.id)
          ids.push(task.id)
          updated.push({
            title: job.title,
            taskId: task.id,
            paths: job.paths,
            runIndex: job.runIndex,
          })
          patchNodeData(batchId, { batchLoopTasks: [...updated], taskIds: [...ids] }, false)
          if (control.stop && (task.status === 'queued' || task.status === 'running')) {
            await useWorkbench.getState().cancelTask(task.id)
            break
          }
          if (sequential) {
            let status = task.status
            while (!control.stop && (status === 'queued' || status === 'running')) {
              await refreshTasks()
              const current = useWorkbench.getState().tasksById[task.id]
              if (!current) throw new Error('无法读取当前任务状态，请在历史记录中查看结果。')
              status = current.status
              if (status === 'queued' || status === 'running') {
                await new Promise(resolve => window.setTimeout(resolve, 700))
              }
            }
            if (workflow && status !== 'succeeded') throw Error('循环任务未完成')
            if (status === 'cancelled') control.stop = true
          }
        }
      })
    } catch (err) {
      if (fromPaintId) {
        const message = err instanceof Error ? err.message : String(err)
        patchNodeData(fromPaintId, { paintSubmissionError: imageTaskFailureReason(message) }, false)
        return
      }
      throw err
    } finally {
      await refreshTasks()
      batchLoopControls.current.delete(batchId)
      setRunningBatchLoopIds(prev => prev.filter(item => item !== batchId))
    }
  }, [patchNodeData, refreshTasks, runCanvasBatchLoop, setNodes])

  const focusCanvasNode = useCallback((nodeId: string) => {
    setNodes(current => current.map(node => ({ ...node, selected: node.id === nodeId })))
  }, [setNodes])

  const runStoryboardScreen = useCallback(
    async (nodeId: string, screenIndex: number) => {
      const target = graphRef.current.nodes.find((n) => n.id === nodeId)
      if (!target) return
      const sbData = target.data as StoryboardNodeData
      const screen = sbData.screens?.[screenIndex]
      if (!screen) return
      const { imagePaths } = collectUpstreamForNode(nodeId)
      const fallbackProvider = imageProviders[0]
      if (!fallbackProvider) {
        useWorkbench.setState({ bannerError: '请先在 API 设置中添加生图平台' })
        return
      }
      try {
        const created = await api.createTask({
          kind: imagePaths.length > 0 ? 'image2image' : 'text2image',
          providerId: fallbackProvider.id,
          model: pickDefaultImageModel(fallbackProvider),
          prompt: `${screen.headline}，${screen.subline}。${screen.prompt}`,
          params: { size: '1024x1024', n: 1 },
          referencePaths: imagePaths,
        })
        patchNodeData(nodeId, (data) => {
          const screens = (data as StoryboardNodeData).screens ?? []
          const previous = screens[screenIndex]?.taskId
          return {
            screens: screens.map((item, idx) => idx === screenIndex ? { ...item, taskId: created.id } : item),
            taskIds: [...new Set([
              ...(Array.isArray(data.taskIds) ? data.taskIds : []),
              ...(previous ? [previous] : []),
              created.id,
            ])],
          }
        })
        await refreshTasks()
      } catch (err) {
        useWorkbench.setState({
          bannerError: err instanceof Error ? err.message : String(err),
        })
      }
    },
    [imageProviders, collectUpstreamForNode, patchNodeData, refreshTasks],
  )

  // A screen already carries its own inputs. An image output would also enroll it in batch runs.
  const linkScreenEdit = useCallback((source: string, target: string) => {
    setEdges(edges => addEdge({ source, target, sourceHandle: 'archive', targetHandle: 'paint-input', type: 'removable' }, edges))
  }, [setEdges])

  const spawnPaintFromScreen = useCallback(
    (nodeId: string, screenIndex: number) => {
      const target = graphRef.current.nodes.find((n) => n.id === nodeId)
      if (!target) return
      const sbData = target.data as StoryboardNodeData
      const screen = sbData.screens?.[screenIndex]
      if (!screen) return
      const defaults = newCanvasPaintDefaults(imageProviders[0])
      recordEdit()
      const newId = crypto.randomUUID()
      setNodes((curr) => [
        ...curr,
        {
          id: newId,
          type: 'paintNode',
          position: {
            x: target.position.x + 560,
            y: target.position.y + screenIndex * 120,
          },
          data: {
            title: screen.headline,
            subtitle: screen.subline,
            ...defaults,
            n: 1,
            extraPrompt: screen.prompt,
          },
        },
      ])
      linkScreenEdit(nodeId, newId)
    },
    [imageProviders, linkScreenEdit, recordEdit, setNodes],
  )

  const attachRenderResult = useCallback((sourceId: string, task: Task, prompt: RenderResultPrompt) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId)
    if (!source || source.data.renderResultTaskId === task.id) return
    const position = canvasResultPosition(source, current, 480)
    const id = crypto.randomUUID()
    recordEdit()
    setNodes(nodes => [
      ...nodes.map(node => {
        if (node.id !== sourceId) return node
        const history = Array.isArray(node.data.taskIds) ? node.data.taskIds : []
        const previous = typeof node.data.lastTaskId === 'string' ? [node.data.lastTaskId] : []
        return { ...node, data: {
          ...node.data, lastTaskId: task.id, activeTaskIds: [task.id], renderResultTaskId: task.id,
          taskIds: [...new Set([...history, ...previous, task.id])],
        } }
      }),
      {
        id, type: 'paintNode', position,
        data: { renderResult: true, title: '渲染结果', lastTaskId: task.id,
          providerId: task.providerId, model: task.model, extraPrompt: prompt.request, renderBasePrompt: prompt.base,
          referencePaths: task.referencePaths,
          size: task.params.size ?? '1024x1024', n: task.params.n ?? 1, quality: task.params.quality },
      },
    ])
    setEdges(edges => addEdge({ source: sourceId, target: id, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable' }, edges))
  }, [recordEdit, setNodes, setEdges])

  const replaceRetouchSource = useCallback((sourceId: string, path?: string) => {
    patchNodeData(sourceId, { retouchInputs: undefined, slotPaths: { image: path ? [path] : [] } })
    setEdges(edges => edges.filter(edge =>
      edge.target !== sourceId || (edge.targetHandle ?? portType(edge.sourceHandle) ?? 'image') !== 'image'))
  }, [patchNodeData, setEdges])

  const viewRetouchSource = useCallback((id: string) => {
    setNodes(nodes => nodes.map(node => ({ ...node, selected: node.id === id })))
    void reactFlow.fitView({ nodes: [{ id }], maxZoom: 1, duration: 200 })
  }, [reactFlow, setNodes])

  const revealCanvasResult = useCallback((source: Node, current: Node[], position: XYPosition, spaceBelow: number,
    size = RENDER_RESULT_WIDTH, height = size, spaceAbove = 0) => {
    const viewport = stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect()
    const end = reactFlow.flowToScreenPosition({ x: position.x + size, y: position.y + height })
    const start = reactFlow.flowToScreenPosition({ x: position.x, y: position.y - spaceAbove })
    if (viewport && (end.x > viewport.right - 24 || end.y > viewport.bottom - 36 || spaceAbove && start.y < viewport.top + 60)) {
      const origin = canvasNodePosition(source, current)
      void reactFlow.fitBounds({
        x: origin.x, y: origin.y - spaceAbove,
        width: position.x + size - origin.x,
        height: Math.max(source.measured?.height ?? 512, position.y + height + spaceBelow - origin.y) + spaceAbove,
      }, { padding: 0.18 })
    }
  }, [reactFlow])

  const updateComfyOutcome = useCallback((id: string, next: ComfyOutcome) => {
    setNodes(nodes => nodes.map(node => {
      const previous = (node.data as PaintNodeData).comfyOutcome
      if (node.id !== id || previous?.startedAt !== next.startedAt) return node
      return { ...node, data: { ...node.data, comfyOutcome: next, running: false } }
    }))
  }, [setNodes])

  const attachComfyResult = useCallback((sourceId: string, workflowId: string, outcome: ComfyOutcome, reuseId?: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId && node.data.kind === 'comfy_flow')
    if (!source) return
    const reusable = current.find(node => node.id === reuseId && node.data.comfyOutcome)
    recordEdit()
    if (reusable) {
      setNodes(nodes => nodes.map(node => {
        if (node.id === sourceId) return { ...node, data: { ...node.data, workflowId } }
        if (node.id !== reuseId) return node
        return { ...node, data: { ...node.data, comfyOutcome: outcome, running: true, resultReplacements: undefined } }
      }))
      return reusable.id
    }
    const id = crypto.randomUUID()
    const position = canvasResultPosition(source, current, 430, 80, COMFY_RESULT_SIZE)
    setNodes(nodes => [
      ...nodes.map(node => node.id === sourceId ? { ...node, data: { ...node.data, workflowId } } : node),
      { id, type: 'paintNode', position, data: {
        title: 'ComfyUI 结果', renderResult: true, comfyOutcome: outcome, running: true,
        providerId: '', model: '', size: '', n: 1, extraPrompt: '',
      } },
    ])
    setEdges(edges => addEdge({ source: sourceId, target: id, sourceHandle: 'image', targetHandle: 'image', type: 'removable' }, edges))
    revealCanvasResult(source, current, position, 24, COMFY_RESULT_SIZE)
    return id
  }, [recordEdit, revealCanvasResult, setEdges, setNodes])

  const submitCloneJob = useCallback(async (id: string, index: number, job: CloneJob, workflow?:WorkflowJob) => {
    let update: Partial<CloneJob>
    try {
      const previous = job.taskId ? taskByIdRef.current.get(job.taskId) : undefined
      if (previous?.status === 'queued' || previous?.status === 'running' || previous?.resultPaths.length) return
      let task: Task
      if (previous?.status === 'failed' || previous?.status === 'cancelled') {
        task = await api.retryTask(previous.id)
      } else {
        const template = job.input.referencePaths?.[1]
        let input = job.input
        if (template && job.followTemplate) {
          const [width, height] = await api.canvasImageSize(template)
          // Older saved batches used 1K for template-based jobs.
          input = { ...input, params: { ...input.params, size: sizedRatio(width / height, job.resolution ?? '1K') } }
        }
        workflow?.signal.throwIfAborted()
        task = await api.createTask(input)
      }
      workflow?.track(task)
      update = { taskId: task.id, submissionError: undefined }
    } catch (error) {
      update = { submissionError: error instanceof Error ? error.message : String(error) }
    }
    patchNodeData(id, data => {
      const batch = (data as UploadNodeData).cloneBatch
      return batch ? { cloneBatch: { ...batch, jobs: batch.jobs.map((item, row) => row === index ? { ...item, ...update } : item) } } : {}
    }, false)
    return update.submissionError
  }, [patchNodeData])

  const runCloneBatch = useCallback(async (sourceId: string, jobs: CloneJob[], workflow?:WorkflowJob) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId)
    if (!source || !jobs.length) return
    const id = crypto.randomUUID()
    const size = cloneResultSize(jobs.length)
    const position = canvasResultPositionBeside(source, current, size, 80)
    const cloneBatch: CloneRun = { startedAt: Math.floor(Date.now() / 1000), jobs }
    recordEdit()
    setNodes(nodes => [...nodes, {
      id, type: 'uploadNode', position, data: { cloneBatch, running: true, path: '', label: '复刻结果' },
    }])
    setEdges(edges => addEdge({ source: sourceId, target: id, sourceHandle: 'image', targetHandle: 'image', type: 'removable',
      style: { stroke: 'var(--desktop-accent)' } }, edges))
    const stage = stageRef.current
    const viewport = stage?.querySelector('.react-flow')?.getBoundingClientRect()
    if (viewport) {
      const top = Math.max(viewport.top, topToolbar.current?.getBoundingClientRect().bottom ?? viewport.top) + 8
      const bottom = Math.min(viewport.bottom, bottomToolbar.current?.getBoundingClientRect().top ?? viewport.bottom,
        stage?.querySelector('.canvas-editor-minimap')?.getBoundingClientRect().top ?? viewport.bottom) - 8
      const origin = canvasNodePosition(source, current)
      const bounds = {
        x: origin.x, y: origin.y - 36, width: position.x + size.width - origin.x,
        height: Math.max((source.measured?.height ?? 554) + 204, position.y + size.height - origin.y) + 36,
      }
      const start = reactFlow.flowToScreenPosition(bounds)
      const end = reactFlow.flowToScreenPosition({ x: bounds.x + bounds.width, y: bounds.y + bounds.height })
      if (bottom > top && (start.x < viewport.left + 12 || start.y < top || end.x > viewport.right - 12 || end.y > bottom)) {
        const view = getViewportForBounds(bounds, viewport.width, bottom - top, MIN_CANVAS_ZOOM, 1, 0.08)
        void reactFlow.setViewport({ ...view, y: view.y + top - viewport.top })
      }
    }
    try {
      let failure:string|undefined
      for (const [index, job] of jobs.entries()) {
        const error = await submitCloneJob(id, index, job,workflow)
        if (error) failure=error
      }
      if (workflow && failure) throw Error(failure)
      await refreshTasks()
    } finally {
      patchNodeData(id, { running: false }, false)
    }
  }, [patchNodeData, reactFlow, recordEdit, refreshTasks, setEdges, setNodes, submitCloneJob])

  const retryCloneJob = useCallback(async (id: string, index: number) => {
    const result = graphRef.current.nodes.find(node => node.id === id)
    const batch = (result?.data as UploadNodeData | undefined)?.cloneBatch
    const job = batch?.jobs[index]
    if (!batch || !job || batch.finishedAt !== undefined || result?.data.running) return
    const state = cloneRunState(batch, taskByIdRef.current, false)
    if (state.pending || !['failed', 'cancelled'].includes(state.rows[index].status)) return
    patchNodeData(id, { cloneBatch: { ...batch, startedAt: Math.floor(Date.now() / 1000) }, running: true }, false)
    try {
      await submitCloneJob(id, index, job)
      await refreshTasks()
    } finally {
      patchNodeData(id, { running: false }, false)
    }
  }, [patchNodeData, refreshTasks, submitCloneJob])

  const cancelCloneBatch = useCallback(async (id: string) => {
    const node = graphRef.current.nodes.find(item => item.id === id)
    const batch = (node?.data as UploadNodeData | undefined)?.cloneBatch
    if (!batch || node?.data.running) return
    const pending = batch.jobs.flatMap(job => {
      const task = job.taskId && taskByIdRef.current.get(job.taskId)
      return task && (task.status === 'queued' || task.status === 'running') ? [task.id] : []
    })
    const result = await Promise.allSettled(pending.map(api.cancelTask))
    await refreshTasks()
    const failures = result.flatMap(entry => entry.status === 'rejected' ? [String(entry.reason)] : [])
    if (failures.length) throw new Error(failures.join('\n'))
  }, [refreshTasks])

  const attachRetouchResults = useCallback((sourceId: string, inputs: TaskInput[]) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId)
    if (!source) return
    const retouchRunId = crypto.randomUUID()
    const startedAt = Math.floor(Date.now() / 1000)
    const results: Node<UploadNodeData>[] = []
    for (const input of inputs) {
      results.push({
        id: crypto.randomUUID(),
        type: 'uploadNode',
        position: canvasResultPosition(source, [...current, ...results], 520, 78),
        data: {
          path: '',
          label: '产品精修',
          running: true,
          retouchRunId,
          retouchTask: {
            input,
            startedAt,
            originalPath: input.referencePaths?.[0],
          },
        },
      })
    }
    recordEdit()
    setNodes(nodes => [
      ...nodes.map(node => node.id === sourceId ? { ...node, data: { ...node.data, retouchRunId } } : node),
      ...results,
    ])
    setEdges(edges => results.reduce((next, result) => addEdge({
      source: sourceId, target: result.id, sourceHandle: 'image', targetHandle: 'image', type: 'removable',
    }, next), edges))
    if (results[0]) revealCanvasResult(source, current, results[0].position, 24)
    return (index: number, submission: RetouchSubmission) => {
      patchNodeData(results[index].id, { ...submission, running: false }, false)
    }
  }, [patchNodeData, recordEdit, revealCanvasResult, setNodes, setEdges])

  const retryRetouchUpload = useCallback(async (nodeId: string) => {
    const target = graphRef.current.nodes.find(node => node.id === nodeId && node.type === 'uploadNode')
    const data = target?.data as UploadNodeData | undefined
    const retouchTask = data?.retouchTask
    if (!data || !retouchTask || data.path || runningNodes.current.has(nodeId)) return
    const previous = data.lastTaskId ? taskByIdRef.current.get(data.lastTaskId) : undefined
    if (previous?.status === 'queued' || previous?.status === 'running') return
    runningNodes.current.add(nodeId)
    patchNodeData(nodeId, {
      running: true,
      retouchSubmissionError: undefined,
      retouchTask: { ...retouchTask, startedAt: Math.floor(Date.now() / 1000), finishedAt: undefined },
    }, false)
    try {
      const created = previous && (previous.status === 'failed' || previous.status === 'cancelled')
        ? await api.retryTask(previous.id)
        : await api.createTask(retouchTask.input)
      patchNodeData(nodeId, { lastTaskId: created.id, retouchSubmissionError: undefined }, false)
      await refreshTasks()
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      patchNodeData(nodeId, { retouchSubmissionError: error }, false)
    } finally {
      runningNodes.current.delete(nodeId)
      patchNodeData(nodeId, { running: false }, false)
    }
  }, [patchNodeData, refreshTasks])

  const attachFusionResult = useCallback((sourceId: string, resultPath: string, sourcePath: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId)
    if (!source) return
    const id = crypto.randomUUID()
    const provider = imageProviders[0]
    const position = canvasResultPosition(source, current, 420)
    recordEdit()
    setNodes(nodes => [
      ...nodes.map(node => ({ ...node, selected: false, ...(node.id === sourceId ? {
        data: { ...node.data, resultPath, resultSource: sourcePath, fusionResultNodeId: id },
      } : {}) })),
      {
        id, type: 'paintNode', position, selected: true,
        data: { renderResult: true, title: '融合结果', resultPath, referencePaths: [resultPath],
          providerId: provider?.id ?? '', model: pickDefaultImageModel(provider), extraPrompt: '', size: '1024x1024', n: 1 },
      },
    ])
    setEdges(edges => addEdge({ source: sourceId, target: id, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable' }, edges))
    revealCanvasResult(source, current, position, 320)
  }, [imageProviders, recordEdit, revealCanvasResult, setNodes, setEdges])

  const batchOverviewExtraWidth = useCallback((nodeId: string) => {
    const node = stageRef.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`)
    const overview = node?.querySelector('.canvas-batch-overview')
    if (!node || !overview) return 0
    return Math.max(0, (overview.getBoundingClientRect().right - node.getBoundingClientRect().right) / reactFlow.getZoom())
  }, [reactFlow])

  const outputStoryImages = useCallback((id: string, mode: string, ratio: string, images: import('./canvasStoryboardModel').StoryboardOutput[]) => {
    const [w, h] = ratio.split(':').map(Number)
    const size = uploadedImagePreviewSize(w > 0 && h > 0 ? w / h : 1, 400)
    const results = images.map(image => ({ ...image, nodeId: crypto.randomUUID() }))
    recordEdit()
    setNodes(current => {
      const source = current.find(node => node.id === id)
      if (!source) return current
      const origin = canvasNodePosition(source, current)
      const left = origin.x + (source.measured?.width ?? source.width ?? 440) + 48
      const nodes = [...current]
      for (const image of results) {
        const key = JSON.stringify([id, mode, image.itemId])
        const existing = nodes.findIndex(node => node.type === 'uploadNode' && node.data.storyOutputKey === key
          && node.data.storyOutputPath === node.data.path && !node.data.uploadImages)
        if (existing >= 0) {
          const node = nodes[existing]
          if (node.data.path !== image.path) {
            nodes[existing] = { ...node, data: { ...node.data, path: image.path, storyOutputPath: image.path } }
          }
          continue
        }
        const desired = {
          x: left + (image.index % 3) * (size.width + 32),
          y: origin.y + Math.floor(image.index / 3) * (size.height + 32),
        }
        const position = findNonOverlappingPosition(desired, size, nodes, { rightOnly: true, gap: 24 })
        nodes.push({ id: image.nodeId, type: 'uploadNode', position, ...size,
          data: { path: image.path, label: image.title || '分镜 ' + (image.index + 1), storyOutputKey: key, storyOutputPath: image.path } })
      }
      return nodes
    })
  }, [recordEdit, setNodes])

  const prepareVideoFrames = useCallback((id: string, both: boolean, patch: Record<string, unknown>) => {
    const graph = graphRef.current
    const target = graph.nodes.find(node => node.id === id && node.data.kind === 'video')
    if (!target) return
    const { added, links, inputs } = planVideoFrameInputs(target, graph.nodes, graph.edges, both)
    recordEdit()
    setNodes(nodes => [...nodes.map(node => node.id === id
      ? { ...node, selected: true, data: { ...node.data, ...patch } }
      : node.selected ? { ...node, selected: false } : node), ...added])
    if (links.length) setEdges(edges => [...edges, ...links])
    const focus = [target, ...inputs, ...added].map(node => ({ id: node.id }))
    requestAnimationFrame(() => void reactFlow.fitView({ nodes: focus, padding: 0.22, maxZoom: 1, duration: 180 }))
  }, [recordEdit, reactFlow, setNodes, setEdges])

  const spawnFrameVideo = useCallback((id: string, frames: string[], request: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source || frames.length !== 2) return
    const target = crypto.randomUUID()
    const position = canvasResultPositionBeside(source, current, { width: 360, height: 420 }, 72)
    const entry = NODE_CATALOG.find(item => item.kind === 'video')!
    recordEdit()
    setNodes(nodes => [...nodes, { id: target, type: 'specialistNode', position,
      data: { ...entry, videoMode: 'keyframes', videoKeyframes: frames, frameSource: id, request } }])
    setEdges(edges => addEdge({ source: id, target, type: 'removable', sourceHandle: 'image', targetHandle: 'video-input' }, edges))
    revealCanvasResult(source, current, position, 80, 360, 420)
  }, [recordEdit, revealCanvasResult, setEdges, setNodes])

  const spawnBatchPaint = useCallback(
    (
      nodeId: string,
      payload: BatchPaintDraft,
    ) => {
      const current = graphRef.current.nodes
      const target = current.find(node => node.id === nodeId)
      if (!target) return
      recordEdit()
      const newId = crypto.randomUUID()
      const position = canvasResultPosition(target, current, 420, 86 + batchOverviewExtraWidth(nodeId))
      const targetProvider = imageProviders.find(p => p.id === payload.model?.providerId) ?? imageProviders[0]
      const providerId = targetProvider?.id || ''
      const model = pickDefaultImageModel(targetProvider, payload.model?.model)
      setNodes(curr => [
        ...curr,
        {
          id: newId,
          type: 'paintNode',
          position,
          data: {
            title: payload.title,
            providerId,
            model,
            size: payload.size,
            quality: payload.quality,
            n: 1,
            extraPrompt: payload.prompt,
            localTypography: payload.localTypography,
            hasArchivedInput: true,
            imageOrder: payload.referencePaths,
            resultPath: payload.resultPath,
          },
        },
      ])
      const inputs = screenInputEdges(graphRef.current, imagePathsByNodeRef.current, target, newId, payload.referencePaths, payload.resultPath)
      setEdges(edges => [...edges, ...inputs])
      revealCanvasResult(target, current, position, 120)
    },
    [batchOverviewExtraWidth, imageProviders, recordEdit, revealCanvasResult, setEdges, setNodes],
  )

  const ensureBatchLoopPaint = useCallback(
    (batchId: string) => {
      const current = graphRef.current.nodes
      const currentEdges = graphRef.current.edges
      const source = current.find(node => node.id === batchId)
      if (!source) return
      const existing = currentEdges
        .filter(edge => edge.source === batchId && edge.sourceHandle === 'image')
        .map(edge => current.find(node => node.id === edge.target))
        .find(isBatchLoopTarget)
      if (existing) return
      const id = crypto.randomUUID()
      const position = canvasResultPosition(source, current, 560)
      const defaults = newCanvasPaintDefaults(imageProviders[0])
      recordEdit()
      setNodes(nodes => [
        ...nodes,
        {
          id,
          type: 'paintNode',
          position,
          data: {
            title: '绘画',
            ...defaults,
            n: 1,
            extraPrompt: '',
          },
        },
      ])
      setEdges(edges => addEdge({ source: batchId, target: id, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable' }, edges))
      revealCanvasResult(source, current, position, 120)
    },
    [imageProviders, recordEdit, revealCanvasResult, setEdges, setNodes],
  )

  const duplicateStoryboardGroup = useCallback(
    (nodeId: string) => {
      const graph = graphRef.current
      const target = graph.nodes.find((n) => n.id === nodeId)
      if (!target) return
      recordEdit()
      const cloneId = crypto.randomUUID()
      const batch = target.data.kind === 'batch_gen'
      const data = readCanvasGraph(serializeCanvasCopy([target], [])).nodes[0].data
      let position = { x: target.position.x + 60, y: target.position.y + 60 }
      if (batch) {
        const [minWidth, minHeight] = selectionNodeMinSize(target)
        const extra = batchOverviewExtraWidth(nodeId)
        const beside = canvasResultPositionBeside(target, graph.nodes, {
          width: (target.measured?.width ?? target.width ?? minWidth) + extra,
          height: target.measured?.height ?? target.height ?? minHeight,
        }, 60 + extra)
        const origin = canvasNodePosition(target, graph.nodes)
        position = { x: target.position.x + beside.x - origin.x, y: target.position.y + beside.y - origin.y }
        const inputs = graph.edges.filter(edge => edge.target === nodeId && edge.targetHandle !== 'archive' && edge.sourceHandle !== 'archive')
        setEdges(current => [...current, ...inputs.map(edge => ({
          ...edge, id: crypto.randomUUID(), target: cloneId, selected: false,
        }))])
      }
      setNodes((curr) => [
        ...curr,
        {
          ...target,
          id: cloneId,
          position,
          ...(batch && { selected: false }),
          data,
        },
      ])
    },
    [batchOverviewExtraWidth, recordEdit, setEdges, setNodes],
  )

  const addEditedResult = useCallback((id: string, result: string, label?: string, placement?: Rect) => {
    const current = graphRef.current.nodes
    const original = current.find(node => node.id === id)
    if (!original) return
    const labels = label ? [label] : undefined
    if (placement) {
      const { x, y, width, height } = placement
      addCanvasFiles([result], { x: x + STITCH_RESULT_GAP, y }, {
        labels, alignedSize: { width: Math.max(UPLOAD_IMAGE_MINIMUM[0], width), height },
      })
      return
    }
    const gap = 40 + (original.data.kind === 'batch_gen' ? batchOverviewExtraWidth(id) : 0)
    const position = canvasResultPositionBeside(original, current, { width: IMPORTED_IMAGE_EDGE, height: IMPORTED_IMAGE_EDGE }, gap)
    addCanvasFiles([result], position, { labels })
  }, [addCanvasFiles, batchOverviewExtraWidth])

  const addImageRetouch = useCallback((id: string, path?: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source) return
    const multipleSourceImages = canvasUploadImages(source.data).length > 1
    if (!path && !multipleSourceImages) return
    const entry = NODE_CATALOG.find(item => item.kind === 'product_retouch')!
    const origin = canvasNodePosition(source, current)
    const target = crypto.randomUUID()
    const outputs = imagePathsByNodeRef.current.get(id)
    const connected = !path || (!multipleSourceImages && outputs?.length === 1 && outputs[0] === path && canvasPorts(source).outputs.includes('image'))
    const position = path ? canvasResultPositionBeside(source, current, { width: 400, height: 472 }, 60)
      : { x: origin.x + (source.measured?.width ?? 398) + 62, y: origin.y }
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), {
      id: target, type: 'specialistNode', selected: true, position,
      data: { kind: entry.kind, title: entry.title, subtitle: entry.subtitle, icon: entry.icon,
        ...(path && !connected && { slotPaths: { image: [path] } }) },
    }])
    if (connected) setEdges(edges => addEdge({ source: id, target, type: 'removable', sourceHandle: 'image', targetHandle: 'image' }, edges))
    if (path) revealCanvasResult(source, current, position, 80, 400, 472)
  }, [recordEdit, revealCanvasResult, setEdges, setNodes])

  const editLayerOutput = useCallback(
    (source: CanvasLayerSource, jobId?: string, nodeId?: string) => setLayerDialog({ source, jobId, nodeId }),
    [],
  )

  const attachLayerOutput = useCallback((source: CanvasLayerSource, job: CanvasLayerJob) => {
    setLayerDialog(current => current && current.source.canvasId === source.canvasId &&
      current.source.sourceNodeId === source.sourceNodeId && current.source.sourcePath === source.sourcePath ? undefined : current)
    const current = graphRef.current.nodes
    const existing = current.find(node => {
      if (node.type !== 'layerOutputNode') return false
      const d = node.data as CanvasLayerOutputData
      return d.layerSource?.sourceNodeId === source.sourceNodeId && d.layerSource?.sourcePath === source.sourcePath
    })
    if (existing) {
      setNodes(list =>
        list.map(node =>
          node.id === existing.id
            ? {
                ...node,
                data: {
                  ...node.data,
                  layerJobId: job.id,
                  layerSettings: job.settings,
                  ...(job.compositePath ? { resultPath: job.compositePath } : {}),
                },
              }
            : node,
        ),
      )
      return
    }
    const original = current.find(node => node.id === source.sourceNodeId)
    const id = `layer-output-${job.id}`
    if (!original || current.some(node => node.id === id)) return
    const position = canvasResultPositionBeside(original, current, LAYER_OUTPUT_SIZE, LAYER_OUTPUT_GAP)
    position.y += ((original.measured?.height ?? original.height ?? LAYER_OUTPUT_SIZE.height) - LAYER_OUTPUT_SIZE.height) / 2
    const data: CanvasLayerOutputData = { layerSource: source, layerJobId: job.id, layerSettings: job.settings, layerOrigin: position }
    recordEdit()
    setNodes(list => list.some(node => node.id === id) ? list : [...list, { id, type: 'layerOutputNode', position, ...LAYER_OUTPUT_SIZE, data }])
    if (canvasPorts(original).outputs.includes('image')) {
      setEdges(list => addEdge({ source: original.id, target: id, type: 'removable', sourceHandle: 'image', targetHandle: 'image' }, list))
    }
    revealCanvasResult(original, current, position, 60, LAYER_OUTPUT_SIZE.width, LAYER_OUTPUT_SIZE.height)
    pushToast({ title: '分层已开始', body: '可在画布「图层分解」节点内查看实时进度。', tone: 'success' })
  }, [pushToast, recordEdit, revealCanvasResult, setEdges, setNodes])

  const publishLayerOutput = useCallback((id: string, job: CanvasLayerJob) => {
    const current = graphRef.current.nodes
    const bundle = current.find(node => node.id === id)
    if (!bundle) return
    const data = bundle.data as CanvasLayerOutputData
    const paths = job.layers.map(layer => layer.path ?? null)
    const uids = job.layers.map((layer, index) => layer.uid ?? String(index))
    const previous = new Map(data.layerPaths?.map((path, index) => [data.layerUids?.[index] ?? String(index), path]))
    const resultPath = job.compositePath ?? data.resultPath
    if (
      data.layerJobId === job.id &&
      data.layerSettings &&
      resultPath === data.resultPath &&
      paths.length === previous.size &&
      paths.every((path, index) => path === previous.get(uids[index]))
    ) {
      return
    }
    setNodes(list =>
      list.map(node =>
        node.id === id
          ? {
              ...node,
              data: {
                ...node.data,
                layerJobId: job.id,
                layerSettings: job.settings,
                resultPath,
                layerPaths: paths,
                layerUids: uids,
              },
            }
          : node,
      ),
    )
  }, [setNodes])

  const extractLayerNodes = useCallback((nodeId: string, items: { path: string; name: string }[]) => {
    if (!items.length) return
    const current = graphRef.current.nodes
    const host = current.find(node => node.id === nodeId)
    if (!host) return
    const hostData = host.data as CanvasLayerOutputData
    const base = canvasResultPositionBeside(host, current, LAYER_EXTRACT_SIZE, 80)
    const created: Node[] = items.map((item, idx) => ({
      id: crypto.randomUUID(),
      type: 'uploadNode',
      selected: idx === 0,
      position: {
        x: base.x + (idx % 2) * (LAYER_EXTRACT_SIZE.width + 36),
        y: base.y + Math.floor(idx / 2) * (LAYER_EXTRACT_SIZE.height + 36),
      },
      ...LAYER_EXTRACT_SIZE,
      data: {
        path: item.path,
        label: `${item.name}.png`,
        originalPath: hostData.layerSource?.sourcePath,
      },
    }))
    recordEdit()
    setNodes(list => [...list.map(n => ({ ...n, selected: false })), ...created])
    setEdges(list =>
      created.reduce(
        (edgesAcc, node) =>
          addEdge(
            {
              source: host.id,
              target: node.id,
              type: 'removable',
              sourceHandle: 'image',
              targetHandle: 'image',
            },
            edgesAcc,
          ),
        list,
      ),
    )
    revealCanvasResult(host, current, base, 60, LAYER_EXTRACT_SIZE.width, LAYER_EXTRACT_SIZE.height)
  }, [recordEdit, revealCanvasResult, setEdges, setNodes])

  const addEditedImage = useCallback(async (id: string, input: CanvasImageEdit, label?: string) =>
    addEditedResult(id, await api.editCanvasImage(input), label), [addEditedResult])

  const cropUpload = useCallback((id: string, source: string, region: CanvasRegion) =>
    addEditedImage(id, { operation: 'crop', source, region }), [addEditedImage])
  const createImageMask = useCallback((id: string, source: string, strokes: CanvasMaskStroke[]) =>
    addEditedImage(id, { operation: 'protection_mask', source, strokes }, '保护蒙版.png'), [addEditedImage])
  const saveImageBrush = useCallback((id: string, result: string) =>
    addEditedResult(id, result, '画笔标注.png'), [addEditedResult])
  const eraseImageRegion = useCallback(async (id: string, source: string, strokes: CanvasMaskStroke[]) => {
    const original = graphRef.current.nodes.find(node => node.id === id)
    const paint = original?.type === 'paintNode' ? original.data as PaintNodeData : undefined
    const { selection: { providerId, model } } = canvasImageOptions(canvasImageEditProviders(providers), paint)
    if (!providerId || !model) throw new Error('请先在 API 设置添加支持图片编辑的生图模型并填写密钥')
    const result = await api.eraseCanvasRegion({ source, strokes, providerId, model })
    addEditedResult(id, result, '抹除结果.png')
  }, [addEditedResult, providers])
  const expandImage = useCallback(async (id: string, source: string, input: CanvasExpansion) => {
    const current = graphRef.current.nodes
    const original = current.find(node => node.id === id)
    if (!original) return
    const sourceHeight = original.measured?.height ?? EXPANSION_TASK_HEIGHT
    const offsetY = Math.max(0, (sourceHeight - EXPANSION_TASK_HEIGHT) / 2)
    const position = canvasResultPosition(original, current, IMPORTED_IMAGE_EDGE, 86, RENDER_RESULT_WIDTH, offsetY)
    const paintId = crypto.randomUUID()
    const outputs = imagePathsByNodeRef.current.get(id)
    const linked = outputs?.length === 1 && outputs[0] === source && canvasPorts(original).outputs.includes('image')
    const { providerId, model, size, quality, count, margins, resolution } = input
    const extraPrompt = [input.prompt.trim(), `将图片扩展到 ${size}，沿原图边缘自然延续背景、结构和光线。保留原图的位置和主体。`]
      .filter(Boolean).join('\n\n')
    const data: PaintNodeData = {
      title: '绘画', providerId, model, size, quality, n: count, extraPrompt,
      renderResult: true, running: true, canvasExpansion: { source, initialSize: size, margins, resolution },
      referencePaths: linked ? [] : [source],
    }
    const task = await paintRequest(data, imageProviders, [], [])
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })),
      { id: paintId, type: 'paintNode', position, selected: true, data }])
    if (linked) setEdges(edges => addEdge({
      source: id, target: paintId, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable',
    }, edges))
    revealCanvasResult(original, current, position, 390, RENDER_RESULT_WIDTH, EXPANSION_TASK_HEIGHT)
    try {
      const created = await api.createTask(task)
      recordPaintTask(paintId, created.id)
      void refreshTasks()
    } catch (error) {
      patchNodeData(paintId, { expansionSubmissionError: error instanceof Error ? error.message : String(error) }, false)
    } finally {
      patchNodeData(paintId, { running: false }, false)
    }
  }, [imageProviders, patchNodeData, recordEdit, recordPaintTask, refreshTasks, revealCanvasResult, setEdges, setNodes])

  const generateEditedImage = useCallback(async (source: { id: string; path: string }, input: OcrEdit | SmartEdit) => {
    const before = graphRef.current.nodes
    const original = before.find(node => node.id === source.id)
    if (!original) throw new Error('原图已移除，请重新选择图片')
    const { providerId, model, prompt } = input
    const smart = 'sourceSize' in input ? input : undefined
    const size = smart?.size ?? (typeof original.data.size === 'string' ? original.data.size : 'auto')
    const smartEdit = smart && { source: source.path, sourceSize: smart.sourceSize,
      aspectRatio: smart.sourceSize.width / smart.sourceSize.height, mask: smart.mask, strokes: smart.strokes }
    const data: PaintNodeData = {
      title: smart ? '智能改图' : 'OCR 改字', renderResult: true, providerId, model, size, n: 1, extraPrompt: prompt,
      ...(smart && { dreaminaCanvasResolution: smart.dreaminaCanvasResolution, paintResolution: smart.resolution, paintRatio: 'match_input', smartEdit }),
    }
    const task = await api.createTask(smart ? await paintRequest(data, imageProviders, [], []) : {
      kind: 'image2image', providerId, model, prompt, referencePaths: [source.path],
      params: { size, n: 1 },
    })
    const current = graphRef.current.nodes
    const activeSource = current.find(node => node.id === source.id)
    const position = canvasResultPosition(activeSource ?? original, activeSource ? current : before, IMPORTED_IMAGE_EDGE)
    const paintId = crypto.randomUUID()
    const canLinkOriginal = activeSource && imagePathsByNodeRef.current.get(source.id)?.length === 1
      && imagePathsByNodeRef.current.get(source.id)?.[0] === source.path && canvasPorts(activeSource).outputs.includes('image')
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })),
      { id: paintId, type: 'paintNode', position, selected: true,
        data: { ...data, providerId: task.providerId, model: task.model, lastTaskId: task.id, referencePaths: canLinkOriginal ? [] : [source.path] } }])
    if (canLinkOriginal) setEdges(edges => addEdge({
      source: source.id, target: paintId, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable',
    }, edges))
    if (activeSource) revealCanvasResult(activeSource, current, position, smartEdit ? 280 : 100, RENDER_RESULT_WIDTH,
      smartEdit ? Math.max(168, Math.min(540, RENDER_RESULT_WIDTH / smartEdit.aspectRatio)) : RENDER_RESULT_WIDTH)
    void refreshTasks()
  }, [imageProviders, recordEdit, refreshTasks, revealCanvasResult, setEdges, setNodes])

  const addDetailRepair = useCallback((id: string, path: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source) return
    const position = canvasResultPositionBeside(source, current, { width: 420, height: 512 }, 64)
    const repairId = crypto.randomUUID()
    const entry = NODE_CATALOG.find(item => item.kind === 'local_fusion')!
    const outputs = imagePathsByNodeRef.current.get(id)
    const linked = outputs?.length === 1 && outputs[0] === path && canvasPorts(source).outputs.includes('image')
    const repair: Node = {
      id: repairId, type: 'specialistNode', position, selected: true,
      data: {
        kind: entry.kind, title: '细节修复', subtitle: entry.subtitle, icon: entry.icon,
        fusionMode: '双图细节修复',
        ...(linked ? {} : { slotPaths: { image: [path] } }),
      },
    }
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), repair])
    if (linked) setEdges(edges => addEdge({ source: id, target: repairId, sourceHandle: 'image', targetHandle: 'fusion-input', type: 'removable' }, edges))
    revealCanvasResult(source, current, position, 100, 420)
  }, [recordEdit, revealCanvasResult, setEdges, setNodes])

  const editPaintResult = useCallback(async (id: string, path: string, repair: CanvasPerspectiveRepair) => {
    const { crop, reference } = await api.prepareCanvasPerspective(path, repair)
    const { region } = repair
    const current = graphRef.current.nodes
    const original = current.find(node => node.id === id)
    if (!original) return
    const position = canvasNodePosition(original, current)
    const x = position.x + (original.measured?.width ?? 366) + 110
    const paintId = crypto.randomUUID()
    const source = original.data as PaintNodeData
    const provider = imageProviders.find(item => item.id === source.providerId) ?? imageProviders[0]
    const edit: Node = {
      id: paintId,
      type: 'paintNode',
      position: { x, y: position.y },
      data: {
        title: '绘画',
        providerId: provider?.id ?? '',
        model: pickDefaultImageModel(provider, provider?.id === source.providerId ? source.model : undefined),
        size: '1024x1024',
        quality: source.quality,
        n: 1,
        extraPrompt: '以图 1 为待修复场景，使用图 2 的透视参考修复对应区域，保留区域外的构图和光线。',
        referencePaths: [crop, reference],
        fusionCropOrigin: { source: path, preview: crop, region } satisfies CanvasFusionCrop,
      },
      selected: true,
    }
    recordEdit()

    const fusionId = crypto.randomUUID()
    const entry = NODE_CATALOG.find(item => item.kind === 'local_fusion')!
    const fusion: Node = {
      id: fusionId,
      type: 'specialistNode',
      position: { x: x + 500, y: position.y },
      data: {
        kind: entry.kind, title: entry.title, subtitle: entry.subtitle, icon: entry.icon, note: '',
        slotPaths: { image: [path] }, region, regionSource: path, croppedPath: crop, croppedSource: path,
      },
    }
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), edit, fusion])
    setEdges(edges => addEdge({
      source: paintId, target: fusionId, sourceHandle: 'image', targetHandle: 'fusion-input', type: 'removable',
    }, edges))
  }, [imageProviders, recordEdit, setEdges, setNodes])

  const addFromPaintResult = useCallback((id: string, left: number, top: number, sourceHandle = 'image') => {
    setPicker({
      position: reactFlow.screenToFlowPosition({ x: left, y: top }),
      anchor: { x: left, y: top },
      anchored: true,
      connection: { nodeId: id, handleId: sourceHandle, type: 'source' },
    })
  }, [reactFlow])

  const startGroupResize = useCallback((id: string): ResizeGroup | undefined => {
    const { nodes } = graphRef.current
    const group = nodes.find(node => node.id === id && node.type === 'group')
    if (!group || group.data.collapsed) return
    const members = nodes.filter(node => node.parentId === id)
    const layout = createCanvasGroupResize(group, members, imagePathsByNodeRef.current)
    let previous = canvasNodeFrameSize(group)
    let recorded = false
    return (dx, dy) => {
      const { size, imageEdge, positions } = layout(dx, dy)
      if (previous.width === size.width && previous.height === size.height) return
      if (!recorded) recordEdit()
      recorded = true
      previous = size
      setNodes(current => current.map(node => {
        if (node.id === id) {
          const style = { ...node.style, ...size }
          return imageEdge === undefined ? { ...node, ...size, style }
            : { ...node, style, data: { ...node.data, groupImageEdge: imageEdge } }
        }
        const position = positions?.get(node.id)
        return position ? { ...node, position } : node
      }))
    }
  }, [recordEdit, setNodes])

  const arrangeGroup = useCallback((id: string) => {
    const group = graphRef.current.nodes.find(node => node.id === id)
    const members = graphRef.current.nodes.filter(node => node.parentId === id)
    if (!members.length) return
    recordEdit()
    const ordered = [...members].sort((a, b) => {
      const rowDiff = Math.round(a.position.y / 120) - Math.round(b.position.y / 120)
      return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
    })
    const { positions, size, imageGroup } = canvasGroupGrid(ordered, imagePathsByNodeRef.current, group)
    setNodes(current => current.map(node => {
      if (node.id === id) return { ...node, width: undefined, height: undefined, style: { ...node.style, ...size } }
      const position = positions.get(node.id)
      if (!position) return node
      const normalized = imageGroup ? prepareMemberForImageGroup(node) : node
      return { ...normalized, position }
    }))
    pushToast({ title: '已整理分组', body: '', tone: 'success' })
  }, [pushToast, recordEdit, setNodes])

  const deleteGroupById = useCallback((groupId: string) => {
    const ids = canvasSelectionIds(graphRef.current.nodes, [groupId])
    if (!ids.size) return
    recordEdit()
    setNodes(current => current.filter(node => !ids.has(node.id)))
    setEdges(current => current.filter(edge => !ids.has(edge.source) && !ids.has(edge.target)))
  }, [recordEdit, setEdges, setNodes])

  const outputCanvasGrid = useCallback((id: string, paths: string[], gridLayout?: CanvasGridLayout, splitGap?: number) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source || !paths.length) return
    if (!gridLayout && source.type !== 'group') {
      const width = 406
      const rows = Math.ceil(paths.length / Math.min(3, Math.ceil(Math.sqrt(paths.length))))
      const height = Math.min(420, rows * 185 + 32)
      const position = canvasResultPositionBeside(source, current, { width, height }, 40)
      const original = source.data as PaintNodeData
      const provider = imageProviders.find(item => item.id === original.providerId) ?? imageProviders[0]
      const data: PaintNodeData = {
        title: '绘画', renderResult: true, resultDisplayWidth: width, gridSlices: paths, gridSliceGap: splitGap, referencePaths: paths,
        providerId: provider?.id, model: pickDefaultImageModel(provider, provider?.id === original.providerId ? original.model : undefined),
        size: '4096x4096', quality: 'auto', n: 1, extraPrompt: '',
      }
      recordEdit()
      setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })),
        { id: crypto.randomUUID(), type: 'paintNode', position, data, selected: true }])
      revealCanvasResult(source, current, position, 0, width + 40, height + 250, 64)
      return
    }
    const position = canvasResultPositionBeside(source, current, { width: IMPORTED_IMAGE_EDGE, height: IMPORTED_IMAGE_EDGE }, 62)
    addCanvasFiles(paths, position, { labels: gridLayout ? [source.type === 'group' ? '分组拼图.png' : '宫格拼图.png']
      : paths.map((_, index) => `宫格裁片 ${index + 1}.png`), groupUploads: !gridLayout })
    if (gridLayout && source.type === 'group') {
      setNodes(nodes => nodes.map(node => node.id === id ? { ...node, data: { ...node.data, gridLayout, gridResult: paths[0] } } : node))
    }
    if (gridLayout && source.type !== 'group') pushToast({ title: '已输出拼接图片', body: '', tone: 'success' })
    revealCanvasResult(source, current, position, 30)
  }, [addCanvasFiles, imageProviders, pushToast, recordEdit, revealCanvasResult, setNodes])

  const ungroupByIds = useCallback((groupIds: string[]) => {
    if (!groupIds.length) return
    recordEdit()
    const ids = new Set(groupIds)
    const previewCache = useWorkbench.getState().canvasPreviewCache
    const pathsMap = imagePathsByNodeRef.current
    const getExpandedSize = (node: Node) => {
      const restored = restoreMemberFromGroup(node)
      if (restored.data.cardSized && typeof restored.width === 'number' && typeof restored.height === 'number') {
        return { width: restored.width, height: restored.height }
      }
      if (restored.type === 'uploadNode' || restored.type === 'assetNode') {
        const path = (typeof restored.data.path === 'string' && restored.data.path)
          || pathsMap.get(restored.id)?.[0] || ''
        const meta = path ? previewCache[path] : undefined
        const ratio = meta?.width && meta?.height ? meta.width / meta.height : 4 / 3
        const edge = restored.data.cloneResult ? cloneResultSize(1).width : IMPORTED_IMAGE_EDGE
        return uploadedImagePreviewSize(ratio, edge)
      }
      if (restored.type === 'paintNode') {
        const path = (typeof restored.data.resultPath === 'string' && restored.data.resultPath)
          || pathsMap.get(restored.id)?.[0] || ''
        const meta = path ? previewCache[path] : undefined
        const ratio = meta?.width && meta?.height ? meta.width / meta.height : 1
        const width = typeof restored.data.resultDisplayWidth === 'number'
          ? restored.data.resultDisplayWidth : Math.max(128, Math.min(380, Math.round(354 * ratio)))
        return { width, height: Math.max(128, Math.round(width / ratio)) }
      }
      return canvasNodeFrameSize(restored, pathsMap)
    }
    const currentNodes = graphRef.current.nodes
    setNodes(current => {
      const nextPositions = new Map<string, XYPosition>()
      for (const groupId of ids) {
        const group = current.find(node => node.id === groupId)
        if (!group) continue
        const members = current.filter(node => node.parentId === groupId)
        const layout = ungroupCanvasMembers(group, members, current, getExpandedSize, pathsMap)
        layout.forEach((pos, memberId) => nextPositions.set(memberId, pos))
      }
      return current.filter(node => !ids.has(node.id)).map(node => {
        if (!node.parentId || !ids.has(node.parentId)) return { ...node, selected: false }
        const restored = restoreMemberFromGroup(node)
        return {
          ...restored,
          parentId: undefined,
          extent: undefined,
          hidden: false,
          position: nextPositions.get(node.id) ?? canvasNodePosition(node, current),
          selected: true,
        }
      })
    })
    setEdges(current => ungroupCanvasEdges(ids, currentNodes, current, pathsMap))
    pushToast({ title: '已解散分组', body: '', tone: 'success' })
  }, [pushToast, recordEdit, setNodes, setEdges])

  const outputLongSlices = useCallback((id: string, paths: string[], grouped: boolean) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source || !paths.length) return
    const position = canvasResultPositionBeside(source, current, { width: IMPORTED_IMAGE_EDGE, height: IMPORTED_IMAGE_EDGE }, 62)
    if (grouped || paths.length === 1) {
      addCanvasFiles(paths, position, { groupUploads: grouped })
    } else {
      recordEdit()
      setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), ...paths.map((path, index): Node => ({
        id: crypto.randomUUID(), type: 'uploadNode', data: { path, label: fileName(path) }, selected: index === 0,
        position: { x: position.x + index % 3 * 555, y: position.y + Math.floor(index / 3) * 555 },
      }))])
    }
    revealCanvasResult(source, current, position, 30)
    pushToast({ title: `已输出 ${paths.length} 张切片`, body: '', tone: 'success' })
  }, [addCanvasFiles, pushToast, recordEdit, revealCanvasResult, setNodes])

  const openLayers = useCallback(
    (sourceNodeId: string, sourcePath: string) => {
      const source: CanvasLayerSource = { canvasId: canvas.id, sourceNodeId, sourcePath }
      const current = graphRef.current.nodes
      const existing = current.find(node => {
        if (node.type !== 'layerOutputNode') return false
        const d = node.data as CanvasLayerOutputData
        return d.layerSource?.sourceNodeId === sourceNodeId && d.layerSource?.sourcePath === sourcePath
      })
      if (existing) {
        setNodes(list => list.map(n => ({ ...n, selected: n.id === existing.id })))
        revealCanvasResult(
          existing,
          current,
          existing.position,
          48,
          existing.measured?.width ?? existing.width ?? LAYER_OUTPUT_SIZE.width,
          existing.measured?.height ?? existing.height ?? LAYER_OUTPUT_SIZE.height,
        )
        return
      }
      const original = current.find(node => node.id === sourceNodeId)
      if (!original) {
        setLayerDialog({ source })
        return
      }
      const position = canvasResultPositionBeside(original, current, LAYER_OUTPUT_SIZE, LAYER_OUTPUT_GAP)
      position.y += ((original.measured?.height ?? original.height ?? LAYER_OUTPUT_SIZE.height) - LAYER_OUTPUT_SIZE.height) / 2
      const id = `layer-decompose-${crypto.randomUUID()}`
      const data: CanvasLayerOutputData = { layerSource: source, layerOrigin: position }
      recordEdit()
      setNodes(list => [
        ...list.map(n => ({ ...n, selected: false })),
        { id, type: 'layerOutputNode', selected: true, position, ...LAYER_OUTPUT_SIZE, data },
      ])
      if (canvasPorts(original).outputs.includes('image')) {
        setEdges(list =>
          addEdge(
            { source: original.id, target: id, type: 'removable', sourceHandle: 'image', targetHandle: 'image' },
            list,
          ),
        )
      }
      revealCanvasResult(original, current, position, 60, LAYER_OUTPUT_SIZE.width, LAYER_OUTPUT_SIZE.height)
    },
    [canvas.id, recordEdit, revealCanvasResult, setEdges, setNodes],
  )
  const removeSingleImageBackground = useCallback(
    (id: string, path: string) => removeGroupBackground(id, [path], true),
    [removeGroupBackground],
  )

  const batchLoopPositionCacheRef = useRef<Map<string, string[]>>(EMPTY_LOOP_POSITION_MAP)
  const batchLoopPositionImagesById = useMemo(() => {
    const activeBatchNodes = structuralNodes.filter(node =>
      node.data.kind === 'batch_loop')
    if (!activeBatchNodes.length) {
      batchLoopPositionCacheRef.current = EMPTY_LOOP_POSITION_MAP
      return EMPTY_LOOP_POSITION_MAP
    }
    const sourceNodes = isAnyNodeInteracting ? structuralNodes : nodes
    const next = new Map<string, string[]>()
    for (const batchNode of activeBatchNodes) {
      next.set(batchNode.id, collectBatchLoopPositionImages(batchNode.id, sourceNodes, edges, imagePathsByNode))
    }
    if (sameStringListMap(batchLoopPositionCacheRef.current, next)) {
      return batchLoopPositionCacheRef.current
    }
    batchLoopPositionCacheRef.current = next
    return next
  }, [edges, imagePathsByNode, isAnyNodeInteracting, nodes, structuralNodes])

  const decoratedSpecsById = useMemo(() => {
    const nodeById = new Map<string, Node>()
    const membersByGroup = new Map<string, Node[]>()
    const collapsedGroups = new Set<string>()
    const visibleRetouchIds = new Set<string>()
    for (const node of structuralNodes) {
      nodeById.set(node.id, node)
      if (node.parentId) {
        const list = membersByGroup.get(node.parentId)
        if (list) list.push(node)
        else membersByGroup.set(node.parentId, [node])
      }
      if (node.type === 'group' && node.data.collapsed) collapsedGroups.add(node.id)
      if (node.data.kind === 'product_retouch' && !node.hidden) visibleRetouchIds.add(node.id)
    }
    const incomingByTarget = new Map<string, Edge[]>()
    for (const edge of edges) {
      const list = incomingByTarget.get(edge.target)
      if (list) list.push(edge)
      else incomingByTarget.set(edge.target, [edge])
    }

    const specs = new Map<string, {
      width: number | undefined
      height: number | undefined
      className: string
      hidden: boolean
      style: CSSProperties | undefined
      data: Record<string, unknown>
    }>()

    for (const n of structuralNodes) {
      const incoming = incomingByTarget.get(n.id) ?? []
      const activeBatchLoopSource = (n.type === 'paintNode' || n.type === 'generatorNode')
        ? incoming
          .filter(edge => edge.sourceHandle === 'image')
          .map(edge => nodeById.get(edge.source))
          .find(src => src?.data.kind === 'batch_loop')
        : undefined
      const { imagePaths: linkedImagePaths, connected, promptParts, linkedCrops } = collectUpstreamFrom(
        n.id, structuralNodes, edges, imagePathsByNode, taskById, nodeById, incomingByTarget, activeBatchLoopSource?.id,
      )
      const loopPositionImages = n.data.kind === 'batch_loop'
        ? batchLoopPositionImagesById.get(n.id)
        : undefined
      let batchLoopSource: BatchLoopSourceSummary | undefined
      if (activeBatchLoopSource) {
        const bData = activeBatchLoopSource.data as {
          batchLoop?: BatchLoopSettings
          batchLoopTasks?: BatchLoopTask[]
          slotPaths?: ConnectedInputs
          request?: string
        }
        const loop = bData.batchLoop ?? {}
        const upstreamOfBatch = collectUpstreamFrom(
          activeBatchLoopSource.id, structuralNodes, edges, imagePathsByNode, taskById, nodeById, incomingByTarget,
        )
        const slot = (port: string) => upstreamOfBatch.connected[port]?.length
          ? upstreamOfBatch.connected[port]
          : bData.slotPaths?.[port] ?? []
        const connectedImages = [...new Set([...slot('image'), ...slot('image:reference'), ...slot('image:gift')])]
        const posImages = batchLoopPositionImagesById.get(activeBatchLoopSource.id)
        const orderedImages = resolveBatchLoopImages({
          connectedImages,
          positionImages: posImages,
          extraImages: loop.extraImages,
          sortByPosition: loop.sortByPosition,
          reverseOrder: loop.reverseOrder,
        })
        const sharedPrompt = [bData.request, ...upstreamOfBatch.promptParts].filter(Boolean).join('\n').trim()
        const jobs = planBatchLoop(loop, orderedImages, sharedPrompt)
        const activeLoopTasks = (bData.batchLoopTasks ?? []).some(entry => {
          const task = taskById.get(entry.taskId)
          return task && (task.status === 'queued' || task.status === 'running')
        })
        batchLoopSource = {
          id: activeBatchLoopSource.id,
          count: jobs.length,
          unit: (loop.swapImages ?? true) ? '张' : '次',
          running: runningBatchLoopIds.includes(activeBatchLoopSource.id) || activeLoopTasks,
          imageCount: orderedImages.length,
          rotatePrompts: isBatchLoopRotatePromptsActive(loop),
          hasSource: jobs.length > 0,
        }
      }
      const sourcePaths = imageSelection ? selectableCanvasPaths(n, imagePathsByNode, imageSelection.media) : []
      const mayPick = !!imageSelection && imageSelection.nodeId !== n.id && !!sourcePaths.length
      const picked = mayPick && sourcePaths.some(path => imageSelection.paths.includes(path))
      const pickCanvasImages: PickCanvasImages = (paths, limit, apply, media) => openImageSelection(n.id, paths, limit, apply, media)
      const upload = n.type === 'uploadNode' || n.type === 'assetNode'
      const uploadedKind = upload && typeof n.data.path === 'string' && canvasFileKind(n.data.path)
      const uploadGallery = upload && canvasUploadItems(n.data).length > 1
      const videoResult = n.data.kind === 'video' && Boolean(n.data.resultPath)
      const autoHeight = n.data.kind === 'sketch_board' || videoResult
      const resized = (canvasNodeMinimumSize(n.data.kind ?? n.type) || uploadedKind === 'image' || uploadedKind === 'file' ||
        uploadGallery || n.data.cloneBatch || n.data.retouchTask || n.type === 'layerOutputNode')
        && typeof n.width === 'number' && (autoHeight || typeof n.height === 'number')
      const foldedPrompt = n.type === 'promptNode' && n.data.collapsed && resized
      const foldedUpload = uploadGallery && n.data.uploadFolded
      const retouchSource = (n.type === 'uploadNode' || n.type === 'paintNode') && n.data.retouchRunId
        ? incoming.find(edge => (edge.targetHandle === 'image' || edge.targetHandle === 'paint-input') && visibleRetouchIds.has(edge.source))
        : undefined
      const latestComfyResult = comfyResults.latest.get(n.id)
      const comfyOrigin = comfyResults.origins.get(n.id)
      const comfySource = n.data.kind === 'comfy_flow'
      const clone = n.data.kind === 'one_click_clone'
      const lastClone = clone ? cloneRuns.sources.get(n.id) : undefined
      const colorCycle = n.data.kind === 'color_restore' && incoming.some(edge =>
        !canConnectCanvasNodes({ source: edge.source, target: edge.target, sourceHandle: null, targetHandle: null }, edges))
      const members = n.type === 'group' ? (membersByGroup.get(n.id) ?? []) : undefined
      const groupImagePaths = members ? [...new Set(members.flatMap(node => (node.type === 'uploadNode' || node.type === 'assetNode')
        ? canvasUploadImages(node.data).map(item => item.path) : imagePathsByNode.get(node.id) ?? []))] : undefined
      const foldedImageGroup = Boolean(n.type === 'group' && n.data.collapsed && groupImagePaths?.length)
      const tracksPendingUpstream = (n.type === 'paintNode' || n.type === 'generatorNode')
        || n.type === 'chatNode'
        || (n.type === 'specialistNode' && (n.data.kind === 'video' || n.data.kind === 'smart_storyboard' || n.data.kind === 'batch_gen' || n.data.kind === 'batch_loop'))
      const pendingUpstreamNames = tracksPendingUpstream
        ? pendingUpstreamDisplayNames(
            n.id,
            structuralNodes,
            edges,
            imagePathsByNode,
            taskById,
            (nodeId) => {
              const res = collectUpstreamFrom(nodeId, structuralNodes, edges, imagePathsByNode, taskById, nodeById, incomingByTarget)
              return { promptParts: res.promptParts, imagePaths: res.imagePaths, connectedFiles: [...(res.connected.file ?? []), ...(res.connected.video ?? [])] }
            },
            paintNeedsRefresh,
          )
        : undefined
      const needsEnsureUpstream = (n.type === 'specialistNode' && (n.data.kind === 'video' || n.data.kind === 'reverse_prompt' || n.data.kind === 'smart_storyboard' || n.data.kind === 'batch_gen' || n.data.kind === 'batch_loop'))

      specs.set(n.id, {
        width: foldedUpload ? undefined : n.width,
        height: foldedPrompt || foldedUpload || autoHeight ? undefined : n.height,
        className: [n.className, resized && 'canvas-resized-node', mayPick && 'canvas-image-pick-candidate',
          picked && 'canvas-image-pick-selected', foldedImageGroup && 'canvas-folded-group-node'].filter(Boolean).join(' '),
        hidden: n.hidden || Boolean(n.parentId && collapsedGroups.has(n.parentId)),
        style: foldedImageGroup ? { ...n.style, width: 220, height: 220 }
          : n.data.collapsed && n.type === 'group' ? { ...n.style, height: 56 }
            : foldedPrompt || videoResult ? { ...n.style, height: 'auto' } : n.style,
        data: {
          ...n.data,
          batchPending: isBatchLoopTarget(n) && batchPaintPending((n.data as PaintNodeData).activeTaskIds, taskById),
          batchLoopSource,
          onRunBatchLoop: batchLoopSource ? (batchId: string) => { void triggerCanvasBatchLoop(batchId, n.id) } : undefined,
          onFocusNode: batchLoopSource ? focusCanvasNode : undefined,
          loopPositionImages,
          loopRunning: n.data.kind === 'batch_loop' ? runningBatchLoopIds.includes(n.id) : undefined,
          onTriggerBatchLoop: n.data.kind === 'batch_loop' ? triggerCanvasBatchLoop : undefined,
          onStopBatchLoop: n.data.kind === 'batch_loop' ? stopCanvasBatchLoop : undefined,
          linkedImagePaths,
          connected,
          fusionCropLinks: linkedCrops,
          upstreamText: [...new Set(promptParts)].join('\n'),
          pendingUpstreamNames: pendingUpstreamNames?.length ? pendingUpstreamNames : undefined,
          onEnsureUpstream: needsEnsureUpstream ? () => ensureUpstreamForInteractiveNode(n.id) : undefined,
          composerInsets,
          memberCount: members?.length,
          imageGroup: members?.every(member => isCanvasImageNode(member, imagePathsByNode)),
          groupImageSize: n.parentId ? canvasGroupImageSize(nodeById.get(n.parentId)) : undefined,
          groupImages: groupImagePaths,
          onArrange: arrangeGroup,
          onStartGroupResize: startGroupResize,
          onOutputGroupGrid: outputCanvasGrid,
          onOutputImageGrid: outputCanvasGrid,
          onUngroup: ungroupByIds,
          onDeleteGroup: deleteGroupById,
          onImportGroupImages: importGroupImages,
          onRemoveGroupBackground: removeGroupBackground,
          groupCutoutBusy,
          onCrop: cropUpload,
          onCreateMask: createImageMask,
          onEraseRegion: eraseImageRegion,
          onExpandImage: expandImage,
          onOpenOcr: openImageOcr,
          onOpenSmartEdit: openSmartEdit,
          onSaveBrush: saveImageBrush,
          onDetailRepair: addDetailRepair,
          onEditImage: editPaintResult,
          onAddFromResult: addFromPaintResult,
          onAddFromGroup: addFromPaintResult,
          canvasImages,
          pickCanvasImages,
          canDragImage: showFavorites,
          onChange: patchNodeData,
          onRun: runPaintNode,
          onRenderQueued: n.data.kind === 'ai_render' ? (task: Task, prompt: RenderResultPrompt) => attachRenderResult(n.id, task, prompt) : undefined,
          cloneResult: cloneRuns.batches.get(n.id),
          cloneRun: lastClone?.run,
          onRunClone: clone ? (jobs: CloneJob[], workflow?:WorkflowJob) => runCloneBatch(n.id, jobs,workflow) : undefined,
          onRetryClone: lastClone ? (index: number) => retryCloneJob(lastClone.id, index) : undefined,
          onCancelClone: lastClone ? () => cancelCloneBatch(lastClone.id) : undefined,
          onFusionResult: n.data.kind === 'local_fusion' ? (path: string, source: string) => attachFusionResult(n.id, path, source) : undefined,
          latestComfyResult: latestComfyResult?.data.comfyOutcome ? {
            id: latestComfyResult.id, outcome: latestComfyResult.data.comfyOutcome, submitting: latestComfyResult.data.running,
          } : undefined,
          hasComfyOutput: comfySource && Boolean(imagePathsByNode.get(n.id)?.length),
          onBeginComfyResult: comfySource
            ? (workflowId: string, outcome: ComfyOutcome, reuseId?: string) => attachComfyResult(n.id, workflowId, outcome, reuseId) : undefined,
          onUpdateComfyResult: comfySource ? updateComfyOutcome : undefined,
          registerComfyRetry: comfySource ? (retry: (id: string) => void) => {
            comfyRetries.current.set(n.id, retry)
            return () => { if (comfyRetries.current.get(n.id) === retry) comfyRetries.current.delete(n.id) }
          } : undefined,
          onUpdateComfyOutcome: n.data.comfyOutcome ? (next: ComfyOutcome) => updateComfyOutcome(n.id, next) : undefined,
          onRetryComfy: comfyOrigin ? () => comfyRetries.current.get(comfyOrigin)?.(n.id) : undefined,
          onRetouchQueued: n.data.kind === 'product_retouch' ? (inputs: TaskInput[]) => attachRetouchResults(n.id, inputs) : undefined,
          onRetouchSourceChange: n.data.kind === 'product_retouch' ? (path?: string) => replaceRetouchSource(n.id, path) : undefined,
          onViewRetouch: retouchSource ? () => viewRetouchSource(retouchSource.source) : undefined,
          onRetryRetouch: n.type === 'uploadNode' && n.data.retouchTask ? () => { void retryRetouchUpload(n.id) } : undefined,
          retouchRun: retouchRuns.get(n.id),

          hasLoopTarget: n.data.kind === 'batch_loop'
            ? edges.some(edge => edge.source === n.id && edge.sourceHandle === 'image'
              && structuralNodes.some(candidate => candidate.id === edge.target && isBatchLoopTarget(candidate)))
            : undefined,
          onStoryOutput: n.data.kind === 'smart_storyboard' ? outputStoryImages : undefined,
          onFrameVideo: n.data.kind === 'smart_storyboard' ? spawnFrameVideo : undefined,
          onPrepareVideoFrames: n.data.kind === 'video' ? prepareVideoFrames : undefined,
          onSpawnBatchPaint: n.data.kind === 'batch_gen' ? spawnBatchPaint : undefined,
          onBatchStitched: n.data.kind === 'batch_gen' || n.data.kind === 'smart_storyboard' ? addEditedResult : undefined,
          onEnsureLoopPaint: n.data.kind === 'batch_loop' ? ensureBatchLoopPaint : undefined,
          onRunPrompt: async (id: string) => { await executePromptLlmOnly(id, () => ensureUpstreamExecuted(id)) },
          onCancelPrompt: promptRuns.cancel,
          onRunChat: runChatNode,
          onCancelChat: cancelChatNode,
          onSpawnPaintFromChat: spawnPaintFromChat,
          onRunScreen: runStoryboardScreen,
          onSpawnPaintFromScreen: spawnPaintFromScreen,
          onDuplicateGroup: duplicateStoryboardGroup,
          onDelete: deleteNode,
          onAppendUploads: appendCanvasUploads,
          onManageUploads: manageUploadGallery,
          onReplaceCloneResult: n.data.cloneBatch ? replaceCloneResult : undefined,
          onRefineImage: addImageRetouch,
          onOpenLayers: openLayers,
          onOpenLongSlices: openLongSlices,
          onEditLayerOutput: editLayerOutput,
          onPublishLayerOutput: publishLayerOutput,
          onExtractLayerNodes: extractLayerNodes,
          onRemoveImageBackground: removeSingleImageBackground,
          onRetouchUploads: addImageRetouch,
          onFirstResize: recordEdit,
          onSizeChange: setNodeSize,
          cardSized: !!resized,
          colorCycle,
        },
      })
    }
    return specs
  }, [
    structuralNodes,
    edges,
    taskById,
    composerInsets,
    arrangeGroup,
    startGroupResize,
    outputCanvasGrid,
    ungroupByIds,
    deleteGroupById,
    importGroupImages,
    removeGroupBackground,
    removeSingleImageBackground,
    groupCutoutBusy,
    cropUpload,
    createImageMask,
    eraseImageRegion,
    expandImage,
    openImageOcr,
    openSmartEdit,
    openLongSlices,
    openLayers,
    editLayerOutput,
    publishLayerOutput,
    extractLayerNodes,
    saveImageBrush,
    addDetailRepair,
    editPaintResult,
    addFromPaintResult,
    imagePathsByNode,
    imageSelection,
    openImageSelection,
    canvasImages,
    showFavorites,
    collectUpstreamFrom,
    paintNeedsRefresh,
    patchNodeData,
    runPaintNode,
    attachRenderResult,
    attachFusionResult,
    attachComfyResult,
    updateComfyOutcome,
    comfyResults,
    cloneRuns,
    runCloneBatch,
    retryCloneJob,
    cancelCloneBatch,
    attachRetouchResults,
    retryRetouchUpload,
    replaceRetouchSource,
    viewRetouchSource,
    retouchRuns,

    triggerCanvasBatchLoop,
    stopCanvasBatchLoop,
    focusCanvasNode,
    runningBatchLoopIds,
    batchLoopPositionImagesById,
    outputStoryImages,
    spawnFrameVideo,
    prepareVideoFrames,
    spawnBatchPaint,
    addEditedResult,
    ensureBatchLoopPaint,
    ensureUpstreamForInteractiveNode,
    executePromptLlmOnly,
    ensureUpstreamExecuted,
    promptRuns,
    runChatNode,
    cancelChatNode,
    spawnPaintFromChat,
    runStoryboardScreen,
    spawnPaintFromScreen,
    duplicateStoryboardGroup,
    deleteNode,
    appendCanvasUploads,
    manageUploadGallery,
    replaceCloneResult,
    addImageRetouch,
    recordEdit,
    setNodeSize,
  ])

  const decoratedNodeCacheRef = useRef(new Map<string, { raw: Node; spec: unknown; inMulti: boolean; dropTarget: boolean; connectTarget: boolean; node: Node }>())
  const decoratedNodes = useMemo(() => {
    const prevCache = decoratedNodeCacheRef.current
    const nextCache = new Map<string, { raw: Node; spec: unknown; inMulti: boolean; dropTarget: boolean; connectTarget: boolean; node: Node }>()
    const topSelectedCount = nodes.reduce((acc, node) => acc + (node.selected && !node.parentId && node.type !== 'group' ? 1 : 0), 0)
    const multiActive = topSelectedCount >= 2
    const result = nodes.map((n) => {
      const spec = decoratedSpecsById.get(n.id)
      if (!spec) return n
      const inMulti = multiActive && Boolean(n.selected && !n.parentId && n.type !== 'group')
      const dropTarget = dropHoverGroupId === n.id
      const connectTarget = multiConnectTargetId === n.id
      const cached = prevCache.get(n.id)
      if (cached && cached.raw === n && cached.spec === spec && cached.inMulti === inMulti && cached.dropTarget === dropTarget && cached.connectTarget === connectTarget) {
        nextCache.set(n.id, cached)
        return cached.node
      }
      const nextNode: Node = {
        ...n,
        width: spec.width,
        height: spec.height,
        className: [spec.className, dropTarget && n.type === 'group' && 'is-drop-target-group',
          n.data.videoFrameSlot && 'canvas-frame-input-node', dropTarget && n.data.videoFrameSlot && 'is-frame-target',
          connectTarget && 'is-multi-connect-target'].filter(Boolean).join(' '),
        hidden: spec.hidden,
        style: spec.style,
        data: inMulti || dropTarget ? { ...spec.data, inMultiSelection: inMulti, dropTarget } : spec.data,
      }
      nextCache.set(n.id, { raw: n, spec, inMulti, dropTarget, connectTarget, node: nextNode })
      return nextNode
    })
    decoratedNodeCacheRef.current = nextCache
    return result
  }, [nodes, decoratedSpecsById, dropHoverGroupId, multiConnectTargetId])

  const focusedPaintResultKey = nodes
    .filter(node => node.selected && (node.type === 'paintNode' || node.type === 'generatorNode') && imagePathsByNode.get(node.id)?.length)
    .map(node => node.id)
    .join('\0')

  const busyPaintKey = useMemo(() => contentNodes
    .filter(node => {
      if (node.type !== 'paintNode' && node.type !== 'generatorNode') return false
      const data = node.data as PaintNodeData
      return !data.comfyOutcome && isPaintBusy(data.running, taskById.get(data.lastTaskId ?? '')?.status)
    })
    .map(node => node.id)
    .join('\0'), [contentNodes, taskById])

  const movingNodeIds = altDraggedIds ?? draggedNodeIds
  const decoratedEdges = useMemo(() => {
    const focusedResults = new Set(focusedPaintResultKey ? focusedPaintResultKey.split('\0') : [])
    const busyPaintIds = new Set(busyPaintKey ? busyPaintKey.split('\0') : [])
    const erasingHits = new Set(eraserTrail?.hitIds ?? [])
    const routes = new Map<string, Edge[]>()
    for (const edge of edges as ScreenInputEdge[]) {
      if (!edge.screenInputPath) continue
      const key = edge.source + '\0' + edge.target
      const route = routes.get(key)
      if (route) route.push(edge)
      else routes.set(key, [edge])
    }
    return edges.map(edge => {
      const route = routes.get(edge.source + '\0' + edge.target)
      const classes = [
        edge.className,
        focusedResults.has(edge.source) || focusedResults.has(edge.target) ? 'paint-result-edge' : '',
        erasingHits.has(edge.id) ? 'is-eraser-hit' : '',
      ].filter(Boolean).join(' ')
      return {
        ...edge,
        className: classes || undefined,
        animated: edge.animated || busyPaintIds.has(edge.target)
          || (comfyResults.origins.get(edge.target) === edge.source && comfyResults.waiting.has(edge.target)),
        type: 'removable',
        data: {
          onRemove: removeEdgeById,
          offset: route?.includes(edge) ? (route.indexOf(edge) - (route.length - 1) / 2) * 80 : 0,
          dragging: Boolean(movingNodeIds?.has(edge.source) || movingNodeIds?.has(edge.target)),
        },
      }
    })
  }, [edges, focusedPaintResultKey, busyPaintKey, eraserTrail, removeEdgeById, comfyResults, movingNodeIds])

  const resizeSelectionNodes = useCallback((patches: MultiResizePatch[]) => {
    if (!patches.length) return
    const patchMap = new Map(patches.map((patch) => [patch.id, patch]))
    setNodes((current) => current.map((node) => {
      const patch = patchMap.get(node.id)
      if (!patch) return node
      const nextPosition = { x: patch.x, y: patch.y }
      if (node.type === 'paintNode' || node.type === 'generatorNode') {
        const clampedWidth = Math.max(128, Math.min(900, patch.width))
        return {
          ...node,
          position: nextPosition,
          data: { ...node.data, resultDisplayWidth: clampedWidth },
        }
      }
      if (node.data.kind === 'sketch_board') {
        return {
          ...node,
          position: nextPosition,
          width: patch.width,
          style: { ...node.style, width: patch.width },
        }
      }
      return {
        ...node,
        position: nextPosition,
        width: patch.width,
        height: patch.height,
        style: { ...node.style, width: patch.width, height: patch.height },
      }
    }))
  }, [setNodes])

  const resolveMultiConnectTarget = useCallback((
    sources: PickerConnection[],
    targetNodeId: string,
    preferredHandleId?: string | null,
  ): MultiConnectTargetMatch | null => {
    const currentGraph = graphRef.current
    if (sources.some((src) => src.nodeId === targetNodeId)) return null
    const targetNode = currentGraph.nodes.find((node) => node.id === targetNodeId && !node.hidden)
    if (!targetNode) return null
    const targetPorts = canvasPorts(targetNode).inputs
    if (!targetPorts.length) return null

    const plannedEdges: Connection[] = []
    let virtualEdges = currentGraph.edges
    for (const src of sources) {
      if (!src.handleId) continue
      const candidateHandles = preferredHandleId && targetPorts.includes(preferredHandleId)
        ? [preferredHandleId, ...targetPorts.filter((h) => h !== preferredHandleId)]
        : targetPorts
      const matchingHandle = candidateHandles.find((handle) => canvasPortMatches(src.handleId, handle))
      if (!matchingHandle) continue
      const conn: Connection = {
        source: src.nodeId,
        target: targetNodeId,
        sourceHandle: src.handleId,
        targetHandle: matchingHandle,
      }
      if (!canConnectCanvasNodes(conn, virtualEdges)) continue
      plannedEdges.push(conn)
      virtualEdges = addEdge({ ...conn, type: 'removable' }, virtualEdges)
    }
    if (!plannedEdges.length) return null
    const title = typeof targetNode.data.title === 'string' && targetNode.data.title.trim()
      ? targetNode.data.title.trim()
      : targetNode.type === 'paintNode' ? '绘画'
        : targetNode.type === 'chatNode' ? '对话'
          : targetNode.type === 'promptNode' ? '提示词'
            : '目标节点'
    return { targetId: targetNodeId, targetTitle: title, edges: plannedEdges }
  }, [])

  const commitMultiConnect = useCallback((plannedEdges: Connection[], targetTitle: string) => {
    if (!plannedEdges.length) return
    const beforeCount = graphRef.current.edges.length
    const merged = plannedEdges.reduce(
      (acc, edge) => addEdge({ ...edge, type: 'removable' }, acc),
      graphRef.current.edges,
    )
    const addedCount = merged.length - beforeCount
    if (addedCount <= 0) {
      pushToast({ title: `这些节点已连接至「${targetTitle}」`, body: '', tone: 'success' })
      return
    }
    recordEdit()
    setEdges((current) => plannedEdges.reduce(
      (acc, edge) => addEdge({ ...edge, type: 'removable' }, acc),
      current,
    ))
    pushToast({ title: `已批量连接 ${addedCount} 条连线至「${targetTitle}」`, body: '', tone: 'success' })
  }, [pushToast, recordEdit, setEdges])

  const openMultiSelectionPicker = useCallback((left: number, top: number, sources: PickerConnection[]) => {
    setPicker({
      position: reactFlow.screenToFlowPosition({ x: left, y: top }),
      anchor: { x: left, y: top },
      anchored: true,
      connection: sources[0],
      connections: sources,
    })
  }, [reactFlow])

  const onConnect = useCallback(
    (connection: Connection) => {
      const current = graphRef.current.edges
      const next = addEdge({ ...connection, type: 'removable' }, current)
      if (next === current || next.length === current.length) return
      recordEdit()
      setEdges((edges) => addEdge({ ...connection, type: 'removable' }, edges))
    },
    [recordEdit, setEdges],
  )

  const showNodePicker = useCallback((point?: XYPosition, connection?: NonNullable<typeof picker>['connection']) => {
    if (imageSelection) return
    const bounds = stageRef.current?.getBoundingClientRect()
    if (!bounds) return
    const last = lastCanvasPointer.current
    const anchor = point ?? (last && last.x >= bounds.left && last.x <= bounds.right &&
      last.y >= bounds.top && last.y <= bounds.bottom ? last : undefined)
    setPicker({
      position: reactFlow.screenToFlowPosition(anchor ?? {
        x: bounds.left + bounds.width / 2 - 100,
        y: bounds.top + bounds.height / 2 - 100,
      }),
      anchor: point ? { x: point.x, y: point.y } : undefined,
      anchored: Boolean(point || connection),
      connection,
    })
  }, [imageSelection, reactFlow])

  const connectionDragged = useRef(false)
  const dragPort = useRef<PickerConnection | null>(null)
  const connectionCandidates = useConnectionCandidates()
  const resolveCardConnection = useCallback((from: PickerConnection, nodeId: string, preferred?: string) => {
    if (from.nodeId === nodeId || !from.handleId) return
    if (from.type === 'source') return resolveMultiConnectTarget([from], nodeId, preferred)?.edges[0]

    const { nodes, edges } = graphRef.current
    const upstream = nodes.find(node => node.id === nodeId && !node.hidden)
    if (!upstream) return
    const output = canvasPorts(upstream).outputs.find(handle => canvasPortMatches(handle, from.handleId))
    if (!output) return
    const connection = { source: nodeId, sourceHandle: output, target: from.nodeId, targetHandle: from.handleId }
    if (canConnectCanvasNodes(connection, edges)) return connection
  }, [resolveMultiConnectTarget])

  const findCardConnection = useCallback((from: PickerConnection, x: number, y: number) => {
    for (const { id, preferred } of connectionCandidates(x, y)) {
      const connection = resolveCardConnection(from, id, preferred)
      if (connection) return { id, connection }
    }
  }, [connectionCandidates, resolveCardConnection])

  const onConnectStart: OnConnectStart = useCallback((_, { nodeId, handleId, handleType }) => {
    dragPort.current = nodeId && handleType ? { nodeId, handleId, type: handleType } : null
    connectionDragged.current = true
    stageRef.current?.setAttribute('data-connecting', 'true')
  }, [])

  const onConnectEnd: OnConnectEnd = useCallback((event, state) => {
    dragPort.current = null
    setMultiConnectTargetId(null)
    stageRef.current?.removeAttribute('data-connecting')
    if (state.isValid || state.toHandle || !state.fromNode || !state.fromHandle) return
    const pointer = 'changedTouches' in event ? event.changedTouches[0] : event
    if (!pointer) return
    const target = document.elementFromPoint(pointer.clientX, pointer.clientY)
    if (!target || !stageRef.current?.contains(target)) return
    const from = { nodeId: state.fromNode.id, handleId: state.fromHandle.id ?? null, type: state.fromHandle.type }
    const match = findCardConnection(from, pointer.clientX, pointer.clientY)
    if (match) {
      onConnect(match.connection)
    } else if (target.classList.contains('react-flow__pane')) {
      showNodePicker({ x: pointer.clientX, y: pointer.clientY }, from)
    }
  }, [onConnect, findCardConnection, showNodePicker])

  function spawnFromCatalog(entry: NodeCatalogEntry, pointer?: XYPosition) {
    if (!picker) return
    const id = crypto.randomUUID()
    const bounds = stageRef.current?.getBoundingClientRect()
    const onCanvas = Boolean(pointer && bounds && pointer.x >= bounds.left && pointer.x <= bounds.right &&
      pointer.y >= bounds.top && pointer.y <= bounds.bottom)
    const rawPosition = picker.anchored || !onCanvas
      ? picker.position
      : reactFlow.screenToFlowPosition(pointer!)
    const { connection, connections } = picker
    const pendingConnections = connections?.length ? connections : connection ? [connection] : []
    const estSize = entry.engineType === 'group' ? EMPTY_GROUP_SIZE : { width: 320, height: 260 }
    const position = resolveAutoAvoid(rawPosition, estSize, graphRef.current.nodes)
    if (!pendingConnections.length) nodePlacement.current.set(id, rawPosition)
    let node: Node
    if (entry.engineType === 'uploadNode') {
      node = {
        id,
        type: 'uploadNode',
        position,
        data: { path: '', label: '' },
      }
    } else if (entry.engineType === 'promptNode') {
      node = {
        id,
        type: 'promptNode',
        position,
        data: { text: '' },
      }
    } else if (entry.engineType === 'chatNode') {
      const { providerId, model } = canvasChatOptions(providers).selection
      node = {
        id,
        type: 'chatNode',
        position,
        data: {
          title: entry.title,
          systemPrompt: '',
          userPrompt: '',
          outputText: '',
          downstreamMode: 'text_and_image',
          providerId: providerId ?? '',
          model,
        },
      }
    } else if (entry.engineType === 'group') {
      node = { id, type: 'group', position, data: { title: '分组' }, style: EMPTY_GROUP_SIZE }
    } else if (entry.engineType === 'paintNode') {
      node = {
        id,
        type: 'paintNode',
        position,
        data: {
          title: entry.title,
          subtitle: entry.subtitle,
          ...newCanvasPaintDefaults(imageProviders[0]),
          n: 1,
          extraPrompt: '',
        },
      }
    } else {
      node = {
        id,
        type: 'specialistNode',
        position,
        data: {
          kind: entry.kind,
          title: entry.title,
          subtitle: entry.subtitle,
          icon: entry.icon,
          note: '',
          ...(entry.kind === 'one_click_clone' ? { pairing: '一款多版' } : {}),
          ...(entry.kind === 'batch_loop' ? { batchLoop: { selectionMode: 'check' } } : {}),
          ...(entry.kind === 'video_timeline' ? { timelineSubtitle: '' } : {}),
          ...(entry.kind === 'local_fusion' ? { fusionOverlap: 'reject' } : {}),
        },
      }
    }
    recordEdit()
    setNodes((current) => [...current.map((item) => ({ ...item, selected: false })), { ...node, selected: true }])
    if (pendingConnections.length) {
      const ports = canvasPorts(node)
      const existingIds = new Set(graphRef.current.nodes.map((item) => item.id))
      const newEdges: Connection[] = []
      for (const conn of pendingConnections) {
        if (!conn.handleId || !existingIds.has(conn.nodeId)) continue
        const input = conn.type === 'source'
        const matching = (input ? ports.inputs : ports.outputs).find(handle =>
          input ? canvasPortMatches(conn.handleId, handle) : canvasPortMatches(handle, conn.handleId))
        if (!matching) continue
        newEdges.push(input
          ? { source: conn.nodeId, target: id, sourceHandle: conn.handleId, targetHandle: matching }
          : { source: id, target: conn.nodeId, sourceHandle: matching, targetHandle: conn.handleId })
      }
      if (newEdges.length) {
        setEdges((current) => newEdges.reduce(
          (acc, edge) => addEdge({ ...edge, type: 'removable' }, acc),
          current,
        ))
      }
    }
    setPicker(null)
    stageRef.current?.focus({ preventScroll: true })
  }

  function tidyNodes() {
    const targets = (nodes.some((node) => node.selected) ? nodes.filter((node) => node.selected) : nodes)
      .filter((node) => !node.parentId)
    if (targets.length < 2) return
    recordEdit()
    const ordered = [...targets].sort((a, b) => {
      const rowDiff = Math.round(a.position.y / 140) - Math.round(b.position.y / 140)
      return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
    })
    const allImages = ordered.every(node => isCanvasImageNode(node, imagePathsByNode))
    const columns = canvasGroupColumns(ordered.length, allImages)
    const gap = 28
    const left = Math.round(Math.min(...ordered.map((node) => node.position.x)))
    const top = Math.round(Math.min(...ordered.map((node) => node.position.y)))
    const sizes = ordered.map(node => canvasNodeFrameSize(node, imagePathsByNode))
    const colWidths = Array.from({ length: columns }, () => 0)
    ordered.forEach((_, idx) => {
      const col = idx % columns
      colWidths[col] = Math.max(colWidths[col], sizes[idx].width)
    })
    const nextPositions = new Map<string, XYPosition>()
    let y = top
    for (let start = 0; start < ordered.length; start += columns) {
      const row = ordered.slice(start, start + columns)
      const rowHeight = Math.max(...sizes.slice(start, start + columns).map(size => size.height))
      let x = left
      row.forEach((node, col) => {
        nextPositions.set(node.id, { x, y })
        x += colWidths[col] + gap
      })
      y += rowHeight + gap
    }
    setNodes((curr) => curr.map((node) => {
      const pos = nextPositions.get(node.id)
      return pos ? { ...node, position: pos } : node
    }))
    pushToast({ title: '已整理选中节点', body: '', tone: 'success' })
  }

  function addSelectionRetouch() {
    if (!selectionImagePaths.length) return
    const entry = NODE_CATALOG.find(item => item.kind === 'product_retouch')!
    const right = Math.max(...groupMembers.map(node => node.position.x + canvasNodeFrameSize(node).width))
    const top = Math.min(...groupMembers.map(node => node.position.y))
    const target = crypto.randomUUID()
    recordEdit()
    setNodes(curr => [...curr.map(node => ({ ...node, selected: false })), {
      id: target,
      type: 'specialistNode',
      selected: true,
      position: { x: Math.round(right + 62), y: Math.round(top) },
      data: {
        kind: entry.kind,
        title: entry.title,
        subtitle: entry.subtitle,
        icon: entry.icon,
        slotPaths: { image: selectionImagePaths },
      },
    }])
    pushToast({ title: `已创建产品精修（${selectionImagePaths.length} 张图）`, body: '', tone: 'success' })
  }

  const workflowSelection = useMemo(() => {
    if (!showWorkflows) return null
    const picked = selectedCanvasGraph(nodes, edges)
    return { graphJson: serializeCanvasGraph(picked.nodes, picked.edges), count: picked.nodes.length }
  }, [showWorkflows, nodes, edges])
  const directlySelected = nodes.filter((node) => node.selected)
  const groupMembers = directlySelected.filter((node) =>
    !node.parentId && node.type !== 'group',
  )
  const selectionImagePaths = useMemo(() => [...new Set(groupMembers.flatMap(node => (
    node.type === 'uploadNode' || node.type === 'assetNode'
      ? canvasUploadImages(node.data).map(item => item.path)
      : imagePathsByNode.get(node.id) ?? []
  )))], [groupMembers, imagePathsByNode])
  const isConnectionPicker = Boolean(picker?.connection)
  const catalog = NODE_CATALOG.filter((entry) => {
    const connections = picker?.connections?.length
      ? picker.connections
      : picker?.connection
        ? [picker.connection]
        : []
    const active = connections.filter((conn) => Boolean(conn.handleId))
    if (!active.length) return true
    const ports = canvasPorts({ type: entry.engineType, data: { kind: entry.kind } })
    return active.some((connection) => (connection.type === 'source' ? ports.inputs : ports.outputs)
      .some(handle => connection.type === 'source'
        ? canvasPortMatches(connection.handleId, handle) : canvasPortMatches(handle, connection.handleId)))
  })

  useLayoutEffect(() => {
    const panel = pickerPanel.current
    if (!picker || !panel) return
    const rect = panel.getBoundingClientRect()
    setPickerPanelSize((prev) => Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
      ? prev : { width: rect.width, height: rect.height })
  }, [picker, catalog.length])

  const pickerPlacement = useMemo(() => {
    if (!picker?.anchor) return undefined
    const bounds = stageRef.current?.getBoundingClientRect()
    if (!bounds) return undefined
    const gap = 10
    const width = pickerPanelSize.width || Math.min(698, Math.max(240, bounds.width - gap * 2))
    const height = pickerPanelSize.height || Math.min(640, Math.max(240, bounds.height - gap * 2))
    const maxHeight = Math.max(0, bounds.height - gap * 2)
    const anchorX = picker.anchor.x - bounds.left
    const anchorY = picker.anchor.y - bounds.top
    let left = anchorX + gap
    if (left + width > bounds.width - gap) left = anchorX - width - gap
    let top = anchorY + gap
    if (top + Math.min(height, maxHeight) > bounds.height - gap) top = anchorY - Math.min(height, maxHeight) - gap
    left = Math.min(Math.max(gap, left), Math.max(gap, bounds.width - width - gap))
    top = Math.min(Math.max(gap, top), Math.max(gap, bounds.height - Math.min(height, maxHeight) - gap))
    return { position: 'absolute' as const, left, top, maxHeight }
  }, [picker, pickerPanelSize.height, pickerPanelSize.width])

  function insertWorkflow(graph: CanvasGraph, paste = false) {
    if (!graph.nodes.length) return
    recordEdit()
    const bounds = stageRef.current?.getBoundingClientRect()
    const origin = reactFlow.screenToFlowPosition({
      x: (bounds?.left ?? 0) + (paste ? (bounds?.width ?? 0) / 2 - 100 : 56),
      y: (bounds?.top ?? 0) + (paste ? (bounds?.height ?? 0) / 2 - 100 : 84),
    })
    const ids = new Map(graph.nodes.map((node) => [node.id, crypto.randomUUID()]))
    let left = Infinity
    let top = Infinity
    for (const node of graph.nodes) {
      if (node.parentId && ids.has(node.parentId)) continue
      left = Math.min(left, node.position.x)
      top = Math.min(top, node.position.y)
    }
    const copies = graph.nodes.map((node) => {
      const parentId = node.parentId ? ids.get(node.parentId) : undefined
      return {
        ...bindCanvasCopy(node, ids.get(node.id)!, canvas.id), parentId, selected: !paste || !parentId,
        position: parentId ? node.position : {
          x: origin.x + node.position.x - left,
          y: origin.y + node.position.y - top,
        },
      }
    })
    const additions = paste && copies.length > 1 && copies.every(node => !node.parentId && isCanvasImageNode(node, imagePathsByNodeRef.current))
      ? createCanvasGroup(copies, false, imagePathsByNodeRef.current) : copies
    const pastedEdges = graph.edges.map((edge) => ({
      ...edge, id: crypto.randomUUID(), source: ids.get(edge.source)!, target: ids.get(edge.target)!,
    }))
    const nextNodes = [
      ...graphRef.current.nodes.map((node) => ({ ...node, selected: false })),
      ...additions,
    ]
    setNodes(nextNodes)
    setEdges((current) => normalizeGroupedImageEdges(nextNodes, [...current, ...pastedEdges], imagePathsByNodeRef.current))
  }

  function refreshCanvasView() {
    void refreshTasks()
    void reactFlow.fitView({ padding: 0.12, duration: 200, maxZoom: 1 })
    pushToast({ title: '已刷新画布视图', body: '', tone: 'success' })
  }

  function runSelectedNode(warnWhenMissing = true) {
    const selected = graphRef.current.nodes.filter((node) => node.selected)
    if (!selected.length) {
      if (warnWhenMissing) pushToast({ title: '请先选中要运行的节点', body: '', tone: 'success' })
      return false
    }
    if (selected.length > 1) {
      if (warnWhenMissing) pushToast({ title: '请只选中 1 个可执行节点后再运行', body: '', tone: 'success' })
      return false
    }
    const node = selected[0]
    if (node.type === 'paintNode' || node.type === 'generatorNode') {
      void runPaintNode(node.id)
      return true
    }
    if (node.type === 'chatNode') {
      void runChatNode(node.id)
      return true
    }
    const host = stageRef.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`)
    const runBtn = host?.querySelector<HTMLButtonElement>(
      '.canvas-operation-run, .canvas-batch-run, .canvas-timeline-export, .canvas-video-run, .canvas-reverse-run, .canvas-comfy-run, button.primary',
    )
    if (runBtn) {
      if (runBtn.disabled) {
        pushToast({ title: '当前节点暂不可运行', body: '请先补全所需输入或等待当前任务完成', tone: 'success' })
        return false
      }
      runBtn.click()
      return true
    }
    if (warnWhenMissing) pushToast({ title: '当前选中节点不支持直接运行', body: '', tone: 'success' })
    return false
  }

  function deleteSelectedElements(warnWhenEmpty = false) {
    const currentNodes = graphRef.current.nodes
    const currentEdges = graphRef.current.edges
    const selectedNodeIds = currentNodes.filter((node) => node.selected).map((node) => node.id)
    const idsToDelete = canvasSelectionIds(currentNodes, selectedNodeIds)
    const selectedEdgeIds = new Set(currentEdges.filter((edge) => edge.selected).map((edge) => edge.id))
    if (!idsToDelete.size && !selectedEdgeIds.size) {
      if (warnWhenEmpty) pushToast({ title: '请先选中要删除的节点或连线', body: '', tone: 'success' })
      return false
    }
    recordEdit()
    if (idsToDelete.size) {
      setNodes((current) => current.filter((node) => !idsToDelete.has(node.id)))
    }
    setEdges((current) => current.filter((edge) =>
      !selectedEdgeIds.has(edge.id) && !idsToDelete.has(edge.source) && !idsToDelete.has(edge.target),
    ))
    if (idsToDelete.size) {
      pushToast({ title: `已删除 ${idsToDelete.size} 个节点`, body: '可按 Ctrl+Z 撤销', tone: 'success' })
    } else {
      pushToast({ title: `已删除 ${selectedEdgeIds.size} 条连线`, body: '可按 Ctrl+Z 撤销', tone: 'success' })
    }
    return true
  }

  function triggerUndo(notifyEmpty = false) {
    if (undo()) {
      pushToast({ title: '已撤销上一步操作', body: '', tone: 'success' })
      return true
    }
    if (notifyEmpty) pushToast({ title: '暂无可撤销的操作', body: '', tone: 'success' })
    return false
  }

  function triggerRedo(notifyEmpty = false) {
    if (redo()) {
      pushToast({ title: '已恢复上一步操作', body: '', tone: 'success' })
      return true
    }
    if (notifyEmpty) pushToast({ title: '暂无可恢复的操作', body: '', tone: 'success' })
    return false
  }

  function handleWindowKeyDown(event: globalThis.KeyboardEvent) {
    if (returning || event.isComposing || event.defaultPrevented) return
    if (document.querySelector('dialog[open]')) return

    const activeEl = event.target instanceof HTMLElement ? event.target : document.activeElement
    const inText = isTextInput(activeEl)
    const inSideDrawer = activeEl instanceof Element
      && Boolean(activeEl.closest('.canvas-bot-drawer, .canvas-workflow-panel, .canvas-prompt-quick'))

    if (event.key === 'Escape') {
      if (galleryExtractDrag.current?.active) {
        event.preventDefault()
        event.stopPropagation()
        const leadLabel = galleryExtractDrag.current.items[0]?.label ?? ''
        cancelCanvasPointer()
        if (leadLabel) announceGalleryReorder(`已取消移动「${leadLabel}」`)
        return
      }
      if (imageSelection) setImageSelection(undefined)
      else if (picker) setPicker(null)
      else if (showShortcuts) {
        closeShortcuts()
        return
      } else if (showFavorites) {
        closeFavorites()
        return
      } else if (showWorkflows) setShowWorkflows(false)
      else if (showPromptQuick) setShowPromptQuick(false)
      else return
      stageRef.current?.focus({ preventScroll: true })
      return
    }

    if (imageSelection) {
      if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof Element && event.target.matches('.canvas-image-pick-candidate')) {
        event.preventDefault()
        toggleImageSelection(event.target)
      }
      return
    }

    if (event.altKey) return
    const key = event.key.toLowerCase()
    const code = event.code
    const mod = event.ctrlKey || event.metaKey

    if (!mod) {
      if (inText || inSideDrawer || event.repeat || event.shiftKey) return
      if (code === 'Space' && !(activeEl instanceof Element && activeEl.closest('button, a, video'))) {
        event.preventDefault()
        if (controls.spacePan) spaceHeld.current = true
        else {
          const video = stageRef.current?.querySelector<HTMLVideoElement>('.react-flow__node.selected video')
          if (video?.paused) void video.play().catch(() => {})
          else video?.pause()
        }
        return
      }
      if (code === 'KeyA' || key === 'a') {
        event.preventDefault()
        toggleFavorites()
      } else if (code === 'KeyZ' || key === 'z') {
        event.preventDefault()
        void reactFlow.zoomOut({ duration: 180 })
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (deleteSelectedElements(false)) event.preventDefault()
      }
      return
    }

    if (event.key === 'Enter' || code === 'Enter' || code === 'NumpadEnter') {
      if (inSideDrawer) return
      if (runSelectedNode(false)) event.preventDefault()
      return
    }

    if (inText || inSideDrawer) return

    if ((code === 'KeyA' || key === 'a') && !event.shiftKey) {
      event.preventDefault()
      window.getSelection()?.removeAllRanges()
      setNodes((current) => current.map((node) => ({
        ...node, selected: !node.hidden && node.selectable !== false,
      })))
    } else if (code === 'KeyG' || key === 'g') {
      event.preventDefault()
      if (event.shiftKey) ungroupImages(true)
      else groupImages(false, true)
    } else if (code === 'KeyZ' || key === 'z' || code === 'KeyY' || key === 'y') {
      event.preventDefault()
      if (code === 'KeyY' || key === 'y' || event.shiftKey) triggerRedo(true)
      else triggerUndo(true)
    } else if (code === 'Digit5' || code === 'Numpad5' || key === '5') {
      event.preventDefault()
      refreshCanvasView()
    } else if ((code === 'KeyS' || key === 's') && !event.shiftKey) {
      event.preventDefault()
      refreshCanvasView()
    } else if ((code === 'KeyC' || key === 'c') && !event.shiftKey) {
      if (window.getSelection()?.toString()) return
      // 让浏览器继续派发原生 copy 事件，由 copySelectedNodes 把最新节点快照写入系统剪贴板；
      // 直接在这里 preventDefault 会跳过写入，粘贴时可能读到旧快照（模型/参数与当前节点不一致）。
      if (!selectedCanvasGraph(graphRef.current.nodes, graphRef.current.edges).nodes.length) {
        event.preventDefault()
        pushToast({ title: '请先选中要复制的节点', body: '', tone: 'success' })
      }
    }
  }

  const closeShortcuts = useCallback(() => {
    setShowShortcuts(false)
    if (shortcutRef.current?.contains(document.activeElement)) {
      shortcutTrigger.current?.focus({ preventScroll: true })
    }
  }, [])

  function openCanvasDialog(dialog: HTMLDialogElement | null) {
    setShowShortcuts(false)
    setShowWorkflows(false)
    closeFavorites()
    setPicker(null)
    dialog?.showModal()
  }

  const closeFavorites = useCallback(() => {
    setShowFavorites(false)
    if (favoritesRef.current?.contains(document.activeElement)) favoritesTrigger.current?.focus({ preventScroll: true })
  }, [])

  function toggleFavorites() {
    setShowShortcuts(false)
    setShowWorkflows(false)
    setPicker(null)
    if (showFavorites) closeFavorites()
    else setShowFavorites(true)
  }

  const insertAsset = useCallback((path: string, point?: XYPosition) => {
    const bounds = stageRef.current?.getBoundingClientRect()
    if (!bounds) return
    const flowPosition = reactFlow.screenToFlowPosition(point ?? {
      x: bounds.left + Math.max(20, (bounds.width - 300) / 2 - 100),
      y: bounds.top + bounds.height / 2 - 90,
    })
    if (/^https?:\/\//i.test(path)) {
      const label = (() => {
        try {
          const decoded = decodeURIComponent(new URL(path).pathname.split('/').pop() || '')
          return decoded || '图床图片.png'
        } catch {
          return '图床图片.png'
        }
      })()
      void api.downloadMediaStorageImage(path).then(
        (localPath) => {
          addCanvasFiles([localPath], flowPosition, { labels: [label] })
        },
        (error: unknown) => {
          pushToast({ title: '图床图片导入画布失败', body: String(error), tone: 'error' })
        },
      )
      return
    }
    addCanvasFiles([path], flowPosition)
  }, [addCanvasFiles, pushToast, reactFlow])

  function groupImages(collapsed = false, warnWhenInsufficient = false) {
    if (groupMembers.length < 2) {
      if (warnWhenInsufficient) pushToast({ title: '请先选中至少 2 个未分组节点', body: '', tone: 'success' })
      return
    }
    recordEdit()
    const pathsMap = imagePathsByNodeRef.current
    const group = createCanvasGroup(groupMembers, collapsed, pathsMap)
    const members = new Set(groupMembers.map(node => node.id))
    const nextNodes = [
      ...graphRef.current.nodes.filter(node => !members.has(node.id)).map(node => ({ ...node, selected: false })),
      ...group,
    ]
    setNodes(nextNodes)
    setEdges(current => normalizeGroupedImageEdges(nextNodes, current, pathsMap))
    pushToast({
      title: collapsed ? `已折叠 ${selectionImagePaths.length || groupMembers.length} 张图片` : '已合并为分组',
      body: '',
      tone: 'success',
    })
  }

  const findHoveredContainer = useCallback((draggedNodes: Node[], current: Node[]) => {
    return findDropTargetContainer(draggedNodes, current, imagePathsByNodeRef.current, EMPTY_GROUP_SIZE)
  }, [])

  const dropIntoContainer = useCallback((node: Node, draggedNodes: Node[]) => {
    const activeDragged = draggedNodes.length > 0 ? draggedNodes : [node]
    if (activeDragged.some(item => item.type === 'group')) return
    const current = graphRef.current.nodes
    const pathsMap = imagePathsByNodeRef.current
    const target = findHoveredContainer(activeDragged, current)

    // 1. 拖入多图合集节点（CanvasUploadGallery）：自动追加图片并合并连线
    if (target && isUploadGalleryNode(target)) {
      const draggedIds = new Set(activeDragged.map(item => item.id))
      const merged = mergeNodesIntoUploadGallery(target.id, draggedIds, current, graphRef.current.edges, pathsMap)
      if (merged.addedCount > 0) {
        setNodes(merged.nodes)
        setEdges(merged.edges)
        pushToast({
          title: `已收入多图合集（共 ${merged.totalCount} 张）`,
          body: merged.skippedCount > 0 ? `已跳过 ${merged.skippedCount} 张重复图片` : '',
          tone: 'success',
        })
      } else if (merged.skippedCount > 0) {
        pushToast({ title: '该图片已在多图合集中', body: '', tone: 'success' })
      }
      return
    }

    // 2. 单节点从分组内拖出到空白处，或单/多节点拖入普通 group 分组
    if (!target) {
      if (activeDragged.length > 1) return
      const original = current.find(item => item.id === node.id)
      if (!original || !original.parentId) return
      const position = canvasNodePosition(node, current)
      const member = {
        ...restoreMemberFromGroup(original),
        parentId: undefined,
        extent: undefined,
        dragging: false,
        selected: true,
        position,
      }
      const rest = current.filter(item => item.id !== member.id)
      setNodes([...rest, member])
      return
    }

    // 命中普通 group 分组
    const moving = activeDragged
      .map(item => current.find(existing => existing.id === item.id))
      .filter((item): item is Node => Boolean(item && item.parentId !== target.id))
    if (!moving.length) return
    const movingIds = new Set(moving.map(item => item.id))
    const rest = current.filter(item => !movingIds.has(item.id))
    const incomingMembers = moving.map(original => {
      const dragged = activeDragged.find(item => item.id === original.id) ?? original
      const position = canvasNodePosition(dragged, current)
      return {
        ...original,
        parentId: target.id,
        extent: undefined,
        dragging: false,
        selected: false,
        position: { x: position.x - target.position.x, y: position.y - target.position.y },
      }
    })
    const nextMembers = [...rest.filter(item => item.parentId === target.id), ...incomingMembers]
    const { positions, size, imageGroup } = canvasGroupGrid(nextMembers, pathsMap, target)
    const nextNodes = [
      ...rest.map(item => {
        if (item.id === target.id) return { ...item, selected: true, width: undefined, height: undefined, style: { ...item.style, ...size } }
        const nextPos = positions.get(item.id)
        if (!nextPos) return item
        const normalized = imageGroup ? prepareMemberForImageGroup(item) : item
        return { ...normalized, position: nextPos }
      }),
      ...incomingMembers.map(member => {
        const normalized = imageGroup ? prepareMemberForImageGroup(member) : member
        return { ...normalized, position: positions.get(member.id) ?? member.position }
      }),
    ]
    setNodes(nextNodes)
    setEdges(currentEdges => normalizeGroupedImageEdges(nextNodes, currentEdges, pathsMap))
    pushToast({ title: incomingMembers.length > 1 ? `已收入 ${incomingMembers.length} 项至分组` : '已收入分组', body: '', tone: 'success' })
  }, [findHoveredContainer, pushToast, setEdges, setNodes])

  const frameDrag = useRef<{ id: string; path: string; origin: XYPosition } | null>(null)
  const frameAtPointer = useCallback((event: MouseEvent | TouchEvent, sourceId?: string) => {
    const point = 'changedTouches' in event ? event.changedTouches[0] : event
    if (!point) return
    // The moving node can cover the entire slot, so look through it to the node underneath.
    for (const el of document.elementsFromPoint(point.clientX, point.clientY)) {
      if (el.classList.contains('canvas-favorites')) return
      if (!(el instanceof HTMLElement) || !el.classList.contains('react-flow__node')) continue
      if (el.dataset.id === sourceId) continue
      if (el.classList.contains('canvas-frame-input-node') && stageRef.current?.contains(el)) return el.dataset.id
      if (!el.classList.contains('react-flow__node-group')) return
    }
  }, [])

  const handleNodeDragStart = useCallback((event: MouseEvent | TouchEvent, node: Node, draggedNodes: Node[]) => {
    frameDrag.current = null
    if (!node) return
    if (draggedNodes.length <= 1 && isCanvasImageNode(node, imagePathsByNodeRef.current)) {
      const result = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-paint-result]') : null
      const path = result?.dataset.paintResult ?? imagePathsByNodeRef.current.get(node.id)?.[0]
      if (path && canvasFileKind(path) === 'image') frameDrag.current = { id: node.id, path, origin: { ...node.position } }
    }
    recordEdit()
    setAlignmentLines([])
    const movingIds = draggedNodes.length ? draggedNodes.map(item => item.id) : [node.id]
    dragFollowRef.current = null
    if (followDownstream && draggedNodes.length <= 1 && !node.parentId) {
      const downstreamIds = collectDownstreamNodeIds(node.id, graphRef.current.edges)
      if (downstreamIds.size > 0) {
        const downstreamOrigins = new Map<string, XYPosition>()
        for (const item of graphRef.current.nodes) {
          if (downstreamIds.has(item.id) && !item.parentId) {
            downstreamOrigins.set(item.id, { x: item.position.x, y: item.position.y })
            movingIds.push(item.id)
          }
        }
        dragFollowRef.current = {
          rootId: node.id,
          rootOrigin: { x: node.position.x, y: node.position.y },
          downstreamOrigins,
        }
      }
    }
    setDraggedNodeIds(canvasSelectionIds(graphRef.current.nodes, movingIds))
  }, [followDownstream, recordEdit])

  const handleNodeDrag = useCallback((event: MouseEvent | TouchEvent, node: Node, draggedNodes: Node[]) => {
    const isSingleTopLevel = draggedNodes.length <= 1 && !node.parentId
    const followSession = dragFollowRef.current && dragFollowRef.current.rootId === node.id ? dragFollowRef.current : null

    let effectiveX = node.position.x
    let effectiveY = node.position.y
    let snapped = false

    if (alignGuides && isSingleTopLevel) {
      const ignoreIds = new Set<string>(followSession ? followSession.downstreamOrigins.keys() : [])
      const alignment = computeAlignmentGuides(node, graphRef.current.nodes, ignoreIds, 8)
      setAlignmentLines(alignment.lines)
      if (alignment.snapX !== null) {
        effectiveX = alignment.snapX
        snapped = true
      }
      if (alignment.snapY !== null) {
        effectiveY = alignment.snapY
        snapped = true
      }
    } else {
      setAlignmentLines((prev) => (prev.length ? [] : prev))
    }

    if (followSession || snapped) {
      const dx = followSession ? effectiveX - followSession.rootOrigin.x : 0
      const dy = followSession ? effectiveY - followSession.rootOrigin.y : 0
      setNodes((curr) =>
        curr.map((item) => {
          if (snapped && item.id === node.id) {
            return { ...item, position: { x: effectiveX, y: effectiveY } }
          }
          if (followSession) {
            const orig = followSession.downstreamOrigins.get(item.id)
            if (orig) {
              return { ...item, position: { x: orig.x + dx, y: orig.y + dy } }
            }
          }
          return item
        }),
      )
    }

    const activeDragged = draggedNodes.length > 0 ? draggedNodes : [node]
    if (activeDragged.some(item => item.type === 'group')) {
      setDropHoverGroupId(prev => (prev ? null : prev))
      return
    }
    const slot = frameDrag.current && frameAtPointer(event, node.id)
    if (slot) {
      setDropHoverGroupId(slot)
      return
    }
    const hovered = findHoveredContainer(activeDragged, graphRef.current.nodes)
    const nextId = hovered && !activeDragged.every(item => item.parentId === hovered.id) ? hovered.id : null
    setDropHoverGroupId(prev => (prev === nextId ? prev : nextId))
  }, [alignGuides, findHoveredContainer, frameAtPointer, setNodes])

  const isValidCanvasConnection = useCallback(
    (connection: Connection | Edge) => canConnectCanvasNodes(connection, graphRef.current.edges),
    [],
  )
  const handleBeforeDelete = useCallback(async () => { recordEdit(); return true }, [recordEdit])

  const handleNodeDragStop = useCallback((event: MouseEvent | TouchEvent, node: Node, draggedNodes: Node[]) => {
    const drag = frameDrag.current
    const follow = dragFollowRef.current
    frameDrag.current = null
    dragFollowRef.current = null
    setDraggedNodeIds(null)
    setAlignmentLines([])
    setDropHoverGroupId(null)
    const slot = drag && drag.id === node.id && frameAtPointer(event, node.id)
    if (drag && slot) {
      const graph = graphRef.current
      const source = graph.nodes.find(item => item.id === drag.id)
      // Only consume standalone images. Keep generators, frame slots and other workflows intact.
      const moveImage = (source?.type === 'uploadNode' || source?.type === 'assetNode') &&
        source.data.path === drag.path && !source.data.videoFrameSlot && !source.data.workflowImageOutput &&
        !source.data.retouchTask && !source.data.cloneBatch &&
        !graph.edges.some(edge => edge.source === drag.id || edge.target === drag.id)
      patchNodeData(slot, { path: drag.path, label: fileName(drag.path), importedMedia: undefined }, false)
      if (moveImage) {
        setNodes(current => current.filter(item => item.id !== drag.id))
        return
      }
      setNodes(current => current.map(item => {
        const position = item.id === drag.id ? drag.origin : follow?.downstreamOrigins.get(item.id)
        return position ? { ...item, position } : item
      }))
      return
    }
    dropIntoContainer(node, draggedNodes)
  }, [dropIntoContainer, frameAtPointer, patchNodeData, setNodes])
  const handleSelectionDragStart = useCallback(() => { recordEdit() }, [recordEdit])
  const handlePaneClick = useCallback(() => {
    setPicker(null)
    stageRef.current?.focus({ preventScroll: true })
  }, [])
  const handlePaneContextMenu = useCallback((event: MouseEvent | React.MouseEvent) => {
    event.preventDefault()
    if (!event.ctrlKey) showNodePicker({ x: event.clientX, y: event.clientY })
  }, [showNodePicker])

  function ungroupImages(warnWhenEmpty = false) {
    const current = graphRef.current.nodes
    const directIds = new Set<string>()
    for (const node of current) {
      if (!node.selected) continue
      if (node.type === 'group') directIds.add(node.id)
      else if (node.parentId && current.some((item) => item.id === node.parentId && item.type === 'group')) {
        directIds.add(node.parentId)
      }
    }
    if (!directIds.size) {
      if (warnWhenEmpty) pushToast({ title: '请先选中要释放的分组', body: '', tone: 'success' })
      return
    }
    ungroupByIds([...directIds])
  }

  function traceEraser(x: number, y: number) {
    const trace = eraser.current
    if (!trace) return
    const prev = { x: trace.x, y: trace.y }
    const next = { x, y }
    for (const poly of trace.polylines) {
      if (trace.ids.has(poly.id)) continue
      if (segmentHitsPolyline(prev, next, poly, 7)) {
        trace.ids.add(poly.id)
      }
    }
    const count = Math.max(1, Math.ceil(Math.hypot(x - trace.x, y - trace.y) / 10))
    for (let step = 1; step <= count; step++) {
      for (const element of document.elementsFromPoint(
        trace.x + (x - trace.x) * step / count, trace.y + (y - trace.y) * step / count,
      )) {
        const edge = element.closest('.react-flow__edge')
        const id = edge?.getAttribute('data-id') ?? element.closest('.edge-remove-btn')?.getAttribute('data-edge-id')
        if (id) trace.ids.add(id)
      }
    }
    const relX = x - trace.bounds.left
    const relY = y - trace.bounds.top
    const lastPt = trace.points[trace.points.length - 1]
    if (!lastPt || Math.hypot(relX - lastPt.x, relY - lastPt.y) >= 2.5) {
      trace.points.push({ x: relX, y: relY })
      if (trace.points.length > 180) trace.points.shift()
    }
    trace.x = x
    trace.y = y
    setEraserTrail({ points: [...trace.points], hitIds: [...trace.ids] })
  }

  function startEraser(event: PointerEvent<HTMLDivElement>) {
    if (!(event.ctrlKey || event.metaKey) || event.button !== 2 || !(event.target instanceof Element) ||
      !event.target.closest('.react-flow')) return
    event.preventDefault()
    event.stopPropagation()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 忽略部分环境中 pointer capture 不可用的情况
    }
    event.currentTarget.focus({ preventScroll: true })
    suppressCopyContextMenu.current = true
    const bounds = event.currentTarget.getBoundingClientRect()
    const startPt = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
    const polylines = collectCanvasEdgePolylines(event.currentTarget)
    eraser.current = {
      x: event.clientX,
      y: event.clientY,
      bounds,
      points: [startPt],
      polylines,
      ids: new Set(),
    }
    traceEraser(event.clientX, event.clientY)
  }

  const ALT_DRAG_EXCLUDED_SELECTOR = [
    'input',
    'textarea',
    'select',
    'option',
    'a[href]',
    '[contenteditable="true"]',
    'dialog',
    '.react-flow__handle',
    '.canvas-node-resize-control',
    '.paint-result-resize',
    '.canvas-magnetic-zone',
    '.canvas-upload-gallery-bar',
    '.canvas-upload-stack-bar',
    '.paint-result-actions',
    '.paint-composer',
    '.canvas-reverse-floating-bar',
    '.canvas-layer-card-tools',
    '.canvas-document-toolbar',
    '.canvas-prompt-fold-bar',
    '.canvas-batch-overview',
    '.canvas-uploaded-delete',
    '.canvas-uploaded-preview-btn',
    '.canvas-clone-tile-replace',
    '.canvas-upload-tile-play',
    '.node-close',
    '.canvas-batch-header-delete',
    '.canvas-retouch-result-origin',
    '.paint-result-pages',
    '.canvas-node-popover',
    '.paint-popover',
  ].join(', ')

  function canStartAltDrag(target: Element) {
    if (target.closest(ALT_DRAG_EXCLUDED_SELECTOR)) return false
    return Boolean(target.closest('.react-flow__node'))
  }

  function resolveGalleryTilePayload(target: Element, clientX: number, clientY: number) {
    if (target.closest(ALT_DRAG_EXCLUDED_SELECTOR)) return null
    const hitTile = target.closest<HTMLElement>('.canvas-upload-tile[data-upload-tile-path], [data-story-tile][data-upload-tile-path]')
    const hitTilePath = hitTile?.dataset.uploadTilePath
    const hitNodeEl = hitTile?.closest<HTMLElement>('.react-flow__node')
    const nodeId = hitNodeEl?.dataset.id
    if (!hitTile || !hitTilePath || !hitNodeEl || !nodeId) return null
    const currentGraph = graphRef.current
    const hitNode = currentGraph.nodes.find((node) => node.id === nodeId)
    if (hitNode?.data.kind === 'smart_storyboard' && hitTile.hasAttribute('data-story-tile')) {
      return {
        sourceNode: hitNode,
        sourceRect: hitNodeEl.getBoundingClientRect(),
        gridElement: null,
        layout: 'grid' as GalleryLayoutMode,
        canReorder: false,
        hitPath: hitTilePath,
        items: [{ path: hitTilePath, label: fileName(hitTilePath) }],
        relX: 0.5,
        relY: 0.5,
        tileElements: [hitTile],
      }
    }
    if (!hitNode || (hitNode.type !== 'uploadNode' && hitNode.type !== 'assetNode') || hitNode.data.uploadFolded) return null
    const galleryItems = canvasUploadItems(hitNode.data)
    if (galleryItems.length <= 1) return null
    const itemByPath = new Map(galleryItems.map((item) => [item.path, item]))
    const currentSelection = Array.isArray(hitNode.data.uploadSelection)
      ? (hitNode.data.uploadSelection as string[]).filter((path) => itemByPath.has(path))
      : []
    const extractPaths = currentSelection.includes(hitTilePath) ? currentSelection : [hitTilePath]
    const extractItems = extractPaths.flatMap((path) => {
      const item = itemByPath.get(path)
      return item ? [item] : []
    })
    if (!extractItems.length) return null
    const orderedItems = extractItems.length > 1
      ? [itemByPath.get(hitTilePath)!, ...extractItems.filter((item) => item.path !== hitTilePath)]
      : extractItems
    const tileRect = hitTile.getBoundingClientRect()
    const relX = tileRect.width > 0 ? Math.min(1, Math.max(0, (clientX - tileRect.left) / tileRect.width)) : 0.5
    const relY = tileRect.height > 0 ? Math.min(1, Math.max(0, (clientY - tileRect.top) / tileRect.height)) : 0.5
    const pathSet = new Set(orderedItems.map((item) => item.path))
    const gridElement = hitNodeEl.querySelector<HTMLElement>('.canvas-upload-grid')
    if (gridElement) {
      for (const el of gridElement.querySelectorAll<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]')) {
        el.getAnimations?.().forEach((animation) => animation.finish())
      }
    }
    const rawLayout = gridElement?.dataset.uploadLayout ?? (typeof hitNode.data.uploadLayout === 'string' ? hitNode.data.uploadLayout : 'grid')
    const layout: GalleryLayoutMode = rawLayout === 'horizontal' || rawLayout === 'vertical' ? rawLayout : 'grid'
    const canReorder = Boolean(gridElement?.dataset.uploadReorderable === 'true') && galleryItems.length > 1
    const tileElements = Array.from(hitNodeEl.querySelectorAll<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]'))
      .filter((el) => el.dataset.uploadTilePath && pathSet.has(el.dataset.uploadTilePath))
    return {
      sourceNode: hitNode,
      sourceRect: gridElement?.getBoundingClientRect() ?? hitNodeEl.getBoundingClientRect(),
      gridElement,
      layout,
      canReorder,
      hitPath: hitTilePath,
      items: orderedItems,
      relX,
      relY,
      tileElements,
    }
  }

  function announceGalleryReorder(message: string) {
    setGalleryAnnouncement('')
    window.requestAnimationFrame(() => setGalleryAnnouncement(message))
  }

  function clearGalleryDropMarker() {
    const markerEl = galleryDropMarkerRef.current
    if (!markerEl) return
    markerEl.removeAttribute('data-gallery-drop')
    markerEl.style.removeProperty('--gallery-drop-x')
    markerEl.style.removeProperty('--gallery-drop-y')
    markerEl.style.removeProperty('--gallery-drop-w')
    markerEl.style.removeProperty('--gallery-drop-h')
  }

  function applyGalleryDropMarker(plan: GalleryReorderPlan | null) {
    const markerEl = galleryDropMarkerRef.current
    if (!markerEl) return
    if (!plan) {
      clearGalleryDropMarker()
      return
    }
    const { marker } = plan
    markerEl.setAttribute('data-gallery-drop', marker.orientation)
    markerEl.style.setProperty('--gallery-drop-x', `${marker.x}px`)
    markerEl.style.setProperty('--gallery-drop-y', `${marker.y}px`)
    markerEl.style.setProperty('--gallery-drop-w', `${marker.width}px`)
    markerEl.style.setProperty('--gallery-drop-h', `${marker.height}px`)
  }

  function stopGalleryAutoScroll() {
    const extract = galleryExtractDrag.current
    if (extract && extract.autoScrollRaf !== null) {
      window.cancelAnimationFrame(extract.autoScrollRaf)
      extract.autoScrollRaf = null
      extract.lastScrollTime = 0
    }
  }

  function evaluateGalleryReorder(
    extract: NonNullable<typeof galleryExtractDrag.current>,
    clientX: number,
    clientY: number,
  ): GalleryReorderPlan | null {
    if (!extract.canReorder || !extract.gridElement?.isConnected) return null
    const sourceNode = graphRef.current.nodes.find((node) => node.id === extract.sourceNodeId)
    if (!sourceNode || (sourceNode.type !== 'uploadNode' && sourceNode.type !== 'assetNode') || sourceNode.data.uploadFolded) {
      return null
    }
    const items = canvasUploadItems(sourceNode.data)
    if (items.length < 2) return null
    const containerRect = extract.gridElement.getBoundingClientRect()
    const tileRects = Array.from(extract.gridElement.querySelectorAll<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]'))
      .flatMap((el) => {
        const path = el.dataset.uploadTilePath
        if (!path) return []
        el.getAnimations?.().forEach((animation) => animation.finish())
        const rect = el.getBoundingClientRect()
        return [{
          path,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        }]
      })
    return computeGalleryReorderPlan({
      items,
      tileRects,
      movingPaths: extract.items.map((item) => item.path),
      layout: extract.layout,
      pointerX: clientX,
      pointerY: clientY,
      containerRect,
    })
  }

  function startGalleryAutoScroll(extract: NonNullable<typeof galleryExtractDrag.current>) {
    if (extract.autoScrollRaf !== null || !extract.gridElement) return
    const tick = (now: number) => {
      if (
        galleryExtractDrag.current !== extract
        || !extract.active
        || !extract.canReorder
        || extract.outsideSource
        || !extract.gridElement?.isConnected
      ) {
        stopGalleryAutoScroll()
        return
      }
      const grid = extract.gridElement
      const dt = extract.lastScrollTime ? Math.min(0.05, (now - extract.lastScrollTime) / 1000) : 0.016
      extract.lastScrollTime = now
      const rect = grid.getBoundingClientRect()
      let scrolled = false

      if (grid.scrollHeight > grid.clientHeight + 1) {
        const edgeY = Math.min(44, rect.height / 3)
        let vy = 0
        if (extract.lastClient.y < rect.top + edgeY) {
          const depth = Math.min(1.5, (rect.top + edgeY - extract.lastClient.y) / Math.max(1, edgeY))
          vy = -480 * depth
        } else if (extract.lastClient.y > rect.bottom - edgeY) {
          const depth = Math.min(1.5, (extract.lastClient.y - (rect.bottom - edgeY)) / Math.max(1, edgeY))
          vy = 480 * depth
        }
        if (vy !== 0) {
          const before = grid.scrollTop
          grid.scrollTop += vy * dt
          if (grid.scrollTop !== before) scrolled = true
        }
      }

      if (grid.scrollWidth > grid.clientWidth + 1) {
        const edgeX = Math.min(44, rect.width / 3)
        let vx = 0
        if (extract.lastClient.x < rect.left + edgeX) {
          const depth = Math.min(1.5, (rect.left + edgeX - extract.lastClient.x) / Math.max(1, edgeX))
          vx = -480 * depth
        } else if (extract.lastClient.x > rect.right - edgeX) {
          const depth = Math.min(1.5, (extract.lastClient.x - (rect.right - edgeX)) / Math.max(1, edgeX))
          vx = 480 * depth
        }
        if (vx !== 0) {
          const before = grid.scrollLeft
          grid.scrollLeft += vx * dt
          if (grid.scrollLeft !== before) scrolled = true
        }
      }

      if (scrolled) {
        updateGalleryDragFeedback(extract, extract.lastClient.x, extract.lastClient.y, false)
      }
      extract.autoScrollRaf = window.requestAnimationFrame(tick)
    }
    extract.autoScrollRaf = window.requestAnimationFrame(tick)
  }

  function updateGalleryDragFeedback(
    extract: NonNullable<typeof galleryExtractDrag.current>,
    clientX: number,
    clientY: number,
    forceGhostUpdate = false,
  ) {
    extract.lastClient = { x: clientX, y: clientY }
    const containerRect = extract.gridElement?.isConnected
      ? extract.gridElement.getBoundingClientRect()
      : extract.sourceRect
    const outside = isPointerOutsideGallery(clientX, clientY, containerRect, extract.canReorder ? undefined : 0)
    let plan: GalleryReorderPlan | null = null
    if (!outside && extract.canReorder) {
      plan = evaluateGalleryReorder(extract, clientX, clientY)
      applyGalleryDropMarker(plan)
      startGalleryAutoScroll(extract)
    } else {
      clearGalleryDropMarker()
      stopGalleryAutoScroll()
    }
    const prevOutside = extract.outsideSource
    const prevTarget = extract.reorderPlan?.targetPosition ?? null
    const nextTarget = plan?.targetPosition ?? null
    extract.outsideSource = outside
    extract.reorderPlan = plan

    if (galleryGhostRef.current) {
      galleryGhostRef.current.style.transform = extractGhostPosition(clientX, clientY)
    }
    if (forceGhostUpdate || outside !== prevOutside || nextTarget !== prevTarget) {
      const lead = extract.items[0]
      setGalleryDragGhost({
        leadPath: lead.path,
        leadLabel: lead.label,
        count: extract.items.length,
        canReorder: extract.canReorder,
        outsideSource: outside,
        reorderTarget: nextTarget,
        x: clientX,
        y: clientY,
      })
    }
  }

  function commitGalleryReorder(
    extract: NonNullable<typeof galleryExtractDrag.current>,
    plan: GalleryReorderPlan,
  ) {
    const currentNodes = graphRef.current.nodes
    const sourceNode = currentNodes.find((node) => node.id === extract.sourceNodeId)
    if (!sourceNode || (sourceNode.type !== 'uploadNode' && sourceNode.type !== 'assetNode') || sourceNode.data.uploadFolded) {
      return
    }
    const currentItems = canvasUploadItems(sourceNode.data)
    if (currentItems.length !== plan.nextItems.length) return
    const currentSet = new Set(currentItems.map((item) => item.path))
    if (plan.nextItems.some((item) => !currentSet.has(item.path))) return
    const unchanged = currentItems.every((item, idx) => item.path === plan.nextItems[idx].path)
    if (unchanged) return

    const nextFirst = plan.nextItems[0]
    const movingPaths = new Set(extract.items.map((item) => item.path))
    const prevSelection = Array.isArray(sourceNode.data.uploadSelection)
      ? (sourceNode.data.uploadSelection as string[]).filter((path) => currentSet.has(path))
      : []
    const selectionBase = prevSelection.some((path) => movingPaths.has(path))
      ? new Set(prevSelection)
      : movingPaths
    const nextSelection = plan.nextItems
      .filter((item) => selectionBase.has(item.path))
      .map((item) => item.path)

    recordEdit()
    setNodes((current) => current.map((node) => (
      node.id === sourceNode.id
        ? {
            ...node,
            selected: true,
            data: {
              ...node.data,
              path: nextFirst.path,
              label: nextFirst.label,
              uploadImages: plan.nextItems,
              uploadSelection: nextSelection.length ? nextSelection : [nextFirst.path],
            },
          }
        : node.selected ? { ...node, selected: false } : node
    )))

    const leadLabel = extract.items[0]?.label ?? nextFirst.label
    announceGalleryReorder(
      extract.items.length > 1
        ? `已将 ${extract.items.length} 项移至第 ${plan.targetPosition} 位`
        : `已将「${leadLabel}」移至第 ${plan.targetPosition} 位`,
    )
  }

  function sizeForExtractedUploadItem(item: CanvasUploadItem) {
    if (canvasFileKind(item.path) !== 'image') return { width: 316, height: 194 }
    const cached = useWorkbench.getState().canvasPreviewCache[item.path]
    const ratio = cached?.width && cached?.height ? cached.width / cached.height : 4 / 3
    return uploadedImagePreviewSize(ratio)
  }

  function commitGalleryExtract(
    extract: { sourceNodeId: string; items: CanvasUploadItem[]; relX: number; relY: number },
    dropClient: XYPosition,
  ) {
    const currentNodes = graphRef.current.nodes
    const sourceNode = currentNodes.find((node) => node.id === extract.sourceNodeId)
    if (sourceNode?.data.kind === 'smart_storyboard') {
      addCanvasFiles(extract.items.map(item => item.path), reactFlow.screenToFlowPosition(dropClient), { center: true })
      return
    }
    if (!sourceNode || (sourceNode.type !== 'uploadNode' && sourceNode.type !== 'assetNode')) return
    const allItems = canvasUploadItems(sourceNode.data)
    if (allItems.length <= 1) return
    const extractPaths = new Set(extract.items.map((item) => item.path))
    const movingItems = extract.items.filter((item) => allItems.some((candidate) => candidate.path === item.path))
    if (!movingItems.length) return
    const remaining = allItems.filter((item) => !extractPaths.has(item.path))
    const pointerFlow = reactFlow.screenToFlowPosition(dropClient)
    const firstSize = sizeForExtractedUploadItem(movingItems[0])
    let cursorX = Math.round(pointerFlow.x - firstSize.width * extract.relX)
    const baseY = Math.round(pointerFlow.y - firstSize.height * extract.relY)
    const createdNodes: Node[] = movingItems.map((item, idx) => {
      const size = idx === 0 ? firstSize : sizeForExtractedUploadItem(item)
      const position = { x: cursorX, y: baseY }
      cursorX += size.width + 24
      return {
        id: crypto.randomUUID(),
        type: 'uploadNode',
        position,
        selected: true,
        data: { path: item.path, label: item.label },
      }
    })
    recordEdit()
    if (remaining.length === 0) {
      setNodes((current) => [
        ...current.filter((node) => node.id !== sourceNode.id).map((node) => (node.selected ? { ...node, selected: false } : node)),
        ...createdNodes,
      ])
      setEdges((current) => current.filter((edge) => edge.source !== sourceNode.id && edge.target !== sourceNode.id))
    } else {
      const nextFirst = remaining[0]
      const prevSelection = Array.isArray(sourceNode.data.uploadSelection) ? (sourceNode.data.uploadSelection as string[]) : []
      const nextSelection = prevSelection.filter((path) => remaining.some((item) => item.path === path))
      const becameSingle = remaining.length === 1
      const patchData: Partial<UploadNodeData> = {
        path: nextFirst.path,
        label: nextFirst.label,
        uploadImages: becameSingle ? undefined : remaining,
        uploadSelection: becameSingle ? undefined : (nextSelection.length ? nextSelection : [nextFirst.path]),
        uploadFolded: becameSingle ? false : Boolean(sourceNode.data.uploadFolded),
        ...(becameSingle ? { cardSized: undefined } : {}),
      }
      const nextPorts = canvasPorts({ type: sourceNode.type, data: { ...sourceNode.data, ...patchData } })
      setNodes((current) => [
        ...current.map((node) => {
          if (node.id !== sourceNode.id) return node.selected ? { ...node, selected: false } : node
          return {
            ...node,
            selected: false,
            ...(becameSingle ? { width: undefined, height: undefined, style: undefined } : {}),
            data: { ...node.data, ...patchData },
          }
        }),
        ...createdNodes,
      ])
      setEdges((current) => pruneUploadEdges(current, sourceNode.id, nextPorts))
    }
    const allImages = movingItems.every((item) => canvasFileKind(item.path) === 'image')
    pushToast({
      title: `已移出 ${movingItems.length} ${allImages ? '张图片' : '项素材'}`,
      body: '可按 Ctrl+Z 撤销移出',
      tone: 'success',
    })
  }

  function hoverContextImage(event: PointerEvent<HTMLDivElement>) {
    window.clearTimeout(contextHoverTimer.current)
    if (!(event.target instanceof HTMLImageElement) || event.buttons !== 0) return
    const target = event.target
    const path = target.dataset.originalImage
    if (!path || canvasFileKind(path) !== 'image') return
    if (!canDisplayCanvasOriginal(useWorkbench.getState().canvasPreviewCache[path])) return
    // Warm the native copy command without changing the bitmap being painted.
    contextHoverTimer.current = window.setTimeout(() => {
      if (!target.isConnected || target.dataset.originalImage !== path || !target.matches(':hover')) return
      void loadContextOriginal(path).catch(() => {})
    }, 120)
  }

  function restoreContextImage() {
    contextMenuTarget.current = null
    const previous = contextSwap.current
    contextSwap.current = null
    if (previous?.image.isConnected && previous.image.dataset.originalImage === previous.path &&
      previous.image.src === previous.original) {
      previous.image.src = previous.src
    }
  }

  function applyOriginalImage(target: HTMLImageElement, path: string, url: string) {
    if (!target.isConnected || target.dataset.originalImage !== path) return
    if (contextSwap.current?.image !== target) contextSwap.current = { image: target, src: target.src, path, original: url }
    if (target.src !== url) target.src = url
  }

  function prepareContextImage(target: EventTarget | null) {
    if (contextMenuTarget.current !== target) restoreContextImage()
    if (!(target instanceof HTMLImageElement)) return
    const path = target.dataset.originalImage
    if (!path || canvasFileKind(path) !== 'image') return
    contextMenuTarget.current = target
    const original = cachedContextOriginal(path)
    if (original) applyOriginalImage(target, path, original)
    else void loadContextOriginal(path).then(url => {
      if (contextMenuTarget.current === target) applyOriginalImage(target, path, url)
    }).catch(() => {})
  }

  function startCanvasPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.target instanceof Element && event.target.closest('.xm-codex-panel')) return
    if (!event.isPrimary) return
    window.clearTimeout(contextHoverTimer.current)
    if (event.button !== 2) restoreContextImage()
    setNearbyImageOutput(null)
    // Right-button press precedes the native contextmenu event; start loading
    // the original before WebView2 snapshots the image for menu commands.
    if (event.button === 2) prepareContextImage(event.target)
    if (imageSelection && event.target instanceof Element && event.target.closest('.canvas-image-pick-candidate')) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    suppressCopyContextMenu.current = false
    suppressAltClick.current = false
    startEraser(event)
    if (event.defaultPrevented || !(event.target instanceof Element)) return
    const leftButton = event.button === 0
    const rightButton = event.button === 2
    if (!event.altKey && ((rightButton && controls.rightPan) || (leftButton && controls.spacePan && spaceHeld.current))
      && event.target.closest('.react-flow__renderer') && !isTextInput(event.target)) {
      panGesture.current = { x: event.clientX, y: event.clientY, origin: reactFlow.getViewport(), moved: false }
      event.preventDefault()
      event.stopPropagation()
      if (leftButton) event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    if (!leftButton && !(rightButton && event.altKey)) return
    const start = { x: event.clientX, y: event.clientY }
    const asset = event.target.closest<HTMLElement>('[data-canvas-image], [data-library-image]')
    const imagePath = asset?.dataset.canvasImage || asset?.dataset.libraryImage
    if (showFavorites && imagePath && !event.altKey && !event.ctrlKey && !event.shiftKey) {
      const source = asset?.dataset.canvasImage ? 'canvas' : 'library'
      const capturesPointer = source === 'library' || Boolean(asset?.closest('.nodrag'))
      const previewUrl = source === 'library'
        ? (asset?.dataset.libraryPreview || asset?.querySelector('img')?.getAttribute('src') || undefined)
        : (useWorkbench.getState().canvasPreviewCache[imagePath]?.url ?? useWorkbench.getState().imageCache[imagePath])
      const label = source === 'library'
        ? (asset?.dataset.libraryName || fileName(imagePath))
        : fileName(imagePath)
      const hitNodeId = source === 'canvas' ? asset?.closest<HTMLElement>('.react-flow__node')?.dataset.id : undefined
      const hitNode = hitNodeId ? graphRef.current.nodes.find((node) => node.id === hitNodeId) : undefined
      const originPos = hitNode && !hitNode.parentId && !capturesPointer
        ? { x: hitNode.position.x, y: hitNode.position.y }
        : undefined
      imageDrag.current = {
        assetId: asset?.dataset.libraryId,
        start,
        path: imagePath,
        label,
        previewUrl,
        source,
        sourceNodeId: hitNodeId,
        originPos,
        active: false,
        capturesPointer,
        dropRect: null,
        panelRect: null,
        flowRect: null,
        overLibrary: false,
        overFlow: false,
      }
      if (source === 'canvas' && leftButton) {
        const payload = resolveGalleryTilePayload(event.target, event.clientX, event.clientY)
        if (payload) {
          galleryExtractDrag.current = {
            sourceNodeId: payload.sourceNode.id,
            items: payload.items,
            hitPath: payload.hitPath,
            pointerId: event.pointerId,
            start,
            lastClient: start,
            relX: payload.relX,
            relY: payload.relY,
            sourceRect: payload.sourceRect,
            gridElement: payload.gridElement,
            layout: payload.layout,
            canReorder: payload.canReorder,
            active: false,
            outsideSource: false,
            reorderPlan: null,
            tileElements: payload.tileElements,
            autoScrollRaf: null,
            lastScrollTime: 0,
          }
        }
      }
      return
    }
    if (leftButton && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const payload = resolveGalleryTilePayload(event.target, event.clientX, event.clientY)
      if (payload) {
        galleryExtractDrag.current = {
          sourceNodeId: payload.sourceNode.id,
          items: payload.items,
          hitPath: payload.hitPath,
          pointerId: event.pointerId,
          start,
          lastClient: start,
          relX: payload.relX,
          relY: payload.relY,
          sourceRect: payload.sourceRect,
          gridElement: payload.gridElement,
          layout: payload.layout,
          canReorder: payload.canReorder,
          active: false,
          outsideSource: false,
          reorderPlan: null,
          tileElements: payload.tileElements,
          autoScrollRaf: null,
          lastScrollTime: 0,
        }
        return
      }
    }
    const onCanvasBlank = event.target.classList.contains('react-flow__pane')
      || event.target.classList.contains('react-flow__selectionpane')
      || event.target.classList.contains('react-flow__renderer')
    if (leftButton && onCanvasBlank && (controls.box || event.shiftKey || (controls.ctrlBox && (event.ctrlKey || event.metaKey)))) {
      boxSelection.current = { start, subtract: controls.box && (event.ctrlKey || event.metaKey), replace: !event.shiftKey && !(controls.box && (event.ctrlKey || event.metaKey)) }
    } else if (event.altKey && canStartAltDrag(event.target)) {
      const id = event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id
      if (!id) return
      const currentGraph = graphRef.current
      const hitNode = currentGraph.nodes.find((node) => node.id === id)
      const hitTile = event.target.closest<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]')
      const hitTilePath = hitTile?.dataset.uploadTilePath
      const picked = selectedCanvasGraph(currentGraph.nodes, currentGraph.edges)
      const selectedTopCount = currentGraph.nodes.filter((node) => node.selected && !node.parentId).length
      const galleryItems = hitNode && (hitNode.type === 'uploadNode' || hitNode.type === 'assetNode') && !hitNode.data.uploadFolded
        ? canvasUploadItems(hitNode.data)
        : []
      if (hitNode && hitTile && hitTilePath && galleryItems.length > 1 && selectedTopCount <= 1) {
        const itemByPath = new Map(galleryItems.map((item) => [item.path, item]))
        const currentSelection = Array.isArray(hitNode.data.uploadSelection)
          ? (hitNode.data.uploadSelection as string[]).filter((path) => itemByPath.has(path))
          : []
        const extractPaths = currentSelection.includes(hitTilePath) ? currentSelection : [hitTilePath]
        const extractItems = extractPaths.flatMap((path) => {
          const item = itemByPath.get(path)
          return item ? [item] : []
        })
        if (!extractItems.length) return
        const tileRect = hitTile.getBoundingClientRect()
        const relX = tileRect.width > 0 ? Math.min(1, Math.max(0, (event.clientX - tileRect.left) / tileRect.width)) : 0.5
        const relY = tileRect.height > 0 ? Math.min(1, Math.max(0, (event.clientY - tileRect.top) / tileRect.height)) : 0.5
        const pointerFlow = reactFlow.screenToFlowPosition(start)
        // 将鼠标按中的那张子图对齐指针相对位置，若多选了多张则按顺序横向排开
        const orderedItems = extractItems.length > 1
          ? [itemByPath.get(hitTilePath)!, ...extractItems.filter((item) => item.path !== hitTilePath)]
          : extractItems
        const firstSize = sizeForExtractedUploadItem(orderedItems[0])
        let cursorX = Math.round(pointerFlow.x - firstSize.width * relX)
        const baseY = Math.round(pointerFlow.y - firstSize.height * relY)
        const extractedNodes: Node[] = orderedItems.map((item, idx) => {
          const size = idx === 0 ? firstSize : sizeForExtractedUploadItem(item)
          const position = { x: cursorX, y: baseY }
          cursorX += size.width + 24
          return {
            id: `extract-${idx}-${crypto.randomUUID()}`,
            type: 'uploadNode',
            position,
            data: { path: item.path, label: item.label },
          }
        })
        altDrag.current = { nodes: extractedNodes, start, includeInputs: false }
        suppressCopyContextMenu.current = rightButton
      } else {
        const selectedIds = new Set(picked.nodes.map((node) => node.id))
        const ids = selectedIds.has(id) ? selectedIds : canvasSelectionIds(currentGraph.nodes, [id])
        // 翻页和替换后的当前图片由绘画卡片维护，不能直接取任务的第一张结果。
        const hitResult = event.target.closest<HTMLElement>('[data-paint-result]')
        const getPaintResult = (node: Node) => {
          const frame = node.id === id && hitResult ? hitResult : event.currentTarget.querySelector<HTMLElement>(
            `.react-flow__node[data-id="${CSS.escape(node.id)}"] .paint-result-frame[data-paint-result]`,
          )
          // 折叠分组中的子节点没有挂载图片框。
          const path = frame?.dataset.paintResult ?? (node.parentId ? imagePathsByNodeRef.current.get(node.id)?.[0] : undefined)
          if (!path) return
          if (!frame || node.parentId) return { path }
          // 仅取图片区域，排除翻页栏，并让宫格裁片从鼠标按下的位置开始移动。
          const { left, top } = frame.getBoundingClientRect()
          const position = reactFlow.screenToFlowPosition({ x: left, y: top }, { snapToGrid: false })
          return { path, position, width: frame.offsetWidth, height: frame.offsetHeight }
        }
        const cleanNodes = prepareAltDragNodes(currentGraph.nodes, ids, rightButton ? getPaintResult : undefined)
        if (!cleanNodes.length) return
        altDrag.current = { nodes: cleanNodes, start, includeInputs: leftButton }
        suppressCopyContextMenu.current = rightButton
      }
    } else {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 忽略部分环境中 pointer capture 不可用的情况
    }
    event.currentTarget.focus({ preventScroll: true })
    setPicker(null)
  }

  function toggleImageSelection(target: Element) {
    const id = target.closest<HTMLElement>('.canvas-image-pick-candidate')?.dataset.id
    const node = id && imageSelection ? nodes.find(item => item.id === id) : undefined
    if (!node || !imageSelection) return false
    const paths = selectableCanvasPaths(node, imagePathsByNode, imageSelection.media)
    const hit = target.closest<HTMLElement>('[data-canvas-image], [data-canvas-media]')
    const hitPath = hit?.dataset.canvasImage ?? hit?.dataset.canvasMedia
    const path = hitPath && paths.includes(hitPath) ? hitPath : paths[0]
    if (!path) return false
    setImageSelection(current => {
      if (!current) return current
      if (current.paths.includes(path)) return { ...current, paths: current.paths.filter(item => item !== path) }
      if (current.limit === 1) return { ...current, paths: [path] }
      if (current.paths.length >= current.limit) return current
      return { ...current, paths: [...current.paths, path] }
    })
    return true
  }

  async function selectReferenceFiles() {
    if (!imageSelection || selectingLocalFiles) return
    const selection = imageSelection
    setSelectingLocalFiles(true)
    try {
      const paths = selection.media === 'image'
        ? await api.pickImageFiles(selection.limit > 1) : await api.pickCanvasFiles(selection.limit > 1)
      const current = imageSelectionRef.current
      if (!current || current.apply !== selection.apply || !paths.length) return
      const invalid = paths.find(path => !acceptsReferenceFile(path, selection.media))
      if (invalid) throw new Error(`当前选择不支持 ${fileName(invalid)}`)
      const next = selection.media === 'media' ? [...new Set([...current.paths, ...paths])] : paths
      if (next.length > selection.limit) {
        pushToast({ title: `最多选择 ${selection.limit} ${selection.media === 'image' ? '张图片' : '个文件'}`,
          body: '请减少选择数量后重试', tone: 'error' })
      } else {
        selection.apply(next)
        setImageSelection(undefined)
      }
    } catch (error) {
      if (imageSelectionRef.current?.apply === selection.apply) {
        pushToast({ title: selection.media === 'image' ? '无法选择本地图片' : '无法选择参考素材', body: String(error), tone: 'error' })
      }
    } finally {
      setSelectingLocalFiles(false)
    }
  }

  function setNearbyImageOutput(port: HTMLElement | null) {
    if (nearbyImageOutput.current === port) return
    nearbyImageOutput.current?.removeAttribute('data-nearby')
    port?.setAttribute('data-nearby', '')
    nearbyImageOutput.current = port
  }

  function updateNearbyImageOutput(event: PointerEvent<HTMLDivElement>) {
    const stage = event.currentTarget
    if (event.buttons || event.pointerType === 'touch' || imageSelection || stage.hasAttribute('data-connecting') ||
      !(event.target instanceof Element) || !event.target.classList.contains('react-flow__pane')) {
      setNearbyImageOutput(null)
      return
    }

    const point = { x: event.clientX, y: event.clientY }
    const flowPoint = reactFlow.screenToFlowPosition(point, { snapToGrid: false })
    const candidates = reactFlow.getIntersectingNodes({
      x: flowPoint.x - IMAGE_OUTPUT_HOVER_REACH,
      y: flowPoint.y - IMAGE_OUTPUT_HOVER_HALF_HEIGHT,
      width: IMAGE_OUTPUT_HOVER_REACH,
      height: IMAGE_OUTPUT_HOVER_HALF_HEIGHT * 2,
    })
    const zoom = reactFlow.getZoom()
    let nearest: HTMLElement | null = null
    let nearestDistance = Infinity
    for (const node of candidates) {
      if (node.hidden) continue
      const port = stage.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"] .canvas-image-output`)
      if (!port) continue
      const rect = port.getBoundingClientRect()
      const x = point.x - (rect.left + rect.width / 2)
      const y = point.y - (rect.top + rect.height / 2)
      if (x < 0 || x > IMAGE_OUTPUT_HOVER_REACH * zoom || Math.abs(y) > IMAGE_OUTPUT_HOVER_HALF_HEIGHT * zoom) continue
      const distance = Math.hypot(x, y)
      if (distance < nearestDistance) {
        nearest = port
        nearestDistance = distance
      }
    }
    setNearbyImageOutput(nearest)
  }

  function moveCanvasPointer(event: PointerEvent<HTMLDivElement>) {
    const pan = panGesture.current
    if (pan) {
      if (!event.buttons) { panGesture.current = null; return }
      const dx = event.clientX - pan.x
      const dy = event.clientY - pan.y
      if (!pan.moved && Math.hypot(dx, dy) < 5) return
      if (!pan.moved) event.currentTarget.setPointerCapture(event.pointerId)
      pan.moved = true
      suppressCopyContextMenu.current = true
      void reactFlow.setViewport({ ...pan.origin, x: pan.origin.x + dx, y: pan.origin.y + dy })
      return
    }
    if (!event.isPrimary) return
    updateNearbyImageOutput(event)
    if (event.target instanceof Element && event.target.closest('.react-flow')) {
      lastCanvasPointer.current = { x: event.clientX, y: event.clientY }
    }
    const image = imageDrag.current
    if (image && (image.active || Math.hypot(event.clientX - image.start.x, event.clientY - image.start.y) >= 5)) {
      if (event.buttons === 0 && image.active) {
        finishCanvasPointer(event)
        return
      }
      const newlyActivated = !image.active
      if (newlyActivated) {
        if (image.capturesPointer) {
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch {
            // 忽略部分环境中 pointer capture 不可用的情况
          }
        }
        if (image.source === 'library') suppressAltClick.current = true
        image.active = true
        image.dropRect = favoritesRef.current?.querySelector('.canvas-assets-drop')?.getBoundingClientRect() ?? null
        image.panelRect = favoritesRef.current?.getBoundingClientRect() ?? null
        image.flowRect = stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect() ?? null
      }
      const inRect = (rect: DOMRect | null) => Boolean(
        rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
      )
      const overPanel = inRect(image.panelRect) || inRect(image.dropRect)
      const overLibrary = image.source === 'canvas' && overPanel
      const overFlow = image.source === 'library' && inRect(image.flowRect) && !overPanel
      const category = image.assetId && overPanel
        ? document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-collection-scope]:not([data-collection-scope="all"])')
        : null
      const dropScope = category?.dataset.collectionScope
      const stateChanged = newlyActivated || image.overLibrary !== overLibrary || image.overFlow !== overFlow || image.dropScope !== dropScope
      image.dropScope = dropScope
      const prevOverLibrary = image.overLibrary
      if (image.overLibrary !== overLibrary) {
        image.overLibrary = overLibrary
        setDragOverLibrary(overLibrary)
      }
      image.overFlow = overFlow
      const extractInFav = galleryExtractDrag.current
      if (extractInFav && extractInFav.pointerId === event.pointerId) {
        if (overLibrary) {
          if (extractInFav.active) {
            extractInFav.active = false
            extractInFav.outsideSource = false
            extractInFav.reorderPlan = null
            stopGalleryAutoScroll()
            clearGalleryDropMarker()
            setGalleryDragGhost(null)
          }
        } else {
          const activatingExtract = !extractInFav.active
          if (activatingExtract) {
            extractInFav.active = true
            suppressAltClick.current = true
            for (const el of extractInFav.tileElements) el.classList.add('is-extracting')
          }
          if (activatingExtract || prevOverLibrary) setLibraryDragGhost(null)
          updateGalleryDragFeedback(extractInFav, event.clientX, event.clientY, activatingExtract || prevOverLibrary)
          return
        }
      }
      const showGhost = image.source === 'library' || overLibrary
      const ghostX = Math.min(event.clientX + 14, Math.max(12, window.innerWidth - 220))
      const ghostY = Math.min(event.clientY + 14, Math.max(12, window.innerHeight - 68))
      if (stateChanged) {
        if (showGhost) {
          setLibraryDragGhost({
            source: image.source,
            previewUrl: image.previewUrl,
            label: image.label,
            dropScope,
            dropLabel: category?.querySelector('.canvas-favorites-cat-label')?.textContent ?? undefined,
            ready: image.source === 'library' ? overFlow || !!dropScope : overLibrary,
            x: ghostX,
            y: ghostY,
          })
        } else {
          setLibraryDragGhost(null)
        }
      }
      if (dragPreviewRef.current && showGhost) {
        dragPreviewRef.current.style.transform = `translate3d(${ghostX}px, ${ghostY}px, 0)`
      }
      return
    }
    const extract = galleryExtractDrag.current
    if (extract) {
      if (extract.pointerId !== event.pointerId) return
      if (event.buttons === 0) {
        finishCanvasPointer(event)
        return
      }
      const dist = Math.hypot(event.clientX - extract.start.x, event.clientY - extract.start.y)
      if (!extract.active && dist >= 6) {
        extract.active = true
        suppressAltClick.current = true
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // 忽略部分环境中 pointer capture 不可用的情况
        }
        for (const el of extract.tileElements) el.classList.add('is-extracting')
        updateGalleryDragFeedback(extract, event.clientX, event.clientY, true)
      } else if (extract.active) {
        updateGalleryDragFeedback(extract, event.clientX, event.clientY, false)
      }
      return
    }
    traceEraser(event.clientX, event.clientY)
    const selection = boxSelection.current
    if (selection) {
      const bounds = event.currentTarget.getBoundingClientRect()
      setSelectionBox({
        x: Math.min(selection.start.x, event.clientX) - bounds.left,
        y: Math.min(selection.start.y, event.clientY) - bounds.top,
        width: Math.abs(event.clientX - selection.start.x),
        height: Math.abs(event.clientY - selection.start.y),
      })
    }
    const copy = altDrag.current
    if (!copy) return
    if (event.buttons === 0) {
      finishCanvasPointer(event)
      return
    }
    const dx = event.clientX - copy.start.x
    const dy = event.clientY - copy.start.y
    const currentZoom = reactFlow.getZoom()
    const offset = (position: XYPosition) => ({ x: position.x + dx / currentZoom, y: position.y + dy / currentZoom })
    const origins = copy.copyOrigins
    if (origins) {
      setNodes((current) => current.map((node) => {
        const origin = origins.get(node.id)
        return origin ? { ...node, position: offset(origin) } : node
      }))
    } else if (Math.hypot(dx, dy) >= 4) {
      const ids = new Map(copy.nodes.map((node) => [node.id, crypto.randomUUID()]))
      const copyOrigins = new Map<string, XYPosition>()
      const copies = copy.nodes.map((node) => {
        const id = ids.get(node.id)!
        const copiedParentId = node.parentId ? ids.get(node.parentId) : undefined
        if (!copiedParentId) copyOrigins.set(id, node.position)
        const bound = bindCanvasCopy(node, id, canvas.id)
        return {
          ...bound,
          parentId: copiedParentId,
          extent: copiedParentId ? node.extent : undefined,
          position: copiedParentId ? node.position : offset(node.position),
          selected: !copiedParentId,
          dragging: false,
          data: { ...bound.data, running: false },
        }
      })
      copy.copyOrigins = copyOrigins
      suppressAltClick.current = true
      setAltDraggedIds(new Set(ids.values()))
      recordEdit()
      setNodes((current) => [
        ...current.map((node) => ({ ...node, selected: false })),
        ...copies,
      ])
      setEdges((current) => {
        const deselected = current.map((edge) => ({ ...edge, selected: false }))
        if (!copy.includeInputs) return deselected
        const inputs = current.filter((edge) => ids.has(edge.target)).map((edge) => ({
          ...edge, id: crypto.randomUUID(), source: ids.get(edge.source) ?? edge.source,
          target: ids.get(edge.target)!, selected: false,
        }))
        return [...deselected, ...inputs]
      })
    }
  }

  function finishCanvasPointer(event: PointerEvent<HTMLDivElement>) {
    if (panGesture.current) { panGesture.current = null; return }
    if (!event.isPrimary) return
    const image = imageDrag.current
    const extract = galleryExtractDrag.current
    if (image?.active) {
      if (image.source === 'canvas') {
        const inRect = (rect: DOMRect | null) => Boolean(
          rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
        )
        const hitElement = document.elementFromPoint(event.clientX, event.clientY)
        const insideLibrary = inRect(image.dropRect) || inRect(image.panelRect) || Boolean(hitElement?.closest('.canvas-favorites'))
        if (insideLibrary) {
          void favoritesActions.current?.saveImages([image.path], hitElement)
          if (image.sourceNodeId && image.originPos) {
            const restoreId = image.sourceNodeId
            const restorePos = image.originPos
            const restore = () => {
              setNodes((current) => current.map((node) => (node.id === restoreId ? { ...node, position: restorePos, dragging: false } : node)))
            }
            restore()
            window.requestAnimationFrame(restore)
          }
        } else if (extract && extract.pointerId === event.pointerId && extract.active) {
          const containerRect = extract.gridElement?.isConnected ? extract.gridElement.getBoundingClientRect() : extract.sourceRect
          const outside = isPointerOutsideGallery(event.clientX, event.clientY, containerRect, extract.canReorder ? undefined : 0)
          const flowRect = image.flowRect ?? stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect() ?? null
          const inFlow = Boolean(
            flowRect && event.clientX >= flowRect.left && event.clientX <= flowRect.right && event.clientY >= flowRect.top && event.clientY <= flowRect.bottom,
          )
          if (outside && inFlow) {
            commitGalleryExtract(extract, { x: event.clientX, y: event.clientY })
          } else if (!outside && extract.canReorder) {
            const finalPlan = evaluateGalleryReorder(extract, event.clientX, event.clientY) ?? extract.reorderPlan
            if (finalPlan) commitGalleryReorder(extract, finalPlan)
          }
        }
      } else if (image.source === 'library') {
        const inRect = (rect: DOMRect | null) => Boolean(
          rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
        )
        const hit = document.elementFromPoint(event.clientX, event.clientY)
        const scope = hit?.closest<HTMLElement>('[data-collection-scope]')?.dataset.collectionScope
        const overPanel = inRect(image.panelRect) || Boolean(hit?.closest('.canvas-favorites'))
        const inFlow = inRect(image.flowRect) || Boolean(hit?.closest('.react-flow'))
        if (image.assetId && scope && scope !== 'all') {
          void favoritesActions.current?.moveImage(image.assetId, scope)
        } else if (inFlow && !overPanel) {
          insertAsset(image.path, { x: event.clientX, y: event.clientY })
        }
      }
    } else if (extract?.active && extract.pointerId === event.pointerId) {
      const containerRect = extract.gridElement?.isConnected ? extract.gridElement.getBoundingClientRect() : extract.sourceRect
      const outside = isPointerOutsideGallery(event.clientX, event.clientY, containerRect, extract.canReorder ? undefined : 0)
      const flowRect = stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect() ?? null
      const inFlow = Boolean(
        flowRect && event.clientX >= flowRect.left && event.clientX <= flowRect.right && event.clientY >= flowRect.top && event.clientY <= flowRect.bottom,
      )
      if (outside && inFlow) {
        commitGalleryExtract(extract, { x: event.clientX, y: event.clientY })
      } else if (!outside && extract.canReorder) {
        const finalPlan = evaluateGalleryReorder(extract, event.clientX, event.clientY) ?? extract.reorderPlan
        if (finalPlan) commitGalleryReorder(extract, finalPlan)
      }
    }
    stopEraser(event)
    const selection = boxSelection.current
    if (selection?.replace) setEdges(current => current.map(edge => edge.selected ? { ...edge, selected: false } : edge))
    if (selection && Math.hypot(event.clientX - selection.start.x, event.clientY - selection.start.y) >= 4) {
      const left = Math.min(selection.start.x, event.clientX)
      const right = Math.max(selection.start.x, event.clientX)
      const top = Math.min(selection.start.y, event.clientY)
      const bottom = Math.max(selection.start.y, event.clientY)
      const selectedIds = new Set(Array.from(event.currentTarget.querySelectorAll<HTMLElement>('.react-flow__node'))
        .filter((element) => {
          const rect = element.getBoundingClientRect()
          return rect.right > left && rect.left < right && rect.bottom > top && rect.top < bottom
        }).map((element) => element.dataset.id))
      setNodes((current) => current.map((node) => selectedIds.has(node.id)
        ? { ...node, selected: !selection.subtract } : selection.replace && node.selected ? { ...node, selected: false } : node))
    } else if (selection?.replace) {
      setNodes(current => current.map(node => node.selected ? { ...node, selected: false } : node))
    }
    cancelCanvasPointer()
    if (suppressAltClick.current) {
      window.setTimeout(() => {
        suppressAltClick.current = false
      }, 0)
    }
  }

  function cancelCanvasPointer() {
    panGesture.current = null
    boxSelection.current = null
    altDrag.current = null
    setAltDraggedIds(null)
    if (galleryExtractDrag.current) {
      const { pointerId, tileElements } = galleryExtractDrag.current
      stopGalleryAutoScroll()
      clearGalleryDropMarker()
      if (stageRef.current?.hasPointerCapture?.(pointerId)) {
        try {
          stageRef.current.releasePointerCapture(pointerId)
        } catch {
          // 忽略已释放的指针捕获
        }
      }
      for (const el of tileElements) el.classList.remove('is-extracting')
      galleryExtractDrag.current = null
    }
    setGalleryDragGhost(null)
    eraser.current = null
    imageDrag.current = null
    setLibraryDragGhost(null)
    setDragOverLibrary(false)
    setSelectionBox(null)
    setEraserTrail(null)
  }

  function stopEraser(event: PointerEvent<HTMLDivElement>) {
    if (!eraser.current) return
    traceEraser(event.clientX, event.clientY)
    const { ids } = eraser.current
    eraser.current = null
    setEraserTrail(null)
    if (ids.size === 0) return
    recordEdit()
    setEdges((current) => current.filter((edge) => !ids.has(edge.id)))
  }

  function copySelectedNodes(event?: globalThis.ClipboardEvent, notifyWhenEmpty = false) {
    if (event) {
      const target = event.target instanceof HTMLElement ? event.target : document.activeElement
      if (isTextInput(target) || window.getSelection()?.toString()) return false
    }
    const picked = selectedCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
    if (!picked.nodes.length) {
      if (notifyWhenEmpty) pushToast({ title: '请先选中要复制的节点', body: '', tone: 'success' })
      return false
    }
    const encoded = serializeCanvasCopy(picked.nodes, picked.edges)
    lastCopiedCanvasGraph = encoded
    preferInternalGraphPaste = true
    if (event) {
      event.preventDefault()
      event.clipboardData?.setData(GRAPH_CLIPBOARD_TYPE, encoded)
    }
    pushToast({ title: `已复制 ${picked.nodes.length} 个节点`, body: '可按 Ctrl+V 粘贴到画布', tone: 'success' })
    return true
  }

  function pasteImageFiles(images: File[]) {
    if (!images.length) return
    const stage = stageRef.current
    if (!stage) return
    const bounds = stage.getBoundingClientRect()
    const currentNodes = graphRef.current.nodes
    const selectedList = currentNodes.filter((node) => node.selected)
    const selected = selectedList.length === 1 ? selectedList[0] : undefined
    const upload = selected?.type === 'uploadNode' && !selected.data.importedMedia
      && !(selected.data.retouchTask && !selected.data.path)
      && !(selected.data.cloneBatch && (selected.data.cloneBatch as CloneRun).finishedAt === undefined)
      && (!selected.data.path || canvasFileKind(String(selected.data.path)) === 'image') ? selected : undefined
    const center = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
    const galleryPosition = reactFlow.screenToFlowPosition(center)
    const position = upload ? canvasNodePosition(upload, currentNodes)
      : reactFlow.screenToFlowPosition({ x: center.x - 130, y: center.y - 100 })
    void Promise.allSettled(images.map(async (file) => {
      if (file.size > 50 * 1024 * 1024) throw new Error('图片超过 50 MB')
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('无法读取剪贴板图片'))
        reader.readAsDataURL(file)
      })
      return api.saveCanvasClipboardImage(data)
    })).then((results) => {
      if (!stage.isConnected) return
      const saved = results.flatMap((result, index) => result.status === 'fulfilled'
        ? [{ path: result.value, label: images[index].name || fileName(result.value) }] : [])
      const owner = graphRef.current.nodes.find(node => node.id === upload?.id)
      const replaceId = owner && (!owner.data.path || canvasFileKind(String(owner.data.path)) === 'image') ? owner.id : undefined
      const centerGroup = !replaceId && saved.length > 1
      if (saved.length) {
        addCanvasFiles(saved.map(asset => asset.path), centerGroup ? galleryPosition : position, {
          replaceId, labels: saved.map(asset => asset.label), groupUploads: true, center: centerGroup,
        })
        pushToast({ title: `已粘贴 ${saved.length} 张剪贴板图片`, body: '', tone: 'success' })
      }
      const failure = results.find((result) => result.status === 'rejected')
      if (failure) pushToast({ title: '无法粘贴图片', body: String(failure.reason), tone: 'error' })
    })
  }

  function pasteGraphPayload(encodedGraph: string) {
    try {
      const parsed = readCanvasGraph(encodedGraph)
      insertWorkflow(parsed, true)
      pushToast({ title: `已粘贴 ${parsed.nodes.length} 个节点`, body: '', tone: 'success' })
      return true
    } catch (error) {
      pushToast({ title: '无法粘贴节点', body: String(error), tone: 'error' })
      return false
    }
  }

  function handleWindowPaste(event: globalThis.ClipboardEvent) {
    if (returning || document.querySelector('dialog[open]')) return
    const target = event.target instanceof HTMLElement ? event.target : document.activeElement
    if (isTextInput(target)) return
    const encodedGraph = event.clipboardData?.getData(GRAPH_CLIPBOARD_TYPE)
    const images = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
    if (images.length) {
      event.preventDefault()
      pasteImageFiles(images)
      return
    }
    // 画布内最近一次复制始终优先；系统剪贴板里的旧节点快照可能来自更早的复制。
    if (preferInternalGraphPaste && lastCopiedCanvasGraph) {
      event.preventDefault()
      pasteGraphPayload(lastCopiedCanvasGraph)
      return
    }
    if (encodedGraph) {
      event.preventDefault()
      pasteGraphPayload(encodedGraph)
      return
    }
    const plainText = event.clipboardData?.getData('text/plain')?.trim()
    if (!plainText && lastCopiedCanvasGraph) {
      event.preventDefault()
      pasteGraphPayload(lastCopiedCanvasGraph)
    }
  }

  async function pasteFromShortcutTrigger() {
    if (navigator.clipboard && 'read' in navigator.clipboard) {
      try {
        const items = await navigator.clipboard.read()
        const files: File[] = []
        for (const item of items) {
          const imageType = item.types.find((type) => type.startsWith('image/'))
          if (imageType) {
            const blob = await item.getType(imageType)
            const ext = imageType.split('/')[1] || 'png'
            files.push(new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imageType }))
          }
        }
        if (files.length) {
          pasteImageFiles(files)
          return
        }
      } catch {
        // 浏览器或 WebView 无读取系统剪贴板权限时自动回退到画布内复制的节点
      }
    }
    if (lastCopiedCanvasGraph) {
      pasteGraphPayload(lastCopiedCanvasGraph)
      return
    }
    pushToast({ title: '剪贴板暂无可粘贴的节点或图片', body: '请先复制画布节点或截图后再粘贴', tone: 'success' })
  }

  function triggerShortcutAction(shortcut: CanvasShortcutId) {
    switch (shortcut) {
      case 'refresh':
        refreshCanvasView()
        break
      case 'run':
        runSelectedNode(true)
        break
      case 'shift_box':
        pushToast({ title: 'Shift 框选加选', body: '按住 Shift 键，在画布空白处按住左键拖拽框选即可加选节点', tone: 'success' })
        break
      case 'ctrl_box':
        pushToast({ title: 'Ctrl 框选减选', body: '按住 Ctrl 键，在画布空白处按住左键拖拽框选即可减选节点', tone: 'success' })
        break
      case 'erase_edge':
        pushToast({ title: 'Ctrl + 鼠标右键擦除连线', body: '按住 Ctrl 与鼠标右键滑过任意连线，松手即可断开', tone: 'success' })
        break
      case 'group':
        groupImages(false, true)
        break
      case 'ungroup':
        ungroupImages(true)
        break
      case 'undo':
        triggerUndo(true)
        break
      case 'redo':
        triggerRedo(true)
        break
      case 'copy':
        copySelectedNodes(undefined, true)
        break
      case 'paste':
        void pasteFromShortcutTrigger()
        break
      case 'alt_drag':
        pushToast({ title: 'Alt 拖动复制节点', body: '左键拖动保留输入连线，右键拖动不带连线，绘画结果会复制为上传节点。', tone: 'success' })
        break
      case 'library':
        toggleFavorites()
        return
      case 'zoom_out':
        void reactFlow.zoomOut({ duration: 180 })
        break
      case 'picker':
        setShowShortcuts(false)
        showNodePicker()
        return
      case 'pan':
        pushToast({ title: '拖动画布', body: '在画布空白处按住鼠标左键拖动即可平移视野', tone: 'success' })
        break
      case 'wheel':
        pushToast({ title: '滚轮缩放', body: '滚动鼠标滚轮可缩放画布视野或调整图片预览比例', tone: 'success' })
        break
      case 'delete':
        deleteSelectedElements(true)
        break
    }
    stageRef.current?.focus({ preventScroll: true })
  }

  const globalShortcutHandlersRef = useRef({
    onKeyDown: handleWindowKeyDown,
    onCopy: (event: globalThis.ClipboardEvent) => { copySelectedNodes(event, false) },
    onPaste: handleWindowPaste,
  })
  globalShortcutHandlersRef.current = {
    onKeyDown: handleWindowKeyDown,
    onCopy: (event: globalThis.ClipboardEvent) => { copySelectedNodes(event, false) },
    onPaste: handleWindowPaste,
  }

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (canvasAcceptsGlobalInput(stageRef.current)) globalShortcutHandlersRef.current.onKeyDown(event)
    }
    const onCopy = (event: globalThis.ClipboardEvent) => {
      if (canvasAcceptsGlobalInput(stageRef.current)) globalShortcutHandlersRef.current.onCopy(event)
    }
    const onPaste = (event: globalThis.ClipboardEvent) => {
      if (canvasAcceptsGlobalInput(stageRef.current)) globalShortcutHandlersRef.current.onPaste(event)
    }
    const onBlur = () => { preferInternalGraphPaste = false }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('copy', onCopy)
    window.addEventListener('paste', onPaste)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('copy', onCopy)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('blur', onBlur)
    }
  }, [])

  const runCodexWorkflow:RunWorkflow = async (batch,signal,report) => {
    if (activeCodexRun.current) throw Error('已有工作流正在运行')
    const done = new Set<string>()
    activeCodexRun.current = {done,targets:new Set(batch.map(n=>n.id)),signal}
    setMountWorkflow(true)
    const pending = new Set<string>()
    const cancel = () => {
      for (const id of pending) void api.cancelTask(id).catch(()=>undefined)
    }
    signal.addEventListener('abort',cancel,{once:true})
    try {
      await executeWorkflow(batch,signal,report,async approved=>{
        const id = approved.id
        const tracked:Task[]=[]
        const job:WorkflowJob = {
          startedAt: Date.now(),
          signal,
          track(task) {
            tracked.push(task)
            if (task.status==='queued' || task.status==='running') {
              pending.add(task.id)
              if (signal.aborted) void api.cancelTask(task.id).catch(()=>undefined)
            }
          },
          read(key=id) {
            const n = graphRef.current.nodes.find(item=>item.id===key)
            if (!n) throw Error('工作流节点已删除')
            return n
          },
          wait:(probe,timeout)=>waitForWorkflow(signal,probe,timeout),
        }
        const node = job.read()
        if (node.type!==approved.type || node.data.kind!==approved.data.kind) throw Error('节点类型已改变，请重新确认')
        if (runningNodes.current.has(id) || node.data.running || runningNodePromises.current.has(id)) throw Error('节点正在运行')
        const kind = node.data.kind
        const loopSource = graphRef.current.edges.find(e=>e.target===id && e.sourceHandle==='image' &&
          graphRef.current.nodes.find(n=>n.id===e.source)?.data.kind === 'batch_loop')
        if (node.type==='paintNode' || node.type==='generatorNode') {
          if (loopSource) await triggerCanvasBatchLoop(loopSource.source,undefined,job)
          else await runPaintNode(id,job)
          if (!tracked.length) throw Error('未提交新任务，请检查节点状态')
        } else {
          const fresh = await ensureUpstreamExecuted(id)
          signal.throwIfAborted()
          if (node.type==='chatNode' || node.type==='promptNode' || kind==='reverse_prompt') {
            const execute = node.type==='chatNode' ? executeChatNodeOnly : node.type==='promptNode' ? executePromptLlmOnly
              : executeReversePromptOnly
            if (!await execute(id,fresh)) throw Error(useWorkbench.getState().bannerError || '分析未完成')
          } else {
            // React Flow commits updated inputs and registers the node's latest action in layout effects.
            await new Promise(resolve=>setTimeout(resolve,60))
            await job.wait(()=>workflowRunners.has(id),10000)
            await workflowRunners.get(id)!(job)
            if (!tracked.length && ['batch_gen','batch_loop','product_retouch','one_click_clone','ai_render'].includes(String(kind)))
              throw Error('未提交新任务，请核对节点输入')
          }
        }
        if (tracked.length) {
          const deadline = Date.now()+30*60*1000
          for (let task of tracked) {
            while (task.status==='queued' || task.status==='running') {
              signal.throwIfAborted()
              if (Date.now()>deadline) throw Error('等待生成超时，请在历史记录中核对，未自动重试')
              await new Promise(resolve=>setTimeout(resolve,650))
              task=await api.getTask(task.id)
            }
            pending.delete(task.id)
            if (task.status!=='succeeded' || !task.resultPaths.length) throw Error(task.error || '任务取消或未返回结果')
            taskByIdRef.current.set(task.id,task)
          }
          await refreshTasks()
          if (graphRef.current.edges.some(e=>e.source===id && batch.some(n=>n.id===e.target)) && kind !== 'batch_loop') {
            const outputs = tracked.flatMap(t=>taskByIdRef.current.get(t.id)?.resultPaths ?? [])
            await job.wait(()=>outputs.some(p=>imagePathsByNodeRef.current.get(id)?.includes(p)),15000)
          }
        }
        await new Promise(resolve=>setTimeout(resolve,60))
        done.add(id)
      })
    } finally {
      signal.removeEventListener('abort',cancel)
      activeCodexRun.current = null
      setMountWorkflow(false)
    }
  }

  function codexImages(node: Node) {
    const videos = selectableCanvasPaths(node,imagePathsByNode,'video')
    if (videos.length) {
      const paths = [...canvasUploadImages(node.data).map(item=>item.path),...videos]
      const picked = (node.data.uploadSelection as string[] | undefined)?.filter(p=>paths.includes(p))
      return {paths,picked}
    }
    if (node.type === 'group') {
      const paths = decoratedSpecsById.get(node.id)?.data.groupImages as string[] | undefined
      return { paths: (paths ?? []).filter(path => canvasFileKind(path) === 'image') }
    }
    if (node.type === 'uploadNode' || node.type === 'assetNode') {
      const data = node.data as UploadNodeData
      const batch = data.cloneBatch?.finishedAt === undefined && cloneRuns.batches.get(node.id)
      const paths = batch
        ? batch.rows.flatMap(row => row.paths).filter(path => canvasFileKind(path) === 'image')
        : canvasUploadImages(node.data).map(item => item.path)
      if (paths.length > 1) {
        const picked = (data.uploadSelection ?? paths.slice(0, 1)).filter(path => paths.includes(path))
        return { paths, picked }
      }
    }
    return { paths: (imagePathsByNode.get(node.id) ?? []).filter(path => canvasFileKind(path) === 'image') }
  }

  return (
    <div className="canvas-fullscreen" ref={stageRef} inert={returning} tabIndex={0} aria-label="画布编辑器"
      data-erasing={eraserTrail ? 'true' : undefined}
      data-alt-dragging={altDraggedIds ? 'true' : undefined}
      data-gallery-extracting={galleryDragGhost ? 'true' : undefined}
      onPointerDownCapture={startCanvasPointer}
      onPointerOverCapture={hoverContextImage}
      onMouseDownCapture={event => {
        if (altDrag.current || (event.altKey && (event.button === 0 || event.button === 2)
          && event.target instanceof Element && canStartAltDrag(event.target))) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onClickCapture={event => {
        if (suppressAltClick.current) {
          suppressAltClick.current = false
          event.preventDefault()
          event.stopPropagation()
          return
        }
        if (imageSelection && event.target instanceof Element && toggleImageSelection(event.target)) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onPointerMove={moveCanvasPointer}
      onPointerLeave={() => {
        window.clearTimeout(contextHoverTimer.current)
        setNearbyImageOutput(null)
      }}
      onPointerUp={finishCanvasPointer} onPointerCancel={cancelCanvasPointer}
      onLostPointerCapture={(event) => {
        if (event.target === event.currentTarget) {
          altDrag.current = null
          setAltDraggedIds(null)
          if (galleryExtractDrag.current) {
            stopGalleryAutoScroll()
            clearGalleryDropMarker()
            for (const el of galleryExtractDrag.current.tileElements) el.classList.remove('is-extracting')
            galleryExtractDrag.current = null
          }
          setGalleryDragGhost(null)
          imageDrag.current = null
          setLibraryDragGhost(null)
          setDragOverLibrary(false)
          if (eraser.current) {
            eraser.current = null
            setEraserTrail(null)
          }
        }
      }}
      onContextMenuCapture={(event) => {
        if (suppressCopyContextMenu.current || eraser.current) {
          suppressCopyContextMenu.current = false
          event.preventDefault()
          event.stopPropagation()
        } else if (event.ctrlKey || event.metaKey) {
          event.preventDefault()
          event.stopPropagation()
        } else if (event.target instanceof HTMLImageElement) {
          prepareContextImage(event.target)
        }
      }}>
      {imageSelection && <div className="canvas-image-pick-toolbar">
        <span role="status">已选 {imageSelection.paths.length} {imageSelection.media === 'image' ? '张' : '项'}</span>
        <small>点击{imageSelection.media === 'image' ? '图片' : '素材'}添加 · 再次点击取消</small>
        <button type="button" className="btn small" disabled={selectingLocalFiles} onClick={() => void selectReferenceFiles()}>
          {imageSelection.media === 'image' ? '从本机选图' : imageSelection.media === 'video' ? '从本机选视频' : '从本机选素材'}
        </button>
        <button type="button" className="btn small primary" onClick={() => {
          imageSelection.apply(imageSelection.paths)
          setImageSelection(undefined)
        }}>完成选择</button>
        <button type="button" className="canvas-image-pick-close" aria-label={imageSelection.media === 'image' ? '取消选择图片' : '取消选择素材'}
          title={imageSelection.media === 'image' ? '取消选择图片' : '取消选择素材'}
          onClick={() => setImageSelection(undefined)}>×</button>
      </div>}
      {groupCutout?.single ? <CanvasSingleCutoutStatus startedAt={groupCutout.startedAt} preparing={groupCutout.processed === undefined} /> : groupCutout && <div className="canvas-group-cutout-status" role="status">
        <div>
          <strong>{groupCutout.processed === undefined ? '准备本地抠图模型' : '正在批量去背景'}</strong>
          <small>共 {groupCutout.total} 张图片 · 保留原图</small>
        </div>
        <progress aria-label="去背景处理进度" max={groupCutout.total} value={groupCutout.processed} />
      </div>}
      <div className="canvas-floating-top" ref={topToolbar}>
        <div className="row">
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => void returnToWorkspace()}
          >
            ← 返回画布列表
          </button>
        </div>

        <div className="canvas-top-right-stack">
          <div className="row canvas-toolbar-actions" role="group" aria-label="画布工具">
            {visible && !returning && <CanvasCodex runWorkflow={runCodexWorkflow} id={canvas.id} title={canvas.title}
              selectedImages={directlySelected.map(node => ({ nodeId: node.id, ...codexImages(node) }))}
              handle={(request, confirm) => {
                const stage = stageRef.current
                if (!stage || stage.closest('[hidden]') || useWorkbench.getState().tab !== 'canvas') throw Error('画布已切换')
                return handleCanvasRequest(request, {
                  id: canvas.id, title: canvas.title, providers, graph: graphRef.current, confirm,
                  catalog: NODE_CATALOG,
                  images: node => codexImages(node).paths.filter(p=>canvasFileKind(p)==='image'),
                  referenceCount: node => paintReferenceImages(node.data as PaintNodeData,
                    decoratedSpecsById.get(node.id)?.data.linkedImagePaths as string[] | undefined).length,
                  status: id => useWorkbench.getState().tasksById[id]?.status,
                  place: () => {
                    const rect = stage.getBoundingClientRect()
                    const center = reactFlow.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
                    return resolveAutoAvoid({ x: center.x - 160, y: center.y - 130 }, { width: 320, height: 260 }, graphRef.current.nodes)
                  },
                  commit: graph => {
                    recordEdit()
                    graphRef.current = graph
                    setNodes(graph.nodes)
                    setEdges(graph.edges)
                  },
                })
              }}
              run={node => {
                if (node.type === 'chatNode') void runChatNode(node.id)
                else void runPaintNode(node.id)
              }} />}
            <button
              type="button"
              className={`top-pill-btn ${showPromptQuick ? 'primary-tint' : ''}`}
              aria-expanded={showPromptQuick}
              onClick={() => {
                setPicker(null)
                setShowWorkflows(false)
                setShowShortcuts(false)
                closeFavorites()
                setShowPromptQuick((open) => !open)
              }}
            >
              <IconDoc size={15} /> 提示词
            </button>
            <button
              type="button"
              className={`top-pill-btn ${showWorkflows ? 'primary-tint' : ''}`}
              aria-expanded={showWorkflows}
              onClick={() => {
                setShowPromptQuick(false)
                setShowShortcuts(false)
                closeFavorites()
                setShowWorkflows((open) => !open)
              }}
            >
              <IconCube size={16} /> 工作流
            </button>
            <button
              type="button"
              ref={shortcutTrigger}
              className={`top-pill-btn ${showShortcuts ? 'primary-tint' : ''}`}
              aria-expanded={showShortcuts}
              aria-controls={showShortcuts ? shortcutId : undefined}
              onClick={() => {
                setPicker(null)
                setShowPromptQuick(false)
                setShowWorkflows(false)
                closeFavorites()
                setShowShortcuts((open) => !open)
              }}
            >
              <IconKeyboard /> 快捷键
            </button>
            <button
              type="button"
              className="top-pill-btn"
              aria-haspopup="dialog"
              onClick={() => {
                setShowPromptQuick(false)
                openCanvasDialog(logDialog.current)
              }}
            >
              <IconLog /> 日志
            </button>
            <button
              type="button"
              ref={favoritesTrigger}
              className={`top-pill-btn ${showFavorites ? 'canvas-library-active' : ''}`}
              aria-expanded={showFavorites}
              aria-controls={showFavorites ? favoritesId : undefined}
              onClick={() => {
                setShowPromptQuick(false)
                toggleFavorites()
              }}
            >
              <IconLibrary /> 收藏库
            </button>
          </div>
        </div>
        {showPromptQuick && (
          <CanvasPromptQuickPanel
            onClose={() => setShowPromptQuick(false)}
            onInsertPromptNode={(title, body) => {
              const center = reactFlow.screenToFlowPosition({
                x: window.innerWidth * 0.5,
                y: window.innerHeight * 0.45,
              })
              recordEdit()
              const id = `prompt-${Date.now()}`
              setNodes((curr) => [
                ...curr.map((n) => (n.selected ? { ...n, selected: false } : n)),
                {
                  id,
                  type: 'promptNode',
                  position: center,
                  selected: true,
                  data: { text: body, title },
                },
              ])
            }}
          />
        )}
        {showShortcuts && (
          <CanvasShortcuts
            panelRef={shortcutRef}
            id={shortcutId}
            onClose={closeShortcuts}
            onTrigger={triggerShortcutAction}
          />
        )}
        {showFavorites && <CanvasAssetLibrary panelRef={favoritesRef} actionsRef={favoritesActions} id={favoritesId}
          onClose={closeFavorites} onInsert={insertAsset} dragOver={dragOverLibrary} dropScope={libraryDragGhost?.dropScope} />}
      </div>
      {saveError && <div className="canvas-save-error workspace-error" role="alert">
        画布保存失败。{saveError}
        <button type="button" className="btn small"
          onClick={() => {
            const json = serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
            void saveGraph(json).then(() => setSaveError(''), (err) => setSaveError(String(err)))
          }}>
          重试保存
        </button>
      </div>}
      {showWorkflows && workflowSelection && <CanvasWorkflowPanel
        selectedGraph={workflowSelection.graphJson}
        selectedCount={workflowSelection.count}
        onInsert={insertWorkflow}
        onClose={() => setShowWorkflows(false)}
      />}

      {/* 主画布舞台（双击空白处直接弹出图1 的 20 种节点选择器） */}
      <div
        className="canvas-stage-full"
        onPointerDownCapture={() => { connectionDragged.current = false }}
        onPointerMoveCapture={event => {
          if (!dragPort.current) return
          const match = findCardConnection(dragPort.current, event.clientX, event.clientY)
          setMultiConnectTargetId(match?.id ?? null)
        }}
        onClickCapture={event => {
          if (event.detail !== 0 && connectionDragged.current) event.stopPropagation()
        }}
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement
          if (target.classList.contains('react-flow__pane') || target.classList.contains('react-flow__renderer')) {
            showNodePicker({ x: e.clientX, y: e.clientY })
          }
        }}
      >
        <CardTargetContext value={multiConnectTargetId !== null}>
        <CanvasInitialViewportContext value={initialViewportHint}>
        <WorkflowRunners value={workflowRunners}>
        <ReactFlow
          onlyRenderVisibleElements={!mountWorkflow && shouldCullCanvasNodes(nodes.length)}
          nodes={decoratedNodes}
          edges={decoratedEdges}
          onNodesChange={measureNewNodes}
          onEdgesChange={onEdgesChange}
          onEdgeClick={(event, edge) => {
            if (event.button === 0 && !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey) {
              removeEdgeById(edge.id)
            }
          }}
          onConnect={onConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          connectionLineComponent={CanvasConnectionLine}
          connectionRadius={0}
          isValidConnection={isValidCanvasConnection}
          onBeforeDelete={handleBeforeDelete}
          onNodeDragStart={handleNodeDragStart}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          onSelectionDragStart={handleSelectionDragStart}
          onPaneClick={handlePaneClick}
          onPaneContextMenu={handlePaneContextMenu}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          selectionKeyCode={null}
          multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
          deleteKeyCode={null}
          edgesReconnectable={false}
          proOptions={{ hideAttribution: true }}
          minZoom={MIN_CANVAS_ZOOM}
          maxZoom={MAX_CANVAS_ZOOM}
          snapToGrid={snapGrid}
          panActivationKeyCode={null}
          zoomOnScroll={!controls.wheelPan}
          snapGrid={[controls.gap, controls.gap]}
          zoomOnDoubleClick={false}
          defaultViewport={initialViewport}
          fitView={!initialViewport && initialGraph.nodes.length > 0}
          onInit={() => { viewportReadyRef.current = true }}
          onViewportChange={viewport => {
            window.clearTimeout(contextHoverTimer.current)
            if (contextMenuTarget.current) restoreContextImage()
            viewportReadyRef.current = true
            if (visible) pendingViewport.current = viewport
          }}
          onMoveEnd={handleViewportMoveEnd}
          fitViewOptions={{ maxZoom: 1 }}
        >
          <Background
            gap={controls.gap}
            size={controls.dot}
            variant={canvasGridStyle === 'lines' ? BackgroundVariant.Lines : BackgroundVariant.Dots}
            color="var(--canvas-grid-color, #dedede)"
          />
          <CanvasAlignmentGuides lines={alignmentLines} />
          <CanvasNavDock
            dockRef={bottomToolbar}
            prefs={navPrefs}
            minZoom={MIN_CANVAS_ZOOM}
            maxZoom={MAX_CANVAS_ZOOM}
            selectedCount={nodes.filter((n) => n.selected && !n.parentId).length}
            networkOpen={networkOpen}
            networkTone={
              (() => {
                const ready = providers.filter((p) => (p.transport === 'http' && p.hasKey) || p.transport !== 'http')
                if (ready.length === 0) return 'idle'
                const vals = Object.values(networkProbes)
                if (vals.length > 0 && vals.some((v) => v.status === 'warn')) return 'warn'
                return 'ok'
              })()
            }
            networkTitle={
              (() => {
                const ready = providers.filter((p) => (p.transport === 'http' && p.hasKey) || p.transport !== 'http')
                if (ready.length === 0) return '未配置可用服务（点击打开网络监测）'
                const vals = Object.values(networkProbes)
                const warn = vals.some((v) => v.status === 'warn')
                return `${warn ? '部分服务异常' : '服务正常'} · ${ready[0].name}（点击打开网络监测）`
              })()
            }
            onTogglePref={toggleNavPref}
            onFitView={() => void reactFlow.fitView({ padding: 0.14, duration: 260, maxZoom: 1 })}
            onTidySelected={tidyNodes}
            onToggleNetwork={() => {
              setNetworkOpen((v) => {
                const next = !v
                if (next && Object.keys(networkProbes).length === 0) void runNetworkProbe()
                return next
              })
            }}
          />
          {groupMembers.length >= 2 && !selectionBox && (
            <CanvasSelectionOverlay
              nodes={groupMembers}
              imagePaths={selectionImagePaths}
              canFold={groupMembers.every(node => isCanvasImageNode(node, imagePathsByNode))}
              onArrange={tidyNodes}
              onGroup={() => groupImages(false)}
              onFold={() => groupImages(true)}
              onRetouch={addSelectionRetouch}
              onDownload={() => { if (selectionImagePaths.length) void api.saveCanvasFiles(selectionImagePaths) }}
              onResizeStart={() => recordEdit()}
              onResizeSelection={resizeSelectionNodes}
              onResolveMultiConnect={resolveMultiConnectTarget}
              onHoverMultiConnectTarget={setMultiConnectTargetId}
              onCommitMultiConnect={commitMultiConnect}
              onOpenMultiPicker={openMultiSelectionPicker}
            />
          )}
        </ReactFlow>
        </WorkflowRunners>
        </CanvasInitialViewportContext>
        </CardTargetContext>

        {networkOpen && (
          <CanvasNetworkPopover
            aboveMap={showMap}
            probes={networkProbes}
            probing={networkProbing}
            onProbeAll={() => void runNetworkProbe()}
            onClose={() => setNetworkOpen(false)}
          />
        )}

        {/* 右下角：绿色小美精灵悬浮球（打开画布 Agent 助手） */}
        <button
          type="button"
          className="xiaomei-mascot-orb"
          ref={addNodeOrb}
          title="打开画布 Agent 助手（或双击空白处添加节点）"
          aria-label="打开画布 Agent 助手"
          aria-expanded={agentOpen}
          onClick={() => setAgentOpen((open) => !open)}
        >
          <span className="orb-eyes">
            <i />
            <i />
          </span>
        </button>
        {agentOpen && (
          <CanvasAgentDrawer
            canvasTitle={canvas.title}
            selectedContext={{
              texts: nodes
                .filter((n) => n.selected)
                .map((n) => String(n.data.text ?? n.data.outputText ?? n.data.prompt ?? '').trim())
                .filter(Boolean),
              images: nodes
                .filter((n) => n.selected)
                .flatMap((n) => imagePathsByNode.get(n.id) ?? []),
            }}
            onOpenNodePicker={() => showNodePicker()}
            onInsertPromptNode={(title, body) => {
              const center = reactFlow.screenToFlowPosition({
                x: window.innerWidth * 0.45,
                y: window.innerHeight * 0.45,
              })
              const pos = resolveAutoAvoid(center, { width: 320, height: 220 }, graphRef.current.nodes)
              recordEdit()
              setNodes((curr) => [
                ...curr.map((n) => (n.selected ? { ...n, selected: false } : n)),
                {
                  id: `prompt-${Date.now()}`,
                  type: 'promptNode',
                  position: pos,
                  selected: true,
                  data: { text: body, title },
                },
              ])
            }}
            onInsertPaintNode={(prompt) => {
              const center = reactFlow.screenToFlowPosition({
                x: window.innerWidth * 0.48,
                y: window.innerHeight * 0.48,
              })
              const pos = resolveAutoAvoid(center, { width: 360, height: 280 }, graphRef.current.nodes)
              const defaults = newCanvasPaintDefaults(imageProviders[0])
              recordEdit()
              setNodes((curr) => [
                ...curr.map((n) => (n.selected ? { ...n, selected: false } : n)),
                {
                  id: `paint-${Date.now()}`,
                  type: 'paintNode',
                  position: pos,
                  selected: true,
                  data: {
                    prompt,
                    ...defaults,
                    n: 1,
                    refPaths: [],
                  },
                },
              ])
            }}
            onClose={() => setAgentOpen(false)}
          />
        )}
      </div>
      {selectionBox && <div className="canvas-gesture-selection" style={{
        left: selectionBox.x, top: selectionBox.y, width: selectionBox.width, height: selectionBox.height,
      }} />}
      {eraserTrail && eraserTrail.points.length > 0 && (() => {
        const polylinePoints = eraserTrail.points.map((pt) => `${pt.x},${pt.y}`).join(' ')
        const tip = eraserTrail.points[eraserTrail.points.length - 1]
        const hitCount = eraserTrail.hitIds.length
        return (
          <div className="canvas-eraser-layer" aria-hidden="true">
            <svg className="canvas-eraser-svg">
              {eraserTrail.points.length >= 2 && (
                <>
                  <polyline className="canvas-eraser-glow" points={polylinePoints} />
                  <polyline className="canvas-eraser-line" points={polylinePoints} />
                </>
              )}
              <circle className="canvas-eraser-tip" cx={tip.x} cy={tip.y} r={4.5} />
            </svg>
            {hitCount > 0 && (
              <span
                className="canvas-eraser-badge"
                style={{ transform: `translate3d(${tip.x + 14}px, ${tip.y - 12}px, 0)` }}
              >
                断开 {hitCount} 条连线
              </span>
            )}
          </div>
        )
      })()}
      {libraryDragGhost && (
        <div
          ref={dragPreviewRef}
          className={`canvas-gallery-extract-ghost${libraryDragGhost.ready ? ' is-ready' : ''}`}
          style={{ left: 0, top: 0, transform: `translate3d(${libraryDragGhost.x}px, ${libraryDragGhost.y}px, 0)` }}
          aria-live="polite"
        >
          <div className="canvas-gallery-extract-thumb">
            {libraryDragGhost.previewUrl ? <img src={libraryDragGhost.previewUrl} alt="" draggable={false} /> : <IconImage size={20} />}
          </div>
          <span className="canvas-gallery-extract-tip">
            {libraryDragGhost.source === 'library'
              ? (libraryDragGhost.dropLabel ? `松开移到「${libraryDragGhost.dropLabel}」` : libraryDragGhost.ready ? '松开添加到画布' : '拖入画布添加')
              : (libraryDragGhost.ready ? '松开保存到收藏库' : '拖到右侧收藏库保存')}
          </span>
        </div>
      )}
      <div ref={galleryDropMarkerRef} className="canvas-gallery-drop-marker" aria-hidden="true" />
      <p className="canvas-upload-sr-only" role="status" aria-live="polite">{galleryAnnouncement}</p>
      {galleryDragGhost && (() => {
        const preview = useWorkbench.getState().canvasPreviewCache[galleryDragGhost.leadPath]?.url
          ?? useWorkbench.getState().imageCache[galleryDragGhost.leadPath]
        const isActionReady = galleryDragGhost.outsideSource || galleryDragGhost.reorderTarget !== null
        const tipText = galleryDragGhost.outsideSource
          ? (galleryDragGhost.count > 1 ? `松开移出 ${galleryDragGhost.count} 张` : '松开移出为独立节点')
          : galleryDragGhost.reorderTarget !== null
            ? (galleryDragGhost.count > 1
                ? `松开将 ${galleryDragGhost.count} 张移至第 ${galleryDragGhost.reorderTarget} 位`
                : `松开移至第 ${galleryDragGhost.reorderTarget} 位`)
            : galleryDragGhost.canReorder
              ? '拖动排序 · 拖出容器移出'
              : '拖出容器移出'
        return (
          <div
            ref={galleryGhostRef}
            className={`canvas-gallery-extract-ghost${isActionReady ? ' is-ready' : ''}`}
            style={{ left: 0, top: 0, transform: extractGhostPosition(galleryDragGhost.x, galleryDragGhost.y) }}
            aria-live="polite"
          >
            <div className="canvas-gallery-extract-thumb">
              {preview ? <img src={preview} alt="" draggable={false} /> : <IconImage size={20} />}
              {galleryDragGhost.count > 1 && <span className="canvas-gallery-extract-count">{galleryDragGhost.count}</span>}
            </div>
            <span className="canvas-gallery-extract-tip">{tipText}</span>
          </div>
        )
      })()}

      {ocrSource && nodes.some(node => node.id === ocrSource.id && !node.hidden) && <CanvasImageOcr
        key={`${ocrSource.id}:${ocrSource.path}`} id={ocrSource.id} path={ocrSource.path}
        preferred={nodes.find(node => node.id === ocrSource.id)?.data as PaintNodeData | undefined}
        onClose={() => { setOcrSource(current => current === ocrSource ? undefined : current); stageRef.current?.focus({ preventScroll: true }) }}
        onGenerate={input => generateEditedImage(ocrSource, input)} />}
      {smartEditSource && <CanvasSmartEdit key={`${smartEditSource.id}:${smartEditSource.path}`} path={smartEditSource.path}
        preferred={nodes.find(node => node.id === smartEditSource.id)?.data as PaintNodeData | undefined}
        onClose={() => setSmartEditSource(undefined)} onSubmit={input => generateEditedImage(smartEditSource, input)} />}
      {layerDialog && (
        <CanvasImageLayers
          key={`${layerDialog.source.sourceNodeId}:${layerDialog.jobId ?? ''}`}
          source={layerDialog.source}
          jobId={layerDialog.jobId}
          nodeId={layerDialog.nodeId}
          onExtractLayerNodes={extractLayerNodes}
          onAccepted={attachLayerOutput}
          onClose={() => setLayerDialog(undefined)}
        />
      )}
      {sliceSource && <CanvasLongSlices path={sliceSource.path} onClose={() => setSliceSource(undefined)}
        onOutput={(paths, grouped) => outputLongSlices(sliceSource.id, paths, grouped)} />}

      {picker && (
        <div className="canvas-picker-layer" onPointerDown={(event) => {
          if (event.target === event.currentTarget) setPicker(null)
        }}>
          <div
            className={`node-picker-panel nowheel${isConnectionPicker ? ' node-picker-panel--connection' : ''}`}
            role="dialog"
            aria-label="添加节点"
            tabIndex={-1}
            style={pickerPlacement}
            ref={(panel) => {
              pickerPanel.current = panel
              if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
            }}
          >
            <div className="node-picker-grid">
              {catalog.map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  className="catalog-card"
                  onClick={(event) => spawnFromCatalog(item, { x: event.clientX, y: event.clientY })}
                >
                  <div
                    className="catalog-icon"
                    style={{ color: item.accent }}
                  >
                    {renderCatalogIcon(item.kind)}
                  </div>
                  <strong>{item.title}</strong>
                  {!isConnectionPicker && <span>{item.subtitle}</span>}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <CanvasLogs dialogRef={logDialog} tasks={canvasTasks} providers={providers} statusLabels={STATUS_LABEL} />
    </div>
  )
}

function readOpenCanvasId(): string | null {
  try {
    return localStorage.getItem(OPEN_CANVAS_KEY)
  } catch {
    return null
  }
}

function rememberOpenCanvas(id: string | null) {
  try {
    if (id) localStorage.setItem(OPEN_CANVAS_KEY, id)
    else localStorage.removeItem(OPEN_CANVAS_KEY)
  } catch {
    // 画布仍可打开和关闭。
  }
}

interface CanvasEditorSession {
  canvas: CanvasProject
  graph: CanvasGraph
  pendingSave?: Promise<void>
}

export function CanvasView() {
  useEffect(() => {
    if (!isTauri()) return
    let closing = false
    const listener = getCurrentWindow().onCloseRequested(async event => {
      if (closing) return event.preventDefault()
      closing = true
      try {
        await flushCanvasEditors()
      } catch (error) {
        event.preventDefault()
        closing = false
        useWorkbench.getState().pushToast({ title: '画布保存失败，已暂停关闭', body: String(error), tone: 'error' })
      }
    })
    return () => { void listener.then(unlisten => unlisten()) }
  }, [])
  const canvasVisible = useWorkbench((state) => state.tab === 'canvas')
  const requestedCanvas = useWorkbench((state) => state.requestedCanvas)
  const requestedComfyWorkflow = useWorkbench((state) => state.requestedComfyWorkflow)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [{ activeId, editors }, setEditors] = useState<{ activeId: string | null; editors: CanvasEditorSession[] }>({
    activeId: null,
    editors: [],
  })
  const [restoreId, setRestoreId] = useState(readOpenCanvasId)
  const backgroundSaves = useRef(new Set<string>())
  const [openError, setOpenError] = useState('')
  const [creatingComfyCanvas, setCreatingComfyCanvas] = useState(false)

  const activate = useCallback((canvas: CanvasProject, graph: CanvasGraph) => {
    backgroundSaves.current.delete(canvas.id)
    setEditors(current => {
      const others = current.editors.filter(editor => editor.canvas.id !== current.activeId && editor.canvas.id !== canvas.id)
      const existing = current.editors.find(editor => editor.canvas.id === canvas.id)
      return { activeId: canvas.id, editors: [...others, { canvas, graph: existing?.graph ?? graph }] }
    })
    setFolderId(canvas.folderId)
    setOpenError('')
  }, [])

  const openCanvas = useCallback((canvas: CanvasProject) => {
    setRestoreId(null)
    try {
      const graph = canvas.graphJson === '{}' ? { nodes: [], edges: [] } : readCanvasGraph(canvas.graphJson)
      activate(canvas, graph)
    } catch {
      setOpenError(`无法读取画布「${canvas.title}」的节点和连线。`)
    }
  }, [activate])

  function openFromWorkspace(canvas: CanvasProject) {
    // The list may have loaded its graph snapshot before a background run finished.
    if (backgroundSaves.current.has(canvas.id)) setRestoreId(canvas.id)
    else openCanvas(canvas)
  }

  useEffect(() => {
    if (activeId) {
      rememberOpenCanvas(activeId)
      recordCanvasUse(activeId)
    }
  }, [activeId])

  function closeEditor(id: string, pendingSave: Promise<void> | undefined) {
    if (readOpenCanvasId() === id) rememberOpenCanvas(null)
    setEditors(current => ({
      activeId: current.activeId === id ? null : current.activeId,
      editors: pendingSave
        ? current.editors.map(editor => editor.canvas.id === id ? { ...editor, pendingSave } : editor)
        : current.editors.filter(editor => editor.canvas.id !== id),
    }))
    if (pendingSave) {
      void pendingSave.then(() => {
        backgroundSaves.current.add(id)
        setEditors(current => ({
          ...current,
          editors: current.editors.filter(editor => editor.canvas.id !== id || editor.pendingSave !== pendingSave),
        }))
      }, error => setOpenError(`无法保存画布运行结果。 ${String(error)}`))
    }
  }

  useEffect(() => {
    if (!canvasVisible || !requestedCanvas) return
    const timer = window.setTimeout(() => {
      if (useWorkbench.getState().requestedCanvas !== requestedCanvas) return
      openCanvas(requestedCanvas)
      useWorkbench.setState({ requestedCanvas: undefined })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [canvasVisible, requestedCanvas, openCanvas])

  useEffect(() => {
    if (!canvasVisible || !restoreId || requestedCanvas || requestedComfyWorkflow || activeId) return
    let cancelled = false
    async function restoreCanvas(id: string) {
      try {
        await pendingCanvasSaves.get(id)
        if (cancelled) return
        const { canvases, folders } = await api.getCanvasWorkspace()
        if (cancelled) return
        const canvas = canvases.find(item => item.id === id && item.deletedAt === null)
        if (canvas && folders.some(folder => folder.id === canvas.folderId && folder.deletedAt === null)) {
          openCanvas(canvas)
        } else {
          rememberOpenCanvas(null)
        }
      } catch (error) {
        if (!cancelled) setOpenError(String(error))
      } finally {
        if (!cancelled) setRestoreId(null)
      }
    }
    void restoreCanvas(restoreId)
    return () => { cancelled = true }
  }, [canvasVisible, restoreId, requestedCanvas, requestedComfyWorkflow, activeId, openCanvas])

  useEffect(() => {
    if (!requestedComfyWorkflow || activeId) return
    const timer = window.setTimeout(() => {
      if (useWorkbench.getState().requestedComfyWorkflow !== requestedComfyWorkflow) return
      useWorkbench.setState({ requestedComfyWorkflow: undefined })
      setRestoreId(null)
      setCreatingComfyCanvas(true)
      const node = comfyCanvasNode(requestedComfyWorkflow, { x: 180, y: 140 })
      const folder = folderId ? { folderId } : {}
      void api.createCanvas({
        title: requestedComfyWorkflow.title, ...folder, graphJson: serializeCanvasGraph([node], []),
      }).then(canvas => {
        activate(canvas, { nodes: [{ ...node, selected: true }], edges: [] })
      }).catch(error => setOpenError(`无法创建 ComfyUI 工作流画布。 ${String(error)}`))
        .finally(() => setCreatingComfyCanvas(false))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [requestedComfyWorkflow, activeId, folderId, activate])

  return <>
    {!activeId && canvasVisible && <>
      {openError && <div className="workspace-error" role="alert">{openError}</div>}
      {creatingComfyCanvas ? <p role="status">正在创建 ComfyUI 工作流画布…</p>
        : restoreId ? <p role="status">正在打开画布…</p>
        : <CanvasWorkspace folderId={folderId} onFolderChange={setFolderId} onOpen={openFromWorkspace} />}
    </>}
    {editors.map(({ canvas, graph }) => (
      <div key={canvas.id} className="canvas-view-host" hidden={activeId !== canvas.id}>
        <ReactFlowProvider>
          <CanvasStageInner canvas={canvas} initialGraph={graph} visible={canvasVisible && activeId === canvas.id}
            onBack={pendingSave => closeEditor(canvas.id, pendingSave)} />
        </ReactFlowProvider>
      </div>
    ))}
  </>
}
