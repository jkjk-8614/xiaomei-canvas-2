import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { api, type CanvasVideoProbe } from '../../../api'
import { useVideoTools } from './useVideoTools'
import {
  IconArrowRight,
  IconCheck,
  IconChevronDown,
  IconEdit,
  IconGear,
  IconImageTool,
  IconTrash,
  IconUpload,
  IconX,
} from '../../../components/NavIcons'
import { ProviderSelectOptions } from '../../../components/ProviderSelectOptions'
import { pickDefaultBreakdownSelection } from './breakdownSelection'
import { useWorkbench } from '../../../store'
import { ArchivedConnectionPorts } from '../media/CanvasImportedMedia'
import { CanvasNodeResize, type CanvasNodeResizeData } from '../graph/CanvasNodeResize'
import {
  NodeError,
  NodeMedia,
  NodePorts, ShotOutputs,
  type ConnectedInputs,
  type ModelConfig,
  type NodePatch,
  type PickCanvasImages,
} from '../graph/CanvasNodeTools'
import { type Table, useNodeAction } from '../graph/canvasNodeData'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import { type StoryboardState } from './storyboard/types'
import { VideoBreakdownResultView } from './CanvasVideoBreakdownResult'
import {
  breakdownTime,
  breakdownToMultiTable,
  breakdownToStoryboardState,
  DEFAULT_VIDEO_BREAKDOWN_SYSTEM_PROMPT,
  formatFileSizeShort,
  missingVideoInput,
  normalizeBreakdownDimensions,
  normalizeBreakdownPreset,
  normalizeBreakdownProtocol,
  parseVideoBreakdownMarkdown,
  usesVideoFrames,
  VIDEO_BREAKDOWN_DIMENSIONS,
  VIDEO_BREAKDOWN_PRESETS,
  VIDEO_BREAKDOWN_PROTOCOLS,
  type VideoBreakdownDimension,
  type VideoBreakdownPreset,
  type VideoBreakdownProtocol,
  needsVideoToolInstall,
} from './videoBreakdownModel'

export type VideoBreakdownNodeData = Record<string, unknown> & CanvasNodeResizeData & {
  title?: string
  connected?: ConnectedInputs
  slotPaths?: ConnectedInputs
  upstreamText?: string
  upstreamWaitingLabel?: string
  pendingUpstreamNames?: string[]
  textModel?: ModelConfig
  breakdownDimensions?: VideoBreakdownDimension[]
  breakdownProtocol?: VideoBreakdownProtocol
  breakdownPreset?: VideoBreakdownPreset
  customPrompt?: string
  breakdownSystemPrompt?: string
  outputText?: string
  reasoningText?: string
  thinkingActive?: boolean
  breakdownError?: string
  breakdownRun?: { status: 'succeeded' | 'failed' | 'cancelled'; seconds: number }
  breakdownProgress?: string
  breakdownStartedAt?: number
  activeRunId?: string
  breakdownRunSignature?: string
  resultCollapsed?: boolean
  running?: boolean
  onRunVideoBreakdown?: (id: string) => void
  onCancelVideoBreakdown?: (id: string) => void
  onSpawnStoryboardFromBreakdown?: (id: string, story: StoryboardState, shotCount: number) => void
  onSpawnBreakdownMedia?: (id: string, path: string, label: string, video: boolean) => void
  onSpawnTableFromBreakdown?: (id: string, table: Table, rowCount: number) => void
  onChange?: (id: string, patch: Record<string, unknown>, undoable?: boolean) => void
  onDelete?: (id: string) => void
  onAddFromResult?: (id: string, x: number, y: number, sourceHandle?: string) => void
  pickCanvasImages?: PickCanvasImages
}

function DimensionIcon({ id }: { id: VideoBreakdownDimension }) {
  if (id === 'storyboard') return <IconImageTool tool="grid" size={13} />
  if (id === 'motion') {
    return (
      <svg
        width={13}
        height={13}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 17c3.5-7 7.5-10 12-10h5" />
        <path d="m16 3 4 4-4 4" />
        <circle cx="6.5" cy="17.5" r="2.2" />
      </svg>
    )
  }
  return (
    <svg
      width={13}
      height={13}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2" />
    </svg>
  )
}

