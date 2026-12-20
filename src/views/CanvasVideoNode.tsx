import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FocusEventHandler, type ReactNode, type RefObject } from 'react'
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react'
import { api, type CanvasVideoInput } from '../api'
import { closeDialogOrPopover } from '../components/dialogLightDismiss'
import { IconImageTool, IconRefresh, IconTrash, IconX } from '../components/NavIcons'
import { canvasChatOptions, canvasVideoProviders, isRunwayProvider } from '../providerCapabilities'
import { yanzuVideoOptions } from '../yanzu'
import { useWorkbench } from '../store'
import { ArchivedConnectionPorts } from './CanvasImportedMedia'
import { CanvasNodeResize, type CanvasNodeResizeData } from './CanvasNodeResize'
import { CanvasMagneticAddButton } from './CanvasMagneticAddButton'
import { NodeError, NodeImage, NodeMedia, NodePorts,
  type ConnectedInputs, type ModelConfig, type NodePatch, type PickCanvasImages } from './CanvasNodeTools'
import { CanvasModelChoices, PaintPopover } from './CanvasPaintControls'
import { CanvasPromptActions } from './CanvasPromptActions'
import { CanvasPromptEditor } from './CanvasPromptEditor'
import { canvasNodeMinimumSize } from './canvasGraph'
import { DEFAULT_COMPOSER_INSETS, optimizeCanvasPrompt, useFloatingNodeMetrics, useNodeAction } from './canvasNodeData'
import { canvasFileKind, canvasPorts, fileName } from './canvasNodePorts'

const VIDEO_RESOLUTION_SIZES: Record<string, readonly [string, string]> = {
  '360P': ['640:360', '360:640'],
  '720P': ['1280:720', '720:1280'],
  '768P': ['1280:768', '768:1280'],
  '1080P': ['1920:1080', '1080:1920'],
  '2K': ['2560:1440', '1440:2560'],
  '4K': ['3840:2160', '2160:3840'],
}

const VIDEO_ASPECTS_6 = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'] as const
const VIDEO_ASPECTS_8 = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9', '3:2', '2:3'] as const

const TERMINAL_STATES = ['SUCCEEDED', 'FAILED', 'CANCELED']
const VIDEO_PROVIDER_REQUIRED = '请先在 API 设置中添加视频生成平台'
const REFERENCE_LIMITS = { image: 30, video: 10, audio: 10 }
const REFERENCE_LABELS = { image: '图片', video: '视频', audio: '音频' }
const REFERENCE_BADGES = { image: '图', video: '视频', audio: '音频' }
const VIDEO_MODES = {
  text: ['文生视频', 'text'],
  auto: ['全能参考', 'generate'],
  image: ['图生视频', 'replace'],
  keyframes: ['首尾帧', 'compare'],
} as const

type VideoModeKey = keyof typeof VIDEO_MODES
type VideoRun = { startedAt: number; model: string; finishedAt?: number }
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

function videoModelCapabilities(model: string, runway: boolean, flow: boolean) {
  if (flow) return {
    aspects: ['16:9', '9:16'] as readonly string[],
    resolutions: ['720P', '360P'] as readonly string[],
    minDuration: 3, maxDuration: 15, ticks: [3, 6, 9, 12, 15],
    modes: ['keyframes', 'auto'] as readonly VideoModeKey[],
    showOptions: false,
  }
  const lower = model.toLowerCase()
  if (lower.includes('minimax') || lower.includes('hailuo')) {
    return {
      aspects: VIDEO_ASPECTS_8 as readonly string[],
      resolutions: ['768P', '1080P', '2K', '4K'] as readonly string[],
      minDuration: 2,
      maxDuration: 10,
      ticks: [2, 4, 5, 6, 8, 10],
      modes: ['text', 'image'] as readonly VideoModeKey[],
      showOptions: false,
    }
  }
  if (lower.includes('seedance')) {
    const is25 = lower.includes('2.5') || lower.includes('2_5')
    return {
      aspects: VIDEO_ASPECTS_6 as readonly string[],
      resolutions: (is25 ? ['720P', '1080P', '4K'] : ['720P', '1080P']) as readonly string[],
      minDuration: is25 ? 4 : 1,
      maxDuration: is25 ? 30 : 60,
      ticks: is25 ? [4, 5, 10, 15, 20, 30] : [1, 10, 15, 20, 25, 30, 40, 50, 60],
      modes: ['text', 'auto', 'image', 'keyframes'] as readonly VideoModeKey[],
      showOptions: true,
    }
  }
  if (runway && lower === 'gen4.5') {
    return {
      aspects: ['16:9', '9:16'] as readonly string[],
      resolutions: ['720P'] as readonly string[],
      minDuration: 2,
      maxDuration: 10,
      ticks: [2, 4, 5, 6, 8, 10],
      modes: ['text', 'image'] as readonly VideoModeKey[],
      showOptions: true,
    }
  }
  return {
    aspects: VIDEO_ASPECTS_6 as readonly string[],
    resolutions: ['720P', '1080P'] as readonly string[],
    minDuration: 2,
    maxDuration: 15,
    ticks: [2, 5, 8, 10, 15],
    modes: ['text', 'auto', 'image', 'keyframes'] as readonly VideoModeKey[],
    showOptions: true,
  }
}

