import { useEffect, useRef, useState } from 'react'
import {
  api,
  type CanvasLayerJob,
  type CanvasLayerModel,
  type CanvasLayerSettings,
  type CanvasLayerSource,
} from '../../../api'
import { canvasChatOptions, canvasImageEditProviders, imageModelsForProvider, isNanoBanana3ImageModel } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import type { Provider } from '../../../types'
import { Glyph, RangeSlider, Tool } from '../../retouch/LayerControls'
import { LayerStudio, LayerWorkspace } from '../../retouch/LayerStudio'
import { NodeImage, NodePorts } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { pickDefaultImageModel } from '../paint/canvasPaintParams'
import { formatElapsedLabel } from '../paint/paintProgressState'
import './CanvasImageLayers.css'

const statusLabels: Record<CanvasLayerJob['status'], string> = {
  analyzing: '正在分析原图结构…',
  generating: '正在提取并生成图层…',
  complete: '已完成',
  partial: '部分图层待检查',
  failed: '分层失败',
  interrupted: '分层已中断',
}

const isJobActive = (job?: CanvasLayerJob) => job?.status === 'analyzing' || job?.status === 'generating'

function LayerElapsed({ job }: { job: CanvasLayerJob }) {
  const [start] = useState(job.startedAt ?? job.updatedAt)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const elapsed = Math.max(0, Math.floor(now / 1000) - start)
  return <span role="timer" style={{ fontVariantNumeric: 'tabular-nums' }}> · 已用 {formatElapsedLabel(elapsed)}</span>
}

function layerError(job?: CanvasLayerJob) {
  if (job && !job.compositePath && !job.settings.materialId && !job.settings.analysis && job.error) {
    const gateway = job.error.match(/接口返回 (524|504)\b/)
    const warning = '请先查看平台任务记录，避免重复扣费。'
    if (gateway) return `平台网关超时（${gateway[1]}），任务可能仍在处理。${warning}`
    if (/发送生图请求|读取图片服务响应/.test(job.error) && /检查网络后重试|超时，请稍后重试/.test(job.error)) {
      return `未收到完整分层结果，无法确认平台是否已处理。${warning}`
    }
  }
  if (job?.settings.analysis && !job.size && job.error?.includes('FIRST_EVENT_TIMEOUT')) {
    const wait = job.error.includes('for 1m0s') ? '在 60 秒内' : '在时限内'
    return `平台${wait}未收到 ${job.settings.analysis.model} 的首次响应（504）。尚未开始生图，请换用更快的高级分析模型或稍后重试。`
  }
  return job?.error
}
const emptyModel: CanvasLayerModel = { providerId: '', model: '' }
const modelKey = (model: CanvasLayerModel | null) => JSON.stringify([model?.providerId, model?.model])
const modelOptions = (provider: Pick<Provider, 'id' | 'name'>, names: string[]) =>
  names.map(model => ({ model, providerId: provider.id, label: `${provider.name} · ${model}` }))

const pendingBySource = new Map<string, { id: string; settings: CanvasLayerSettings; sending: boolean }>()

function useLayerModelChoices() {
  const providers = useWorkbench(state => state.providers)
  const vision = canvasChatOptions(providers.filter(p => p.transport !== 'http' || p.hasKey)).providers.flatMap(
    ({ models, ...provider }) => modelOptions(provider, models),
  )
  const editors = canvasImageEditProviders(providers)
  const generation = editors.flatMap(provider => modelOptions(provider, imageModelsForProvider(provider)))
  const defaultImage =
    generation.find(item => item.providerId === editors[0]?.id && item.model === pickDefaultImageModel(editors[0])) ??
    emptyModel
  return { vision, generation, defaultImage }
}

