import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { api, type CanvasLayerJob, type CanvasLayerModel, type CanvasLayerResolution, type CanvasLayerSettings, type CanvasLayerSource } from '../api'
import { IconX } from '../components/NavIcons'
import { canvasChatOptions, canvasImageEditProviders } from '../providerCapabilities'
import { useWorkbench } from '../store'
import type { Provider } from '../types'
import { useNodeAction } from './canvasNodeData'
import { NodeImage, NodePorts } from './CanvasNodeTools'
import './CanvasImageLayers.css'

const statusLabels: Record<CanvasLayerJob['status'], string> = {
  analyzing: '正在分析原图…', generating: '正在生成并检查图层…', complete: '已完成',
  partial: '有图层需要检查', failed: '分层失败', interrupted: '分层中断',
}

const active = (job?: CanvasLayerJob) => job?.status === 'analyzing' || job?.status === 'generating'
const emptyModel = { providerId: '', model: '' }
const modelKey = (model: CanvasLayerModel) => JSON.stringify([model.providerId, model.model])
const modelOptions = (providers: Provider[]) => providers.flatMap(provider => provider.models.map(model => ({
  model, providerId: provider.id, label: `${provider.name} · ${model}`,
})))
const pendingBySource = new Map<string, { id: string; settings: CanvasLayerSettings; sending: boolean }>()

