import { useWorkflowRunner } from './useWorkflowRunner'
import { memo, useEffect, useId, useMemo, useRef, useState } from 'react'
import { api } from '../../../api'
import { IconChevronDown, IconImage, IconImageTool, IconTrash } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import {
  describeComfyFields,
  generateRandomComfySeed,
  isComfyPromptInput,
  isComfySeedInput,
  partitionComfyFields,
  type ComfyFieldValue,
  type ComfyOutcome,
  type ComfyRun,
  type ComfyWorkflow,
  type DescribedComfyField,
} from '../../comfy/comfyTypes'
import { fileName } from '../graph/canvasNodePorts'
import { useNodeAction } from '../graph/canvasNodeData'
import { NodeImage } from '../graph/CanvasNodeTools'
import { useComfyPoll } from '../../comfy/useComfyPoll'

function deadlineAfter(seconds: number) {
  return Date.now() + seconds * 1000
}

export interface CanvasComfyData {
  title?: string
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
  return <img src={url} alt={`生成结果 ${index + 1}`} className="paint-result-img"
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
  const fieldIdPrefix = useId()
  const save = useNodeAction()
  const setTab = useWorkbench((state) => state.setTab)
  const tab = useWorkbench((state) => state.tab)
  const run = data.comfyRun
  const latest = latestComfyResult?.outcome
  const workflow = data.workflowId === undefined ? workflows[0] : workflows.find(item => item.id === data.workflowId)
  const parameters = useMemo(() => (workflow ? describeComfyFields(workflow) : []), [workflow])
  const loaders = useMemo(() => parameters.filter(field => field.image), [parameters])
  const { primary, advanced } = useMemo(() => partitionComfyFields(parameters), [parameters])
  const isWaiting = watching || latest?.phase === 'waiting'
  const isSubmitting = submitting || (latest?.phase === 'submitting' && Boolean(latestComfyResult?.submitting))
  const busy = isSubmitting || isWaiting
  const isPaused = !busy && (latest?.phase === 'paused' || (Boolean(run) && !watching))
  const inlinePaths = latestComfyResult ? [] : data.resultPaths ?? []