function aspectGlyphSize(aspect: string): CSSProperties {
  const [w, h] = aspect.split(':').map(Number)
  if (!w || !h) return { width: 16, height: 12 }
  const ratio = w / h
  if (ratio >= 1) return { width: 18, height: Math.max(8, Math.round(18 / ratio)) }
  return { width: Math.max(8, Math.round(16 * ratio)), height: 16 }
}

function VideoReferenceStrip({ paths, linked, keyframes, onRemove }: {
  paths: string[]; linked: string[]; keyframes?: boolean; onRemove?: (path: string, button: HTMLButtonElement) => void
}) {
  const counts = { image: 0, video: 0, audio: 0 }
  return <ul className="canvas-video-references nowheel" aria-label="视频参考素材">
    {paths.map((path, index) => {
      const kind = canvasFileKind(path)
      if (kind === 'file') return null
      const number = ++counts[kind]
      const name = fileName(path)
      const frame = keyframes ? (index === 0 ? '首帧' : '尾帧') : undefined
      return <li key={path} className="canvas-video-reference" title={name}>
        <span className="canvas-video-reference-thumb" aria-hidden={kind !== 'image' || undefined}>
          {kind === 'image' ? <NodeImage path={path} label="视频参考图" /> : kind === 'video'
            ? <IconImageTool tool="video" size={19} /> : <span className="canvas-upload-audio-symbol" />}
          <span className="canvas-video-reference-kind">{frame ?? REFERENCE_BADGES[kind] + number}</span>
        </span>
        <span className="canvas-video-reference-name">{name}</span>
        {onRemove && !linked.includes(path) && <button type="button" className="canvas-video-reference-remove"
          aria-label={`移除 ${name}`} onClick={event => onRemove(path, event.currentTarget)}><IconX size={12} /></button>}
      </li>
    })}
  </ul>
}

function VideoComposerOverlay({ id, dragging, composerRef, onBlur, children }: {
  id: string
  dragging?: boolean
  composerRef: RefObject<HTMLDivElement | null>
  onBlur: FocusEventHandler<HTMLDivElement>
  children: ReactNode
}) {
  const { zoom, measuredWidth, measuredHeight } = useFloatingNodeMetrics(id, dragging)
  const safeZoom = Math.max(0.25, zoom)
  const nodeWidth = measuredWidth ?? 300
  const nodeHeight = measuredHeight ?? 300
  const composerStyle: CSSProperties = {
    left: nodeWidth / 2,
    top: nodeHeight + 20 / safeZoom,
    width: 660,
    transform: `translate(-50%, 0) scale(${1 / safeZoom})`,
    transformOrigin: 'top center',
  }

  return <div ref={composerRef} onBlur={onBlur}
    className="paint-composer is-placeholder-composer canvas-video-composer canvas-node-tools nodrag nopan nowheel"
    style={composerStyle}>{children}</div>
}