export function CanvasImageLayers({ source, jobId, onAccepted, onClose }: {
  source: CanvasLayerSource; jobId?: string; onAccepted: (source: CanvasLayerSource, job: CanvasLayerJob) => void; onClose: () => void
}) {
  const providers = useWorkbench(state => state.providers)
  const pushToast = useWorkbench(state => state.pushToast)
  const vision = modelOptions(canvasChatOptions(providers.filter(provider => provider.transport !== 'http' || provider.hasKey)).providers)
  const generation = modelOptions(canvasImageEditProviders(providers))
  const key = JSON.stringify([source.canvasId, source.sourceNodeId, source.sourcePath])
  const [pending, setPending] = useState(() => pendingBySource.get(key))
  const [jobs, setJobs] = useState<CanvasLayerJob[]>([])
  const [selectedId, setSelectedId] = useState(jobId)
  const [view, setView] = useState<'source' | 'composite' | number>('source')
  const [customCount, setCustomCount] = useState(5)
  const [form, setForm] = useState<CanvasLayerSettings>(() => pending?.settings ?? {
    analysis: vision[0] ?? emptyModel, image: generation[0] ?? emptyModel,
    layerCount: null, resolution: '2K', concurrency: 3, maxRetries: 1,
  })
  const [historyDraft, setHistoryDraft] = useState<{ jobId: string; settings: CanvasLayerSettings }>()
  const [loadError, setLoadError] = useState('')
  const [currentMessage, setCurrentMessage] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const jobRevision = useRef(0)
  const historyLoaded = useRef(false)
  const title = useId()
  const action = useNodeAction()
  const selected = jobs.find(job => job.id === selectedId)
  const savedSettings = historyDraft && historyDraft.jobId === selected?.id ? historyDraft.settings : selected?.settings
  const settings = pending?.settings ?? savedSettings ?? form
  const running = jobs.some(active)
  const frozen = !!pending || action.busy || running
  const layers = selected?.layers ?? []
  const readyLayers = layers.flatMap((layer, index) => layer.path ? [index] : [])
  const inspectedLayer = typeof view === 'number' ? layers[view] : undefined
  const modelReady = vision.some(option => modelKey(option) === modelKey(settings.analysis)) && generation.some(option => modelKey(option) === modelKey(settings.image))
  const requestLimit = (settings.layerCount ?? 12) * (1 + settings.maxRetries)
  const ratio = selected?.size ? selected.size[0] / selected.size[1] : 1
  const layerPreviewStyle = { width: `min(100%, calc(100cqh * ${ratio}))`, aspectRatio: ratio }
  const retrying = selected?.retryLayer == null ? undefined : layers[selected.retryLayer]
  const progressTotal = retrying ? 0 : layers.length
  const progressLabel = retrying ? `正在重试「${retrying.name}」…` : selected && statusLabels[selected.status]

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal()
  }, [])

  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    async function poll() {
      const revision = jobRevision.current
      try {
        const next = await api.getCanvasLayerJobs(source)
        if (stopped || revision !== jobRevision.current) return
        setJobs(next)
        setPending(pendingBySource.get(key))
        setLoadError('')
        if (!historyLoaded.current) {
          historyLoaded.current = true
          setSelectedId(current => current ?? next[0]?.id)
        }
      } catch (error) {
        if (!stopped && revision === jobRevision.current) setLoadError(String(error))
      } finally {
        if (!stopped) timer = window.setTimeout(poll, 950)
      }
    }
    void poll()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [key, source])

  function change<K extends keyof CanvasLayerSettings>(field: K, value: CanvasLayerSettings[K]) {
    if (selected) setHistoryDraft({ jobId: selected.id, settings: { ...settings, [field]: value } })
    else setForm(previous => ({ ...previous, [field]: value }))
  }

  function selectJob(id?: string) {
    setSelectedId(id)
    setHistoryDraft(undefined)
    setView('source')
    setCurrentMessage('')
  }

  function accept(job: CanvasLayerJob) {
    jobRevision.current += 1
    setJobs(current => [job, ...current.filter(entry => entry.id !== job.id)])
    selectJob(job.id)
    if (pendingBySource.get(key)?.id === job.id) pendingBySource.delete(key)
    setPending(pendingBySource.get(key))
    onAccepted(source, job)
  }

  function submit(submittedSettings: CanvasLayerSettings) {
    void action.run(async () => {
      const request = { id: crypto.randomUUID(), settings: submittedSettings, sending: true }
      setPending(request)
      pendingBySource.set(key, request)
      try {
        accept(await api.startCanvasLayerJob(source, request.id, submittedSettings))
      } catch (error) {
        const receipt = { ...request, sending: false }
        pendingBySource.set(key, receipt)
        setPending(receipt)
        throw error
      }
    })
  }

  function exportPsd(openInPhotoshop: boolean) {
    if (!selected) return
    void action.run(async () => {
      if (openInPhotoshop) {
        await api.openCanvasLayerPhotoshop(source, selected.id, readyLayers)
      } else if (await api.exportCanvasLayerPsd(source, selected.id, readyLayers)) {
        pushToast({ title: '已导出 PSD', body: '', tone: 'success' })
      }
    })
  }

  function confirm() {
    void action.run(async () => {
      const history = await api.getCanvasLayerJobs(source)
      const previous = history.find(job => job.id === pending?.id)
      if (previous) accept(previous)
      else {
        setPending(undefined)
        pendingBySource.delete(key)
        setCurrentMessage('未找到上次分层任务，可以重新提交。')
      }
    })
  }

  return <dialog ref={dialog} aria-labelledby={title} className="canvas-node-edit-dialog canvas-layer-dialog nodrag nopan nowheel"
    onClose={onClose} onKeyDown={event => event.stopPropagation()}>
    <header>
      <div><h2 id={title}>AI 分层</h2><p>由 AI 生成独立图层，保留原图对照</p></div>
      <form method="dialog"><button type="submit" aria-label="关闭" title="收起窗口，不停止已提交的分层任务"><IconX size={16} /></button></form>
    </header>
    <div className="canvas-layer-body">
      <section className="canvas-layer-left" aria-label="分层预览">
        <div className="canvas-layer-view-modes" role="group" aria-label="预览内容">
          <button type="button" aria-pressed={view === 'source'} onClick={() => setView('source')}>原图</button>
          <button type="button" aria-pressed={view === 'composite'} disabled={!readyLayers.length} onClick={() => setView('composite')}>合成预览</button>
        </div>
        <div className="canvas-layer-preview">
          {view === 'source' ? <NodeImage path={source.sourcePath} label="分层原图" />
            : <div className="canvas-layer-stack" role="group" aria-label={inspectedLayer ? '单层预览' : '合成预览'} style={layerPreviewStyle}>
              {inspectedLayer ? <NodeImage path={inspectedLayer.path ?? undefined} label={`${inspectedLayer.name}预览`} />
                : readyLayers.map(index => <NodeImage key={index} path={layers[index].path ?? undefined} label={layers[index].name} />)}
            </div>}
        </div>
      </section>
      <aside className="canvas-layer-settings">
        {selected && !!layers.length && <section className="canvas-layer-results" aria-label="分层图层">
          <h3>分层图层</h3>
          <ol className="canvas-layer-list" aria-label="图层">
            {layers.map((layer, index) => <li key={index}>
              <button type="button" className="canvas-layer-thumb" aria-label={`预览 ${layer.name}`} aria-pressed={view === index}
                disabled={!layer.path} onClick={() => setView(index)}><NodeImage path={layer.path ?? undefined} label="" /></button>
              <div><strong>{layer.name}</strong><small>{layer.warning || (layer.path ? '已生成' : layer.attempts ? '生成失败' : '等待生成')}</small></div>
              {layer.path && <LayerPngLink path={layer.path} name={layer.name} />}
              <button type="button" className="canvas-layer-retry" disabled={action.busy || running} aria-label={`重试 ${layer.name}`}
                onClick={() => void action.run(async () => {
                  const job = await api.retryCanvasLayer(source, selected.id, index)
                  jobRevision.current += 1
                  setJobs(current => current.map(existing => existing.id === job.id ? job : existing))
                })}>重试</button>
            </li>)}
          </ol>
        </section>}
        <h3>分层设置</h3>
        <label>图层数量<select autoFocus aria-label="图层数量模式" disabled={frozen} value={settings.layerCount == null ? 'auto' : 'custom'}
          onChange={event => change('layerCount', event.target.value === 'auto' ? null : customCount)}>
          <option value="auto">智能</option><option value="custom">自定义</option>
        </select></label>
        <small>包含一个背景层，其余按主体、文字和装饰分配。</small>
        {settings.layerCount != null && <label className="canvas-layer-count">目标层数 {settings.layerCount} 层
          <input type="range" min={2} max={12} value={settings.layerCount} disabled={frozen}
            aria-label="目标层数" aria-valuetext={`${settings.layerCount} 层`} onChange={event => {
              setCustomCount(event.target.valueAsNumber)
              change('layerCount', event.target.valueAsNumber)
            }} /></label>}
        <label>分析模型<select disabled={frozen || !vision.length} value={modelKey(settings.analysis)} onChange={event => {
          const option = vision.find(item => modelKey(item) === event.target.value)
          if (option) change('analysis', option)
        }}>
          {!vision.some(option => modelKey(option) === modelKey(settings.analysis)) && <option value={modelKey(settings.analysis)}>{settings.analysis.model || '请选择分析模型'}</option>}
          {vision.map(option => <option key={modelKey(option)} value={modelKey(option)}>{option.label}</option>)}
        </select></label>
        <label>生图模型<select disabled={frozen || !generation.length} value={modelKey(settings.image)} onChange={event => {
          const option = generation.find(item => modelKey(item) === event.target.value)
          if (option) change('image', option)
        }}>
          {!generation.some(option => modelKey(option) === modelKey(settings.image)) && <option value={modelKey(settings.image)}>{settings.image.model || '请选择生图模型'}</option>}
          {generation.map(option => <option key={modelKey(option)} value={modelKey(option)}>{option.label}</option>)}
        </select></label>
        <div className="canvas-layer-parameter-row">
          <label>输出分辨率<select disabled={frozen} value={settings.resolution} onChange={event => change('resolution', event.target.value as CanvasLayerResolution)}>
            <option value="auto">auto</option><option value="1K">1K</option><option value="2K">2K</option><option value="4K">4K</option>
          </select></label>
          <label>同时处理<select aria-label="同时生成层数" disabled={frozen} value={settings.concurrency} onChange={event => change('concurrency', Number(event.target.value))}>
            {[1, 2, 3].map(count => <option key={count} value={count}>{count} 层</option>)}
          </select></label>
        </div>
        <label>自动纠错<select aria-label="自动纠错次数" disabled={frozen} value={settings.maxRetries} onChange={event => change('maxRetries', Number(event.target.value))}>
          <option value={0}>关闭，仅标记问题</option><option value={1}>每层最多 1 次</option><option value={2}>每层最多 2 次</option>
        </select></label>
        <hr />
        <label>分层记录<select disabled={!!pending || action.busy} value={selectedId ?? ''} onChange={event => selectJob(event.target.value || undefined)}>
          <option value="">新建分层</option>
          {jobs.map(job => <option key={job.id} value={job.id}>
            {new Date(job.updatedAt * 1000).toLocaleString()} · {statusLabels[job.status]}
          </option>)}
        </select></label>
        <details><summary>分层与费用说明</summary><p>分析和检查会调用分析模型，每张图层和每次纠错会调用生图模型。手动重试另计。</p></details>
        <div className="canvas-layer-status">
          <div role="status">
            {pending && !pending.sending && <p>上次提交尚未确认，继续查询原请求；确认后才能修改参数。</p>}
            <p>{action.error || loadError || currentMessage || selected?.error || progressLabel || (pending?.sending ? '正在提交分层任务…'
              : modelReady ? '选择模型后开始分层' : '请先在 API 设置中配置分析模型和生图模型')}</p>
            {selected && !!layers.length && <p>已生成 {readyLayers.length}/{layers.length} 层 · 未生成 {layers.length - readyLayers.length} 层</p>}
          </div>
          {active(selected) && <progress aria-label={retrying ? `重试 ${retrying.name} 的进度` : '图层生成进度'} max={progressTotal || undefined}
            value={progressTotal ? layers.filter(layer => layer.path || layer.warning).length : undefined} />}
        </div>
      </aside>
    </div>
    <footer>
      <div><strong>本次自动流程最多调用生图 {requestLimit} 次{settings.layerCount == null && '（智能分层按最多 12 层估算）'}，另有分析与检查调用。手动重试另计。</strong>
        <p>合成预览不代表检查通过。PSD 包含独立图层、智能对象及隐藏的原图对照。</p></div>
      <div className="canvas-layer-footer-actions">
        {pending ? <button type="button" className="is-main" disabled={action.busy || pending.sending} onClick={confirm}>{pending.sending ? '正在提交…' : '确认上次提交'}</button>
          : selected ? <>
            <button type="button" disabled={action.busy || active(selected) || !readyLayers.length} onClick={() => exportPsd(false)}>下载 PSD</button>
            <button type="button" disabled={action.busy || active(selected) || !readyLayers.length} onClick={() => exportPsd(true)}>在 Photoshop 打开</button>
            <button type="button" className="is-main" disabled={action.busy || running || !modelReady} onClick={() => submit(settings)}>重新分层</button>
          </> : <button type="button" className="is-main" disabled={action.busy || running || !modelReady} onClick={() => submit(form)}>开始分层</button>}
      </div>
    </footer>
  </dialog>
}