  // 单一信号：运行中状态由主按钮直接呈现，这里只承接需要用户知悉或处理的结果状态
  const statusNotice = busy
    ? ''
    : latest?.phase === 'submitting'
      ? '未能提交，请查看右侧结果卡'
      : latest?.phase === 'finished'
        ? (latest.paths.length ? '' : '已生成完，但没有输出图片')
        : latest?.phase === 'failed'
          ? '生成失败，请查看右侧结果卡'
          : latest?.phase === 'paused'
            ? '已暂停等待，后台可能仍在生成'
            : notice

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
      setNotice(result.paths.length ? '' : '已生成完，但没有输出图片')
    } else if (result.phase === 'failed') {
      setError(result.message)
      onChange({ comfyRun: null })
    } else {
      setNotice(result.message)
    }
    setWatching(false)
  })

  async function submit(startedAt: number, reuseId?: string, signal?: AbortSignal) {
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
        if (chosen && !images.includes(chosen)) {
          throw new Error('连入的图片已断开，请重新连线或在图片选项里切换来源。')
        }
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

  useWorkflowRunner(loading ? undefined : async job => {
    if (!workflow || busy || submission.current) throw Error('当前工作流暂不可用或正在生成')
    const output = await submit(job.startedAt, undefined, job.signal)
    if (!output) throw Error('未能提交生成任务')
    await job.wait(() => {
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
      onUpdateComfyResult?.(latestComfyResult.id, {
        startedAt: latest.startedAt,
        phase: 'waiting',
        run: { ...latest.run, deadline: deadlineAfter(180) },
      })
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
      onUpdateComfyResult?.(latestComfyResult.id, {
        ...latest,
        phase: 'paused',
        message: '已暂停等待，后台可能仍在生成。',
      })
    } else {
      setWatching(false)
      setNotice('已暂停等待，后台可能仍在生成')
    }
  }

  function changeField(id: string, key: string, next: ComfyFieldValue) {
    onChange({
      workflowId: workflow?.id,
      comfyFields: { ...data.comfyFields, [id]: { ...data.comfyFields?.[id], [key]: next } },
    })
  }

  function renderImageField(field: DescribedComfyField) {
    const { nodeId: id, node, label: title } = field
    const index = loaders.indexOf(field)
    const chosen = data.comfyImages?.[id]
    const path = chosen === null ? undefined : chosen ?? images[index]
    const disconnected = !!path && !images.includes(path)
    const connected = Boolean(path && !disconnected)
    const original = data.comfyFields?.[id]?.image ?? node.inputs.image
    const sourceSelectId = `${fieldIdPrefix}-img-${id}`
    const originalInputId = `${fieldIdPrefix}-orig-${id}`
    const uniqueImages = [...new Set(images)]

    return (
      <div className="canvas-comfy-param is-full-span" key={`img/${id}`}>
        <div className="canvas-comfy-param-head">
          <span className="canvas-comfy-param-label">{title}</span>
          {disconnected && <span className="canvas-comfy-param-warn">已断开</span>}
        </div>
        <details className="canvas-comfy-image-slot">
          <summary
            className={`canvas-comfy-image-trigger${connected ? ' is-connected' : ''}${disconnected ? ' is-disconnected' : ''}`}
          >
            {connected && path ? (
              <>
                <NodeImage path={path} label={title} />
                <span className="canvas-comfy-image-name" title={fileName(path)}>{fileName(path)}</span>
                <span className="canvas-comfy-image-switch" aria-hidden="true">
                  <span>更换</span>
                  <IconChevronDown size={12} />
                </span>
              </>
            ) : (
              <>
                <span className="canvas-comfy-image-icon" aria-hidden="true">
                  {chosen === null ? <IconImage size={15} /> : <IconImageTool tool="cornerArrow" size={14} />}
                </span>
                <span className="canvas-comfy-image-placeholder">
                  {disconnected
                    ? '连入的图片已断开，点此切换'
                    : chosen === null
                      ? '使用模板自带图片'
                      : '从左侧圆点连入图片'}
                </span>
                <span className="canvas-comfy-image-switch" aria-hidden="true">
                  <IconChevronDown size={12} />
                </span>
              </>
            )}
          </summary>
          <div className="canvas-comfy-image-panel">
            {!images.length && chosen !== null && (
              <p className="canvas-comfy-hint">把图片节点右侧圆点连到本节点左侧圆点即可。</p>
            )}
            <div className="canvas-comfy-sub-field">
              <label htmlFor={sourceSelectId}>图片来源</label>
              <select
                id={sourceSelectId}
                disabled={busy}
                value={chosen === null ? 'original' : chosen ?? ''}
                onChange={event => {
                  const value = event.target.value
                  const next = { ...data.comfyImages }
                  if (!value) delete next[id]
                  else next[id] = value === 'original' ? null : value
                  onChange({ comfyImages: next, workflowId: workflow?.id })
                }}
              >
                <option value="">
                  {images[index] ? `自动（${fileName(images[index])}）` : '自动（等待连入图片）'}
                </option>
                <option value="original">改用模板自带图片</option>
                {chosen && !images.includes(chosen) && <option value={chosen} disabled>原图片已断开</option>}
                {uniqueImages.map(item => <option key={item} value={item}>{fileName(item)}</option>)}
              </select>
            </div>
            {chosen === null && typeof original === 'string' && (
              <div className="canvas-comfy-sub-field">
                <label htmlFor={originalInputId}>模板自带图片名</label>
                <input
                  id={originalInputId}
                  value={original}
                  disabled={busy}
                  onChange={event => changeField(id, 'image', event.target.value)}
                />
              </div>
            )}
          </div>
        </details>
      </div>
    )
  }

  function renderField(field: DescribedComfyField, inAdvanced = false) {
    if (field.image) return renderImageField(field)
    const { nodeId: id, input: key, value: base, label, node } = field
    const value = data.comfyFields?.[id]?.[key] ?? base
    const change = (next: ComfyFieldValue) => changeField(id, key, next)
    const seed = isComfySeedInput(key)
    const prompt = isComfyPromptInput(key, base)
    const dimension = node.class_type === 'ImageScale' && (key === 'width' || key === 'height')
    const inputId = `${fieldIdPrefix}-${id}-${key}`
    const fullSpan = !inAdvanced || seed || prompt || typeof base === 'boolean'

    if (typeof base === 'boolean') {
      return (
        <label key={`${id}/${key}`} htmlFor={inputId} className="canvas-comfy-toggle is-full-span">
          <input
            id={inputId}
            type="checkbox"
            checked={value === true}
            disabled={busy}
            onChange={event => change(event.target.checked)}
          />
          <span>{label}</span>
        </label>
      )
    }

    return (
      <div
        key={`${id}/${key}`}
        className={`canvas-comfy-param${fullSpan ? ' is-full-span' : ''}`}
      >
        <label htmlFor={inputId} className="canvas-comfy-param-label">{label}</label>
        {typeof base === 'number' ? (
          <div className="canvas-comfy-number">
            <input
              id={inputId}
              key={String(value)}
              type="number"
              step={dimension || seed ? 1 : 'any'}
              min={dimension ? 0 : undefined}
              max={dimension ? 16384 : undefined}
              disabled={busy}
              defaultValue={String(value)}
              onBlur={event => {
                const parsed = event.target.valueAsNumber
                if (!Number.isFinite(parsed) || !event.target.validity.valid) event.target.value = String(value)
                else if (parsed !== value) change(parsed)
              }}
            />
            {seed && (
              <button
                type="button"
                className="canvas-comfy-dice-btn"
                aria-label={`随机换一个${label}`}
                title="随机换一个"
                disabled={busy}
                onClick={() => change(generateRandomComfySeed())}
              >
                <IconImageTool tool="dice" size={14} />
              </button>
            )}
          </div>
        ) : prompt ? (
          <textarea
            id={inputId}
            rows={3}
            value={String(value)}
            disabled={busy}
            placeholder="写下想要的效果或画面描述…"
            onChange={event => change(event.target.value)}
          />
        ) : (
          <input
            id={inputId}
            value={String(value)}
            disabled={busy}
            onChange={event => change(event.target.value)}
          />
        )}
      </div>
    )
  }

  return (
    <>
      <div className="nx-node-header">
        <span className="canvas-comfy-brand">
          <IconImageTool tool="workflow" size={14} />
          <span>工作流</span>
        </span>
        <button
          type="button"
          className="node-close nodrag"
          aria-label="删除工作流节点"
          title="删除节点"
          onClick={onDelete}
        >
          <IconTrash size={13} />
        </button>
      </div>

      <div className="canvas-comfy-node canvas-node-tools nodrag nopan">
        {(loading || workflows.length > 0) && (
          <select
            className="canvas-comfy-workflow-select"
            aria-label="选择工作流"
            title={workflow?.title || undefined}
            value={workflow?.id ?? ''}
            disabled={busy || loading}
            onChange={(event) => {
              const nextId = event.target.value
              const nextWorkflow = workflows.find(item => item.id === nextId)
              onChange({
                workflowId: nextId,
                ...(nextWorkflow ? { title: nextWorkflow.title } : {}),
                comfyFields: {},
                comfyImages: {},
              })
            }}
          >
            {(!workflow || loading) && (
              <option value="">{loading ? '正在读取…' : '选一个工作流'}</option>
            )}
            {workflows.map((item) => (
              <option key={item.id} value={item.id}>{item.title}</option>
            ))}
          </select>
        )}

        {!loading && workflows.length === 0 && (
          <div className="canvas-comfy-empty">
            <p>还没有可用的工作流</p>
            <button
              type="button"
              className="primary canvas-comfy-primary-btn"
              onClick={() => setTab('comfyui')}
            >
              去导入工作流
            </button>
          </div>
        )}

        {workflow && (
          <div className="canvas-comfy-parameters nowheel" key={workflow.id}>
            {primary.map(field => renderField(field, false))}

            {primary.length === 0 && advanced.length === 0 && (
              <p className="canvas-comfy-no-params">无需额外设置，直接点击下方开始生成</p>
            )}

            {advanced.length > 0 && (
              <details className="canvas-comfy-more">
                <summary className="canvas-comfy-more-summary">
                  <IconChevronDown size={13} />
                  <span>更多设置</span>
                  <small>{advanced.length} 项</small>
                </summary>
                <div className="canvas-comfy-more-body">
                  {advanced.map(field => renderField(field, true))}
                </div>
              </details>
            )}
          </div>
        )}

        {inlinePaths.length > 0 && (
          <div className={`paint-result-grid ${inlinePaths.length > 1 ? 'multiple' : ''}`}>
            {inlinePaths.map((path, index) => (
              <ComfyInlineResultImage key={path} path={path} index={index} canDrag={canDragImage} />
            ))}
          </div>
        )}

        {error && <p className="error-line canvas-comfy-alert" role="alert">{error}</p>}
        {save.error && <p className="error-line canvas-comfy-alert" role="alert">{save.error}</p>}
        {statusNotice && !error && !save.error && (
          <p role="status" className="canvas-comfy-notice">{statusNotice}</p>
        )}

        {(workflow || run || inlinePaths.length > 0) && (
          <div className="canvas-comfy-actions">
            {isWaiting && (
              <button type="button" className="canvas-comfy-ghost-btn" onClick={stopWaiting}>
                先不等了
              </button>
            )}
            {isPaused && workflow && (
              <button
                type="button"
                className="canvas-comfy-ghost-btn"
                onClick={() => void submit(Date.now())}
              >
                重新生成
              </button>
            )}
            {!isWaiting && !isPaused && inlinePaths.length > 0 && (
              <button
                type="button"
                className="canvas-comfy-ghost-btn"
                disabled={save.busy}
                onClick={() => void save.run(async () => { await api.saveCanvasFiles(inlinePaths) })}
              >
                {save.busy ? '正在保存…' : '保存图片'}
              </button>
            )}

            {isPaused ? (
              <button type="button" className="primary canvas-comfy-primary-btn" onClick={resume}>
                继续查看结果
              </button>
            ) : workflow ? (
              <button
                type="button"
                className="primary canvas-comfy-primary-btn"
                disabled={busy}
                onClick={() => void submit(Date.now())}
              >
                {busy
                  ? <span className="canvas-comfy-pulse-dot" aria-hidden="true" />
                  : <IconImageTool tool="play" size={14} />}
                <span>{isSubmitting ? '正在提交…' : isWaiting ? '正在生成…' : '开始生成'}</span>
              </button>
            ) : null}
          </div>
        )}
      </div>
    </>
  )
}