function resolveSettings(
  saved: CanvasLayerSettings | undefined,
  vision: (CanvasLayerModel & { label: string })[],
  generation: (CanvasLayerModel & { label: string })[],
  defaultImage: CanvasLayerModel,
): CanvasLayerSettings {
  const raw: CanvasLayerSettings = saved ?? {
    analysis: null, image: defaultImage, layerCount: null, preserve: false,
    resolution: '2K', concurrency: 3, maxRetries: 1,
  }
  const images = raw.analysis ? generation : generation.filter(item => isNanoBanana3ImageModel(item.model))
  const fallback = raw.analysis ? defaultImage : images[0] ?? emptyModel
  return {
    ...raw,
    materialId: false,
    includeMaterialId: raw.includeMaterialId ?? !!raw.materialId,
    layerCount: !raw.analysis && raw.layerCount != null && (raw.layerCount < 3 || raw.layerCount > 6) ? null : raw.layerCount,
    preserve: raw.preserve ?? true,
    resolution: raw.resolution || '2K',
    concurrency: raw.concurrency || 3,
    maxRetries: raw.maxRetries ?? 1,
    analysis: !raw.analysis ? null : vision.find(option => modelKey(option) === modelKey(raw.analysis)) ?? vision[0] ?? emptyModel,
    image: images.find(option => modelKey(option) === modelKey(raw.image)) ?? fallback,
  }
}