function LayerPngLink({ path, name }: { path: string; name: string }) {
  const url = useWorkbench(state => state.imageCache[path])
  return <a className="canvas-layer-png" href={url} download={`${name}.png`} aria-label={`下载 ${name} PNG`}>PNG</a>
}

export type CanvasLayerOutputData = {
  layerSource: CanvasLayerSource
  layerJobId: string
  layerOrigin: { x: number; y: number }
  layerPaths?: (string | null)[]
  resultPath?: string
  resultReplacements?: Record<string, string>
  onEditLayerOutput?: (source: CanvasLayerSource, jobId: string) => void
  onPublishLayerOutput?: (nodeId: string, job: CanvasLayerJob) => void
}

export function CanvasLayerOutput({ id, data, children }: { id: string; data: CanvasLayerOutputData; children?: ReactNode }) {
  const { layerSource, layerJobId, resultPath, onEditLayerOutput, onPublishLayerOutput } = data
  const [job, setJob] = useState<CanvasLayerJob>()
  const [loadError, setLoadError] = useState('')
  const action = useNodeAction()
  const pushToast = useWorkbench(state => state.pushToast)
  useEffect(() => {
    let stopped = false
    let timer: number | undefined
    async function poll() {
      try {
        const next = (await api.getCanvasLayerJobs(layerSource)).find(item => item.id === layerJobId)
        if (stopped) return
        setJob(next)
        setLoadError(next ? '' : '找不到分层记录')
        if (next) onPublishLayerOutput?.(id, next)
      } catch (error) {
        if (!stopped) setLoadError(String(error))
      } finally {
        if (!stopped) timer = window.setTimeout(poll, 1350)
      }
    }
    void poll()
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [id, layerJobId, layerSource, onPublishLayerOutput])

  const ready = job?.layers.flatMap((layer, index) => layer.path ? [index] : []) ?? []
  const canExport = !!job && !active(job) && ready.length > 0
  function exportPsd(openInPhotoshop: boolean) {
    void action.run(async () => {
      if (openInPhotoshop) {
        await api.openCanvasLayerPhotoshop(layerSource, layerJobId, ready)
      } else if (await api.exportCanvasLayerPsd(layerSource, layerJobId, ready)) {
        pushToast({ title: '已导出 PSD', body: '', tone: 'success' })
      }
    })
  }
  return <article className={`canvas-layer-output${resultPath ? '' : ' nx-node is-pending'}`} aria-label="AI 分层输出">
    {resultPath ? children : <>
      <NodePorts inputs={['image']} outputs={['image']} />
      <div className="canvas-layer-output-empty">
        <strong>AI 分层</strong>
        <span role="status">{loadError || (job ? statusLabels[job.status] : '正在读取分层任务…')}</span>
        {active(job) && <progress aria-label="图层生成进度" />}
      </div>
    </>}
    <div className="canvas-layer-card-tools nodrag nopan" role="group" aria-label="分层输出操作">
      <button type="button" aria-label="编辑分层" title="编辑分层" aria-haspopup="dialog" onClick={() => onEditLayerOutput?.(layerSource, layerJobId)}>编辑</button>
      <button type="button" aria-label="在 Photoshop 打开" title="在 Photoshop 打开完整分层 PSD" disabled={!canExport || action.busy} onClick={() => exportPsd(true)}>Ps</button>
      <button type="button" aria-label="下载 PSD" title="下载 PSD" disabled={!canExport || action.busy} onClick={() => exportPsd(false)}>↓ PSD</button>
    </div>
    {(action.error || job?.error) && <div className="canvas-layer-card-error" role="status">{action.error || job?.error}</div>}
  </article>
}
