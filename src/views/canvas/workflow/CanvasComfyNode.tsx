import { useWorkflowRunner } from './useWorkflowRunner'
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react'
import { api } from '../../../api'
import { IconCheck, IconImage, IconImageTool, IconTrash } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { describeComfyFields, type ComfyFieldValue, type ComfyOutcome, type ComfyRun, type ComfyWorkflow } from '../../comfy/comfyTypes'
import { fileName } from '../graph/canvasNodePorts'
import { useNodeAction } from '../graph/canvasNodeData'
import { NodeImage } from '../graph/CanvasNodeTools'
import { useComfyPoll } from '../../comfy/useComfyPoll'

type Parameter = ReturnType<typeof describeComfyFields>[number]

function deadlineAfter(seconds: number) {
  return Date.now() + seconds * 1000
}

export interface CanvasComfyData {
  workflowId?: string
  comfyRun?: ComfyRun | null
  comfyFields?: Record<string, Record<string, ComfyFieldValue>>
  comfyImages?: Record<string, string | null>
  resultPaths?: string[]
}

export type CanvasComfyActions = {
  latestComfyResult?: { id: string; outcome: ComfyOutcome; submitting?: boolean }
  onBeginComfyResult?: (workflowId: string, outcome: ComfyOutcome, reuseId?: string) => string | undefined
  onUpdateComfyResult?: (id: string, outcome: ComfyOutcome) => void
  registerComfyRetry?: (retry: (id: string) => void) => () => void
}

const ComfyInlineResultImage = memo(function ComfyInlineResultImage({ path, index, canDrag }: {
  path: string; index: number; canDrag?: boolean
}) {
  const preview = useWorkbench((state) => state.canvasPreviewCache[path])
  const fallback = useWorkbench((state) => state.imageCache[path])
  const ensureCanvasPreview = useWorkbench((state) => state.ensureCanvasPreview)
  const url = preview?.url ?? fallback
  useEffect(() => { void ensureCanvasPreview(path) }, [path, ensureCanvasPreview])
  if (!url) return null
  return <img src={url} alt={`工作流结果 ${index + 1}`} className="paint-result-img"
    draggable={false} decoding="async" data-original-image={path} data-canvas-image={canDrag ? path : undefined} />
})