export function CanvasVideoBreakdownNode({
  id,
  data,
  selected,
}: {
  id: string
  data: VideoBreakdownNodeData
  selected: boolean
}) {
  const providers = useWorkbench((state) => state.providers)
  const pushToast = useWorkbench((state) => state.pushToast)
  const previewCache = useWorkbench((state) => state.canvasPreviewCache)
  const ensureCanvasPreview = useWorkbench((state) => state.ensureCanvasPreview)
  const localAction = useNodeAction()

  const settingsRef = useRef<HTMLDivElement>(null)
  const resultToolbarRef = useRef<HTMLDivElement>(null)
  const resultTextareaRef = useRef<HTMLTextAreaElement>(null)
  const resultSurfaceRef = useRef<HTMLDivElement>(null)
  const seekNonceRef = useRef(0)

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [downloadFailed, setDownloadFailed] = useState(false)
  const tools = useVideoTools()
  const [playingPath, setPlayingPath] = useState<string | null>(null)
  const [seekRequest, setSeekRequest] = useState<{ seconds: number; token: number } | null>(null)
  const [editingResultState, setEditingResultState] = useState(false)
  const [copiedFeedback, setCopiedFeedback] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [probeState, setProbeState] = useState<{
    path: string
    info: CanvasVideoProbe | null
    error: string | null
  } | null>(null)
  const [clockTick, setClockTick] = useState(() => Date.now())

  const patch: NodePatch = (change, undoable) => data.onChange?.(id, change, undoable)

  const connectedVideos = data.connected?.video ?? []
  const localVideos = data.slotPaths?.video ?? []
  const activeVideoPath = connectedVideos[0] ?? localVideos[0] ?? ''
  const isLinkedVideo = connectedVideos.length > 0

  const dimensions = useMemo(
    () => normalizeBreakdownDimensions(data.breakdownDimensions),
    [data.breakdownDimensions],
  )
  const protocol = normalizeBreakdownProtocol(data.breakdownProtocol)
  const preset = normalizeBreakdownPreset(data.breakdownPreset)
  const customPrompt = typeof data.customPrompt === 'string' ? data.customPrompt : ''
  const systemPromptOverride =
    typeof data.breakdownSystemPrompt === 'string'
      ? data.breakdownSystemPrompt
      : DEFAULT_VIDEO_BREAKDOWN_SYSTEM_PROMPT
  const hasCustomSystemPrompt = systemPromptOverride.trim() !== DEFAULT_VIDEO_BREAKDOWN_SYSTEM_PROMPT.trim()

  const chatSelection = useMemo(
    () => pickDefaultBreakdownSelection(providers, data.textModel),
    [providers, data.textModel],
  )
  const activeProvider = chatSelection.providers.find(
    (item) => item.id === chatSelection.selection.providerId,
  )
  const availableModels = activeProvider?.models ?? []
  const selectedModel = chatSelection.selection.model
  const sampling = usesVideoFrames(protocol, selectedModel)

  const outputText = typeof data.outputText === 'string' ? data.outputText : ''
  const reasoningText = typeof data.reasoningText === 'string' ? data.reasoningText : ''
  const running = Boolean(data.running)
  const resultCollapsed = Boolean(data.resultCollapsed)
  const playing = Boolean(activeVideoPath && playingPath === activeVideoPath)
  const editingResult = !running && editingResultState
  const probe = probeState?.path === activeVideoPath ? probeState.info : null
  const probeError = probeState?.path === activeVideoPath ? probeState.error : null
  const probeUnavailable = needsVideoToolInstall(probeError)
  const needsProbe = sampling && probeUnavailable
  const isPortraitVideo = Boolean(probe && probe.height > probe.width)
  const elapsedSeconds = running
    ? Math.max(
        0,
        Math.floor(
          (clockTick - (typeof data.breakdownStartedAt === 'number' ? data.breakdownStartedAt : clockTick)) / 1000,
        ),
      )
    : 0

  const parsedResult = useMemo(
    () => (outputText.trim() ? parseVideoBreakdownMarkdown(outputText) : null),
    [outputText],
  )
  const isMissingVideo = !running && Boolean(outputText.trim()) && missingVideoInput(outputText)

  const posterUrl = activeVideoPath ? previewCache[activeVideoPath]?.url : undefined

  useEffect(() => {
    if (!activeVideoPath) return
    let active = true
    void ensureCanvasPreview(activeVideoPath, 'video')
    void api
      .canvasVideoProbe(activeVideoPath)
      .then((info) => {
        if (active) setProbeState({ path: activeVideoPath, info, error: null })
      })
      .catch((err) => {
        if (active) {
          setProbeState({
            path: activeVideoPath,
            info: null,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      })
    return () => {
      active = false
    }
  }, [activeVideoPath, ensureCanvasPreview, tools.revision])

  const lastInstall = useRef(tools.revision)
  useEffect(() => {
    if (lastInstall.current === tools.revision) return
    lastInstall.current = tools.revision
    if (needsVideoToolInstall(data.breakdownError)) {
      data.onChange?.(id, { breakdownError: undefined }, false)
    }
  }, [tools.revision, data, id])

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setClockTick(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])

  useEffect(() => {
    if (!settingsOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (!settingsRef.current?.contains(event.target as Node)) setSettingsOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSettingsOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [settingsOpen])

  useEffect(() => {
    if (editingResult) {
      resultTextareaRef.current?.focus({ preventScroll: true })
    }
  }, [editingResult])

  useEffect(() => {
    if (!copiedFeedback) return
    const timer = window.setTimeout(() => setCopiedFeedback(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copiedFeedback])

  function announce(msg: string) {
    setStatusMessage(msg)
  }

  function toggleDimension(dim: VideoBreakdownDimension) {
    if (running) return
    const has = dimensions.includes(dim)
    if (has && dimensions.length === 1) {
      announce('至少保留 1 个拆解维度')
      return
    }
    const next = has ? dimensions.filter((item) => item !== dim) : [...dimensions, dim]
    patch({ breakdownDimensions: next })
  }

  function pickLocalVideo() {
    void localAction.run(async () => {
      const picked = await api.pickCanvasFiles(false)
      const video = picked.find((path) => canvasFileKind(path) === 'video')
      if (!picked.length) return
      if (!video) throw new Error('请选择 MP4、MOV、WebM 或 MKV 视频文件')
      setPlayingPath(null)
      setSeekRequest(null)
      patch({ slotPaths: { ...data.slotPaths, video: [video] }, breakdownError: undefined })
    })
  }

  function pickCanvasVideo() {
    if (!data.pickCanvasImages) {
      pickLocalVideo()
      return
    }
    data.pickCanvasImages(
      localVideos,
      1,
      (paths) => {
        const video = paths.find((path) => canvasFileKind(path) === 'video')
        if (video) {
          setPlayingPath(null)
          setSeekRequest(null)
          patch({ slotPaths: { ...data.slotPaths, video: [video] }, breakdownError: undefined })
        }
      },
      'video',
    )
  }

  function handleRunOrStop() {
    if (running) {
      data.onCancelVideoBreakdown?.(id)
      return
    }
    if (needsProbe || (showInstall && tools.installing)) return
    setSettingsOpen(false)
    setEditingResultState(false)
    setClockTick(Date.now())
    data.onRunVideoBreakdown?.(id)
  }

  function handleSeekVideo(seconds: number) {
    if (!activeVideoPath) return
    seekNonceRef.current += 1
    setPlayingPath(activeVideoPath)
    setSeekRequest({ seconds, token: seekNonceRef.current })
  }

  function handleCustomPromptKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      event.preventDefault()
      if (!running) handleRunOrStop()
    }
  }

  function handleToolbarKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if ('focusGroup' in HTMLElement.prototype) return
    const container = resultToolbarRef.current
    if (!container) return
    const buttons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('button:not([disabled])'),
    )
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (currentIndex === -1 || !buttons.length) return
    let nextIndex = -1
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % buttons.length
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + buttons.length) % buttons.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = buttons.length - 1
    if (nextIndex >= 0) {
      event.preventDefault()
      buttons[nextIndex]?.focus()
    }
  }

  function stopIfScrollbarHit(
    event: ReactMouseEvent<HTMLDivElement> | ReactPointerEvent<HTMLDivElement>,
  ) {
    const el = event.currentTarget
    if (el.scrollHeight <= el.clientHeight + 1) return
    const rect = el.getBoundingClientRect()
    const scale = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1
    const innerRight = rect.left + el.clientWidth * scale
    if (event.clientX >= innerRight) event.stopPropagation()
  }

  async function copyOutput() {
    if (!outputText.trim()) return
    try {
      await navigator.clipboard.writeText(outputText.trim())
      setCopiedFeedback(true)
      announce('拉片分镜内容已复制')
      pushToast({ title: '已复制拉片结果', body: '分镜内容已写入剪贴板', tone: 'success' })
    } catch {
      announce('复制失败，请手动选中复制')
    }
  }

  function sendToStoryboard() {
    if (!outputText.trim() || !parsedResult) return
    const story = breakdownToStoryboardState(parsedResult, outputText, probe)
    const shotCount = story.modes.film.items.length
    data.onSpawnStoryboardFromBreakdown?.(id, story, shotCount)
    announce(shotCount > 0 ? `已生成 ${shotCount} 个影视分镜` : '已发送到智能分镜工坊节点')
  }

  function sendToTable() {
    if (!outputText.trim() || !parsedResult) return
    const table = breakdownToMultiTable(parsedResult, outputText)
    data.onSpawnTableFromBreakdown?.(id, table, table.rows.length)
    announce(`已生成 ${table.rows.length} 行分镜表格`)
  }

  const sourceMatches = Boolean(activeVideoPath && (!data.breakdownSourcePath || data.breakdownSourcePath === activeVideoPath))
  function extractShot(start: number, end: number, mode: 'frame' | 'clip', title: string) {
    void localAction.run(async () => {
      const path = await api.canvasVideoSegment(activeVideoPath, [start, end], mode)
      const detail = mode === 'clip'
        ? `片段 ${breakdownTime(start)}—${breakdownTime(end)}`
        : `关键帧 ${breakdownTime((start + end) / 2)}`
      data.onSpawnBreakdownMedia?.(id, path, `${title} · ${detail}`, mode === 'clip')
    })
  }

  const showMusicNoAudioHint = dimensions.includes('music') && probe !== null && !probe.hasAudio
  const hasResultSection = running || Boolean(outputText.trim()) || Boolean(reasoningText.trim())
  const shotCount = parsedResult?.shots.length ?? 0
  const combinedError = localAction.error || (typeof data.breakdownError === 'string' ? data.breakdownError : '')
  const installError = needsVideoToolInstall(combinedError)
  const showInstall = !running && (probeUnavailable || installError)
  const runDisabled = !running && (needsProbe || (showInstall && tools.installing) || !activeProvider || !selectedModel.trim())
  const providerIsNotHttp = Boolean(activeProvider && activeProvider.transport !== 'http')
  const showExportFooter = (!activeVideoPath || sourceMatches) && !running && !isMissingVideo && !resultCollapsed && Boolean(outputText.trim())

  const incomplete = data.breakdownRun?.status === 'failed' || data.breakdownRun?.status === 'cancelled'
  const resultTone = running ? 'is-live' : isMissingVideo || incomplete ? 'is-warn' : 'is-ready'
  const resultSummaryText = running
    ? (data.breakdownProgress || '读取视频') + ' · ' + elapsedSeconds + 's'
    : incomplete ? '分析未完成 · 已保留内容' : isMissingVideo
      ? '未读取到视频画面'
      : shotCount > 0
        ? `${shotCount} 个镜头 · ${outputText.trim().length} 字`
        : `已完成 · ${outputText.trim().length} 字`

  return (
    <div
      className={`nx-node specialist-node-card canvas-video-breakdown-card${hasResultSection ? ' has-output' : ''}${selected ? ' is-selected' : ''}${running ? ' is-running' : ''}${isMissingVideo ? ' has-warning' : ''}`}
      style={shotCount ? { minHeight: Math.max(388, (shotCount + 1) * 30 + 24) } : undefined}
      aria-label="逐帧拉片节点"
    >
      <ArchivedConnectionPorts data={data} />
      {!!shotCount && <ShotOutputs id={id} titles={parsedResult!.shots.map(shot => shot.title + ' · ' + shot.timeRange)} />}
      <NodePorts
        inputs={['video']}
        outputs={shotCount ? [] : ['prompt']}
        labels={{ video: '视频', prompt: '分镜文本' }}
        separateOutputShortcut
        onAddImageOutput={
          selected && data.onAddFromResult
            ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle)
            : undefined
        }
      />

      <div className="canvas-vb-top-label" title="按住拖动移动节点">
        <span className="canvas-vb-top-title">
          <IconImageTool tool="videoBreakdown" size={14} />
          <span>{data.title || '逐帧拉片'}</span>
        </span>
        <button
          type="button"
          className="node-close canvas-vb-delete nodrag"
          aria-label="删除逐帧拉片节点"
          title="删除逐帧拉片节点"
          onClick={() => data.onDelete?.(id)}
        >
          <IconTrash size={12} />
        </button>
      </div>

      <div className={`canvas-vb-body nodrag nopan${hasResultSection ? ' has-result' : ''}`}>
        <div className={`canvas-vb-layout${hasResultSection ? ' has-result' : ''}`}>
          <div className="canvas-vb-left-col">
          <div ref={settingsRef}>
            <div className="canvas-vb-heading">
              <IconImageTool tool="videoBreakdown" size={17} /><strong>逐帧拉片</strong>
              <button type="button" className="canvas-vb-model-badge" aria-expanded={settingsOpen}
                title={selectedModel || '选择分析模型'} onClick={() => setSettingsOpen(!settingsOpen)}>
                {selectedModel || '选择模型'}
              </button>
              <button
                type="button"
                className={`canvas-vb-gear-btn${settingsOpen ? ' is-open' : ''}${hasCustomSystemPrompt ? ' has-custom' : ''}`}
                aria-label="专家指令与平台设置"
                aria-expanded={settingsOpen}
                title="切换 API 平台或自定义系统提示词"
                onClick={() => setSettingsOpen((open) => !open)}
              >
                <IconGear size={14} />
                {hasCustomSystemPrompt && <span className="canvas-vb-config-dot" aria-hidden="true" />}
              </button>
            </div>
            {settingsOpen && (
              <div className="canvas-vb-settings-popover nowheel" role="region" aria-label="拉片专家提示词设置">
                <div className="canvas-vb-settings-head">
                  <strong>拉片设置</strong>
                  <div className="canvas-vb-settings-head-actions">
                    <button
                      type="button"
                      disabled={running || !hasCustomSystemPrompt}
                      onClick={() => patch({ breakdownSystemPrompt: DEFAULT_VIDEO_BREAKDOWN_SYSTEM_PROMPT })}
                    >
                      恢复默认
                    </button>
                    <button
                      type="button"
                      className="canvas-vb-settings-close"
                      aria-label="关闭设置"
                      onClick={() => setSettingsOpen(false)}
                    >
                      <IconX size={12} />
                    </button>
                  </div>
                </div>
                <label className="canvas-vb-settings-provider">
                  <span>API 平台（视频直传需 HTTP 接口）</span>
                  <select
                    aria-label="API 平台"
                    value={chatSelection.selection.providerId ?? ''}
                    disabled={!chatSelection.providers.length || running}
                    onChange={(event) => {
                      const nextProvider = chatSelection.providers.find((p) => p.id === event.target.value)
                      if (nextProvider) {
                        const preferred =
                          nextProvider.models.find((m) => m.toLowerCase().includes('gemini')) ??
                          nextProvider.models[0] ??
                          ''
                        patch({ textModel: { providerId: nextProvider.id, model: preferred } })
                      }
                    }}
                  >
                    {!chatSelection.providers.length && <option value="">请先在 API 设置添加平台</option>}
                    <ProviderSelectOptions providers={chatSelection.providers} />
                  </select>
                </label>
              <div className="canvas-vb-model-slot">
                {availableModels.length > 0 ? (
                  <select
                    className="canvas-vb-select is-model"
                    aria-label="视频分析模型"
                    title={activeProvider ? `${activeProvider.name} · ${selectedModel}` : selectedModel}
                    value={selectedModel}
                    disabled={!activeProvider || running}
                    onChange={(event) =>
                      patch({ textModel: { providerId: activeProvider?.id, model: event.target.value } })
                    }
                  >
                    {availableModels.map((modelName) => (
                      <option key={modelName} value={modelName}>
                        {modelName}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    className="canvas-vb-model-input"
                    aria-label="视频分析模型"
                    placeholder="输入模型名称"
                    value={selectedModel}
                    disabled={!activeProvider || running}
                    onChange={(event) =>
                      patch({ textModel: { providerId: activeProvider?.id, model: event.target.value } })
                    }
                  />
                )}
              </div>

            <textarea
              className="canvas-vb-prompt-input nowheel"
              aria-label="自定义 Prompt（可选）"
              placeholder="补充分析重点（可选），Ctrl+Enter 运行"
              rows={1}
              value={customPrompt}
              disabled={running}
              onChange={(event) => patch({ customPrompt: event.target.value })}
              onKeyDown={handleCustomPromptKeyDown}
            />

            <div className="canvas-vb-config-row">
              <label className="canvas-vb-inline-field" title="选择专业分析侧重预设">
                <span>预设</span>
                <select
                  className="canvas-vb-select is-compact"
                  aria-label="拉片预设"
                  value={preset}
                  disabled={running}
                  onChange={(event) => patch({ breakdownPreset: event.target.value as VideoBreakdownPreset })}
                >
                  {VIDEO_BREAKDOWN_PRESETS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.shortLabel}
                    </option>
                  ))}
                </select>
              </label>

              <label
                className="canvas-vb-inline-field"
                title={VIDEO_BREAKDOWN_PROTOCOLS.find((p) => p.id === protocol)?.hint}
              >
                <span>协议</span>
                <select
                  className="canvas-vb-select is-protocol"
                  aria-label="视频直传协议"
                  value={protocol}
                  disabled={running}
                  onChange={(event) => patch({ breakdownProtocol: event.target.value as VideoBreakdownProtocol })}
                >
                  {VIDEO_BREAKDOWN_PROTOCOLS.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>

            </div>
                <label className="canvas-vb-segment-toggle">
                  <input type="checkbox" checked={data.breakdownSegmented !== false} disabled={running}
                    onChange={event => patch({ breakdownSegmented: event.target.checked })} />
                  本地切镜并分段分析（可能多次调用模型）
                </label>
                <label className="canvas-vb-settings-field">
                  <span>专家系统提示词（默认已内置完整分镜规范）</span>
                  <textarea
                    disabled={running}
                    rows={3}
                    value={systemPromptOverride}
                    onChange={(event) => patch({ breakdownSystemPrompt: event.target.value })}
                  />
                </label>
              </div>
            )}
          </div>
          <div className="canvas-vb-section-head">
            <span className="canvas-vb-label" title={activeVideoPath}>视频素材</span>
        {probe && (
          <span
            className="canvas-vb-meta-pill"
            title={`${probe.width}×${probe.height}${probe.fps ? ` · ${probe.fps}fps` : ''} · ${formatFileSizeShort(probe.fileSizeBytes)}`}
          >
            {probe.durationFormatted.split('.')[0]} · {probe.width} × {probe.height}
            {probe.hasAudio ? '' : ' · 无音轨'}
          </span>
        )}
          </div>
          <div className={`canvas-vb-stage${activeVideoPath ? ' has-video' : ''}${isPortraitVideo ? ' is-portrait' : ''}`}>
            {activeVideoPath ? (
              playing || !posterUrl ? (
                <div className="canvas-vb-player-wrap">
                  <NodeMedia
                    key={activeVideoPath}
                    path={activeVideoPath}
                    inline
                    play={playing}
                    seekRequest={seekRequest}
                  />
                  {posterUrl && (
                    <button
                      type="button"
                      className="canvas-vb-close-player"
                      aria-label="收起视频播放"
                      title="返回封面视图"
                      onClick={() => {
                        setPlayingPath(null)
                        setSeekRequest(null)
                      }}
                    >
                      <IconX size={12} />
                    </button>
                  )}
                </div>
              ) : (
                <div className="canvas-vb-poster-wrap">
                  {isPortraitVideo && (
                    <img
                      src={posterUrl}
                      alt=""
                      aria-hidden="true"
                      className="canvas-vb-poster-backdrop"
                      draggable={false}
                    />
                  )}
                  <img
                    src={posterUrl}
                    alt={fileName(activeVideoPath)}
                    className={`canvas-vb-poster${isPortraitVideo ? ' is-contain' : ''}`}
                    draggable={false}
                  />
                  <button
                    type="button"
                    className="canvas-vb-play-overlay"
                    aria-label="预览播放视频"
                    title="播放视频预览"
                    onClick={() => setPlayingPath(activeVideoPath)}
                  >
                    <IconImageTool tool="play" size={18} />
                  </button>
                </div>
              )
            ) : (
              <div className="canvas-vb-empty">
                <span className="canvas-vb-empty-icon" aria-hidden="true">
                  <IconImageTool tool="videoBreakdown" size={20} />
                </span>
                <p>连接左侧视频节点，或选择素材开始逐帧拉片</p>
                <div className="canvas-vb-empty-actions">
                  <button type="button" onClick={pickCanvasVideo} disabled={localAction.busy}>
                    从画布选择
                  </button>
                  <button type="button" onClick={pickLocalVideo} disabled={localAction.busy}>
                    <IconUpload size={13} />
                    本地视频
                  </button>
                </div>
              </div>
            )}

            {activeVideoPath && !isLinkedVideo && !running && !playing && (
              <div className="canvas-vb-stage-actions">
                <button type="button" onClick={pickLocalVideo} title="更换本地视频">
                  更换
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlayingPath(null)
                    setSeekRequest(null)
                    patch({ slotPaths: { ...data.slotPaths, video: [] } })
                  }}
                  title="清空已选视频"
                >
                  清空
                </button>
              </div>
            )}
          </div>

          {/* 拆解维度 */}
          <div className="canvas-vb-section">
            <div className="canvas-vb-section-head">
              <span className="canvas-vb-label">拆解维度</span>
              {showInstall ? null : probeError && activeVideoPath ? (
                <span className="canvas-vb-subtle-note" title={probeError}>
                  无法读取视频信息
                </span>
              ) : data.breakdownSegmented !== false && activeVideoPath ? (
                <span className="canvas-vb-subtle-note" title="可在设置中关闭本地切镜，切换为单次分析">
                  {sampling ? '抽帧无声音 · ' : ''}分段可能多次调用模型
                </span>
              ) : sampling ? (
                <span className="canvas-vb-subtle-note">单次抽取 12 帧，不含音轨</span>
              ) : null}
            </div>
            <div className="canvas-vb-dimensions" role="group" aria-label="拆解维度">
              {VIDEO_BREAKDOWN_DIMENSIONS.map((item) => {
                const pressed = dimensions.includes(item.id)
                const mutedBySampling = item.id === 'music' && sampling
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`canvas-vb-dim-btn${mutedBySampling ? ' is-limited' : ''}`}
                    aria-pressed={pressed}
                    title={mutedBySampling ? '当前为抽帧估算模式，不包含音轨分析' : item.hint}
                    disabled={running}
                    onClick={() => toggleDimension(item.id)}
                  >
                    <DimensionIcon id={item.id} />
                    <span>{item.label}</span>
                  </button>
                )
              })}
            </div>
            {showMusicNoAudioHint && (
              <p className="canvas-vb-inline-note" role="status">
                <IconImageTool tool="info" size={12} />
                <span>该视频无音轨，输出时将标注无音轨且不编造音频内容。</span>
              </p>
            )}
          </div>

          {/* 上游待运行提示 */}
          {(data.upstreamWaitingLabel || (data.pendingUpstreamNames && data.pendingUpstreamNames.length > 0)) && (
            <div className="canvas-vb-upstream-banner" role="status">
              <IconImageTool tool="flow" size={13} />
              <span>
                {data.upstreamWaitingLabel
                  ? data.upstreamWaitingLabel
                  : `上游「${data.pendingUpstreamNames!.join(' → ')}」待运行，开始时将先执行上游`}
              </span>
            </div>
          )}

          {showInstall && (
            <div className="canvas-vb-inline-note is-warn canvas-vb-install nodrag" role="status">
              <strong>{!tools.installing ? '请安装 FFmpeg（含 FFprobe）'
                : tools.percent === 100 ? '正在校验并安装 FFmpeg…'
                : `正在下载 FFmpeg · ${tools.percent}%`}</strong>
              <span>下载 Gyan Windows 版（约 114 MB），仅供小美画布使用。无需配置环境变量或重启。</span>
              {!tools.installing && (
                <button type="button" className="canvas-vb-install-action" onClick={() => void tools.install()}>
                  {tools.error ? '重试安装' : '一键安装 FFmpeg'}
                </button>
              )}
              {!tools.installing && tools.error && (
                <>
                  <span>{tools.error}</span>
                  <button type="button" onClick={() => {
                    setDownloadFailed(false)
                    void api.openExternalUrl('https://ffmpeg.org/download.html#build-windows', true)
                      .catch(() => setDownloadFailed(true))
                  }}>打开 FFmpeg 官方下载页 ↗</button>
                  {downloadFailed && <span>打开失败，请在浏览器访问 https://ffmpeg.org/download.html</span>}
                </>
              )}
            </div>
          )}

          <div className="canvas-vb-composer">
            <div className="canvas-vb-run-row">
              <button
                type="button"
                className={`canvas-vb-run-btn${running ? ' is-stop' : ''}`}
                aria-label={running ? '停止逐帧拉片' : '开始逐帧拉片'}
                title={
                  running
                    ? '停止本次拉片（保留已输出内容）'
                    : needsProbe ? '请先安装 FFmpeg（含 FFprobe）'
                    : providerIsNotHttp
                      ? '请先在齿轮设置中切换为 HTTP API 平台'
                      : '开始逐帧拉片（Ctrl+Enter）'
                }
                disabled={runDisabled}
                onClick={handleRunOrStop}
              >
                {running ? (
                  <>
                    <span className="canvas-vb-stop-square" aria-hidden="true" />
                    <span>停止</span>
                  </>
                ) : (
                  <>
                    <span>开始拉片</span>

                  </>
                )}
              </button>
            </div>
          </div>

          {providerIsNotHttp && !running ? (
            <p className="canvas-vb-inline-note is-warn" role="status">
              <IconImageTool tool="info" size={12} />
              <span>本机 CLI 不支持视频直传，请点击齿轮切换为 HTTP API 平台。</span>
            </p>
          ) : null}

          {!running && outputText && !sourceMatches && <p className="canvas-vb-inline-note">素材已更换，请重新拉片后再提取镜头。</p>}
          {combinedError && !installError && <NodeError error={combinedError} />}
        </div>

        {/* 拉片结果展示与下游工作流流转区 */}
        {hasResultSection && (
          <div className={`canvas-vb-result-panel${resultCollapsed ? ' is-collapsed' : ''}${isMissingVideo ? ' is-warning' : ''}`}>
            <div
              ref={resultToolbarRef}
              className="canvas-vb-result-bar"
              role="toolbar"
              aria-label="拉片结果操作"
              onKeyDown={handleToolbarKeyDown}
              {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
            >
              <span className={`canvas-vb-result-summary ${resultTone}`}>
                <span className="canvas-vb-status-dot" aria-hidden="true" />
                <span>{resultSummaryText}</span>
              </span>
              <div className="canvas-vb-result-actions" role="group" aria-label="结果查看与编辑">
                {!running && outputText.trim() && (
                  <>
                    <button
                      type="button"
                      className="canvas-vb-tool-btn"
                      aria-pressed={editingResult}
                      onClick={() => {
                        if (resultCollapsed) patch({ resultCollapsed: false }, false)
                        setEditingResultState((prev) => !prev)
                      }}
                      title={editingResult ? '退出编辑并返回结构视图' : '编辑原始 Markdown 内容'}
                    >
                      {editingResult ? <IconCheck size={12} /> : <IconEdit size={12} />}
                      <span>{editingResult ? '完成' : '编辑'}</span>
                    </button>
                    <button
                      type="button"
                      className={`canvas-vb-tool-btn${copiedFeedback ? ' is-copied' : ''}`}
                      onClick={() => void copyOutput()}
                      title="复制完整分镜 Markdown"
                    >
                      {copiedFeedback ? <IconCheck size={12} /> : <IconImageTool tool="copy" size={12} />}
                      <span>{copiedFeedback ? '已复制' : '复制'}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="canvas-vb-tool-btn is-icon-only"
                  aria-expanded={!resultCollapsed}
                  aria-label={resultCollapsed ? '展开拉片结果' : '收起拉片结果'}
                  title={resultCollapsed ? '展开拉片结果' : '收起拉片结果'}
                  onClick={() => patch({ resultCollapsed: !resultCollapsed }, false)}
                >
                  <span className={`canvas-vb-chevron${resultCollapsed ? ' is-collapsed' : ''}`} aria-hidden="true">
                    <IconChevronDown size={13} />
                  </span>
                </button>
              </div>
            </div>

            {!resultCollapsed && (
              <>
                {reasoningText.trim() && (
                  <details className="canvas-vb-reasoning nowheel">
                    <summary>模型思考过程（{reasoningText.trim().length} 字）</summary>
                    <pre>{reasoningText}</pre>
                  </details>
                )}

                {editingResult ? (
                  <textarea
                    ref={resultTextareaRef}
                    className="canvas-vb-result-editor nowheel"
                    aria-label="编辑拉片分镜内容"
                    value={outputText}
                    onChange={(event) =>
                      patch({ outputText: event.target.value, breakdownRunSignature: undefined, breakdownRun: undefined })
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return
                        event.stopPropagation()
                        setEditingResultState(false)
                      }
                    }}
                  />
                ) : (
                  <div
                    ref={resultSurfaceRef}
                    className="canvas-vb-result-scroll nowheel"
                    aria-label="拉片分镜输出"
                    onPointerDown={stopIfScrollbarHit}
                    onMouseDown={stopIfScrollbarHit}
                    onDoubleClick={(event) => {
                      if (running || isMissingVideo) return
                      event.stopPropagation()
                      setEditingResultState(true)
                    }}
                  >
                    <VideoBreakdownResultView
                      outputText={outputText}
                      parsed={parsedResult}
                      running={running}
                      isMissingVideo={isMissingVideo}
                      canSeekVideo={sourceMatches && !running}
                      onExtract={sourceMatches && !running && data.onSpawnBreakdownMedia ? extractShot : undefined}
                      extracting={localAction.busy}
                      onSeekVideo={handleSeekVideo}
                      onRerun={handleRunOrStop}
                      onOpenSettings={() => setSettingsOpen(true)}
                      onStartEdit={() => setEditingResultState(true)}
                    />
                  </div>
                )}

                {showExportFooter && (
                  <div className="canvas-vb-export-bar" role="group" aria-label="生成下游节点">
                    <button
                      type="button"
                      className="canvas-vb-export-btn"
                      onClick={sendToStoryboard}
                      title="解析全部镜头并生成下游「智能分镜工坊」节点"
                    >
                      <IconImageTool tool="grid" size={13} />
                      <span>发往智能分镜工坊</span>
                      {shotCount > 0 && <em className="canvas-vb-export-count">{shotCount}</em>}
                      <IconArrowRight size={12} />
                    </button>
                    <button
                      type="button"
                      className="canvas-vb-export-btn"
                      onClick={sendToTable}
                      title="解析全部镜头并生成下游「多维表格」节点"
                    >
                      <IconImageTool tool="table" size={13} />
                      <span>生成分镜表格</span>
                      <IconArrowRight size={12} />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
        </div>

        <p className="canvas-vb-sr-status" role="status" aria-live="polite">
          {statusMessage}
        </p>
      </div>

      {selected && data.onFirstResize && data.onSizeChange && (
        <CanvasNodeResize
          id={id}
          minimum={[320, 388]}
          onFirstChange={data.onFirstResize}
          onSizeChange={data.onSizeChange}
        />
      )}
    </div>
  )
}