function LayerSettingsFields({ id, settings, vision, generation, frozen, onChange, job }: {
  job?: CanvasLayerJob
  id: string
  settings: CanvasLayerSettings
  frozen: boolean
  onChange: (next: CanvasLayerSettings) => void
} & Pick<ReturnType<typeof useLayerModelChoices>, 'vision' | 'generation'>) {
  const [customCount, setCustomCount] = useState(5)
  const native = !settings.analysis
  const images = native ? generation.filter(item => isNanoBanana3ImageModel(item.model)) : generation
  const alternate = native && job?.status === 'failed' && !job.settings.analysis &&
    job.settings.image.providerId === settings.image.providerId &&
    /503|超时|连接中断|检查网络后重试|接口返回 (504|524)|PNG|WebP|透明前景|支持透明|有效的?图层|多图层输出支持|画布尺寸不一致|原生多图层|无法读取/.test(job.error ?? '')
    ? images.find(item => item.providerId !== settings.image.providerId)
    : undefined
  const limit = native ? 6 : 12
  const minimum = native ? 3 : 2
  function changeSetting<K extends keyof CanvasLayerSettings>(field: K, value: CanvasLayerSettings[K]) {
    onChange({ ...settings, [field]: value })
  }

  return (
    <>
      <div className="ls-setup-field nodrag">
        <label htmlFor={`mode-${id}`}>分层模式</label>
        <select
          id={`mode-${id}`}
          disabled={frozen}
          value={native ? 'native' : settings.preserve ? 'original' : 'generate'}
          onChange={e => onChange({
            ...settings,
            preserve: e.target.value === 'original',
            analysis: e.target.value === 'native' ? null : settings.analysis ?? vision[0] ?? emptyModel,
            layerCount: e.target.value === 'native' && (settings.layerCount ?? 0) > 6 ? null : settings.layerCount,
          })}
        >
          <option value="native">原生分层（Nano Banana 3）</option>
          <option value="original">高级 · 原图保真（独立分析）</option>
          <option value="generate">高级 · 智能重构（独立分析）</option>
        </select>
      </div>

      <div className="ls-setup-field nodrag">
        <label htmlFor={`count-${id}`}>图层数量</label>
        <select
          id={`count-${id}`}
          disabled={frozen}
          value={settings.layerCount == null ? 'auto' : 'custom'}
          onChange={e => changeSetting('layerCount', e.target.value === 'auto' ? null : Math.max(minimum, Math.min(customCount, limit)))}
        >
          <option value="auto">{native ? '智能分配（3–6 层，含背景）' : '智能分配（背景 + 主体 + 文字）'}</option>
          <option value="custom">自定义数量（{minimum}–{limit} 层）</option>
        </select>
        {settings.layerCount != null && (
          <RangeSlider
            label="目标层数"
            value={settings.layerCount}
            min={minimum}
            max={limit}
            unit=" 层"
            disabled={frozen}
            onChange={val => {
              const rounded = Math.round(val)
              setCustomCount(rounded)
              changeSetting('layerCount', rounded)
            }}
          />
        )}
      </div>

      {native && (
        <div className="ls-setup-field nodrag">
          <label htmlFor={`resolution-${id}`}>分辨率</label>
          <select
            id={`resolution-${id}`}
            disabled={frozen}
            value={settings.resolution}
            onChange={e => changeSetting('resolution', e.target.value as CanvasLayerSettings['resolution'])}
          >
            <option value="1K">1K</option>
            <option value="2K">2K</option>
            <option value="4K">4K</option>
            <option value="auto">原图尺寸（按 2K 请求）</option>
          </select>
        </div>
      )}

      {native && (
        <div className="ls-setup-field nodrag">
          <label htmlFor={`receive-${id}`}>接收方式</label>
          <select id={`receive-${id}`} disabled={frozen}
            value={settings.streamLayers ? 'stream' : 'normal'}
            onChange={e => changeSetting('streamLayers', e.target.value === 'stream')}>
            <option value="normal">普通接收</option>
            <option value="stream">流式接收（超时可尝试）</option>
          </select>
          {job?.status === 'failed' && !job.settings.analysis &&
            /超时|连接中断|检查网络后重试|接口返回 (504|524)/.test(job.error ?? '') &&
            (!settings.streamLayers || settings.resolution !== '1K' || settings.layerCount !== 3) && (
              <button type="button" disabled={frozen} className="ls-recovery-settings"
                onClick={() => onChange({ ...settings, streamLayers: true, resolution: '1K', layerCount: 3 })}>
                改用 1K、3 层和流式接收
              </button>
            )}
        </div>
      )}

      {settings.analysis && (
        <div className="ls-setup-field nodrag">
          <label htmlFor={`vision-${id}`}>高级分析模型</label>
          <select
            id={`vision-${id}`}
            disabled={frozen || !vision.length}
            value={modelKey(settings.analysis)}
            onChange={e => {
              const found = vision.find(item => modelKey(item) === e.target.value)
              if (found) changeSetting('analysis', found)
            }}
          >
            {!vision.length && <option value="">请先配置支持识图的模型</option>}
            {vision.map(option => (
              <option key={modelKey(option)} value={modelKey(option)}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      )}

      <div className="ls-setup-field nodrag">
        <label htmlFor={`image-${id}`}>生图模型</label>
        <select
          id={`image-${id}`}
          disabled={frozen || !images.length}
          value={modelKey(settings.image)}
          onChange={e => {
            const found = images.find(item => modelKey(item) === e.target.value)
            if (found) changeSetting('image', found)
          }}
        >
          {!images.length && <option value="">{native ? '请先配置 Nano Banana 3 和密钥' : '请先配置支持图片编辑的生图模型'}</option>}
          {images.map(option => (
            <option key={modelKey(option)} value={modelKey(option)}>
              {option.label}
            </option>
          ))}
        </select>
        {alternate && (
          <button type="button" disabled={frozen} className="ls-recovery-settings"
            onClick={() => changeSetting('image', alternate)}>
            切换至 {alternate.label.split(' · ')[0]}（仅修改设置）
          </button>
        )}
      </div>
      <label className="ls-material-option nodrag">
        <input type="checkbox" disabled={frozen} checked={!!settings.includeMaterialId}
          onChange={e => changeSetting('includeMaterialId', e.target.checked)} />
        <span>同时生成材质 ID<small>额外调用一次生图模型，结果放在隐藏图层中</small></span>
      </label>
      {settings.includeMaterialId && (
        <div className="ls-setup-field nodrag">
          <label htmlFor={`material-${id}`}>材质分区要求（选填）</label>
          <textarea id={`material-${id}`} disabled={frozen} className="nowheel" rows={3}
            maxLength={500} placeholder="例如，将瓶盖和瓶身分成两种颜色"
            value={settings.materialNotes ?? ''}
            onChange={e => changeSetting('materialNotes', e.target.value)} />
        </div>
      )}
    </>
  )
}

export type CanvasLayerOutputData = {
  layerSource: CanvasLayerSource
  layerJobId?: string
  layerSettings?: CanvasLayerSettings
  layerOrigin: { x: number; y: number }
  layerUids?: string[]
  layerPaths?: (string | null)[]
  resultPath?: string
  resultReplacements?: Record<string, string>
  onEditLayerOutput?: (source: CanvasLayerSource, jobId?: string, nodeId?: string) => void
  onPublishLayerOutput?: (nodeId: string, job: CanvasLayerJob) => void
  onExtractLayerNodes?: (nodeId: string, items: { path: string; name: string }[]) => void
  onDelete?: (nodeId: string) => void
}

/**
 * 画布内嵌「图层分解」大交互节点（呼应图1的无限画布直接交互形态）。
 */
export function CanvasLayerOutput({ id, data }: { id: string; data: CanvasLayerOutputData }) {
  const {
    layerSource,
    layerJobId,
    onEditLayerOutput,
    onPublishLayerOutput,
    onExtractLayerNodes,
    onDelete,
  } = data
  const pushToast = useWorkbench(state => state.pushToast)
  const { vision, generation, defaultImage } = useLayerModelChoices()
  const sourceKey = JSON.stringify([layerSource.canvasId, layerSource.sourceNodeId, layerSource.sourcePath])
  const [pending, setPending] = useState(() => pendingBySource.get(sourceKey))
  const [jobs, setJobs] = useState<CanvasLayerJob[]>([])
  const [pickedId, setPickedId] = useState<string>()
  const activeJobId = pickedId ?? (layerJobId || undefined)
  const [showSettings, setShowSettings] = useState(false)
  const [form, setForm] = useState<CanvasLayerSettings>()
  const [historyDraft, setHistoryDraft] = useState<{ jobId: string; settings: CanvasLayerSettings }>()
  const [loadError, setLoadError] = useState('')
  const jobRevision = useRef(0)
  const initialLoaded = useRef(false)
  const action = useNodeAction()

  const selected = jobs.find(job => job.id === activeJobId) ?? (activeJobId ? undefined : jobs[0])
  const readyLayers = selected?.layers.flatMap((layer, index) => (layer.path ? [index] : [])) ?? []
  const running = jobs.some(isJobActive)
  const canEdit = Boolean(selected && !isJobActive(selected) && selected.size && readyLayers.length > 0)
  const editingEmbedded = canEdit && !showSettings

  const savedSettings =
    historyDraft && historyDraft.jobId === selected?.id ? historyDraft.settings : selected?.settings
  const settings = resolveSettings(pending?.settings ?? savedSettings ?? form ?? data.layerSettings, vision, generation, defaultImage)
  const frozen = !!pending || action.busy || running
  const modelReady = !!settings.image.model && (!settings.analysis || !!settings.analysis.model)

  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    async function poll() {
      const rev = jobRevision.current
      try {
        const next = await api.getCanvasLayerJobs(layerSource)
        if (stopped || rev !== jobRevision.current) return
        setJobs(next)
        setPending(pendingBySource.get(sourceKey))
        setLoadError('')
        if (!initialLoaded.current) {
          initialLoaded.current = true
          if (!activeJobId && next[0]) setPickedId(next[0].id)
        }
        const activeJob = next.find(item => item.id === (activeJobId ?? next[0]?.id))
        if (activeJob) onPublishLayerOutput?.(id, activeJob)
      } catch (error) {
        if (!stopped && rev === jobRevision.current) setLoadError(String(error))
      } finally {
        if (!stopped) {
          const interval = editingEmbedded ? 3200 : 1000
          timer = window.setTimeout(poll, interval)
        }
      }
    }
    void poll()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [activeJobId, editingEmbedded, id, layerSource, onPublishLayerOutput, sourceKey])

  function changeSettings(next: CanvasLayerSettings) {
    if (selected) setHistoryDraft({ jobId: selected.id, settings: next })
    else setForm(next)
  }

  function startDecompose(submitted: CanvasLayerSettings) {
    void action.run(async () => {
      const request = { id: crypto.randomUUID(), settings: submitted, sending: true }
      setPending(request)
      pendingBySource.set(sourceKey, request)
      try {
        const job = await api.startCanvasLayerJob(layerSource, request.id, submitted)
        jobRevision.current += 1
        setJobs(current => [job, ...current.filter(entry => entry.id !== job.id)])
        setPickedId(job.id)
        setHistoryDraft(undefined)
        setShowSettings(false)
        pendingBySource.delete(sourceKey)
        setPending(undefined)
        onPublishLayerOutput?.(id, job)
        pushToast({ title: '已开始图层分解', body: '完成后将自动进入 3D 爆炸视图', tone: 'success' })
      } catch (error) {
        const receipt = { ...request, sending: false }
        pendingBySource.set(sourceKey, receipt)
        setPending(receipt)
        throw error
      }
    })
  }

  function cancelDecompose() {
    if (!selected) return
    void action.run(async () => {
      const stopped = await api.cancelLayerJob(layerSource, selected.id)
      jobRevision.current += 1
      setJobs(items => items.map(j => (j.id === stopped.id ? stopped : j)))
    })
  }

  function exportPsd() {
    if (!selected || !readyLayers.length) return
    void action.run(async () => {
      if (await api.exportCanvasLayerPsd(layerSource, selected.id, readyLayers)) {
        pushToast({ title: '已导出分层 PSD', body: '', tone: 'success' })
      }
    })
  }

  const layerCount = selected?.draft?.length ?? readyLayers.length
  const generatingMaterial = selected?.status === 'generating' && selected.settings.includeMaterialId &&
    selected.compositePath && selected.retryLayer == null
  const titleCountText = isJobActive(selected)
    ? generatingMaterial ? '生成中…' : selected?.layers.length
      ? `分解中 ${readyLayers.length}/${selected.layers.length}`
      : selected?.status === 'generating'
        ? '分解中…'
        : '分析中…'
    : layerCount > 0
      ? `${layerCount} 层`
      : selected ? statusLabels[selected.status] : '待分解'
  const metaText = selected?.size
    ? `${selected.size[0]} × ${selected.size[1]} · ${layerCount || selected.layers.length} 层`
    : layerSource.sourcePath ? '已连接原图' : '连接原图进行分层分解'

  return (
    <article className="canvas-layer-node" aria-label="图层分解节点">
      <NodePorts inputs={['image']} outputs={['image']} />

      {/* 节点顶部外部悬浮标题栏（可拖拽节点位置，复刻图1风格） */}
      <header className="canvas-layer-node-header">
        <div className="canvas-layer-node-title">
          <span className="canvas-layer-node-badge" aria-hidden="true">
            <Glyph name="layers" size={14} />
          </span>
          <div className="canvas-layer-node-heading">
            <strong>图层分解 · {titleCountText}</strong>
            <span>{metaText}</span>
          </div>
        </div>
        <div className="canvas-layer-node-header-actions nodrag nopan">
          {canEdit && (
            <Tool
              label="全屏精修"
              name="expand"
              size={14}
              onClick={() => onEditLayerOutput?.(layerSource, selected?.id, id)}
            />
          )}
          {onDelete && (
            <Tool label="删除图层分解节点" name="close" size={14} onClick={() => onDelete(id)} />
          )}
        </div>
      </header>

      {/* 节点主体深色圆角卡片 */}
      <div className="canvas-layer-node-card nopan nowheel">
        {editingEmbedded && selected ? (
          <LayerWorkspace
            key={selected.id}
            job={selected}
            source={layerSource}
            models={generation}
            visionModels={vision}
            variant="embedded"
            onOpenSettings={() => setShowSettings(true)}
            onExpand={() => onEditLayerOutput?.(layerSource, selected.id, id)}
            onDeleteNode={onDelete ? () => onDelete(id) : undefined}
            onExtractToCanvas={items => onExtractLayerNodes?.(id, items)}
            onDraftSaved={(rev, draft) => {
              jobRevision.current += 1
              setJobs(items => items.map(item => (item.id === selected.id ? { ...item, revision: rev, draft } : item)))
            }}
            onPublished={async (rev, draft) => {
              jobRevision.current += 1
              setJobs(items => items.map(item => (item.id === selected.id ? { ...item, revision: rev, draft } : item)))
              try {
                const latest = (await api.getCanvasLayerJobs(layerSource)).find(item => item.id === selected.id)
                if (latest) onPublishLayerOutput?.(id, latest)
              } catch {
                // 静默等待下次轮询同步
              }
            }}
          />
        ) : (
          <div className="ls-workspace is-embedded is-setup-mode">
            {/* 左侧：原图 / 分解进度预览舞台 */}
            <section className="ls-setup-stage" aria-label="原图预览">
              <div className="ls-setup-stage-frame" aria-busy={isJobActive(selected)}>
                <NodeImage path={layerSource.sourcePath} label="待分解原图" />
              </div>
              <div className="ls-setup-stage-footer">
                {selected && isJobActive(selected) ? (
                  <div className="ls-progress-pill">
                    <span>
                      <span role="status">
                        {generatingMaterial ? '正在生成材质 ID…' : selected.layers.length
                          ? `正在提取图层 (${readyLayers.length}/${selected.layers.length})`
                          : statusLabels[selected.status]}
                      </span>
                      <LayerElapsed key={selected.id} job={selected} />
                    </span>
                    <progress
                      max={generatingMaterial ? undefined : selected?.layers.length || undefined}
                      value={
                        !generatingMaterial && selected?.layers.length
                          ? selected.layers.filter(l => l.path || l.warning).length
                          : undefined
                      }
                    />
                  </div>
                ) : (
                  <p className="ls-stage-hint">
                    {selected
                      ? '调整模型或模式后点击「重新图层分解」，或点击右上角返回编辑视图继续编辑'
                      : '在右侧选择模型后点击「开始图层分解」，完成后自动进入 3D 爆炸视图'}
                  </p>
                )}
              </div>
            </section>

            <aside className="ls-panel ls-setup-panel" aria-label="分层设置">
              <header className="ls-panel-top">
                <div className="ls-panel-title-row">
                  <strong>分层设置</strong>
                  {canEdit && (
                    <button
                      type="button"
                      className="ls-back-edit-btn nodrag"
                      onClick={() => setShowSettings(false)}
                    >
                      返回编辑
                    </button>
                  )}
                </div>
              </header>

              <div className="ls-setup-scroll">
                <LayerSettingsFields id={id} job={selected} settings={settings} vision={vision} generation={generation} frozen={frozen} onChange={changeSettings} />

                {jobs.length > 1 && (
                  <div className="ls-setup-field nodrag">
                    <label htmlFor={`hist-${id}`}>历史分层记录</label>
                    <select
                      id={`hist-${id}`}
                      disabled={frozen}
                      value={selected?.id ?? ''}
                      onChange={e => {
                        setPickedId(e.target.value || undefined)
                        setHistoryDraft(undefined)
                      }}
                    >
                      {jobs.map(job => (
                        <option key={job.id} value={job.id}>
                          {new Date(job.updatedAt * 1000).toLocaleTimeString()} · {statusLabels[job.status]}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {(action.error || loadError || selected?.error) && (
                  <div className="ls-setup-error nodrag" role="status">
                    {action.error || loadError || layerError(selected)}
                  </div>
                )}
              </div>

              <footer className="ls-setup-foot nodrag">
                {isJobActive(selected) ? (
                  <button
                    type="button"
                    className="ls-primary-btn is-danger-fill"
                    disabled={action.busy}
                    onClick={cancelDecompose}
                  >
                    取消分层
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="ls-primary-btn"
                      disabled={frozen || !modelReady}
                      onClick={() => startDecompose(settings)}
                    >
                      <Glyph name="layers" size={15} />
                      <span>{selected ? '重新图层分解' : '开始图层分解'}</span>
                    </button>
                    {canEdit && (
                      <div className="ls-setup-sub-actions">
                        <button type="button" className="ls-outline-btn" onClick={() => setShowSettings(false)}>
                          {selected?.settings.materialId ? '进入 2D 编辑' : '进入 3D 编辑'}
                        </button>
                        <button type="button" className="ls-outline-btn" disabled={action.busy} onClick={exportPsd}>
                          导出 PSD
                        </button>
                      </div>
                    )}
                  </>
                )}
              </footer>
            </aside>
          </div>
        )}
      </div>
    </article>
  )
}

/**
 * 全屏精修模式入口（点击画布「图层分解」大节点上的放大按钮时打开）。
 */
export function CanvasImageLayers({
  source,
  jobId,
  nodeId,
  onAccepted,
  onExtractLayerNodes,
  onClose,
}: {
  source: CanvasLayerSource
  jobId?: string
  nodeId?: string
  onSource?: (path: string, example?: { sourceNodeId: string; jobId: string }) => void
  onAccepted: (source: CanvasLayerSource, job: CanvasLayerJob) => void
  onExtractLayerNodes?: (nodeId: string, items: { path: string; name: string }[]) => void
  onClose: () => void
}) {
  const { vision, generation, defaultImage } = useLayerModelChoices()
  const pushToast = useWorkbench(state => state.pushToast)
  const [jobs, setJobs] = useState<CanvasLayerJob[]>([])
  const [selectedId, setSelectedId] = useState(jobId)
  const [showSettings, setShowSettings] = useState(false)
  const [form, setForm] = useState<CanvasLayerSettings>()
  const dialog = useRef<HTMLDialogElement>(null)
  const action = useNodeAction()
  const selected = jobs.find(j => j.id === selectedId) ?? jobs[0]
  const ready = selected?.layers.filter(l => l.path) ?? []
  const settings = resolveSettings(form ?? selected?.settings, vision, generation, defaultImage)
  const modelReady = !!settings.image.model && (!settings.analysis || !!settings.analysis.model)

  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    async function poll() {
      try {
        const next = await api.getCanvasLayerJobs(source)
        if (stopped) return
        setJobs(next)
        if (!selectedId && next[0]) setSelectedId(next[0].id)
      } catch {
        // 忽略瞬时读取错误
      } finally {
        if (!stopped) timer = window.setTimeout(poll, 1600)
      }
    }
    void poll()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [source, selectedId])

  useEffect(() => {
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal()
    }
  }, [showSettings, selected?.status])

  if (selected && !isJobActive(selected) && selected.size && ready.length > 0 && !showSettings) {
    return (
      <LayerStudio
        key={selected.id}
        job={selected}
        source={source}
        models={generation}
        visionModels={vision}
        onClose={onClose}
        onOpenSettings={() => setShowSettings(true)}
        onExtractToCanvas={items => {
          if (nodeId) onExtractLayerNodes?.(nodeId, items)
        }}
        onDraftSaved={(rev, draft) => {
          setJobs(items => items.map(item => (item.id === selected.id ? { ...item, revision: rev, draft } : item)))
        }}
        onPublished={async () => {
          const latest = (await api.getCanvasLayerJobs(source)).find(item => item.id === selected.id)
          if (latest) onAccepted(source, latest)
        }}
      />
    )
  }

  return (
    <dialog
      ref={dialog}
      className="layer-studio is-settings-modal nodrag nopan nowheel"
      aria-label="图层分解设置"
      onCancel={e => {
        e.preventDefault()
        if (selected && ready.length > 0) setShowSettings(false)
        else onClose()
      }}
    >
      <div className="ls-dialog-topbar">
        <div className="ls-dialog-title">
          <Glyph name="layers" size={16} />
          <h1>重新图层分解</h1>
        </div>
        <button
          type="button"
          className="ls-dialog-close"
          onClick={() => (selected && ready.length > 0 ? setShowSettings(false) : onClose())}
        >
          <Glyph name="close" size={16} />
          <span>{selected && ready.length > 0 ? '返回全屏编辑' : '关闭'}</span>
        </button>
      </div>
      <div className="ls-dialog-body">
        <div className="ls-workspace is-fullscreen is-setup-mode">
          <section className="ls-setup-stage">
            <div className="ls-setup-stage-frame" aria-busy={isJobActive(selected)}>
              <NodeImage path={source.sourcePath} label="待分解原图" />
            </div>
          </section>
          <aside className="ls-panel ls-setup-panel">
            <header className="ls-panel-top">
              <div className="ls-panel-title-row">
                <strong>分层设置</strong>
              </div>
            </header>
            <div className="ls-setup-scroll">
              <LayerSettingsFields id="fs" job={selected} settings={settings} vision={vision} generation={generation} frozen={action.busy || isJobActive(selected)} onChange={setForm} />
              {(action.error || selected?.error) && (
                <div className="ls-setup-error" role="status">
                  {action.error || layerError(selected)}
                </div>
              )}
            </div>
            <footer className="ls-setup-foot">
              <button
                type="button"
                className="ls-primary-btn"
                disabled={action.busy || isJobActive(selected) || !modelReady}
                onClick={() =>
                  void action.run(async () => {
                    const job = await api.startCanvasLayerJob(source, crypto.randomUUID(), settings)
                    onAccepted(source, job)
                    pushToast({ title: '已提交重新分层任务', body: '', tone: 'success' })
                    onClose()
                  })
                }
              >
                <Glyph name="layers" size={15} />
                <span>重新图层分解</span>
              </button>
            </footer>
          </aside>
        </div>
      </div>
    </dialog>
  )
}
