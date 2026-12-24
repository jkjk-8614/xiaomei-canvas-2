import { frameRequirement, happywanFrameWarnings, resolveVideoFrames } from './videoFrameSlots'
import { useWorkflowRunner } from './useWorkflowRunner'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEventHandler,
  type ReactNode,
  type RefObject,
} from 'react'
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react'
import { api, type CanvasVideoInput } from '../api'
import { closeDialogOrPopover } from '../components/dialogLightDismiss'
import {
  IconCheck,
  IconDownload,
  IconExternal,
  IconImageTool,
  IconPlus,
  IconRefresh,
  IconSliders,
  IconTrash,
  IconX,
} from '../components/NavIcons'
import {
  canvasChatOptions,
  canvasVideoProviders,
  isRunwayProvider,
  providerDisplayName,
} from '../providerCapabilities'
import {
  canvasVideoOptions,
  formatVideoModelSpec,
  resolveVideoResolution,
  VIDEO_MODES,
  type VideoModeKey,
} from './canvasVideoOptions'
import { videoStorageStatus } from './videoStorage'
import { useWorkbench } from '../store'
import { ArchivedConnectionPorts } from './CanvasImportedMedia'
import { CanvasNodeResize, type CanvasNodeResizeData } from './CanvasNodeResize'
import { CanvasMagneticAddButton } from './CanvasMagneticAddButton'
import {
  NodeError,
  NodeImage,
  NodeMedia,
  NodePorts,
  type ConnectedInputs,
  type ModelConfig,
  type NodePatch,
  type PickCanvasImages,
} from './CanvasNodeTools'
import { CanvasModelChoices, PaintPopover } from './CanvasPaintControls'
import { CanvasPromptActions } from './CanvasPromptActions'
import { CanvasPromptEditor } from './CanvasPromptEditor'
import { canvasNodeMinimumSize } from './canvasGraph'
import {
  DEFAULT_COMPOSER_INSETS,
  optimizeCanvasPrompt,
  useFloatingNodeMetrics,
  useNodeAction,
} from './canvasNodeData'
import { canvasFileKind, canvasPorts, fileName } from './canvasNodePorts'

const VIDEO_RESOLUTION_SIZES: Record<string, readonly [string, string]> = {
  '360P': ['640:360', '360:640'],
  '480P': ['854:480', '480:854'],
  '672P': ['1194:672', '672:1194'],
  '720P': ['1280:720', '720:1280'],
  '768P': ['1280:768', '768:1280'],
  '1080P': ['1920:1080', '1080:1920'],
  '2K': ['2560:1440', '1440:2560'],
  '4K': ['3840:2160', '2160:3840'],
}

const TERMINAL_STATES = ['SUCCEEDED', 'FAILED', 'CANCELED']
const VIDEO_PROVIDER_REQUIRED = '请先在 API 设置中添加视频生成平台'
const REFERENCE_BADGES = { image: '图', video: '视频', audio: '音频' } as const
const currentTimestamp = () => Date.now()

type VideoRun = { startedAt: number; model: string; providerId?: string; finishedAt?: number }
type StorageChoice = 'auto' | 'saved' | 'temp6789' | 'publicUrl'

type VideoNodeData = Record<string, unknown> & CanvasNodeResizeData & {
  title: string
  connected: ConnectedInputs
  upstreamText?: string
  request?: string
  resultPath?: string
  imageModel?: ModelConfig
  textModel?: ModelConfig
  videoMode?: VideoModeKey | 'reference'
  videoRatio?: string
  videoAspect?: string
  videoResolution?: string
  videoEnhancePrompt?: boolean
  videoLockCamera?: boolean
  videoWatermark?: boolean
  videoTrustedAssets?: boolean
  videoReferenceSource?: CanvasVideoInput['referenceSource']
  videoUploadToMediaStorage?: boolean
  videoDuration?: number
  flowCount?: number
  flowVideos?: string[]
  videoReference?: string | null
  videoReferences?: string[]
  videoKeyframes?: string[]
  onPrepareVideoFrames?: (id: string, both: boolean, patch: Record<string, unknown>) => void
  videoFramesReversed?: boolean
  videoTask?: { providerId: string; id: string; queued?: boolean; workbench?: boolean } | null
  videoRun?: VideoRun
  videoStatus?: string
  videoError?: string | null
  upstreamWaitingLabel?: string
  pendingUpstreamNames?: string[]
  onEnsureUpstream?: () => Promise<{ upstreamText: string; imagePaths: string[]; connected: ConnectedInputs } | null>
  composerInsets?: typeof DEFAULT_COMPOSER_INSETS
  onChange?: (id: string, patch: Record<string, unknown>, undoable?: boolean) => void
  onDelete?: (id: string) => void
  onAddFromResult?: (id: string, x: number, y: number, sourceHandle?: string) => void
  pickCanvasImages?: PickCanvasImages
}

function aspectGlyphSize(aspect: string): CSSProperties {
  if (aspect === 'auto') return { width: 16, height: 12 }
  const [w, h] = aspect.split(':').map(Number)
  if (!w || !h) return { width: 16, height: 12 }
  const ratio = w / h
  if (ratio >= 1) return { width: 18, height: Math.max(8, Math.round(18 / ratio)) }
  return { width: Math.max(8, Math.round(16 * ratio)), height: 16 }
}

function aspectGridColumns(count: number): number {
  if (count <= 2) return 2
  if (count === 3 || count === 6) return 3
  if (count === 4 || count >= 7) return 4
  return 5
}

function formatVideoError(raw: string): { summary: string; detail?: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { summary: '视频生成失败，请检查模型和素材后重试' }
  const jsonStart = trimmed.indexOf('{')
  const jsonEnd = trimmed.lastIndexOf('}')
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1)) as {
        error?: { message?: string; code?: string } | string
        message?: string
      }
      const message = typeof parsed.error === 'string'
        ? parsed.error
        : parsed.error?.message || parsed.message || ''
      const lower = message.toLowerCase()
      if (lower.includes('not served by this plugin') || lower.includes('model_not_found') || lower.includes('does not exist')) {
        return {
          summary: '当前 API 平台未提供该视频模型，请切换对应平台或可用模型后重试',
          detail: trimmed,
        }
      }
      if (lower.includes('unauthorized') || lower.includes('invalid_api_key') || lower.includes('authentication')) {
        return {
          summary: 'API 密钥无效或权限不足，请在 API 设置中检查密钥',
          detail: trimmed,
        }
      }
      if (lower.includes('rate limit') || lower.includes('quota') || lower.includes('insufficient')) {
        return {
          summary: '当前平台额度不足或触发频率限制，请稍后重试',
          detail: trimmed,
        }
      }
      if (message) {
        const prefix = trimmed.slice(0, jsonStart).replace(/[:：\s]+$/, '')
        return {
          summary: prefix ? `${prefix}：${message}` : message,
          detail: trimmed,
        }
      }
    } catch {
      // 保留原始文本
    }
  }
  return { summary: trimmed }
}

