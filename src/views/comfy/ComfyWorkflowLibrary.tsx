import { useEffect, useRef, useState, type ReactNode } from 'react'
import { api } from '../../api'
import { IconEdit } from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import { describeComfyFields, type ComfyFormField, type ComfyGraph, type ComfyImage, type ComfyWorkflow } from './comfyTypes'
import './ComfyWorkflowLibrary.css'

interface Run {
  id: string
  url: string
  startedAt: number
  timeout: number
}

function previewUrl(url: string, image: ComfyImage) {
  return `${url.replace(/\/+$/, '')}/view?${new URLSearchParams({ ...image })}`
}

function sendWorkflowToCanvas(item: ComfyWorkflow) {
  useWorkbench.setState({ requestedComfyWorkflow: { id: item.id, title: item.title }, tab: 'canvas', historyOpen: false })
}

export function ComfyWorkflowLibrary({ url, connected, hidden, importSignal, onAdvanced, offline }: {
  url: string
  connected: boolean
  hidden: boolean
  importSignal?: number
  onAdvanced: () => void
  offline: ReactNode
}) {
  const [items, setItems] = useState<ComfyWorkflow[]>([])
  const [active, setActive] = useState<ComfyWorkflow>()
  const [editingForm, setEditingForm] = useState(false)
  const [filter, setFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'ready' | 'attention'>('all')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const picker = useRef<HTMLInputElement>(null)
  const formName = useRef<HTMLInputElement>(null)
  const [rename, setRename] = useState<{ id: string; value: string; error?: string }>()
  const [renaming, setRenaming] = useState(false)

  async function saveName(item: ComfyWorkflow) {
    if (!rename || renaming) return
    const title = rename.value.trim()
    if (!title) return
    if (title === item.title) {
      setRename(undefined)
      return
    }
    setRenaming(true)
    try {
      await api.renameComfyWorkflow(item.id, title)
      setItems(list => list.map(entry => entry.id === item.id ? { ...entry, title } : entry))
      setActive(current => current?.id === item.id ? { ...current, title } : current)
      setFilter(query => title.toLowerCase().includes(query.trim().toLowerCase()) ? query : '')
      setRename(undefined)
    } catch (err) {
      setRename({ ...rename, error: String(err) })
    } finally {
      setRenaming(false)
    }
  }

  useEffect(() => {
    if (importSignal && importSignal > 0) {
      picker.current?.click()
    }
  }, [importSignal])

  useEffect(() => {
    let current = true
    void api.listComfyWorkflows().then(
      (list) => { if (current) setItems(list) },
      (err) => { if (current) setError(String(err)) },
    ).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [])

  async function importWorkflow(file: File) {
    setError('')
    setLoading(true)
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('工作流 JSON 须小于 8 MB。')
      const saved = await api.importComfyWorkflow(file.name.replace(/\.json$/i, ''), await file.text())
      setItems((list) => [saved, ...list])
      setActive(saved)
      setEditingForm(false)
      setFilter('')
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading(false)
    }
  }

  async function remove(item: ComfyWorkflow) {
    if (!window.confirm(`从工作流库移除「${item.title}」？`)) return
    try {
      await api.deleteComfyWorkflow(item.id)
      setItems((list) => list.filter((entry) => entry.id !== item.id))
      setActive((current) => current?.id === item.id ? undefined : current)
      if (active?.id === item.id) setEditingForm(false)
    } catch (err) {
      setError(String(err))
    }
  }

  const shown = items.filter((item) => {
    if (!item.title.toLowerCase().includes(filter.trim().toLowerCase())) return false
    const nodeCount = Object.keys(item.graph).length
    const ready = connected && nodeCount > 0
    if (statusFilter === 'ready') return ready
    if (statusFilter === 'attention') return !ready
    return true
  })

  return <div className="comfy-library" hidden={hidden}>
    <aside className="comfy-workflows">
      <h2>我的工作流</h2>
      <p className="muted">选择工作流，填写参数后即可本地生成。</p>
      <button type="button" className="btn primary" disabled={loading} onClick={() => picker.current?.click()}>导入工作流</button>
      <input type="file" ref={picker} hidden accept=".json,application/json" onChange={(event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) void importWorkflow(file)
      }} />
      <label className="field">状态筛选
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
          <option value="all">全部工作流 ({items.length})</option>
          <option value="ready">可运行</option>
          <option value="attention">需要处理</option>
        </select>
      </label>
      <label className="field">搜索工作流<input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="例如：分层、放大" /></label>
      {error && <p role="alert" className="error-line">{error}</p>}
      {loading && <p role="status">正在读取工作流</p>}
      {!loading && !shown.length && <p className="muted">{filter ? '没有匹配的工作流。' : '暂无工作流。'}</p>}
      <div className="comfy-library-list">
        {shown.map((item) => <article key={item.id} className={active?.id === item.id ? 'selected' : ''}>
          {rename?.id === item.id ? <form className="comfy-rename" onSubmit={event => {
            event.preventDefault()
            void saveName(item)
          }}>
            <input autoFocus aria-label="工作流名称" maxLength={160} value={rename.value}
              disabled={renaming} onFocus={event => event.currentTarget.select()}
              onChange={event => setRename({ id: item.id, value: event.target.value })}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setRename(undefined)
                }
              }} />
            {rename.error && <span role="alert" className="error-line">{rename.error}</span>}
            <div className="row">
              <button type="submit" className="btn small primary" disabled={renaming || !rename.value.trim()}>保存</button>
              <button type="button" className="btn small" disabled={renaming} onClick={() => setRename(undefined)}>取消</button>
            </div>
          </form> : <button type="button" className="comfy-workflow-title" title="重命名"
            aria-label={`重命名「${item.title}」`} disabled={renaming}
            onClick={() => {
              if (editingForm && active?.id === item.id) {
                formName.current?.select()
                return
              }
              setRename({ id: item.id, value: item.title })
            }}>
            <strong>{item.title}</strong><IconEdit size={14} />
          </button>}
          <small>{Object.keys(item.graph).length} 个节点 · 本地工作流</small>
          {rename?.id !== item.id && <div className="row">
            <button type="button" className="btn small" aria-pressed={active?.id === item.id} onClick={() => {
              setActive(item)
              setEditingForm(false)
            }}>打开</button>
            <button type="button" className="btn small" onClick={() => sendWorkflowToCanvas(item)}>送到画布</button>
            <button type="button" className="btn small danger" onClick={() => void remove(item)}>移除</button>
          </div>}
        </article>)}
      </div>
    </aside>
    <div className="comfy-library-main">
      {active ? <>
        <div hidden={editingForm}>
          <WorkflowRunner key={active.id} item={active} url={url} connected={connected} onAdvanced={onAdvanced}
            onEditForm={() => {
              if (rename?.id === active.id) {
                if (renaming) return
                setRename(undefined)
              }
              setEditingForm(true)
            }} onRemove={() => void remove(active)} />
        </div>
        {editingForm && <WorkflowFormEditor key={active.id} item={active} nameRef={formName}
          onSave={saved => {
            setItems(items => items.map(item => item.id === saved.id ? saved : item))
            setActive(saved)
            setEditingForm(false)
          }} />}
      </> :
        connected ? <div className="nx-desktop-empty"><strong>导入或选择工作流</strong><span>在 ComfyUI 中导出 API 格式 JSON 后即可导入。</span>
          <button type="button" className="btn" onClick={onAdvanced}>打开高级编辑</button></div> : offline}
    </div>
  </div>
}