export function CanvasComfyNode({ data, images, onChange, canDragImage, onDelete,
  latestComfyResult, onBeginComfyResult, onUpdateComfyResult, registerComfyRetry }: {
  data: CanvasComfyData
  images: string[]
  canDragImage?: boolean
  onChange: (patch: CanvasComfyData) => void
  onDelete: () => void
} & CanvasComfyActions) {
  const [workflows, setWorkflows] = useState<ComfyWorkflow[]>([])
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const submission = useRef(false)
  const [watching, setWatching] = useState(() => !!data.comfyRun && data.comfyRun.deadline > Date.now())
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const save = useNodeAction()
  const setTab = useWorkbench((state) => state.setTab)
  const tab = useWorkbench((state) => state.tab)
  const run = data.comfyRun
  const latest = latestComfyResult?.outcome
  const workflow = data.workflowId === undefined ? workflows[0] : workflows.find(item => item.id === data.workflowId)
  const parameters = workflow ? describeComfyFields(workflow) : []
  const configured = workflow?.formFields != null
  const loaders = parameters.filter(field => field.image)
  const core = configured ? parameters : loaders
  const advanced = configured ? [] : parameters.filter(field => !field.image)
  const formHeight = Math.min(720, Math.max(410, 262 + parameters.length * 46)) - 63
  const busy = submitting || watching || latest?.phase === 'waiting' || latest?.phase === 'submitting' && latestComfyResult?.submitting
  const inlinePaths = latestComfyResult ? [] : data.resultPaths ?? []
  const status = watching || latest?.phase === 'waiting' ? '等待 ComfyUI 返回结果…'
    : latest?.phase === 'submitting' ? busy ? '正在提交工作流…' : '运行失败，查看结果卡'
      : latest?.phase === 'finished' ? latest.paths.length ? '已完成' : '运行完成，工作流未输出图片。'
        : latest?.phase === 'failed' ? '运行失败，查看结果卡' : latest?.phase === 'paused' ? '已停止等待' : notice

  useEffect(() => {
    if (tab !== 'canvas') return
    let active = true
    void api.listComfyWorkflows().then(
      (items) => { if (active) setWorkflows(items) },
      (reason) => { if (active) setError(String(reason)) },
    ).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [tab])

  useComfyPoll(watching ? run : undefined, result => {
    if (result.phase === 'finished') {
      onChange({ comfyRun: null, resultPaths: result.paths })
      setNotice(result.paths.length ? '运行完成' : '运行完成，工作流未输出图片。')
    } else if (result.phase === 'failed') {
      setError(result.message)
      onChange({ comfyRun: null })
    } else {
      setNotice(result.message)
    }
    setWatching(false)
  })

  async function submit(startedAt: number, reuseId?: string, signal?:AbortSignal) {
    if (!workflow || busy || submission.current) return
    submission.current = true
    setSubmitting(true)
    setError('')
    setNotice('')
    const details = { startedAt }
    const resultId = onBeginComfyResult?.(workflow.id, { ...details, phase: 'submitting' }, reuseId)
    try {
      if (onBeginComfyResult && !resultId) return
      const prefs = await api.getAppPreferences()
      const url = prefs.comfyServerUrl
      const inputs = loaders.flatMap(({ nodeId }, index) => {
        const chosen = data.comfyImages?.[nodeId]
        if (chosen && !images.includes(chosen)) throw new Error('指定的上游图片已断开，请重新选择图片输入')
        const path = chosen === null ? undefined : chosen ?? images[index]
        return path ? [{ nodeId, path }] : []
      })
      const graph = Object.fromEntries(Object.entries(workflow.graph).map(([nodeId, node]) => [
        nodeId, { ...node, inputs: { ...node.inputs, ...data.comfyFields?.[nodeId] } },
      ]))
      signal?.throwIfAborted()
      const id = await api.queueComfyWorkflow(url, graph, inputs)
      const task = { id, url, deadline: deadlineAfter(prefs.comfyTimeoutSecs) }
      if (resultId) onUpdateComfyResult?.(resultId, { ...details, phase: 'waiting', run: task })
      else {
        onChange({ workflowId: workflow.id, comfyRun: task })
        setWatching(true)
      }
      return resultId
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason)
      if (resultId) onUpdateComfyResult?.(resultId, { ...details, phase: 'failed', message })
      else setError(message)
    } finally {
      submission.current = false
      setSubmitting(false)
    }
  }
  useWorkflowRunner(loading ? undefined : async job=>{
    if (!workflow || busy || submission.current) throw Error('ComfyUI 工作流不可用或正在运行')
    const output = await submit(job.startedAt, undefined, job.signal)
    if (!output) throw Error('未能提交 ComfyUI 工作流')
    await job.wait(()=>{
      const state = job.read(output).data.comfyOutcome as ComfyOutcome | undefined
      if (state?.phase === 'failed' || state?.phase === 'paused') throw Error(state.message)
      return state?.phase === 'finished' && !!state.paths.length
    })
  })

  const submitRef = useRef<typeof submit | undefined>(undefined)
  useEffect(() => { submitRef.current = submit })
  useEffect(() => registerComfyRetry?.(id => void submitRef.current?.(Date.now(), id)), [registerComfyRetry])

  function resume() {
    if (latest?.phase === 'paused' && latestComfyResult) {
      onUpdateComfyResult?.(latestComfyResult.id, { startedAt: latest.startedAt, phase: 'waiting',
        run: { ...latest.run, deadline: deadlineAfter(180) } })
      return
    }
    if (!run || busy) return
    setError('')
    setNotice('')
    onChange({ comfyRun: { ...run, deadline: deadlineAfter(180) } })
    setWatching(true)
  }

  function stopWaiting() {
    if (latest?.phase === 'waiting' && latestComfyResult) {
      onUpdateComfyResult?.(latestComfyResult.id, { ...latest, phase: 'paused', message: '已停止本地查询。' })
    } else {
      setWatching(false)
      setNotice('已停止等待')
    }
  }

  function changeField(id: string, key: string, next: ComfyFieldValue) {
    onChange({
      workflowId: workflow?.id,
      comfyFields: { ...data.comfyFields, [id]: { ...data.comfyFields?.[id], [key]: next } },
    })
  }

  function renderField({ nodeId: id, input: key, value: base, title, label, node }: Parameter) {
    const value = data.comfyFields?.[id]?.[key] ?? base
    const change = (next: ComfyFieldValue) => changeField(id, key, next)
    const inputLabel = configured ? label : `${title} · ${key}`
    const seed = key === 'seed' || key === 'noise_seed'
    const dimension = node.class_type === 'ImageScale' && (key === 'width' || key === 'height')
    return <div key={`${id}/${key}`} className="canvas-comfy-field" title={`#${id} ${inputLabel}`}>
      <div className="canvas-comfy-field-heading"><strong><IconImageTool tool="settings" size={12} />{label}</strong>
        <small>{typeof base === 'boolean' ? '开关' : typeof base === 'number' ? '数值' : '文本'}</small></div>
      {typeof base === 'boolean'
        ? <input aria-label={inputLabel} type="checkbox" checked={value === true} disabled={busy} onChange={event => change(event.target.checked)} />
        : typeof base === 'number'
          ? <div className="canvas-comfy-number">
            <input key={String(value)} aria-label={inputLabel} type="number" step={dimension ? 1 : 'any'}
              min={dimension ? 0 : undefined} max={dimension ? 16384 : undefined} disabled={busy} defaultValue={String(value)}
            onBlur={event => {
              const parsed = event.target.valueAsNumber
              if (!Number.isFinite(parsed) || !event.target.validity.valid) event.target.value = String(value)
              else if (parsed !== value) change(parsed)
            }} />
            {seed && <button type="button" aria-label={`更换${inputLabel}的随机种子`} title="随机种子" disabled={busy}
              onClick={() => {
                const [high, low] = crypto.getRandomValues(new Uint32Array(2))
                change((high & 0x1fffff) * 0x100000000 + low)
              }}><IconImageTool tool="dice" size={14} /></button>}
          </div>
          : key === 'text' || key === 'prompt'
            ? <textarea aria-label={inputLabel} rows={3} value={String(value)} disabled={busy}
              onChange={event => change(event.target.value)} />
            : <input aria-label={inputLabel} value={String(value)} disabled={busy}
              onChange={event => change(event.target.value)} />}
    </div>
  }

  return (
    <>
      <div className="nx-node-header">
        <span title={workflow?.title}>{workflow?.title ?? 'ComfyUI'}</span>
        <button type="button" className="node-close nodrag" aria-label="删除 ComfyUI 节点" onClick={onDelete}><IconTrash size={12} /></button>
      </div>
      <div className={`canvas-comfy-node canvas-node-tools nodrag nopan${configured ? ' is-configured' : ''}`}
        style={configured ? { '--comfy-form-height': `${formHeight}px` } as CSSProperties : undefined}>
        <header className="canvas-comfy-heading">
          <span><IconImageTool tool="workflow" size={17} /></span>
          <label>COMFYUI 工作流<select aria-label="ComfyUI 工作流" value={workflow?.id ?? ''} disabled={busy || loading}
            onChange={(event) => onChange({ workflowId: event.target.value, comfyFields: {}, comfyImages: {} })}>
            <option value="">{loading ? '读取工作流…' : '选择工作流'}</option>
            {workflows.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select></label>
          {workflow && <small className="canvas-comfy-ready"
            title={busy ? undefined : '已通过导入检查，运行时连接本地 ComfyUI'}>{busy ? '运行中' : '可运行'}</small>}
        </header>
        {!loading && workflows.length === 0 && <button type="button" className="btn small" onClick={() => setTab('comfyui')}>前往 ComfyUI 导入工作流</button>}
        {workflow && <>
          <div className="canvas-comfy-status">
            <span>参数 {parameters.length} 个 · 素材 {loaders.length} 项</span><span>· 本地工作流</span>
          </div>
          <p className="canvas-comfy-status">工作流检查通过，可以运行</p>
          <div className="canvas-comfy-parameters nowheel" key={workflow.id}>
            {!!core.length && <div className="canvas-comfy-section">
              <strong>核心参数</strong><small>{core.length}</small>
            </div>}
            {core.map(field => {
              if (!field.image) return renderField(field)
              const { nodeId: id, node, label: title } = field
              const index = loaders.indexOf(field)
              const chosen = data.comfyImages?.[id]
              const path = chosen === null ? undefined : chosen ?? images[index]
              const disconnected = !!path && !images.includes(path)
              const original = data.comfyFields?.[id]?.image ?? node.inputs.image
              return <div className="canvas-comfy-field" key={id}>
                <div className="canvas-comfy-field-heading"><strong><IconImage size={12} />{title}</strong><small>可选输入</small></div>
                <details className="canvas-comfy-input">
                  <summary className={path && !disconnected ? 'is-connected' : undefined}>
                    {path && !disconnected ? <>
                      <NodeImage path={path} label={`${title}缩略图`} />
                      <span><strong>已连接</strong><small title={fileName(path)}>{fileName(path)}</small></span>
                    </> : <>
                      <IconImageTool tool="cornerArrow" size={14} />
                      <span>{disconnected ? '上游图片已断开' : chosen === null ? '使用工作流中的图片' : '连接上游图片'}</span>
                    </>}
                  </summary>
                  {!images.length && <p>从图片节点的输出端口连线到此节点的输入端口。</p>}
                  <select aria-label={`${title}的图片来源`} disabled={busy} value={chosen === null ? 'original' : chosen ?? ''} onChange={event => {
                    const value = event.target.value
                    const next = { ...data.comfyImages }
                    if (!value) delete next[id]
                    else next[id] = value === 'original' ? null : value
                    onChange({ comfyImages: next, workflowId: workflow.id })
                  }}>
                    <option value="">{images[index] ? `自动 · ${fileName(images[index])}` : '自动 · 暂无上游图片'}</option>
                    <option value="original">使用工作流中的图片</option>
                    {chosen && !images.includes(chosen) && <option value={chosen} disabled>上游图片已断开</option>}
                    {[...new Set(images)].map(path => <option key={path} value={path}>{fileName(path)}</option>)}
                  </select>
                  {!path && typeof original === 'string' && <label>工作流图片文件名
                    <input value={original} disabled={busy} onChange={event => changeField(id, 'image', event.target.value)} />
                  </label>}
                </details>
              </div>
            })}
            {advanced.length > 0 && <details>
              <summary className="canvas-comfy-section canvas-comfy-advanced"><strong>高级参数</strong><small>{advanced.length}</small></summary>
              <div className="canvas-comfy-fields">{advanced.map(renderField)}</div>
            </details>}
          </div>
        </>}
        {inlinePaths.length ? <div className={`paint-result-grid ${inlinePaths.length > 1 ? 'multiple' : ''}`}>
          {inlinePaths.map((path, index) => <ComfyInlineResultImage key={path} path={path} index={index} canDrag={canDragImage} />)}
        </div> : null}
        {error && <p className="error-line" role="alert">{error}</p>}
        {save.error && <p className="error-line" role="alert">{save.error}</p>}
        {status && <span role="status" className="muted">{status}</span>}
        {(workflow || run || inlinePaths.length) ? <div className="canvas-comfy-actions">
          {workflow && <>
            <span><IconCheck size={12} />参数自动保存</span>
            <button type="button" className="primary" disabled={busy}
              onClick={() => void submit(Date.now())}><IconImageTool tool="play" size={15} />{submitting ? '正在提交…' : '运行工作流'}</button>
          </>}
          {(run || latest?.phase === 'waiting' || latest?.phase === 'paused') &&
            (watching || latest?.phase === 'waiting' ? <button type="button" onClick={stopWaiting}>停止等待</button>
              : <button type="button" onClick={resume}>继续查询</button>)}
          {!!inlinePaths.length && <button type="button" disabled={save.busy} onClick={() =>
            void save.run(async () => { await api.saveCanvasFiles(inlinePaths) })}>下载结果</button>}
        </div> : null}
      </div>
    </>
  )
}