function VideoReferenceStrip({
  paths,
  linked,
  onInsertMention,
  onRemove,
}: {
  paths: string[]
  linked: string[]
  onInsertMention?: (token: string) => void
  onRemove?: (path: string, button: HTMLButtonElement) => void
}) {
  const counts = { image: 0, video: 0, audio: 0 }
  return (
    <ul className="canvas-video-references nowheel" aria-label="视频参考素材">
      {paths.map((path) => {
        const kind = canvasFileKind(path)
        if (kind === 'file') return null
        const number = ++counts[kind]
        const badge = REFERENCE_BADGES[kind] + number
        const name = fileName(path)
        const isLinked = linked.includes(path)
        return (
          <li key={path} className={`canvas-video-reference${isLinked ? ' is-linked' : ''}`} title={`${badge} · ${name}`}>
            <button
              type="button"
              className="canvas-video-reference-thumb"
              title={onInsertMention ? `点击插入 @${badge} 到提示词（${name}）` : name}
              aria-label={onInsertMention ? `插入 @${badge}（${name}）` : name}
              onClick={() => onInsertMention?.(`@${badge}`)}
            >
              {kind === 'image' ? (
                <NodeImage path={path} label={`视频参考图 ${badge}`} />
              ) : kind === 'video' ? (
                <IconImageTool tool="video" size={18} />
              ) : (
                <span className="canvas-upload-audio-symbol" />
              )}
              <span className="canvas-video-reference-kind">{badge}</span>
            </button>
            <span className="canvas-video-reference-name">{name}</span>
            {onRemove && !isLinked && (
              <button
                type="button"
                className="canvas-video-reference-remove"
                aria-label={`移除 ${name}`}
                title={`移除 ${name}`}
                onClick={(event) => onRemove(path, event.currentTarget)}
              >
                <IconX size={11} />
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

function VideoComposerOverlay({
  id,
  dragging,
  composerRef,
  onBlur,
  children,
}: {
  id: string
  dragging?: boolean
  composerRef: RefObject<HTMLDivElement | null>
  onBlur: FocusEventHandler<HTMLDivElement>
  children: ReactNode
}) {
  const { zoom, measuredWidth, measuredHeight } = useFloatingNodeMetrics(id, dragging)
  const safeZoom = Math.max(0.25, zoom)
  const nodeWidth = measuredWidth ?? 360
  const nodeHeight = measuredHeight ?? 300
  const composerStyle: CSSProperties = {
    left: nodeWidth / 2,
    top: nodeHeight + 18 / safeZoom,
    width: 664,
    transform: `translate(-50%, 0) scale(${1 / safeZoom})`,
    transformOrigin: 'top center',
  }

  return (
    <div
      ref={composerRef}
      onBlur={onBlur}
      className="paint-composer canvas-video-composer nodrag nopan nowheel"
      style={composerStyle}
    >
      {children}
    </div>
  )
}

export function CanvasVideoNode({
  id,
  data,
  selected,
  dragging,
}: {
  id: string
  data: VideoNodeData
  selected: boolean
  dragging?: boolean
}) {
  const configured = useWorkbench((state) => state.providers)
  const mediaStorage = useWorkbench((state) => state.mediaStorage)
  const savedPublicBaseUrl = useWorkbench((state) => state.videoAssetPublicBaseUrl)
  const prompts = useWorkbench((state) => state.prompts)

  const videoEntries = useMemo(() => canvasVideoProviders(configured), [configured])
  const providers = useMemo(() => videoEntries.map((entry) => entry.provider), [videoEntries])
  const modelsByProvider = useMemo(
    () => new Map(videoEntries.map((entry) => [entry.provider.id, entry.models])),
    [videoEntries],
  )
  const action = useNodeAction()
  const files = useNodeAction()
  const updateNodeInternals = useUpdateNodeInternals()
  const onChange = data.onChange
  const patch = useCallback<NodePatch>((change, undoable) => onChange?.(id, change, undoable), [id, onChange])

  // 选中节点时按需拉取图床与偏好配置，确保 HTTPS 直链状态提示实时准确
  const [globalVideoSource, setGlobalVideoSource] = useState<'auto' | 'temp6789' | 'publicUrl'>('auto')
  useEffect(() => {
    if (!selected) return
    let mounted = true
    if (useWorkbench.getState().mediaStorage === undefined) {
      void api.getMediaStorage().then((result) => {
        if (mounted && useWorkbench.getState().mediaStorage === undefined) {
          useWorkbench.setState({ mediaStorage: result })
        }
      }).catch(() => {
        if (mounted && useWorkbench.getState().mediaStorage === undefined) {
          useWorkbench.setState({ mediaStorage: null })
        }
      })
    }
    void api.getAppPreferences().then((prefs) => {
      if (!mounted) return
      if (prefs.videoReferenceSource) setGlobalVideoSource(prefs.videoReferenceSource)
      if (useWorkbench.getState().videoAssetPublicBaseUrl === undefined && prefs.videoAssetPublicBaseUrl) {
        useWorkbench.setState({ videoAssetPublicBaseUrl: prefs.videoAssetPublicBaseUrl })
      }
    }).catch(() => {})
    return () => { mounted = false }
  }, [selected])

  const normalizedSavedMode: VideoModeKey = data.videoMode === 'reference'
    ? 'auto'
    : data.videoMode && Object.hasOwn(VIDEO_MODES, data.videoMode)
      ? data.videoMode
      : 'text'

  const saved = (data.videoReferences ?? (data.videoReference ? [data.videoReference] : []))
    .filter((path) => typeof path === 'string' && canvasFileKind(path) !== 'file')
  const linked = [...(data.connected.image ?? []), ...(data.connected.video ?? []), ...(data.connected.audio ?? [])]
  const references = [...new Set([...linked, ...saved])]
  const savedKeyframes = (data.videoKeyframes ?? []).map((path) =>
    typeof path === 'string' && path && canvasFileKind(path) === 'image' ? path : '',
  )
  const framesFor = (connected: ConnectedInputs) =>
    resolveVideoFrames(
      [connected['frame:first']?.[0] || savedKeyframes[0], connected['frame:last']?.[0] || savedKeyframes[1]],
      (connected.image ?? []).filter((path) => canvasFileKind(path) === 'image'),
      data.videoFramesReversed,
    )
  const frames = framesFor(data.connected)
  const keyframes = frames.paths

  const active = providers.find((provider) => provider.id === data.imageModel?.providerId)
    ?? providers.find((provider) => provider.transport !== 'http' || provider.hasKey)
    ?? providers[0]
  const doubao = active?.transport === 'doubao_cli'
  const flow = active?.transport === 'flow'
  const runway = Boolean(active && isRunwayProvider(active))
  const count = Math.min(4, Math.max(1, Math.round(data.flowCount ?? 1)))
  const providerModels = active ? (modelsByProvider.get(active.id) ?? []) : []
  const savedModel = data.imageModel?.model?.trim()
  const model = active?.id === data.imageModel?.providerId && savedModel && providerModels.includes(savedModel)
    ? savedModel
    : providerModels[0] ?? 'seedance2_5'

  // 先解析基础能力以确定安全模式，再按最终模式解析依赖模式的清晰度限制
  const baseOptions = canvasVideoOptions(active, model, data.videoDuration)
  const selectedMode: VideoModeKey = baseOptions.caps.modes.includes(normalizedSavedMode)
    ? normalizedSavedMode
    : flow
      ? 'auto'
      : (references.length > 0 && baseOptions.caps.modes.includes('auto')
          ? 'auto'
          : references.length > 0 && baseOptions.caps.modes.includes('image')
            ? 'image'
            : baseOptions.caps.modes[0])
  const capabilityMode = selectedMode === 'auto' && !references.length && !data.pendingUpstreamNames?.length
    ? 'text' : selectedMode
  const { caps, yanzu } = canvasVideoOptions(active, model, data.videoDuration, capabilityMode)
  const genericHttp = Boolean(active && active.transport === 'http' && !yanzu && !runway)
  const modeLabel = (key: VideoModeKey) => (flow ? (key === 'keyframes' ? '首尾帧' : '素材参考') : VIDEO_MODES[key][0])

  const keyframeMode = selectedMode === 'keyframes'
  const primary = references[0]
  const multimodal = selectedMode === 'auto'
    && (references.length > 1 || (runway && primary && canvasFileKind(primary) === 'image') || Boolean(primary && canvasFileKind(primary) === 'audio'))
  const mode: CanvasVideoInput['mode'] = keyframeMode
    ? 'image'
    : selectedMode === 'auto'
      ? primary && !multimodal
        ? canvasFileKind(primary) === 'video' ? 'reference' : 'image'
        : 'text'
      : selectedMode
  const referenceKind = mode === 'image' ? 'image' : 'video'
  const reference = keyframeMode
    ? keyframes[0]
    : mode === 'text'
      ? undefined
      : selectedMode === 'image' ? framesForImage(data.connected, references)
        : references.find((path) => canvasFileKind(path) === referenceKind)
  const visibleReferences = keyframeMode
    ? keyframes
    : selectedMode === 'auto'
      ? references
      : reference
        ? [reference]
        : []

  const discreteDurations = caps.durations
  const resolveDuration = (target: number) => discreteDurations
    ? discreteDurations.findLast(s => s <= target) ?? discreteDurations[0]
    : Math.min(caps.maxDuration, Math.max(caps.minDuration, target))
  const duration = yanzu?.duration ?? resolveDuration(data.videoDuration ?? caps.defaultDuration)
  const sliderMin = discreteDurations ? 0 : caps.minDuration
  const sliderMax = discreteDurations ? Math.max(0, discreteDurations.length - 1) : caps.maxDuration
  const durationIndex = discreteDurations ? Math.max(0, discreteDurations.indexOf(duration)) : duration

  const resolution = resolveVideoResolution(caps, data.videoResolution)
  const [savedWidth, savedHeight] = (data.videoRatio ?? '').split(':').map(Number)
  const fallbackAspect = savedHeight > savedWidth ? '9:16' : '16:9'
  const aspect = data.videoAspect && caps.aspects.includes(data.videoAspect)
    ? data.videoAspect
    : caps.aspects.includes(fallbackAspect) ? fallbackAspect : caps.aspects[0]
  const vertical = (() => {
    const [w, h] = aspect.split(':').map(Number)
    return Boolean(w && h && h > w)
  })()
  const ratioForApi = (VIDEO_RESOLUTION_SIZES[resolution] ?? VIDEO_RESOLUTION_SIZES['720P'])[vertical ? 1 : 0]
  const selectionLocked = !keyframeMode && selectedMode !== 'auto' && Boolean(reference && linked.includes(reference))

  function setSeconds(seconds: number) {
    if (!Number.isFinite(seconds)) return
    const next = Math.min(caps.maxDuration, Math.max(caps.minDuration, Math.round(seconds)))
    const nextOptions = canvasVideoOptions(active, model, next, selectedMode)
    const allowed = nextOptions.caps
    const nextMode: VideoModeKey = allowed.modes.includes(selectedMode)
      ? selectedMode
      : allowed.modes.includes('auto') ? 'auto' : allowed.modes[0]
    const finalCaps = canvasVideoOptions(active, model, next, nextMode).caps
    const finalDuration = nextOptions.yanzu?.duration
      ?? (finalCaps.durations ? finalCaps.durations.findLast(s => s <= next) ?? finalCaps.durations[0] : next)
    patch({
      videoDuration: finalDuration,
      ...(nextMode !== selectedMode && { videoMode: nextMode }),
      ...(!finalCaps.aspects.includes(aspect) && { videoAspect: finalCaps.aspects[0] }),
      videoResolution: resolveVideoResolution(finalCaps, resolution),
    })
  }
  const changeDuration = (value: number) => setSeconds(discreteDurations?.[value] ?? value)

  function switchMode(nextMode: VideoModeKey) {
    const nextCaps = canvasVideoOptions(active, model, duration, nextMode).caps
    patch({
      videoMode: nextMode,
      videoResolution: resolveVideoResolution(nextCaps, resolution),
    })
  }

  function framesForImage(inputs: ConnectedInputs, paths: string[]) {
    return inputs['frame:first']?.[0] ?? paths.find(path =>
      canvasFileKind(path) === 'image' && !inputs['frame:last']?.includes(path))
  }

  function prepareFrames(both: boolean) {
    const nextMode = both || flow ? 'keyframes' : 'image'
    if (!active || !caps.modes.includes(nextMode)) return
    const nextCaps = canvasVideoOptions(active, model, duration, nextMode).caps
    const change = {
      videoMode: nextMode, videoResolution: resolveVideoResolution(nextCaps, resolution),
      videoFramesReversed: false,
    }
    if (data.onPrepareVideoFrames) data.onPrepareVideoFrames(id, both, change)
    else patch(change)
  }

  // 检查素材兼容性（媒体类型与数量上限）
  const activeMediaCounts = { image: 0, video: 0, audio: 0 }
  for (const path of visibleReferences) {
    const kind = canvasFileKind(path)
    if (kind !== 'file') activeMediaCounts[kind] += 1
  }

  let mediaIssue = ''
  if (visibleReferences.length > 0) {
    if (caps.maxVideos === 0 && activeMediaCounts.video > 0) {
      mediaIssue = `当前模型「${model}」暂不支持视频参考素材，请移除视频或切换支持多模态的平台`
    } else if (caps.maxAudio === 0 && activeMediaCounts.audio > 0) {
      mediaIssue = `当前模型「${model}」暂不支持音频参考素材，请移除音频或切换支持音频的平台`
    } else if (caps.audioRequiresImage && activeMediaCounts.audio > 0 && activeMediaCounts.image === 0) {
      mediaIssue = `${model} 使用音频参考时需要同时提供至少 1 张参考图`
    } else if (activeMediaCounts.image > caps.maxImages) {
      mediaIssue = `${model} 最多支持 ${caps.maxImages} 张参考图（当前 ${activeMediaCounts.image} 张）`
    } else if (activeMediaCounts.video > caps.maxVideos) {
      mediaIssue = `${model} 最多支持 ${caps.maxVideos} 段参考视频（当前 ${activeMediaCounts.video} 段）`
    } else if (activeMediaCounts.audio > caps.maxAudio) {
      mediaIssue = `${model} 最多支持 ${caps.maxAudio} 段参考音频（当前 ${activeMediaCounts.audio} 段）`
    } else if (visibleReferences.length > caps.maxTotalReferences) {
      mediaIssue = `${model} 参考素材合计最多 ${caps.maxTotalReferences} 项（当前 ${visibleReferences.length} 项）`
    }
  }

  // 计算当前节点的图床/参考图发送方式状态
  const nodeSource = data.videoReferenceSource ?? 'auto'
  // 手动选择「跟随全局图床」会明确保存 false，未选择过的节点默认上传。
  const useSavedStorage = data.videoUploadToMediaStorage ?? (nodeSource === 'auto')
  const storageChoice: StorageChoice = useSavedStorage ? 'saved' : nodeSource
  const uploadToMediaStorage = caps.supportsReferenceStorage && storageChoice === 'saved'
  const effectivePublicPrefix = (savedPublicBaseUrl ?? '').trim()
  const referenceSource = storageChoice === 'auto'
    ? globalVideoSource
    : storageChoice === 'saved'
      ? 'auto'
      : storageChoice
  const baseStorageInfo = videoStorageStatus(mediaStorage, effectivePublicPrefix, globalVideoSource)
  const imageOnlyStorage = referenceSource === 'temp6789' ||
    (mediaStorage?.provider === 'temp6789' && (uploadToMediaStorage ||
      (storageChoice === 'auto' && baseStorageInfo.uploading)))
  const storageWarning = '6789 临时图床仅支持图片。音视频请使用支持对应格式的已存图床或自有 HTTPS 公网地址'
  const needsMediaStorage = Boolean(activeMediaCounts.audio || activeMediaCounts.video)
  if (!mediaIssue && imageOnlyStorage && needsMediaStorage && caps.supportsReferenceStorage) mediaIssue = storageWarning
  const savedProfileReady = Boolean(
    mediaStorage && (
      mediaStorage.provider === 'temp6789' ? mediaStorage.profiles.temp6789
        : mediaStorage.profiles[mediaStorage.provider]?.hasCredentials
    ),
  )
  const storageNeedsAction = Boolean(
    mediaStorage !== undefined
    && (caps.requiresHttpsReference || uploadToMediaStorage)
    && visibleReferences.length > 0
    && storageChoice !== 'temp6789'
    && !(storageChoice === 'saved' && savedProfileReady)
    && !(storageChoice === 'auto' && baseStorageInfo.uploading)
    && !(storageChoice === 'publicUrl' && effectivePublicPrefix.startsWith('https://'))
    && !(storageChoice === 'auto' && effectivePublicPrefix.startsWith('https://')),
  )

  const composerRef = useRef<HTMLDivElement>(null)
  const referencePicker = useRef<HTMLButtonElement>(null)
  const promptInputRef = useRef<HTMLTextAreaElement>(null)

  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findIndex, setFindIndex] = useState(-1)
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null)
  const [copiedError, setCopiedError] = useState(false)
  const promptExpanded = expandedPromptId === id
  const findInputRef = useRef<HTMLInputElement>(null)
  const promptText = data.request ?? ''
  const combinedPromptLength = [data.upstreamText?.trim(), promptText.trim()].filter(Boolean).join('\n').length
  const promptOverLimit = Boolean(caps.promptLimit && combinedPromptLength > caps.promptLimit)

  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLocaleLowerCase()
    if (!q) return []
    const lower = promptText.toLocaleLowerCase()
    const hits: number[] = []
    for (let pos = lower.indexOf(q); pos >= 0; pos = lower.indexOf(q, pos + q.length)) hits.push(pos)
    return hits
  }, [findQuery, promptText])

  function jumpFind(step: number) {
    if (!findMatches.length || !promptInputRef.current) return
    const next = findIndex < 0
      ? (step < 0 ? findMatches.length - 1 : 0)
      : (findIndex + step + findMatches.length) % findMatches.length
    setFindIndex(next)
    promptInputRef.current.focus({ preventScroll: true })
    promptInputRef.current.setSelectionRange(findMatches[next], findMatches[next] + findQuery.trim().length)
  }

  function insertMention(token: string) {
    const current = data.request ?? ''
    const el = promptInputRef.current
    if (el && document.activeElement === el) {
      const start = el.selectionStart ?? current.length
      const end = el.selectionEnd ?? current.length
      const prefix = start > 0 && !/\s$/.test(current.slice(0, start)) ? ' ' : ''
      const next = `${current.slice(0, start)}${prefix}${token} ${current.slice(end)}`
      patch({ request: next })
      const cursor = start + prefix.length + token.length + 1
      window.requestAnimationFrame(() => {
        el.focus()
        el.setSelectionRange(cursor, cursor)
      })
      return
    }
    const sep = current.trim() ? ' ' : ''
    patch({ request: `${current.trimEnd()}${sep}${token} ` })
    setExpandedPromptId(id)
    window.requestAnimationFrame(() => {
      const target = promptInputRef.current
      if (!target) return
      target.focus()
      target.setSelectionRange(target.value.length, target.value.length)
    })
  }

  const remote = data.videoTask
  const polling = Boolean(remote && !TERMINAL_STATES.includes(data.videoStatus ?? ''))
  const [submitting, setSubmitting] = useState<VideoRun>()
  const [queryError, setQueryError] = useState<string>()
  const [refresh, setRefresh] = useState(0)
  const [now, setNow] = useState(Date.now)
  const running = Boolean(submitting || polling)
  const failed = !running && data.videoStatus === 'FAILED'
  const cancelled = !running && data.videoStatus === 'CANCELED'
  const taskCard = running || failed || cancelled
  const placeholder = !taskCard && !data.resultPath
  const pendingInputs = Boolean(data.upstreamWaitingLabel || data.pendingUpstreamNames?.length)
  const missingKey = Boolean(active && active.transport === 'http' && !active.hasKey)
  const inputHint = !active
    ? VIDEO_PROVIDER_REQUIRED
    : missingKey
      ? `请先在 API 设置中为「${providerDisplayName(active)}」配置密钥`
      : pendingInputs
        ? ''
        : (keyframeMode && frameRequirement(frames.frameMode, caps.frameRequirementKind))
          || (selectedMode === 'image' && !reference && '请选择参考图')
          || mediaIssue
          || (promptOverLimit && `提示词超出 ${model} 上限（${combinedPromptLength}/${caps.promptLimit} 字）`)
          || (!promptText.trim() && !data.upstreamText?.trim() && '请输入视频提示词或连接上游文本')
          || ''

  const attempt = submitting ?? data.videoRun
  const elapsed = attempt ? Math.max(0, Math.floor(((attempt.finishedAt ?? now) - attempt.startedAt) / 1000)) : undefined
  const retrying = polling && remote?.workbench && queryError
  const fetchingResult = retrying && /^(成片暂不可用|下载视频失败|下载成片失败|保存成片失败)/.test(retrying)
  const status = submitting
    ? (flow ? 'Flow 视频生成中…' : '正在提交视频…')
    : fetchingResult
      ? '视频已生成，正在重试下载…'
    : retrying
      ? '正在自动重试查询…'
    : queryError && polling
      ? '查询中断'
      : polling
        ? data.videoStatus === 'RUNNING' ? '视频生成中…' : '等待队列处理…'
        : cancelled
          ? '已取消生成'
          : '生成失败'
  const rawFault = failed ? data.videoError || '视频生成失败，请检查模型和素材后重试' : fetchingResult ? undefined : queryError
  const parsedFault = rawFault ? formatVideoError(rawFault) : undefined
  const modelChangedSinceFailure = Boolean(
    (failed || cancelled)
    && attempt
    && (attempt.model !== model || (attempt.providerId && active && attempt.providerId !== active.id)),
  )

  const applyPoll = useEffectEvent((change: Parameters<NodePatch>[0]) => patch(change, false))
  useEffect(() => {
    if (!polling || !remote) return
    let timer: number | undefined
    let activePoll = true
    let lastStatus: string | undefined
    let errors = 0
    async function poll() {
      if (!remote) return
      try {
        const local = remote.queued ? await api.getTask(remote.id) : null
        const job = remote.workbench ? await api.pollVideoWorkbenchJob(remote.id) : null
        const value = local
          ? {
              status: local.status === 'cancelled' ? 'CANCELED' : local.status.toUpperCase(),
              path: local.resultPaths[0],
              error: local.error,
            }
          : job
            ? {
                status: job.status === 'cancelled' ? 'CANCELED' : job.status.toUpperCase(),
                path: job.resultPath,
                error: job.error,
              }
            : await api.canvasVideoStatus(remote.providerId, remote.id)
        if (!activePoll) return
        errors = 0
        setQueryError(job?.status === 'running' ? job.error ?? undefined : undefined)
        const missingOutput = value.status === 'SUCCEEDED' && !value.path
        const nextStatus = missingOutput ? 'FAILED' : value.status
        const finished = TERMINAL_STATES.includes(nextStatus)
        if (nextStatus !== lastStatus) {
          lastStatus = nextStatus
          applyPoll({
            videoStatus: nextStatus,
            videoError: missingOutput ? '视频任务未返回可播放的文件' : value.error,
            ...(finished && data.videoRun && { videoRun: { ...data.videoRun, finishedAt: Date.now() } }),
            ...(value.path && !missingOutput && { resultPath: value.path, flowVideos: local?.resultPaths ?? [] }),
          })
        }
        if (!finished) timer = window.setTimeout(poll, remote.workbench ? 10000 : 5000 + Math.random() * 750)
      } catch (error) {
        if (activePoll) {
          setQueryError(error instanceof Error ? error.message : String(error))
          if (remote.workbench || ++errors <= 3) timer = window.setTimeout(poll, remote.workbench ? 10000 : 5000 * errors)
        }
      }
    }
    void poll()
    return () => { activePoll = false; window.clearTimeout(timer) }
  }, [polling, remote, refresh, data.videoRun])

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  useEffect(() => { updateNodeInternals(id) }, [id, taskCard, data.resultPath, updateNodeInternals])

  function setFrame(index: number, path: string) {
    const next = [savedKeyframes[0] || '', savedKeyframes[1] || '']
    next[data.videoFramesReversed ? 1 - index : index] = path
    patch({ videoKeyframes: next })
  }

  function pickMedia() {
    const multi = selectedMode !== 'image'
    const onlyImages = selectedMode === 'image' || (caps.maxVideos === 0 && caps.maxAudio === 0)
    const kind = onlyImages ? 'image' : 'media'
    const limit = multi ? (onlyImages ? caps.maxImages : caps.maxTotalReferences) : 1
    const current = multi
      ? (kind === 'image' ? saved.filter((path) => canvasFileKind(path) === 'image') : saved)
      : reference && saved.includes(reference) ? [reference] : []
    data.pickCanvasImages?.(current, limit, (paths) => {
      const next = multi
        ? (kind === 'image' ? [...saved.filter((path) => canvasFileKind(path) !== 'image'), ...paths] : paths)
        : [...saved.filter((path) => canvasFileKind(path) !== kind), ...paths]
      const nextMode = selectedMode === 'text' && paths.length > 0
        ? (caps.modes.includes('auto') ? 'auto' : caps.modes.includes('image') ? 'image' : selectedMode)
        : selectedMode
      const nextCaps = canvasVideoOptions(active, model, duration, nextMode).caps
      patch({
        videoMode: nextMode,
        videoResolution: resolveVideoResolution(nextCaps, resolution),
        videoReference: null,
        videoReferences: [...new Set(next)],
      })
    }, kind)
  }

  function removeReference(path: string, button: HTMLButtonElement) {
    const next = button.closest('li')?.nextElementSibling?.querySelector<HTMLButtonElement>('.canvas-video-reference-remove')
    const focus = next ?? referencePicker.current
    focus?.focus({ preventScroll: true })
    patch({ videoReference: null, videoReferences: saved.filter((item) => item !== path) })
  }

  function applyStorageChoice(value: StorageChoice) {
    patch({
      videoUploadToMediaStorage: value === 'saved',
      videoReferenceSource: value === 'temp6789' || value === 'publicUrl' ? value : 'auto',
    })
  }

  async function cancelActiveTask() {
    if (!remote) return
    try {
      if (remote.queued) {
        await api.cancelTask(remote.id)
        resumeQuery()
      } else if (remote.workbench) {
        await api.cancelVideoWorkbenchJob(remote.id)
        patch({
          videoStatus: 'CANCELED',
          videoError: null,
          ...(data.videoRun && { videoRun: { ...data.videoRun, finishedAt: currentTimestamp() } }),
        }, false)
      }
    } catch (error) {
      setQueryError(error instanceof Error ? error.message : String(error))
    }
  }

  function run() {
    if (!running && !action.busy && !inputHint) void action.run(() => submit())
  }

  async function submit(signal?: AbortSignal) {
    if (!active) throw new Error(VIDEO_PROVIDER_REQUIRED)
    if (!flow && !doubao && !yanzu && !runway && !genericHttp) {
      throw new Error(`当前平台「${active.name}」暂不支持在画布直接提交视频生成，请切换其他视频平台。`)
    }
    if (active.transport === 'http' && !active.hasKey) {
      throw new Error(`请先在 API 设置为「${providerDisplayName(active)}」配置密钥`)
    }
    const refreshed = data.onEnsureUpstream ? await data.onEnsureUpstream() : null
    const effectiveConnected = refreshed?.connected ?? data.connected
    const effectiveUpstreamText = refreshed ? refreshed.upstreamText : data.upstreamText
    const effectiveLinked = [
      ...(effectiveConnected.image ?? []),
      ...(effectiveConnected.video ?? []),
      ...(effectiveConnected.audio ?? []),
    ]
    const effectiveReferences = [...new Set([...effectiveLinked, ...saved])]
    const effectiveFrames = framesFor(effectiveConnected)
    const effectiveKeyframes = effectiveFrames.paths
    const effectivePrimary = effectiveReferences[0]
    const effectiveMultimodal = selectedMode === 'auto'
      && (effectiveReferences.length > 1 || (runway && effectivePrimary && canvasFileKind(effectivePrimary) === 'image') || Boolean(effectivePrimary && canvasFileKind(effectivePrimary) === 'audio'))
    const effectiveMode: CanvasVideoInput['mode'] = keyframeMode
      ? 'image'
      : selectedMode === 'auto'
        ? effectivePrimary && !effectiveMultimodal
          ? canvasFileKind(effectivePrimary) === 'video' ? 'reference' : 'image'
          : 'text'
        : selectedMode
    const effectiveReferenceKind = effectiveMode === 'image' ? 'image' : 'video'
    const effectiveReference = keyframeMode
      ? effectiveKeyframes[0]
      : effectiveMode === 'text'
        ? undefined
        : selectedMode === 'image' ? framesForImage(effectiveConnected, effectiveReferences)
          : effectiveReferences.find((path) => canvasFileKind(path) === effectiveReferenceKind)

    const issue = keyframeMode && frameRequirement(effectiveFrames.frameMode, caps.frameRequirementKind)
    if (issue) throw new Error(issue)
    if (effectiveMode !== 'text' && !effectiveReference) throw new Error('请连接或选择参考素材')

    const workbenchPaths = keyframeMode
      ? effectiveKeyframes
      : selectedMode === 'auto'
        ? effectiveReferences
        : effectiveReference
          ? [effectiveReference]
          : []

    const counts = { image: 0, video: 0, audio: 0 }
    for (const path of workbenchPaths) {
      const kind = canvasFileKind(path)
      if (kind !== 'file') counts[kind] += 1
    }
    if (imageOnlyStorage && caps.supportsReferenceStorage && (counts.video || counts.audio)) throw new Error(storageWarning)
    if (caps.maxVideos === 0 && counts.video > 0) {
      throw new Error(`当前模型「${model}」暂不支持视频参考素材，请移除视频参考后重试`)
    }
    if (caps.maxAudio === 0 && counts.audio > 0) {
      throw new Error(`当前模型「${model}」暂不支持音频参考素材，请移除音频参考后重试`)
    }
    if (caps.audioRequiresImage && counts.audio > 0 && counts.image === 0) {
      throw new Error(`${model} 使用音频参考时需要同时提供参考图`)
    }
    if (counts.image > caps.maxImages) {
      throw new Error(`${model} 最多支持 ${caps.maxImages} 张参考图`)
    }
    if (counts.video > caps.maxVideos) {
      throw new Error(`${model} 最多支持 ${caps.maxVideos} 段参考视频`)
    }
    if (counts.audio > caps.maxAudio) {
      throw new Error(`${model} 最多支持 ${caps.maxAudio} 段参考音频`)
    }
    if (workbenchPaths.length > caps.maxTotalReferences) {
      throw new Error(`${model} 参考素材合计最多 ${caps.maxTotalReferences} 项`)
    }

    const baseText = [effectiveUpstreamText?.trim(), data.request?.trim()].filter(Boolean).join('\n')
    if (!baseText) throw new Error('请输入视频提示词')
    if (caps.promptLimit && baseText.length > caps.promptLimit) {
      throw new Error(`${model} 提示词最多支持 ${caps.promptLimit} 个字符`)
    }

    const startedAt = currentTimestamp()
    const videoRun: VideoRun = { model, providerId: active.id, startedAt }
    setNow(startedAt)
    setSubmitting(videoRun)
    setQueryError(undefined)

    try {
      const enhancedPrompt = data.videoEnhancePrompt
        ? await optimizeCanvasPrompt('视频', canvasChatOptions(configured, data.textModel).selection, data.request ?? '', effectiveUpstreamText)
        : baseText
      const finalPrompt = [enhancedPrompt, data.videoLockCamera ? '固定镜头，保持相机位置、焦距和构图。' : '']
        .filter(Boolean)
        .join('\n')

      if (caps.promptLimit && finalPrompt.length > caps.promptLimit) {
        throw new Error(model + ' 最终提示词超出上限，请缩短提示词或关闭提示词增强、固定镜头')
      }
      if (yanzu || genericHttp) {
        const happyFrames = caps.adapterKind === 'api_6789' && caps.frameRequirementKind === 'first_required'
          && (keyframeMode || selectedMode === 'image')
        if (happyFrames) {
          const sizes = await Promise.all(workbenchPaths.map(path => api.canvasImageSize(path)))
          const warnings = happywanFrameWarnings(aspect, sizes, finalPrompt)
          signal?.throwIfAborted()
          if (warnings.length && !window.confirm([...warnings, '', '仍按当前设置提交 Happywan 视频吗？'].join('\n'))) {
            if (signal) throw new Error('已取消 Happywan 视频提交')
            return
          }
        }
        signal?.throwIfAborted()
        const job = await api.submitVideoWorkbenchJob({
          groupId: '',
          groupName: data.title || '画布视频',
          imagePaths: workbenchPaths,
          providerId: active.id,
          model,
          prompt: finalPrompt,
          params: {
            ratio: aspect,
            resolution,
            duration,
            ...((yanzu || caps.frameRequirementKind === 'first_required') && keyframeMode && { frameMode: effectiveFrames.frameMode }),
            ...(caps.adapterKind === 'api_6789' && caps.frameRequirementKind === 'first_required' && selectedMode === 'image' && { frameMode: 'first' }),
            ...(yanzu && selectedMode === 'image' && yanzu.frames && model !== 'M-MiniMax-H3' && { frameMode: 'first' }),
            referenceSource,
            uploadToMediaStorage,
          },
        })
        if (job.status === 'failed') throw new Error(job.error || '视频提交失败')
        if (job.status === 'cancelled') {
          patch({
            videoTask: null,
            videoRun: { ...videoRun, finishedAt: currentTimestamp() },
            videoStatus: 'CANCELED',
            videoError: null,
          }, false)
          return
        }
        if (job.status === 'succeeded') {
          if (!job.resultPath) throw new Error('视频任务未返回可播放的文件')
          patch({
            videoTask: { providerId: active.id, id: job.id, workbench: true },
            videoRun: { ...videoRun, finishedAt: currentTimestamp() },
            videoStatus: 'SUCCEEDED',
            videoError: null,
            resultPath: job.resultPath,
            flowVideos: [],
          }, false)
          return
        }
        patch({
          videoTask: { providerId: active.id, id: job.id, workbench: true },
          videoRun,
          videoStatus: job.status === 'running' ? 'RUNNING' : 'PENDING',
          videoError: null,
        }, false)
        return
      }
      if (flow || doubao) {
        signal?.throwIfAborted()
        const task = await api.createTask({
          kind: 'video',
          providerId: active.id,
          prompt: finalPrompt,
          model,
          params: {
            video: {
              ratio: aspect,
              resolution,
              duration,
              count: doubao ? 1 : count,
              mode: keyframeMode ? 'frames' : 'ingredients',
            },
          },
          referencePaths: doubao
            ? (effectiveReference ? [effectiveReference] : [])
            : keyframeMode
              ? effectiveKeyframes
              : effectiveReferences,
        })
        void useWorkbench.getState().refreshTasks()
        patch({
          videoTask: { providerId: active.id, id: task.id, queued: true },
          videoRun,
          videoStatus: 'QUEUED',
          videoError: null,
        }, false)
        return
      }
      signal?.throwIfAborted()
      const remoteId = await api.startCanvasVideo({
        providerId: active.id,
        mode: effectiveMode,
        model,
        ratio: ratioForApi,
        prompt: finalPrompt,
        duration,
        ...(effectiveReference && (!keyframeMode || effectiveFrames.slots[0]) && { reference: effectiveReference }),
        ...(effectiveMultimodal && { references: effectiveReferences }),
        ...(keyframeMode && effectiveFrames.slots[1] && { lastFrame: effectiveFrames.slots[1] }),
        referenceSource,
        uploadToMediaStorage,
      })
      patch({
        videoTask: { providerId: active.id, id: remoteId },
        videoRun,
        videoStatus: 'PENDING',
        videoError: null,
      }, false)
    } catch (error) {
      patch({
        videoTask: null,
        videoRun: { ...videoRun, finishedAt: currentTimestamp() },
        videoStatus: 'FAILED',
        videoError: error instanceof Error ? error.message : String(error),
      }, false)
    } finally {
      setSubmitting(undefined)
    }
  }

  useWorkflowRunner(async (job) => {
    if (running || action.busy) throw Error('视频正在生成')
    await action.run(() => submit(job.signal), true)
    await job.wait(() => {
      const next = job.read().data
      if (next.videoRun === data.videoRun) return false
      if (next.videoStatus === 'FAILED' || next.videoStatus === 'CANCELED') {
        throw Error(String(next.videoError || '视频生成未完成'))
      }
      return next.videoStatus === 'SUCCEEDED' && !!next.resultPath
    })
  })

  function resumeQuery() {
    setQueryError(undefined)
    setRefresh((value) => value + 1)
  }

  const promptProps = {
    prompt: data.request ?? '',
    upstream: data.upstreamText,
    templates: prompts,
    onUse: (request: string) => patch({ request }),
    kind: '视频' as const,
  }
  const ports = canvasPorts({ type: 'specialistNode', data })
  const addVideoOutput = taskCard || Boolean(data.resultPath)
  const minimum = canvasNodeMinimumSize('video')
  const hasAdvancedActive = Boolean(
    data.videoEnhancePrompt
    || data.videoLockCamera
    || (caps.supportsReferenceStorage && storageChoice !== 'saved'),
  )
  const restrictedResolutionNote = Object.values(caps.resolutionReasons).find(Boolean)

  // 计算刻度在原生 range 滑块上的真实百分比位置，确保圆点与刻度 100% 对齐
  const sliderSpan = Math.max(1, sliderMax - sliderMin)
  const tickPositions = caps.ticks.map((tick) => {
    const idx = discreteDurations ? discreteDurations.indexOf(tick) : tick
    const ratio = idx < 0 ? 0 : Math.min(1, Math.max(0, (idx - sliderMin) / sliderSpan))
    return { tick, pct: ratio * 100 }
  })

  const sliderStyle = {
    '--attr-min': String(sliderMin),
    '--attr-max': String(sliderMax),
    '--control-value': String(durationIndex),
  } as CSSProperties

  const stageImages = keyframeMode
    ? frames.slots.filter(Boolean)
    : visibleReferences.filter((path) => canvasFileKind(path) === 'image').slice(0, 3)

  return (
    <div
      className={[
        'nx-node specialist-node-card canvas-advanced-node canvas-kind-video',
        placeholder && 'is-placeholder',
        taskCard && 'canvas-render-task-card',
        failed && 'has-failed',
        running && 'is-waiting',
      ].filter(Boolean).join(' ')}
      aria-label="视频节点"
    >
      <ArchivedConnectionPorts data={data} />
      <NodePorts inputs={ports.inputs} outputs={[]} labels={{ 'video-input': '提示词、图片、视频或音频' }} />
      <Handle
        type="source"
        position={Position.Right}
        id="video"
        title="输出视频"
        className={addVideoOutput ? 'xm-handle canvas-output-shortcut' : 'xm-handle canvas-comfy-unfilled-output'}
      >
        {addVideoOutput && data.onAddFromResult && (
          <CanvasMagneticAddButton
            ariaLabel="从视频添加下游节点"
            onClick={(event) => {
              event.stopPropagation()
              const point = event.currentTarget.getBoundingClientRect()
              data.onAddFromResult?.(id, point.right + 24, point.top + point.height / 2, 'video')
            }}
          />
        )}
      </Handle>

      {taskCard ? (
        <>
          <button
            type="button"
            aria-label="删除视频节点"
            title="删除视频节点"
            className="node-close nodrag"
            onClick={() => data.onDelete?.(id)}
          >
            <IconTrash size={12} />
          </button>
          {failed && (
            <span className="canvas-render-task-state" aria-hidden="true">
              <IconImageTool tool="info" size={12} />
              运行失败{elapsed === undefined ? '' : ` · ${elapsed}秒`}
            </span>
          )}
          {running && (!queryError || retrying) ? (
            <div className="canvas-comfy-elapsed">
              <progress aria-label={status} />
              <span aria-hidden="true">{elapsed === undefined ? '' : `${elapsed}s`}</span>
            </div>
          ) : (
            <span className="canvas-render-task-icon">
              <IconX size={18} />
            </span>
          )}
          <strong role="status">{status}</strong>
          <span className="canvas-render-task-model" title={attempt?.model ?? model}>
            {attempt?.model ?? data.imageModel?.model ?? model}
          </span>
          {parsedFault && (
            <div role="status" className="canvas-node-error canvas-video-fault-box nowheel" tabIndex={0}>
              <p className="canvas-video-fault-summary">{parsedFault.summary}</p>
              {parsedFault.detail && (
                <details className="canvas-video-fault-detail">
                  <summary>查看接口原始响应</summary>
                  <pre>{parsedFault.detail}</pre>
                </details>
              )}
              <button
                type="button"
                className="canvas-video-fault-copy nodrag"
                onClick={() => {
                  void navigator.clipboard?.writeText(rawFault ?? '').then(() => {
                    setCopiedError(true)
                    window.setTimeout(() => setCopiedError(false), 1600)
                  }).catch(() => {})
                }}
              >
                {copiedError ? <><IconCheck size={12} />已复制</> : <><IconImageTool tool="copy" size={12} />复制错误</>}
              </button>
            </div>
          )}
          {modelChangedSinceFailure && active && (
            <div className="canvas-video-model-switched" role="status">
              <span>已切换为 {providerDisplayName(active)} · {model}</span>
            </div>
          )}
          {polling && (remote?.queued || remote?.workbench) && (
            <button
              type="button"
              className="canvas-render-task-retry nodrag"
              title={remote.queued ? '已在网页提交的生成可能继续执行' : '停止当前视频任务轮询'}
              onClick={() => void cancelActiveTask()}
            >
              {remote.queued ? '停止本地任务' : fetchingResult ? '停止取回' : '取消任务'}
            </button>
          )}
          {polling && queryError && (
            <button type="button" className="canvas-render-task-retry nodrag" onClick={resumeQuery}>
              <IconRefresh size={15} />
              {retrying ? '立即查询' : '继续查询'}
            </button>
          )}
          {(failed || cancelled) && (
            <div className="canvas-video-task-actions nodrag">
              <button
                type="button"
                className="canvas-render-task-retry is-primary"
                disabled={action.busy || Boolean(inputHint)}
                title={inputHint || '使用当前下方参数重新生成'}
                onClick={run}
              >
                <IconRefresh size={15} />
                {modelChangedSinceFailure ? `用 ${model} 重新生成` : '重新生成'}
              </button>
              <button
                type="button"
                className="canvas-render-task-retry"
                onClick={() => patch({ videoStatus: undefined, videoError: null, videoTask: null }, false)}
              >
                返回编辑
              </button>
            </div>
          )}
          {data.resultPath && (
            <button
              type="button"
              className="canvas-render-task-retry nodrag"
              disabled={files.busy}
              onClick={() => void files.run(() => api.openCanvasFile(data.resultPath!))}
            >
              <IconExternal size={14} />
              打开上次成片
            </button>
          )}
          <NodeError error={files.error || (!selected ? action.error : undefined)} />
        </>
      ) : (
        <>
          <div className="nx-node-header canvas-video-card-head">
            <span className="canvas-video-card-title">
              <IconImageTool tool="video" size={14} />
              <span>{data.title}</span>
            </span>
            {active && (
              <span
                className={`canvas-video-card-chip${missingKey ? ' is-warn' : ''}`}
                title={`${providerDisplayName(active)} · ${model}`}
              >
                {model}
              </span>
            )}
            <button
              type="button"
              aria-label="删除视频节点"
              title="删除视频节点"
              className="node-close nodrag"
              onClick={() => data.onDelete?.(id)}
            >
              <IconTrash size={12} />
            </button>
          </div>

          <div className={`canvas-video-body nodrag nopan${data.cardSized ? ' nowheel' : ''}`}>
            {data.resultPath ? (
              <div className="canvas-video-result-wrap">
                <NodeMedia key={data.resultPath} path={data.resultPath} inline />
                {data.flowVideos && data.flowVideos.length > 1 && (
                  <div className="canvas-video-resolution-row" role="group" aria-label="切换视频结果">
                    {data.flowVideos.map((path, index) => (
                      <button
                        type="button"
                        key={path}
                        aria-pressed={path === data.resultPath}
                        onClick={() => patch({ resultPath: path })}
                      >
                        成片 {index + 1}
                      </button>
                    ))}
                  </div>
                )}
                <div className="canvas-video-result-bar">
                  <button
                    type="button"
                    className="canvas-video-result-btn"
                    disabled={files.busy}
                    onClick={() => void files.run(async () => { await api.saveCanvasFiles([data.resultPath!]) })}
                  >
                    <IconDownload size={14} />
                    保存 MP4
                  </button>
                  <button
                    type="button"
                    className="canvas-video-result-btn"
                    disabled={files.busy}
                    onClick={() => void files.run(() => api.openCanvasFile(data.resultPath!))}
                  >
                    <IconExternal size={14} />
                    系统打开
                  </button>
                  <button
                    type="button"
                    className="canvas-video-result-btn"
                    disabled={action.busy || Boolean(inputHint)}
                    title={inputHint || '基于当前参数重新生成'}
                    onClick={run}
                  >
                    <IconRefresh size={14} />
                    重生成
                  </button>
                </div>
                <NodeError error={files.error} />
              </div>
            ) : (
              <div className="paint-stage-box canvas-video-preview">
                {stageImages.length > 0 ? (
                  <div className="canvas-video-stage-ready">
                    <div className={`canvas-video-stage-thumbs count-${stageImages.length}`}>
                      {stageImages.map((path, idx) => (
                        <figure key={`${path}-${idx}`} className="canvas-video-stage-thumb">
                          <NodeImage path={path} label={keyframeMode ? (idx === 0 ? '首帧' : '尾帧') : `参考图 ${idx + 1}`} />
                          <figcaption>
                            {keyframeMode ? (idx === 0 && frames.slots[0] ? '首帧' : '尾帧') : `图${idx + 1}`}
                          </figcaption>
                        </figure>
                      ))}
                    </div>
                    <div className="canvas-video-stage-meta">
                      <span>{modeLabel(selectedMode)}</span>
                      <span>{aspect === 'auto' ? '自适应' : aspect}</span>
                      <span>{resolution}</span>
                      <span>{duration}s</span>
                    </div>
                  </div>
                ) : (
                  <div className="canvas-video-stage-empty">
                    <span className="canvas-video-play-badge" aria-hidden="true">
                      <IconImageTool tool="play" size={22} />
                    </span>
                    <div className="video-start-list nodrag nopan" role="group" aria-label="选择视频创作方式">
                      <span className="video-start-caption">尝试</span>
                      {[true, false].map(both => {
                        const key = both || flow ? 'keyframes' : 'image'
                        const referenceOnly = !both && !flow && !runway && !['first_required', 'single_or_both'].includes(caps.frameRequirementKind)
                        const unavailable = !active || !caps.modes.includes(key) || referenceOnly
                        return <button key={String(both)} type="button" className="video-start-item"
                          disabled={unavailable || running}
                          title={!active ? VIDEO_PROVIDER_REQUIRED : referenceOnly ? '当前通道仅提供普通图像参考，不能指定单首帧' : unavailable ? caps.modeReasons[key] || '当前型号不支持此模式'
                            : both ? '连接首帧和尾帧图片节点' : '连接首帧图片节点'}
                          onClick={() => prepareFrames(both)}>
                          <IconImageTool tool={both ? 'compare' : 'generate'} size={14} />
                          <span>{both ? '首尾帧生成视频' : '首帧生成视频'}</span>
                        </button>
                      })}
                    </div>
                    {!active && <p className="canvas-video-empty-note">{VIDEO_PROVIDER_REQUIRED}</p>}
                  </div>
                )}
              </div>
            )}
          </div>

          {placeholder && (
            <div className={`nx-node-foot canvas-video-card-foot${inputHint ? ' is-hint' : ' is-ready'}`}>
              <span className="canvas-video-status-dot" aria-hidden="true" />
              <span>
                {inputHint
                  ? inputHint
                  : `${aspect === 'auto' ? '自适应' : aspect} · ${resolution} · ${duration}s · 已就绪`}
              </span>
            </div>
          )}
        </>
      )}

      {selected && (
        <VideoComposerOverlay
          id={id}
          dragging={dragging}
          composerRef={composerRef}
          onBlur={(event) => {
            const next = event.relatedTarget as HTMLElement | null
            if (next && composerRef.current?.contains(next)) return
            if (composerRef.current?.querySelector(':is(dialog[open], [popover]:popover-open)')) return
            if (findOpen) return
            setExpandedPromptId(null)
          }}
        >
          <div className="canvas-video-dock-head">
            {keyframeMode ? (
              <div className="video-frame-pair" role="group" aria-label="首尾帧">
                {frames.slots.map((path, index) => {
                  const label = index ? '尾帧' : '首帧'
                  const required = caps.frameRequirementKind === 'both_only'
                    || (caps.frameRequirementKind === 'last_required' && index === 1)
                    || (['flow', 'first_required'].includes(caps.frameRequirementKind) && index === 0)
                  const connected = Boolean(path && !savedKeyframes.includes(path) && linked.includes(path))
                  return (
                    <div key={label} className="video-frame-slot">
                      {index === 1 && (
                        <button
                          type="button"
                          className="video-frame-swap"
                          aria-label="互换首尾帧"
                          title="互换首尾帧"
                          disabled={running || !keyframes.length}
                          onClick={() => patch({ videoFramesReversed: !data.videoFramesReversed })}
                        >
                          ⇄
                        </button>
                      )}
                      <button
                        type="button"
                        className={`video-frame-pick${path ? ' has-image' : ''}`}
                        disabled={running || connected || !data.pickCanvasImages}
                        aria-label={connected ? `${label}来自连线` : `${path ? '替换' : '添加'}${label}`}
                        title={connected ? '来自上游连线，断开后可替换' : path ? fileName(path) : `从画布选择${label}`}
                        onClick={() => data.pickCanvasImages?.(path ? [path] : [], 1, (paths) => {
                          if (paths[0]) setFrame(index, paths[0])
                        }, 'image')}
                      >
                        {path ? <NodeImage path={path} label={label} /> : <IconPlus size={16} />}
                        <small>{label}{connected ? ' · 连线' : required ? '' : ' · 可选'}</small>
                      </button>
                      {path && !connected && (
                        <button
                          type="button"
                          className="video-frame-clear"
                          aria-label={`移除${label}`}
                          disabled={running}
                          onClick={() => setFrame(index, '')}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            ) : visibleReferences.length > 0 ? (
              <VideoReferenceStrip
                paths={visibleReferences}
                linked={linked}
                onInsertMention={running ? undefined : insertMention}
                onRemove={running ? undefined : removeReference}
              />
            ) : selectedMode === 'text' && references.length > 0 ? (
              <div className="canvas-video-linked-banner">
                <span>已连接 {references.length} 项素材（文生视频不使用）</span>
                {caps.modes.includes('auto') ? (
                  <button type="button" onClick={() => switchMode('auto')}>切到全能参考</button>
                ) : caps.modes.includes('image') ? (
                  <button type="button" onClick={() => switchMode('image')}>切到图生视频</button>
                ) : null}
              </div>
            ) : (
              <span className="canvas-video-dock-tip">
                {selectedMode === 'text'
                  ? '纯文本驱动，添加素材将自动切入参考模式'
                  : selectedMode === 'image'
                    ? '选择 1 张图片作为画面起始参考'
                    : `点击参考图可插入 @图1 引用 · 最多 ${caps.maxImages} 图${caps.maxVideos > 0 ? ` / ${caps.maxVideos} 视频` : ''}${caps.maxAudio > 0 ? ` / ${caps.maxAudio} 音频` : ''}`}
              </span>
            )}

            <div className="canvas-video-dock-actions">
              {!keyframeMode && visibleReferences.length > 0 && (
                <span className="canvas-video-quota-pill">
                  {visibleReferences.length}/{selectedMode === 'image' ? 1 : caps.maxTotalReferences}
                </span>
              )}
              {keyframeMode ? (
                <button
                  type="button"
                  className="canvas-video-chip-btn"
                  disabled={running || !data.pickCanvasImages}
                  onClick={() => data.pickCanvasImages?.(
                    frames.slots.filter((path) => path && savedKeyframes.includes(path)),
                    2,
                    (paths) => {
                      if (paths.length) patch({ videoKeyframes: paths, videoFramesReversed: false })
                    },
                    'image',
                  )}
                >
                  <IconImageTool tool="compare" size={13} />
                  按顺序选帧
                </button>
              ) : (
                <button
                  ref={referencePicker}
                  type="button"
                  className="canvas-video-chip-btn"
                  disabled={running || selectionLocked || !data.pickCanvasImages}
                  title={selectionLocked ? '参考图来自上游连线，断开连线后可替换' : undefined}
                  onClick={pickMedia}
                >
                  <IconPlus size={13} />
                  {selectedMode === 'image'
                    ? reference ? '替换参考图' : '添加参考图'
                    : caps.maxVideos > 0 || caps.maxAudio > 0
                      ? '画布参考'
                      : '添加参考图'}
                </button>
              )}
            </div>
          </div>

          {mediaIssue && (
            <div className="canvas-video-inline-alert is-error" role="alert">
              <IconImageTool tool="info" size={14} />
              <span>{mediaIssue}</span>
            </div>
          )}

          {storageNeedsAction && (
            <div className="canvas-video-inline-alert is-warn" role="status">
              <IconImageTool tool="info" size={14} />
              <span>{uploadToMediaStorage
                ? '请先在「资产管理 → 图床 / 媒体存储」配置并保存' + (needsMediaStorage ? '支持音视频的存储服务' : '图床')
                : needsMediaStorage ? '请设置支持音视频的图床或自有 HTTPS 公网地址' : '请配置图床或提供可访问的 HTTPS 参考图直链'}</span>
              <div className="canvas-video-inline-alert-actions">
                {!needsMediaStorage && <button type="button" onClick={() => applyStorageChoice('temp6789')}>
                  用 6789 临时图床
                </button>}
                {savedProfileReady && !(needsMediaStorage && mediaStorage?.provider === 'temp6789') && (
                  <button type="button" onClick={() => applyStorageChoice('saved')}>
                    用已存图床
                  </button>
                )}
              </div>
            </div>
          )}

          {data.upstreamText?.trim() && (
            <details className="paint-upstream">
              <summary>查看上游提示词（{data.upstreamText.trim().length} 字）</summary>
              <pre className="nowheel">{data.upstreamText}</pre>
            </details>
          )}

          {(data.upstreamWaitingLabel || (data.pendingUpstreamNames && data.pendingUpstreamNames.length > 0)) && (
            <div className="paint-upstream-pending" role="status">
              <IconImageTool tool="flow" size={13} />
              <span>
                {data.upstreamWaitingLabel
                  ? data.upstreamWaitingLabel
                  : `上游「${data.pendingUpstreamNames!.join(' → ')}」尚未运行，点击运行将自动先执行上游`}
              </span>
            </div>
          )}

          <div className="canvas-video-prompt-area">
            <CanvasPromptEditor
              textareaRef={promptInputRef}
              ariaLabel="视频提示词"
              placeholder="描述画面主体、运镜方式与光影节奏，可点击上方缩略图插入 @图1 引用…"
              value={data.request ?? ''}
              expanded={promptExpanded}
              forceExpanded={findOpen}
              onExpand={() => setExpandedPromptId(id)}
              onCollapse={() => setExpandedPromptId(null)}
              onChange={(request) => { patch({ request }); setFindIndex(-1) }}
              onSubmit={run}
              actions={<CanvasPromptActions mode="library" {...promptProps} />}
            />
            {caps.promptLimit && combinedPromptLength > 0 && (
              <div className={`canvas-video-char-meter${promptOverLimit ? ' is-over' : ''}`}>
                {combinedPromptLength.toLocaleString()} / {caps.promptLimit.toLocaleString()} 字
              </div>
            )}
          </div>

          {findOpen && (
            <div className="paint-find-bar" role="search" aria-label="查找提示词内容">
              <IconImageTool tool="search" size={13} />
              <input
                ref={findInputRef}
                type="search"
                aria-label="查找提示词内容"
                placeholder="查找提示词内容…"
                autoFocus
                value={findQuery}
                onChange={(event) => { setFindQuery(event.target.value); setFindIndex(-1) }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return
                    jumpFind(event.shiftKey ? -1 : 1)
                  }
                  if (event.key === 'Escape') { event.stopPropagation(); setFindOpen(false) }
                }}
              />
              {findQuery.trim() && (
                <output className="paint-find-count" aria-live="polite">
                  {findMatches.length ? `${findIndex >= 0 ? findIndex + 1 : 0}/${findMatches.length}` : '0/0'}
                </output>
              )}
              <button type="button" aria-label="上一个匹配" title="上一个匹配" disabled={!findMatches.length} onClick={() => jumpFind(-1)}>↑</button>
              <button type="button" aria-label="下一个匹配" title="下一个匹配" disabled={!findMatches.length} onClick={() => jumpFind(1)}>↓</button>
              <button
                type="button"
                aria-label="清空查找"
                title="清空查找"
                disabled={!findQuery}
                onClick={() => { setFindQuery(''); setFindIndex(-1); findInputRef.current?.focus() }}
              >
                <IconImageTool tool="eraser" size={12} />
              </button>
              <button type="button" aria-label="关闭查找" title="关闭查找" onClick={() => setFindOpen(false)}>×</button>
            </div>
          )}

          <div className="canvas-video-controls">
            <PaintPopover
              kind="model"
              label={active ? `视频模型：${providerDisplayName(active)} · ${model}` : '视频模型与平台'}
              title="视频模型"
              className={`composer-pill-select canvas-video-model-trigger${missingKey ? ' is-warn' : ''}`}
              panelClassName="canvas-video-model-panel"
              button={
                <>
                  <IconImageTool tool="video" size={13} />
                  <span title={active ? `${providerDisplayName(active)} · ${model}` : '视频模型'}>
                    {active ? model : '选择视频模型'}
                  </span>
                  {missingKey && <i className="canvas-video-key-dot" aria-hidden="true" title="该平台尚未配置 API Key" />}
                </>
              }
            >
              <CanvasModelChoices
                selectionDisabled={running}
                providers={providers}
                activeProvider={active}
                model={model}
                modelsFor={(provider) => modelsByProvider.get(provider.id) ?? []}
                modelMeta={(provider, itemModel) => formatVideoModelSpec(provider, itemModel)}
                providerBadge={(provider) => (provider.transport === 'http' && !provider.hasKey ? '未配 Key' : undefined)}
                platformLabel="视频平台"
                modelLabel="视频模型"
                onSelect={(providerId, nextModel) => {
                  const provider = providers.find((item) => item.id === providerId)
                  const enterFlow = !flow && provider?.transport === 'flow'
                  const baseNext = canvasVideoOptions(provider, nextModel, enterFlow ? 8 : duration)
                  const limits = baseNext.caps
                  const fallbackMode: VideoModeKey = references.length > 0 && limits.modes.includes('auto')
                    ? 'auto'
                    : references.length > 0 && limits.modes.includes('image')
                      ? 'image'
                      : limits.modes[0]
                  const nextMode: VideoModeKey = enterFlow
                    ? 'auto'
                    : limits.modes.includes(selectedMode) ? selectedMode : fallbackMode
                  const nextDuration = enterFlow
                    ? 8
                    : baseNext.yanzu?.duration
                      ?? (limits.durations
                        ? limits.durations.findLast(s => s <= duration) ?? limits.durations[0]
                        : Math.max(limits.minDuration, Math.min(limits.maxDuration, duration)))
                  const finalCaps = canvasVideoOptions(provider, nextModel, nextDuration, nextMode).caps
                  patch({
                    imageModel: { providerId, model: nextModel },
                    videoMode: nextMode,
                    videoDuration: nextDuration,
                    videoAspect: finalCaps.aspects.includes(aspect) ? aspect : finalCaps.aspects[0],
                    videoResolution: enterFlow ? '720P' : resolveVideoResolution(finalCaps, resolution),
                    ...(enterFlow && { flowCount: 1 }),
                  })
                }}
              />
            </PaintPopover>

            <PaintPopover
              kind="count"
              label="视频生成模式"
              title="生成模式"
              className="composer-pill-select"
              panelClassName="canvas-video-mode-panel"
              button={
                <>
                  <IconImageTool tool={VIDEO_MODES[selectedMode][1]} size={13} />
                  <span>{modeLabel(selectedMode)}</span>
                </>
              }
            >
              <div className="canvas-video-mode-list" role="group" aria-label="视频生成模式">
                {(flow ? caps.modes : (Object.keys(VIDEO_MODES) as VideoModeKey[])).map((modeKey) => {
                  const unavailable = !caps.modes.includes(modeKey)
                  const [, icon, description] = VIDEO_MODES[modeKey]
                  const desc = caps.frameRequirementKind === 'last_required' && modeKey === 'keyframes'
                    ? '尾帧必填，首帧可选，仅支持 2–8 秒'
                    : caps.frameRequirementKind === 'first_required'
                    ? ({ keyframes: '首帧必填，尾帧可选，单独提交', image: '用一张图片指定首帧', auto: caps.adapterKind === 'api_6789' ? '参考图片和音频，合计最多 50 项' : description, text: description })[modeKey]
                    : description
                  const reason = caps.modeReasons[modeKey] ?? '当前平台或模型不支持此模式'
                  return (
                    <button
                      type="button"
                      key={modeKey}
                      disabled={running || unavailable}
                      title={unavailable ? reason : desc}
                      aria-pressed={modeKey === selectedMode}
                      onClick={(event) => {
                        switchMode(modeKey)
                        const dlg = event.currentTarget.closest<HTMLDialogElement>('dialog.paint-popover')
                        if (dlg) closeDialogOrPopover(dlg)
                      }}
                    >
                      <span className="canvas-video-mode-icon">
                        <IconImageTool tool={icon} size={14} />
                      </span>
                      <span className="canvas-video-mode-copy">
                        <span className="canvas-video-mode-title-row">
                          <strong>{modeLabel(modeKey)}</strong>
                          {unavailable && <span className="canvas-video-mode-badge">不支持</span>}
                        </span>
                        <small>{unavailable ? reason : desc}</small>
                      </span>
                      {modeKey === selectedMode && (
                        <span className="canvas-video-mode-check" aria-hidden="true">
                          <IconCheck size={13} />
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </PaintPopover>

            <PaintPopover
              kind="parameters"
              label="视频生成参数"
              title="生成参数"
              className="composer-pill-select canvas-video-params-trigger"
              panelClassName="canvas-video-params-panel"
              button={
                <span className="canvas-video-summary-segments">
                  <span>{aspect === 'auto' ? '自适应' : aspect}</span>
                  <i aria-hidden="true" />
                  <span>{resolution}</span>
                  <i aria-hidden="true" />
                  <span>{duration}s</span>
                  {flow && (
                    <>
                      <i aria-hidden="true" />
                      <span>×{count}</span>
                    </>
                  )}
                </span>
              }
            >
              <div className="canvas-video-params-sheet">
                <div className="canvas-video-param-block">
                  <div className="canvas-video-param-head">
                    <span className="canvas-video-param-label">画面比例</span>
                    <span className="canvas-video-param-current">{aspect === 'auto' ? '自适应' : aspect}</span>
                  </div>
                  <div
                    className="canvas-video-aspect-grid"
                    data-cols={aspectGridColumns(caps.aspects.length)}
                    role="group"
                    aria-label="视频比例"
                  >
                    {caps.aspects.map((option) => (
                      <button
                        key={option}
                        type="button"
                        aria-pressed={option === aspect}
                        disabled={running}
                        onClick={() => {
                          const [w, h] = option.split(':').map(Number)
                          const isVert = Boolean(w && h && h > w)
                          const pair = VIDEO_RESOLUTION_SIZES[resolution] ?? VIDEO_RESOLUTION_SIZES['720P']
                          patch({ videoAspect: option, videoRatio: pair[isVert ? 1 : 0] })
                        }}
                      >
                        <span className="canvas-video-aspect-glyph" style={aspectGlyphSize(option)} aria-hidden="true" />
                        <span>{option === 'auto' ? '自适应' : option}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="canvas-video-param-block">
                  <div className="canvas-video-param-head">
                    <span className="canvas-video-param-label">清晰度</span>
                    <span className="canvas-video-param-current">{resolution}</span>
                  </div>
                  <div className="canvas-video-resolution-row" role="group" aria-label="清晰度">
                    {caps.resolutions.map((res) => {
                      const reason = caps.resolutionReasons[res]
                      return (
                        <button
                          key={res}
                          type="button"
                          disabled={running || Boolean(reason)}
                          title={reason}
                          aria-pressed={res === resolution}
                          onClick={() => patch({ videoResolution: res })}
                        >
                          {flow ? res.toLowerCase() : res}
                        </button>
                      )
                    })}
                  </div>
                  {restrictedResolutionNote && (
                    <small className="canvas-video-param-hint">{restrictedResolutionNote}</small>
                  )}
                </div>

                <div className="canvas-video-param-block">
                  <div className="canvas-video-duration-head">
                    <div className="canvas-video-param-title-stack">
                      <span className="canvas-video-param-label">时长</span>
                      <small className="canvas-video-duration-range">
                        {caps.minDuration}–{caps.maxDuration} 秒
                      </small>
                    </div>
                    <div className="canvas-video-duration-stepper">
                      <button
                        type="button"
                        aria-label="缩短时长"
                        disabled={running || duration <= caps.minDuration}
                        onClick={() => changeDuration(durationIndex - 1)}
                      >
                        −
                      </button>
                      <label className="video-seconds">
                        <input
                          key={duration}
                          type="number"
                          min={caps.minDuration}
                          max={caps.maxDuration}
                          step={1}
                          aria-label="视频时长数值（秒）"
                          disabled={running}
                          defaultValue={duration}
                          onFocus={(event) => event.currentTarget.select()}
                          onBlur={(event) => {
                            const value = event.currentTarget.valueAsNumber
                            event.currentTarget.value = String(duration)
                            if (!running && Number.isFinite(value) && duration !== value) setSeconds(value)
                          }}
                          onKeyDown={(event) => {
                            event.stopPropagation()
                            if (event.key === 'Escape') event.currentTarget.value = String(duration)
                            if (event.key === 'Enter' || event.key === 'Escape') {
                              event.preventDefault()
                              event.currentTarget.blur()
                            }
                          }}
                        />
                        <span>秒</span>
                      </label>
                      <button
                        type="button"
                        aria-label="延长时长"
                        disabled={running || duration >= caps.maxDuration}
                        onClick={() => changeDuration(durationIndex + 1)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <input
                    className="canvas-video-duration-slider"
                    type="range"
                    aria-label="视频时长（秒）"
                    disabled={running}
                    min={sliderMin}
                    max={sliderMax}
                    step={1}
                    value={durationIndex}
                    aria-valuetext={`${duration} 秒`}
                    style={sliderStyle}
                    onChange={(event) => changeDuration(event.target.valueAsNumber)}
                  />
                  <div className="canvas-video-duration-ticks" role="group" aria-label="快捷时长">
                    {tickPositions.map(({ tick, pct }, idx) => {
                      const edge = idx === 0 ? 'start' : idx === tickPositions.length - 1 ? 'end' : 'mid'
                      return (
                        <button
                          key={tick}
                          disabled={running}
                          type="button"
                          className={`canvas-video-duration-tick is-${edge}${duration === tick ? ' is-current' : ''}`}
                          style={{ left: `${pct}%` }}
                          onClick={() => setSeconds(tick)}
                        >
                          {tick}s
                        </button>
                      )
                    })}
                  </div>
                </div>

                {flow && (
                  <div className="canvas-video-param-block">
                    <span className="canvas-video-param-label">生成数量</span>
                    <div className="canvas-video-resolution-row" role="group" aria-label="生成数量">
                      {[1, 2, 3, 4].map((n) => (
                        <button
                          key={n}
                          type="button"
                          aria-pressed={count === n}
                          disabled={running}
                          onClick={() => patch({ flowCount: n })}
                        >
                          ×{n}
                        </button>
                      ))}
                    </div>
                    <small className="canvas-video-param-hint">生成将使用账号点数，实际费用以 Flow 页面为准。</small>
                  </div>
                )}

                <div className="canvas-video-capability-foot">
                  <span>{active ? `${providerDisplayName(active)} · ${model}` : '未配置平台'}</span>
                  <small>{caps.capabilitySummary}</small>
                </div>
              </div>
            </PaintPopover>

            <div className="row composer-actions">
              <button
                type="button"
                className={`composer-icon-btn${findOpen ? ' is-active' : ''}`}
                aria-label="查找提示词内容"
                aria-expanded={findOpen}
                title="查找提示词内容"
                onClick={() => {
                  setFindOpen((open) => {
                    const next = !open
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

              <CanvasPromptActions mode="optimize" {...promptProps} />

              <PaintPopover
                kind="parameters"
                label="高级设置"
                title="高级设置"
                showChevron={false}
                className={`composer-icon-btn canvas-video-adv-trigger${hasAdvancedActive ? ' has-active' : ''}`}
                panelClassName="canvas-video-options-panel"
                disabled={running}
                button={
                  <>
                    <IconSliders size={16} />
                    {hasAdvancedActive && <i className="canvas-video-adv-dot" aria-hidden="true" />}
                  </>
                }
              >
                <div className="canvas-video-adv-sheet">
                  <label className="canvas-video-switch-row">
                    <span className="canvas-video-switch-copy">
                      <strong>提示词增强</strong>
                      <small>提交前用对话模型润色镜头与动作描述</small>
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="canvas-video-switch"
                      checked={data.videoEnhancePrompt ?? false}
                      onChange={(event) => patch({ videoEnhancePrompt: event.target.checked })}
                    />
                  </label>

                  <label className="canvas-video-switch-row">
                    <span className="canvas-video-switch-copy">
                      <strong>固定镜头</strong>
                      <small>自动追加固定机位、焦距与构图指令</small>
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="canvas-video-switch"
                      checked={data.videoLockCamera ?? false}
                      onChange={(event) => patch({ videoLockCamera: event.target.checked })}
                    />
                  </label>

                  {caps.supportsReferenceStorage && (
                    <div className="canvas-video-storage-block">
                      <div className="canvas-video-storage-head">
                        <span>参考素材发送方式</span>
                        <small>{caps.requiresHttpsReference ? '需 HTTPS 直链' : '直传或图床'}</small>
                      </div>
                      <div className="canvas-video-storage-grid" role="group" aria-label="视频参考图发送方式">
                        {([
                          ['auto', '跟随全局图床', baseStorageInfo.label || '按系统图床配置'],
                          ['saved', '上传到已存图床', savedProfileReady ? '默认 · 提交时上传到公网' : '默认 · 需先在资产设置配置'],
                          ['temp6789', '6789 临时图床', '仅图片 · 约 72 小时有效'],
                          ['publicUrl', '自有公网前缀', effectivePublicPrefix || '需配置视频工作台前缀'],
                        ] as const).map(([value, label, sub]) => (
                          <button
                            key={value}
                            type="button"
                            className="canvas-video-storage-option"
                            disabled={needsMediaStorage && (value === 'temp6789' || (value === 'saved' && mediaStorage?.provider === 'temp6789'))}
                            aria-pressed={storageChoice === value}
                            onClick={() => applyStorageChoice(value)}
                          >
                            <strong>{label}</strong>
                            <small>{sub}</small>
                          </button>
                        ))}
                      </div>
                      {storageChoice === 'temp6789' && (
                        <small className="canvas-video-param-hint">
                          原图会上传到 6789 临时图床，持链接者可查看，通常有效 72 小时。
                        </small>
                      )}
                      {storageChoice === 'publicUrl' && (
                        <small className="canvas-video-param-hint">
                          使用视频工作台配置中的公网地址前缀，请提前上传同名参考素材。
                        </small>
                      )}
                    </div>
                  )}
                </div>
              </PaintPopover>

              <button
                type="button"
                className="composer-go-btn canvas-video-run"
                aria-label={running ? '视频生成中' : '运行（Ctrl/Cmd + Enter）'}
                title={running ? '视频生成中' : inputHint || '开始生成（Ctrl/Cmd + Enter）'}
                disabled={action.busy || running || Boolean(inputHint)}
                onClick={run}
              >
                <IconImageTool tool="generate" size={20} />
              </button>
            </div>
          </div>

          <NodeError error={action.error} />
        </VideoComposerOverlay>
      )}

      {!placeholder && minimum && selected && data.onFirstResize && data.onSizeChange && (
        <CanvasNodeResize
          id={id}
          horizontal={Boolean(data.resultPath) && !taskCard}
          minimum={minimum}
          onFirstChange={data.onFirstResize}
          onSizeChange={data.onSizeChange}
        />
      )}
    </div>
  )
}