function WorkflowFormEditor({ item, onSave, nameRef }: {
  nameRef: React.RefObject<HTMLInputElement | null>
  item: ComfyWorkflow
  onSave: (saved: ComfyWorkflow) => void
}) {
  const [title, setTitle] = useState(item.title)
  const [fields, setFields] = useState<ComfyFormField[]>(() =>
    describeComfyFields(item).map(({ nodeId, input, label }) => ({ nodeId, input, label })))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  function move(index: number, offset: number) {
    const next = [...fields]
    const target = index + offset
    if (target < 0 || target >= next.length) return
    const [field] = next.splice(index, 1)
    next.splice(target, 0, field)
    setFields(next)
  }

  async function save() {
    setSaving(true)
    setError('')
    try {
      onSave(await api.updateComfyWorkflowForm(item.id, title, fields))
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  return <form className="card comfy-form-editor" aria-label="应用名称与输入项" onSubmit={event => {
    event.preventDefault()
    if (!saving && title.trim()) void save()
  }}>
    <h2>应用名称与输入项</h2>
    <input ref={nameRef} aria-label="应用名称" value={title} maxLength={160} required disabled={saving}
      onChange={event => setTitle(event.target.value)} />
    {fields.map((field, index) => <div key={JSON.stringify([field.nodeId, field.input])} className="comfy-form-field">
      <input aria-label={`输入项 ${index + 1} 名称`} title={`#${field.nodeId} · ${field.input}`}
        value={field.label ?? ''} maxLength={80} disabled={saving} onChange={event => {
          const label = event.target.value
          setFields(fields.map((field, i) => i === index ? { ...field, label } : field))
        }} />
      <button type="button" className="btn small" disabled={saving || index === 0} onClick={() => move(index, -1)}>上移</button>
      <button type="button" className="btn small" disabled={saving || index === fields.length - 1} onClick={() => move(index, 1)}>下移</button>
    </div>)}
    {error && <p role="alert" className="error-line">{error}</p>}
    <button className="btn primary comfy-form-save" type="submit" disabled={saving || !title.trim()}>{saving ? '保存中…' : '保存'}</button>
  </form>
}

function WorkflowRunner({ item, url, connected, onAdvanced, onEditForm, onRemove }: {
  item: ComfyWorkflow
  url: string
  connected: boolean
  onAdvanced: () => void
  onEditForm: () => void
  onRemove: () => void
}) {
  const { pickImageFiles, importAsset, pushToast } = useWorkbench()
  const [graph, setGraph] = useState<ComfyGraph>(() => structuredClone(item.graph))
  const [inputs, setInputs] = useState<Record<string, string>>({})
  const [run, setRun] = useState<Run>()
  const [watching, setWatching] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [images, setImages] = useState<ComfyImage[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!run || !watching) return
    let active = true
    let timer = 0
    async function poll(task: Run) {
      try {
        const status = await api.comfyWorkflowStatus(task.url, task.id)
        if (!active) return
        if (status.state === 'waiting' && Date.now() - task.startedAt < task.timeout) {
          timer = window.setTimeout(() => void poll(task), 1500)
          return
        }
        setWatching(false)
        if (status.state === 'finished') {
          setImages(status.images)
          setNote(status.images.length ? '生成完成' : '工作流已完成，未返回图片。')
        } else if (status.state === 'failed') {
          setError(status.message)
        } else {
          setNote('等待超时。可继续查询此任务。')
        }
      } catch (err) {
        if (!active) return
        setError(String(err))
        setWatching(false)
      }
    }
    void poll(run)
    return () => { active = false; window.clearTimeout(timer) }
  }, [run, watching])

  async function submit() {
    setSubmitting(true)
    setError('')
    setNote('')
    try {
      const prefs = await api.getAppPreferences()
      const id = await api.queueComfyWorkflow(url, graph, Object.entries(inputs).map(([nodeId, path]) => ({ nodeId, path })))
      setImages([])
      setRun({ id, url, startedAt: Date.now(), timeout: prefs.comfyTimeoutSecs * 1000 })
      setWatching(true)
    } catch (err) {
      setError(String(err))
    } finally {
      setSubmitting(false)
    }
  }

  async function save(image: ComfyImage, asAsset: boolean) {
    if (!run) return
    setSaving(true)
    try {
      const path = await api.saveComfyOutput(run.url, image)
      if (asAsset && !await importAsset({ path, name: image.filename, folder: 'ComfyUI' })) return
      pushToast({ title: asAsset ? '已导入素材库' : '已保存结果', body: path, tone: 'success' })
    } catch (err) {
      setError(String(err))
    } finally {
      setSaving(false)
    }
  }

  function change(nodeId: string, key: string, value: unknown) {
    setGraph((current) => ({ ...current, [nodeId]: {
      ...current[nodeId], inputs: { ...current[nodeId].inputs, [key]: value },
    } }))
  }

  const busy = submitting || watching
  const parameters = item.formFields != null ? describeComfyFields(item) : undefined
  return <div className="comfy-runner">
    <header className="row between"><h2>{item.title}</h2><div className="row">
      <button type="button" className="btn" onClick={() => sendWorkflowToCanvas(item)}>导出到小美画布</button>
      <details className="comfy-manage">
        <summary className="btn">管理工作流</summary>
        <div className="comfy-manage-actions">
          <button type="button" className="btn small" onClick={event => {
            event.currentTarget.closest('details')?.removeAttribute('open')
            onEditForm()
          }}>编辑表单</button>
          <button type="button" className="btn small danger" onClick={onRemove}>删除工作流</button>
        </div>
      </details>
      <button type="button" className="btn" onClick={onAdvanced}>打开高级编辑</button>
    </div></header>
    <div className="comfy-runner-columns">
      <form className="card" onSubmit={(event) => { event.preventDefault(); if (!busy) void submit() }}>
        <h3>工作流参数</h3>
        {!connected && <p className="muted">连接 ComfyUI 服务后可运行。</p>}
        {parameters ? parameters.map(({ nodeId, input, image, value: initial, label, node }) => {
          const key = `${nodeId}/${input}`
          const value = graph[nodeId].inputs[input] ?? initial
          const dimension = node.class_type === 'ImageScale' && (input === 'width' || input === 'height')
          if (image) return <div key={key} className="field">
            <span>{label}</span>
            <button type="button" className="btn small" disabled={busy} onClick={async () => {
              const [path] = await pickImageFiles(false)
              if (path) setInputs(current => ({ ...current, [nodeId]: path }))
            }}>{inputs[nodeId]?.split(/[\\/]/).at(-1) ?? '选择一张图片'}</button>
          </div>
          return <label className="field" key={key}>{label}
            {typeof initial === 'boolean' ? <input type="checkbox" checked={Boolean(value)} disabled={busy}
              onChange={event => change(nodeId, input, event.target.checked)} />
              : typeof initial === 'number' ? <input type="number" min={dimension ? 0 : undefined} max={dimension ? 16384 : undefined}
                step={dimension ? 1 : 'any'} required value={String(value)} disabled={busy}
                onChange={event => change(nodeId, input, event.target.value === '' ? '' : event.target.valueAsNumber)} />
                : <input value={String(value)} disabled={busy} onChange={event => change(nodeId, input, event.target.value)} />}
          </label>
        }) : Object.entries(item.graph).map(([nodeId, node]) => {
          const fields = Object.entries(node.inputs).filter(([, value]) => ['string', 'boolean', 'number'].includes(typeof value))
          if (!fields.length) return null
          return <details className="nx-comfy-node-fields" key={nodeId} open={node.class_type === 'LoadImage' || node.class_type === 'CLIPTextEncode'}>
            <summary>{node._meta?.title || node.class_type} <small>#{nodeId}</small></summary>
            {fields.map(([key, initial]) => {
              const value = graph[nodeId].inputs[key]
              return <label key={key} className="field">{key}
                {typeof initial === 'boolean' ? <input type="checkbox" checked={Boolean(value)} disabled={busy} onChange={(event) => change(nodeId, key, event.target.checked)} /> :
                  typeof initial === 'number' ? <input type="number" step="any" required value={String(value)} disabled={busy}
                    onChange={(event) => change(nodeId, key, event.target.value === '' ? '' : event.target.valueAsNumber)} /> :
                    <input value={String(value)} disabled={busy || (key === 'image' && !!inputs[nodeId])} onChange={(event) => change(nodeId, key, event.target.value)} />}
              </label>
            })}
            {node.class_type === 'LoadImage' && <div className="row">
              <button type="button" className="btn small" disabled={busy} onClick={async () => {
                const [path] = await pickImageFiles(false)
                if (path) setInputs((current) => ({ ...current, [nodeId]: path }))
              }}>选择本地图片</button>
              {inputs[nodeId] && <small title={inputs[nodeId]}>{inputs[nodeId].split(/[\\/]/).at(-1)}</small>}
            </div>}
          </details>
        })}
        <button type="submit" className="btn primary" disabled={!connected || busy}>{submitting ? '正在提交…' : '开始生成'}</button>
      </form>
      <section className="card comfy-result">
        <div className="row between"><h3>结果预览</h3>{run && <small title={run.id}>任务 {run.id.slice(0, 8)}</small>}</div>
        {error && <p className="error-line" role="alert">{error}</p>}
        {watching && <p role="status">正在等待 ComfyUI 生成结果…</p>}
        {note && !watching && <p role="status">{note}</p>}
        {run && !images.length && (watching ?
          <button type="button" className="btn small" onClick={() => { setWatching(false); setNote('已停止等待') }}>停止等待</button> :
          <button type="button" className="btn small" disabled={submitting} onClick={() => { setError(''); setRun({ ...run, startedAt: Date.now() }); setWatching(true) }}>继续查询</button>)}
        {!images.length && !watching && !error && <div className="nx-desktop-empty">生成完成后，结果会显示在这里。</div>}
        {run && images.map((image, index) => <figure key={`${image.subfolder}/${image.filename}/${index}`}>
          <img src={previewUrl(run.url, image)} alt={image.filename} />
          <figcaption className="row">
            <button type="button" className="btn small" disabled={saving} onClick={() => void save(image, false)}>保存图片</button>
            <button type="button" className="btn small" disabled={saving} onClick={() => void save(image, true)}>导入素材库</button>
          </figcaption>
        </figure>)}
      </section>
    </div>
  </div>
}