export function CanvasVideoNode({ id, data, selected, dragging }: {
  id: string; data: VideoNodeData; selected: boolean; dragging?: boolean
}) {
  const configured = useWorkbench(state => state.providers)
  const videoEntries = useMemo(() => canvasVideoProviders(configured), [configured])
  const providers = useMemo(() => videoEntries.map(entry => entry.provider), [videoEntries])
  const modelsByProvider = useMemo(() => new Map(videoEntries.map(entry => [entry.provider.id, entry.models])), [videoEntries])
  const prompts = useWorkbench(state => state.prompts)
  const action = useNodeAction()
  const files = useNodeAction()
  const updateNodeInternals = useUpdateNodeInternals()
  const onChange = data.onChange
  const patch = useCallback<NodePatch>((change, undoable) => onChange?.(id, change, undoable), [id, onChange])

  const normalizedSavedMode: VideoModeKey = data.videoMode === 'reference'
    ? 'auto'
    : data.videoMode && Object.hasOwn(VIDEO_MODES, data.videoMode)
      ? data.videoMode
      : 'text'

  const saved = (data.videoReferences ?? (data.videoReference ? [data.videoReference] : []))
    .filter(path => typeof path === 'string' && canvasFileKind(path) !== 'file')
  const linked = [...(data.connected.image ?? []), ...(data.connected.video ?? []), ...(data.connected.audio ?? [])]
  const references = [...new Set([...linked, ...saved])]
  const savedKeyframes = data.videoKeyframes ?? []
  const keyframes = [...new Set([...savedKeyframes, ...(data.connected.image ?? [])])]
    .filter(path => typeof path === 'string' && canvasFileKind(path) === 'image').slice(0, 2)

  const active = providers.find(provider => provider.id === data.imageModel?.providerId) ?? providers[0]
  const activeRunway = active ? isRunwayProvider(active) : false
  const doubao = active?.transport === 'doubao_cli'
  const flow = active?.transport === 'flow'
  const count = Math.min(4, Math.max(1, Math.round(data.flowCount ?? 1)))
  const providerModels = active ? (modelsByProvider.get(active.id) ?? []) : []
  const savedModel = data.imageModel?.model?.trim()
  const model = active?.id === data.imageModel?.providerId && savedModel && providerModels.includes(savedModel)
    ? savedModel : providerModels[0] ?? 'seedance2_5'
  const yanzu = yanzuVideoOptions(active?.baseUrl ?? '', model, data.videoDuration ?? 5)
  const caps = yanzu ? {
    aspects: yanzu.aspects, resolutions: yanzu.resolutions,
    minDuration: yanzu.durations[0], maxDuration: yanzu.durations.at(-1)!,
    ticks: yanzu.durations.filter((s, i, all) => !i || i === all.length - 1 || s % (all.length > 30 ? 10 : 5) === 0),
    modes: (yanzu.frames ? ['text', 'auto', 'image', 'keyframes'] : ['text', 'auto', 'image']) as readonly VideoModeKey[],
    showOptions: false,
  } : doubao ? {
    aspects: ['16:9', '9:16', '1:1'], resolutions: ['720P'],
    minDuration: 4, maxDuration: 15, ticks: [4, 6, 9, 12, 15],
    modes: ['text', 'image'] as readonly VideoModeKey[], showOptions: false,
  } : videoModelCapabilities(model, activeRunway, flow)
  const modeLabel = (key: VideoModeKey) => flow ? (key === 'keyframes' ? '帧' : '素材') : VIDEO_MODES[key][0]

  const selectedMode: VideoModeKey = caps.modes.includes(normalizedSavedMode)
    ? normalizedSavedMode
    : flow ? 'auto' : (references.length > 0 && caps.modes.includes('image') ? 'image' : caps.modes[0])
  const keyframeMode = selectedMode === 'keyframes'
  const primary = references[0]
  const multimodal = selectedMode === 'auto' && (references.length > 1 || Boolean(primary && canvasFileKind(primary) === 'audio'))
  const mode: CanvasVideoInput['mode'] = keyframeMode ? 'image'
    : selectedMode === 'auto'
      ? primary && !multimodal
        ? canvasFileKind(primary) === 'video' ? 'reference' : 'image'
        : 'text'
      : selectedMode
  const referenceKind = mode === 'image' ? 'image' : 'video'
  const reference = keyframeMode ? keyframes[0] : mode === 'text' ? undefined : references.find(path => canvasFileKind(path) === referenceKind)
  const visibleReferences = keyframeMode ? keyframes : selectedMode === 'auto' ? references : reference ? [reference] : []
  const duration = yanzu?.duration ?? Math.min(caps.maxDuration, Math.max(caps.minDuration, data.videoDuration ?? (flow ? 8 : 5)))
  const durationIndex = yanzu?.durations.indexOf(duration) ?? duration
  const changeDuration = (value: number) => patch({ videoDuration: yanzu?.durations[value] ?? value })
  const resolution = data.videoResolution && caps.resolutions.includes(data.videoResolution)
    ? data.videoResolution
    : caps.resolutions[0]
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
  const composerRef = useRef<HTMLDivElement>(null)
  const referencePicker = useRef<HTMLButtonElement>(null)
  const promptInputRef = useRef<HTMLTextAreaElement>(null)

  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findIndex, setFindIndex] = useState(-1)
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null)
  const promptExpanded = expandedPromptId === id
  const findInputRef = useRef<HTMLInputElement>(null)
  const promptText = data.request ?? ''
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
  const attempt = submitting ?? data.videoRun
  const elapsed = attempt ? Math.max(0, Math.floor(((attempt.finishedAt ?? now) - attempt.startedAt) / 1000)) : undefined
  const status = submitting ? (flow ? 'Flow 视频生成中…' : '正在提交视频…') : queryError && polling ? '查询中断' : polling
    ? data.videoStatus === 'RUNNING' ? '视频生成中…' : '等待生成视频'
    : cancelled ? '已取消' : '生成失败'
  const fault = failed ? data.videoError || '视频生成失败，请检查模型和素材后重试' : queryError

  useEffect(() => {
    if (!polling || !remote) return
    let timer: number | undefined
    let activePoll = true
    let lastStatus: string | undefined
    async function poll() {
      if (!remote) return
      try {
        const local = remote.queued ? await api.getTask(remote.id) : null
        const job = remote.workbench ? await api.pollVideoWorkbenchJob(remote.id) : null
        const value = local ? {
          status: local.status === 'cancelled' ? 'CANCELED' : local.status.toUpperCase(),
          path: local.resultPaths[0], error: local.error,
        } : job ? {
          status: job.status === 'cancelled' ? 'CANCELED' : job.status.toUpperCase(),
          path: job.resultPath, error: job.error,
        } : await api.canvasVideoStatus(remote.providerId, remote.id)
        if (!activePoll) return
        setQueryError(job?.status === 'running' ? job.error ?? undefined : undefined)
        const missingOutput = value.status === 'SUCCEEDED' && !value.path
        const nextStatus = missingOutput ? 'FAILED' : value.status
        const finished = TERMINAL_STATES.includes(nextStatus)
        if (nextStatus !== lastStatus) {
          lastStatus = nextStatus
          patch({
            videoStatus: nextStatus,
            videoError: missingOutput ? '视频任务未返回可播放的文件' : value.error,
            ...(finished && data.videoRun && { videoRun: { ...data.videoRun, finishedAt: Date.now() } }),
            ...(value.path && !missingOutput && { resultPath: value.path, flowVideos: local?.resultPaths ?? [] }),
          }, false)
        }
        if (!finished) timer = window.setTimeout(poll, remote.workbench ? 10000 : 5000 + Math.random() * 750)
      } catch (error) {
        if (activePoll) setQueryError(error instanceof Error ? error.message : String(error))
      }
    }
    void poll()
    return () => { activePoll = false; window.clearTimeout(timer) }
  }, [polling, remote, refresh, data.videoRun, patch])

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  useEffect(() => { updateNodeInternals(id) }, [id, taskCard, data.resultPath, updateNodeInternals])

  function pickMedia() {
    if (keyframeMode) {
      data.pickCanvasImages?.(savedKeyframes, 2, videoKeyframes => patch({ videoKeyframes }), 'image')
      return
    }
    const kind = selectedMode === 'image' ? 'image' : 'media'
    const current = kind === 'media' ? saved : reference && saved.includes(reference) ? [reference] : []
    data.pickCanvasImages?.(current, kind === 'media' ? 50 : 1, paths => {
      const next = kind === 'media' ? paths : [...saved.filter(path => canvasFileKind(path) !== kind), ...paths]
      patch({
        videoMode: selectedMode === 'text' ? (caps.modes.includes('auto') ? 'auto' : 'image') : selectedMode,
        videoReference: null,
        videoReferences: [...new Set(next)],
      })
    }, kind)
  }

  function removeReference(path: string, button: HTMLButtonElement) {
    const next = button.closest('li')?.nextElementSibling?.querySelector<HTMLButtonElement>('.canvas-video-reference-remove')
    const focus = next ?? referencePicker.current
    focus?.focus({ preventScroll: true })
    if (keyframeMode) patch({ videoKeyframes: savedKeyframes.filter(item => item !== path) })
    else patch({ videoReference: null, videoReferences: saved.filter(item => item !== path) })
  }

  function run() {
    if (running) return
    void action.run(async () => {
      if (!active) throw new Error(VIDEO_PROVIDER_REQUIRED)
      if (!flow && !doubao && !yanzu && !isRunwayProvider(active)) {
        throw new Error(`当前平台「${active.name}」暂不支持在画布直接提交视频生成，请在 API 设置中选择 Runway 平台或前往左侧「视频工作台」提交。`)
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
      const effectiveKeyframes = [...new Set([...savedKeyframes, ...(effectiveConnected.image ?? [])])]
        .filter(path => canvasFileKind(path) === 'image').slice(0, 2)
      const effectivePrimary = effectiveReferences[0]
      const effectiveMultimodal = selectedMode === 'auto'
        && (effectiveReferences.length > 1 || Boolean(effectivePrimary && canvasFileKind(effectivePrimary) === 'audio'))
      const effectiveMode: CanvasVideoInput['mode'] = keyframeMode ? 'image'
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
          : effectiveReferences.find(path => canvasFileKind(path) === effectiveReferenceKind)

      if (flow && keyframeMode && !effectiveKeyframes.length) throw new Error('请选择首帧图片，尾帧可选')
      if (!flow && keyframeMode && effectiveKeyframes.length !== 2) throw new Error('请选择首帧和尾帧图片')
      if (effectiveMode !== 'text' && !effectiveReference) throw new Error('请连接或选择参考素材')
      if (effectiveMultimodal && !yanzu) {
        for (const kind of ['image', 'video', 'audio'] as const) {
          if (effectiveReferences.filter(path => canvasFileKind(path) === kind).length > REFERENCE_LIMITS[kind]) {
            throw new Error(`${REFERENCE_LABELS[kind]}最多可选 ${REFERENCE_LIMITS[kind]} 个，请移除多余的参考素材`)
          }
        }
      }
      const text = [effectiveUpstreamText?.trim(), data.request?.trim()].filter(Boolean).join('\n')
      if (!text) throw new Error('请输入视频提示词')
      const startedAt = Date.now()
      const videoRun = { model, startedAt }
      setNow(startedAt)
      setSubmitting(videoRun)
      setQueryError(undefined)
      try {
        if (yanzu) {
          const paths = keyframeMode ? effectiveKeyframes : selectedMode === 'auto'
            ? effectiveReferences : effectiveReference ? [effectiveReference] : []
          const job = await api.submitVideoWorkbenchJob({
            groupId: '', groupName: data.title || '画布视频', imagePaths: paths,
            providerId: active.id, model, prompt: text,
            params: {
              ratio: aspect, resolution, duration,
              ...(keyframeMode && { frameMode: 'both' }),
              ...(selectedMode === 'image' && yanzu.frames && model !== 'M-MiniMax-H3' && { frameMode: 'first' }),
              referenceSource: data.videoReferenceSource ?? 'auto',
              uploadToMediaStorage: data.videoUploadToMediaStorage ?? false,
            },
          })
          if (job.status === 'failed') throw new Error(job.error || '视频提交失败')
          patch({ videoTask: { providerId: active.id, id: job.id, workbench: true }, videoRun,
            videoStatus: 'PENDING', videoError: null }, false)
          return
        }
        if (flow || doubao) {
          const task = await api.createTask({
            kind: 'video', providerId: active.id, prompt: text, model,
            params: { video: { ratio: aspect, resolution, duration, count: doubao ? 1 : count, mode: keyframeMode ? 'frames' : 'ingredients' } },
            referencePaths: doubao ? (effectiveReference ? [effectiveReference] : []) : keyframeMode ? effectiveKeyframes : effectiveReferences,
          })
          void useWorkbench.getState().refreshTasks()
          patch({ videoTask: { providerId: active.id, id: task.id, queued: true }, videoRun,
            videoStatus: 'QUEUED', videoError: null }, false)
          return
        }
        const prompt = data.videoEnhancePrompt
          ? await optimizeCanvasPrompt('视频', canvasChatOptions(configured, data.textModel).selection, data.request ?? '', effectiveUpstreamText)
          : text
        const remoteId = await api.startCanvasVideo({
          providerId: active.id,
          mode: effectiveMode,
          model,
          ratio: ratioForApi,
          prompt: [prompt, data.videoLockCamera ? '固定镜头，保持相机位置、焦距和构图。' : ''].filter(Boolean).join('\n'),
          duration,
          ...(effectiveReference && { reference: effectiveReference }),
          ...(effectiveMultimodal && { references: effectiveReferences }),
          ...(keyframeMode && { lastFrame: effectiveKeyframes[1] }),
          referenceSource: data.videoReferenceSource,
          uploadToMediaStorage: data.videoUploadToMediaStorage ?? false,
        })
        patch({ videoTask: { providerId: active.id, id: remoteId }, videoRun, videoStatus: 'PENDING', videoError: null }, false)
      } catch (error) {
        patch({
          videoTask: null,
          videoRun: { ...videoRun, finishedAt: Date.now() },
          videoStatus: 'FAILED',
          videoError: error instanceof Error ? error.message : String(error),
        }, false)
      } finally {
        setSubmitting(undefined)
      }
    })
  }

  function resumeQuery() {
    setQueryError(undefined)
    setRefresh(value => value + 1)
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

  return <div className={['nx-node specialist-node-card canvas-advanced-node canvas-kind-video',
    placeholder && 'is-placeholder', taskCard && 'canvas-render-task-card', failed && 'has-failed', running && 'is-waiting']
    .filter(Boolean).join(' ')} aria-label="视频节点">
    <ArchivedConnectionPorts data={data} />
    <NodePorts inputs={ports.inputs} outputs={[]} labels={{ 'video-input': '提示词、图片、视频或音频' }} />
    <Handle type="source" position={Position.Right} id="video" title="输出视频"
      className={addVideoOutput ? 'xm-handle canvas-output-shortcut' : 'xm-handle canvas-comfy-unfilled-output'}>
        {addVideoOutput && data.onAddFromResult && <CanvasMagneticAddButton
          ariaLabel="从视频添加下游节点" onClick={event => {
            event.stopPropagation()
            const point = event.currentTarget.getBoundingClientRect()
            data.onAddFromResult?.(id, point.right + 24, point.top + point.height / 2, 'video')
          }} />}
    </Handle>

    {taskCard ? <>
      <button type="button" aria-label="删除视频节点" title="删除视频节点" className="node-close nodrag"
        onClick={() => data.onDelete?.(id)}><IconTrash size={12} /></button>
      {failed && <span className="canvas-render-task-state" aria-hidden="true">
        <IconImageTool tool="info" size={12} />运行失败{elapsed === undefined ? '' : ' · ' + elapsed + '秒'}
      </span>}
      {running && !queryError ? <div className="canvas-comfy-elapsed">
        <progress aria-label={status} /><span aria-hidden="true">{elapsed === undefined ? '' : elapsed + 's'}</span>
      </div> : <span className="canvas-render-task-icon"><IconX size={18} /></span>}
      <strong role="status">{status}</strong>
      <span className="canvas-render-task-model">{attempt?.model ?? data.imageModel?.model ?? model}</span>
      {fault && <div role="status" className="canvas-node-error nowheel" tabIndex={0}>{fault}</div>}
      {polling && remote?.queued && <button type="button" className="canvas-render-task-retry nodrag"
        title="已在网页提交的生成可能继续执行" onClick={() => void api.cancelTask(remote.id)
          .then(resumeQuery, e => setQueryError(String(e)))}>停止本地任务</button>}
      {polling && queryError && <button type="button" className="canvas-render-task-retry nodrag"
        onClick={resumeQuery}><IconRefresh size={16} />继续查询</button>}
      {(failed || cancelled) && <>
        <small>可修改参数后重新生成，结果会更新到当前节点</small>
        <button type="button" className="canvas-render-task-retry nodrag" disabled={action.busy}
          onClick={run}><IconRefresh size={16} />重新生成</button>
      </>}
      {data.resultPath && <button type="button" className="canvas-render-task-retry nodrag" disabled={files.busy}
        onClick={() => void files.run(() => api.openCanvasFile(data.resultPath!))}>打开上次成片</button>}
      <NodeError error={files.error || (!selected ? action.error : undefined)} />
    </> : <>
      <div className="nx-node-header"><span>{data.title}</span>
        <button type="button" aria-label="删除视频节点" title="删除视频节点" className="node-close nodrag"
          onClick={() => data.onDelete?.(id)}><IconTrash size={12} /></button>
      </div>
      <div className={`canvas-node-tools canvas-video-body nodrag nopan${data.cardSized ? ' nowheel' : ''}`}>
        {data.resultPath ? <>
          <NodeMedia key={data.resultPath} path={data.resultPath} />
          {data.flowVideos && data.flowVideos.length > 1 && (
            <div className="canvas-video-resolution-row" role="group" aria-label="切换视频结果">
              {data.flowVideos.map((path, index) => <button type="button" key={path}
                aria-pressed={path === data.resultPath} onClick={() => patch({ resultPath: path })}>{index + 1}</button>)}
            </div>
          )}
          <button type="button" disabled={files.busy} onClick={() => void files.run(async () => {
            await api.saveCanvasFiles([data.resultPath!])
          })}>保存 MP4</button>
          <NodeError error={files.error} />
        </> : <div className="paint-stage-box canvas-video-preview">
          <span className="paint-circle-icon"><IconImageTool tool="video" size={24} /></span>
          <strong>视频</strong><span>连接提示词或参考素材后生成视频</span>
        </div>}
      </div>
      {placeholder && <div className="nx-node-foot">连接提示词或图片、视频、音频参考后生成</div>}
    </>}

    {selected && <VideoComposerOverlay
      id={id}
      dragging={dragging}
      composerRef={composerRef}
      onBlur={event => {
        const next = event.relatedTarget as HTMLElement | null
        if (next && composerRef.current?.contains(next)) return
        if (composerRef.current?.querySelector(':is(dialog[open], [popover]:popover-open)')) return
        if (findOpen) return
        setExpandedPromptId(null)
      }}
    >
      <div className="composer-top-row">
        {visibleReferences.length > 0 && <VideoReferenceStrip paths={visibleReferences} linked={linked} keyframes={keyframeMode}
          onRemove={running ? undefined : removeReference} />}
        {!flow && !yanzu?.personal && visibleReferences.length > 0 && (
          <select className="canvas-video-option-pill nodrag" aria-label="视频参考图发送方式" disabled={running}
            title={data.videoReferenceSource === 'temp6789' ? '原图会上传到 6789，持链接者可查看，通常有效 72 小时'
              : '自有公网使用视频工作台配置中的地址前缀，请先上传同名图片'}
            value={data.videoUploadToMediaStorage ? 'saved' : data.videoReferenceSource ?? 'auto'}
            onChange={event => {
              const value = event.target.value
              patch({
                videoUploadToMediaStorage: value === 'saved',
                videoReferenceSource: value === 'temp6789' || value === 'publicUrl' ? value : 'auto',
              })
            }}>
            <option value="auto">跟随图床设置</option>
            <option value="saved">上传到已存图床</option>
            <option value="temp6789">6789 临时图床</option>
            <option value="publicUrl">自有公网</option>
          </select>
        )}
        <button ref={referencePicker} type="button" disabled={running || selectionLocked || !data.pickCanvasImages} onClick={pickMedia}>从画布选择</button>
      </div>
      {findOpen && <div className="paint-inline-find" role="search">
        <IconImageTool tool="search" size={13} />
        <input ref={findInputRef} type="search" aria-label="查找提示词内容" placeholder="查找提示词内容" autoFocus value={findQuery}
          onChange={event => { setFindQuery(event.target.value); setFindIndex(-1) }}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault()
              if (event.nativeEvent.isComposing || event.keyCode === 229) return
              jumpFind(event.shiftKey ? -1 : 1)
            }
            if (event.key === 'Escape') { event.stopPropagation(); setFindOpen(false) }
          }} />
        {findQuery.trim() && <output aria-live="polite">{findIndex >= 0 ? `${findIndex + 1}/` : ''}{findMatches.length}</output>}
        <button type="button" aria-label="上一个匹配" title="上一个匹配" disabled={!findMatches.length} onClick={() => jumpFind(-1)}>↑</button>
        <button type="button" aria-label="下一个匹配" title="下一个匹配" disabled={!findMatches.length} onClick={() => jumpFind(1)}>↓</button>
        <button type="button" aria-label="清空查找" title="清空查找" onClick={() => {
          setFindQuery(''); setFindIndex(-1); findInputRef.current?.focus()
        }}><IconImageTool tool="eraser" size={12} /></button>
        <button type="button" aria-label="关闭查找" title="关闭查找" onClick={() => setFindOpen(false)}>×</button>
      </div>}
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
      <CanvasPromptEditor
        textareaRef={promptInputRef}
        ariaLabel="视频提示词"
        placeholder="描述你想生成的视频画面和镜头运动…"
        value={data.request ?? ''}
        expanded={promptExpanded}
        forceExpanded={findOpen}
        onExpand={() => setExpandedPromptId(id)}
        onCollapse={() => setExpandedPromptId(null)}
        onChange={request => { patch({ request }); setFindIndex(-1) }}
        onSubmit={run}
        actions={<CanvasPromptActions mode="library" {...promptProps} />}
      />
      <div className="canvas-video-controls">
        <PaintPopover kind="model" label="视频模型与平台" title="视频模型" className="composer-pill-select canvas-video-model-trigger"
          panelClassName="canvas-video-model-panel"
          disabled={running} button={<><IconImageTool tool="video" size={13} /><span title={model}>{active ? model : '视频模型'}</span></>}>
          <CanvasModelChoices providers={providers} activeProvider={active} model={model}
            modelsFor={provider => modelsByProvider.get(provider.id) ?? []} platformLabel="视频平台" modelLabel="视频模型"
            onSelect={(providerId, nextModel) => patch({
              imageModel: { providerId, model: nextModel },
              ...(!flow && providers.some(p => p.id === providerId && p.transport === 'flow') && {
                videoMode: 'auto', videoDuration: 8, videoResolution: '720P', flowCount: 1,
              }),
            })} />

        </PaintPopover>
        <PaintPopover kind="count" label="生成模式" title="视频生成模式" className="composer-pill-select" disabled={running}
          panelClassName="canvas-video-mode-panel" button={<>
            <IconImageTool tool={VIDEO_MODES[selectedMode][1]} size={13} />{modeLabel(selectedMode)}
          </>}>
          <div className="canvas-video-mode-list" role="group" aria-label="视频生成模式">
            {caps.modes.map(modeKey => {
              const [, icon] = VIDEO_MODES[modeKey]
              return <button type="button" key={modeKey}
                aria-pressed={modeKey === selectedMode} onClick={event => {
                  patch({ videoMode: modeKey })
                  const dlg = event.currentTarget.closest<HTMLDialogElement>('dialog.paint-popover')
                  if (dlg) closeDialogOrPopover(dlg)
                }}><IconImageTool tool={icon} size={14} />{modeLabel(modeKey)}</button>
            })}
          </div>
        </PaintPopover>
        <PaintPopover kind="parameters" label="视频生成参数" title="生成参数"
          className="composer-pill-select" disabled={running}
          panelClassName="canvas-video-params-panel"
          button={<><IconImageTool tool="settings" size={13} />{aspect} · {resolution} · {duration}s{flow && ` · ×${count}`}</>}>
          <div className="canvas-video-params-sheet">
            {!flow && <div className="canvas-video-param-block">
              <span className="canvas-video-param-label">生成方式</span>
              <div className="canvas-video-segmented" role="group" aria-label="生成方式">
                {(['text', 'image'] as const).map(method => <button key={method} type="button"
                  aria-pressed={(selectedMode === 'text' ? 'text' : 'image') === method}
                  onClick={() => patch({ videoMode: method })}>{VIDEO_MODES[method][0]}</button>)}
              </div>
            </div>}
            <div className="canvas-video-param-block">
              <span className="canvas-video-param-label">比例</span>
              <div className="canvas-video-aspect-grid" style={flow ? { gridTemplateColumns: '1fr 1fr' } : undefined} role="group" aria-label="视频比例">
                {caps.aspects.map(option => <button key={option} type="button"
                  aria-pressed={option === aspect}
                  onClick={() => {
                    const [w, h] = option.split(':').map(Number)
                    const isVert = Boolean(w && h && h > w)
                    const pair = VIDEO_RESOLUTION_SIZES[resolution] ?? VIDEO_RESOLUTION_SIZES['720P']
                    patch({ videoAspect: option, videoRatio: pair[isVert ? 1 : 0] })
                  }}>
                  <span className="canvas-video-aspect-glyph" style={aspectGlyphSize(option)} aria-hidden="true" />
                  <span>{option}</span>
                </button>)}
              </div>
            </div>
            <div className="canvas-video-param-block">
              <span className="canvas-video-param-label">清晰度</span>
              <div className="canvas-video-resolution-row" role="group" aria-label="清晰度">
                {caps.resolutions.map(res => <button key={res} type="button"
                  aria-pressed={res === resolution}
                  onClick={() => patch({ videoResolution: res })}>{flow ? res.toLowerCase() : res}</button>)}
              </div>
            </div>
            <div className="canvas-video-param-block">
              <div className="canvas-video-duration-head">
                <span className="canvas-video-param-label">时长</span>
                <div className="canvas-video-duration-stepper">
                  <button type="button" aria-label="缩短时长" disabled={duration <= caps.minDuration}
                    onClick={() => changeDuration(durationIndex - 1)}>−</button>
                  <strong>{duration} <small>s</small></strong>
                  <button type="button" aria-label="延长时长" disabled={duration >= caps.maxDuration}
                    onClick={() => changeDuration(durationIndex + 1)}>+</button>
                </div>
              </div>
              <input className="canvas-video-duration-slider" type="range" aria-label="视频时长（秒）"
                min={yanzu ? 0 : caps.minDuration} max={yanzu ? yanzu.durations.length - 1 : caps.maxDuration}
                step={1} value={durationIndex} aria-valuetext={`${duration} 秒`}
                onChange={event => changeDuration(event.target.valueAsNumber)} />
              <div className="canvas-video-duration-ticks" aria-hidden="true">
                {caps.ticks.map(tick => <span key={tick}>{tick}s</span>)}
              </div>
            </div>
            {flow ? <div className="canvas-video-param-block">
              <span className="canvas-video-param-label">生成数量</span>
              <div className="canvas-video-resolution-row" role="group" aria-label="生成数量">
                {[1, 2, 3, 4].map(n => <button key={n} type="button" aria-pressed={count === n}
                  onClick={() => patch({ flowCount: n })}>×{n}</button>)}
              </div>
              <small>生成将使用账号点数，实际费用以 Flow 页面为准。</small>
            </div> : <div className="canvas-video-sound-row">
              {doubao ? <small>生成 1 条视频，仅请求使用免费额度。</small> : <><span>声音</span><small>当前平台不支持切换</small></>}
            </div>}
          </div>
        </PaintPopover>
        {caps.showOptions && <PaintPopover kind="parameters" label="生成选项" title="生成选项" className="composer-pill-select" disabled={running}
          panelClassName="canvas-video-options-panel" button={<><IconImageTool tool="settings" size={13} />生成选项</>}>
          <div className="canvas-video-options-pills">
            <label className="canvas-video-option-pill"><input type="checkbox" checked={data.videoEnhancePrompt ?? false}
              onChange={event => patch({ videoEnhancePrompt: event.target.checked })} />提示词增强</label>
            <label className="canvas-video-option-pill"><input type="checkbox" checked={resolution !== '720P'}
              disabled={!caps.resolutions.some(res => res !== '720P')}
              onChange={event => patch({ videoResolution: event.target.checked ? (caps.resolutions.find(res => res !== '720P') ?? resolution) : '720P' })} />高清</label>
            <label className="canvas-video-option-pill"><input type="checkbox" checked={data.videoLockCamera ?? false}
              onChange={event => patch({ videoLockCamera: event.target.checked })} />镜头固定</label>
            <label className="canvas-video-option-pill"><input type="checkbox" checked={data.videoWatermark ?? false}
              onChange={event => patch({ videoWatermark: event.target.checked })} />水印</label>
            <label className="canvas-video-option-pill"><input type="checkbox" checked={data.videoTrustedAssets ?? false}
              onChange={event => patch({ videoTrustedAssets: event.target.checked })} />可信素材模式</label>
          </div>
        </PaintPopover>}
        <div className="row composer-actions">
          <button type="button" className={`composer-icon-btn${findOpen ? ' is-active' : ''}`}
            aria-label="查找提示词内容" aria-expanded={findOpen} title="查找提示词内容"
            onClick={() => {
              setFindOpen(open => {
                const next = !open
                if (next) {
                  setExpandedPromptId(id)
                  window.setTimeout(() => findInputRef.current?.focus(), 0)
                }
                return next
              })
            }}>
            <IconImageTool tool="search" size={16} />
          </button>
          <CanvasPromptActions mode="optimize" {...promptProps} />
          <button type="button" className="composer-go-btn canvas-video-run" aria-label={running ? '视频生成中' : '运行（Ctrl/Cmd + Enter）'}
            title={running ? '视频生成中' : '运行（Ctrl/Cmd + Enter）'} disabled={action.busy || running} onClick={run}>
            <IconImageTool tool="generate" size={21} />
          </button>
        </div>
      </div>
      <NodeError error={action.error} />
    </VideoComposerOverlay>}
    {!placeholder && minimum && selected && data.onFirstResize && data.onSizeChange &&
      <CanvasNodeResize id={id} minimum={minimum} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}
