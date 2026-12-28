import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { api } from '../../api'
import {
  IconArrowDown,
  IconArrowUp,
  IconCanvas,
  IconChevronDown,
  IconDownload,
  IconEdit,
  IconFolder,
  IconImage,
  IconImageTool,
  IconPlus,
  IconSearch,
  IconSliders,
  IconTrash,
  IconX,
} from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import {
  describeComfyFields,
  generateRandomComfySeed,
  isComfyPromptInput,
  isComfySeedInput,
  partitionComfyFields,
  type ComfyFormField,
  type ComfyGraph,
  type ComfyImage,
  type ComfyWorkflow,
  type DescribedComfyField,
} from './comfyTypes'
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

function LocalPickedImage({
  label,
  path,
  disabled,
  onPick,
  onClear,
}: {
  label: string
  path?: string
  disabled: boolean
  onPick: () => void
  onClear: () => void
}) {
  const preview = useWorkbench((state) => (path ? state.canvasPreviewCache[path] : undefined))
  const fallback = useWorkbench((state) => (path ? state.imageCache[path] : undefined))
  const ensureCanvasPreview = useWorkbench((state) => state.ensureCanvasPreview)
  const src = preview?.url ?? fallback
  const fileName = path?.split(/[\\/]/).at(-1)

  useEffect(() => {
    if (path) void ensureCanvasPreview(path)
  }, [path, ensureCanvasPreview])

  return (
    <div className="comfy-image-field">
      <span className="comfy-field-label">{label}</span>
      {path ? (
        <div className="comfy-image-picked">
          <button
            type="button"
            className="comfy-image-thumb-trigger"
            disabled={disabled}
            onClick={onPick}
            title="点击更换图片"
          >
            {src ? (
              <img src={src} alt={fileName ?? label} className="comfy-image-thumb" />
            ) : (
              <span className="comfy-image-thumb-fallback" aria-hidden="true">
                <IconImage size={22} />
              </span>
            )}
            <span className="comfy-image-picked-name" title={path}>
              {fileName}
            </span>
          </button>
          <div className="comfy-image-picked-actions">
            <button
              type="button"
              className="comfy-chip-btn"
              disabled={disabled}
              onClick={onPick}
            >
              换一张
            </button>
            <button
              type="button"
              className="comfy-icon-btn"
              aria-label={`清除${label}`}
              title="移除图片"
              disabled={disabled}
              onClick={onClear}
            >
              <IconX size={13} />
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="comfy-image-dropzone"
          disabled={disabled}
          onClick={onPick}
        >
          <span className="comfy-image-dropzone-icon" aria-hidden="true">
            <IconImage size={20} />
          </span>
          <span className="comfy-image-dropzone-text">
            <strong>选择一张图片</strong>
            <small>点这里从电脑挑选原图</small>
          </span>
        </button>
      )}
    </div>
  )
}

export function ComfyWorkflowLibrary({ url, connected, hidden, offline }: {
  url: string
  connected: boolean
  hidden: boolean
  offline: ReactNode
}) {
  const [items, setItems] = useState<ComfyWorkflow[]>([])
  const [active, setActive] = useState<ComfyWorkflow>()
  const [editingForm, setEditingForm] = useState(false)
  const [filter, setFilter] = useState('')
  const [onlyAttention, setOnlyAttention] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const picker = useRef<HTMLInputElement>(null)
  const formName = useRef<HTMLInputElement>(null)
  const [rename, setRename] = useState<{ id: string; value: string; error?: string }>()
  const [renaming, setRenaming] = useState(false)
  const autoSelectedRef = useRef(false)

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
    let current = true
    void api.listComfyWorkflows().then(
      (list) => {
        if (!current) return
        setItems(list)
      },
      (err) => { if (current) setError(String(err)) },
    ).finally(() => { if (current) setLoading(false) })
    return () => { current = false }
  }, [])

  // 服务在线且刚进快捷模式时，自动打开列表第一项，零基础不用再猜测要点哪里
  useEffect(() => {
    if (!hidden && connected && !active && items.length > 0 && !autoSelectedRef.current) {
      autoSelectedRef.current = true
      setActive(items[0])
    }
  }, [hidden, connected, active, items])

  async function importWorkflow(file: File) {
    setError('')
    setLoading(true)
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('文件不能超过 8 MB。')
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
    if (!window.confirm(`确定删除「${item.title}」吗？删除后不会影响原文件。`)) return
    try {
      await api.deleteComfyWorkflow(item.id)
      setItems((list) => list.filter((entry) => entry.id !== item.id))
      setActive((current) => current?.id === item.id ? undefined : current)
      if (active?.id === item.id) setEditingForm(false)
    } catch (err) {
      setError(String(err))
    }
  }

  const attentionCount = useMemo(
    () => items.filter((item) => Object.keys(item.graph).length === 0).length,
    [items],
  )

  const shown = items.filter((item) => {
    if (!item.title.toLowerCase().includes(filter.trim().toLowerCase())) return false
    if (onlyAttention) return Object.keys(item.graph).length === 0
    return true
  })

  return (
    <div className="comfy-library" hidden={hidden}>
      <aside className="comfy-workflows" aria-label="我的工作流">
        <div className="comfy-workflows-head">
          <div className="comfy-workflows-title">
            <h2>我的工作流</h2>
            {items.length > 0 && <span className="comfy-count">{items.length}</span>}
          </div>
          <button
            type="button"
            className="btn small comfy-import-btn"
            disabled={loading}
            onClick={() => picker.current?.click()}
          >
            <IconPlus size={13} />
            <span>导入</span>
          </button>
          <input
            type="file"
            ref={picker}
            hidden
            accept=".json,application/json"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void importWorkflow(file)
            }}
          />
        </div>

        <search className="comfy-search-box">
          <span className="comfy-search-icon" aria-hidden="true">
            <IconSearch size={14} />
          </span>
          <input
            type="search"
            aria-label="搜索工作流"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="搜索工作流…"
          />
        </search>

        {(attentionCount > 0 || onlyAttention) && (
          <div className="comfy-filter-pills" role="group" aria-label="状态筛选">
            <button
              type="button"
              className={!onlyAttention ? 'active' : ''}
              aria-pressed={!onlyAttention}
              onClick={() => setOnlyAttention(false)}
            >
              全部（{items.length}）
            </button>
            <button
              type="button"
              className={onlyAttention ? 'active' : ''}
              aria-pressed={onlyAttention}
              onClick={() => setOnlyAttention(true)}
            >
              需检查（{attentionCount}）
            </button>
          </div>
        )}

        {error && <p role="alert" className="error-line">{error}</p>}
        {loading && <p role="status" className="comfy-list-hint">正在读取列表…</p>}
        {!loading && !shown.length && (
          <p className="comfy-list-hint">
            {filter ? '没找到相关工作流' : '还没有工作流，点右上角「导入」添加'}
          </p>
        )}

        <div className="comfy-library-list" role="list">
          {shown.map((item) => {
            const isSelected = active?.id === item.id
            const isRenaming = rename?.id === item.id
            return (
              <article
                key={item.id}
                role="listitem"
                className={`comfy-library-item${isSelected ? ' selected' : ''}${isRenaming ? ' is-renaming' : ''}`}
              >
                {isRenaming ? (
                  <form
                    className="comfy-rename"
                    onSubmit={event => {
                      event.preventDefault()
                      void saveName(item)
                    }}
                  >
                    <input
                      autoFocus
                      aria-label="工作流名称"
                      maxLength={160}
                      value={rename.value}
                      disabled={renaming}
                      onFocus={event => event.currentTarget.select()}
                      onChange={event => setRename({ id: item.id, value: event.target.value })}
                      onKeyDown={event => {
                        if (event.nativeEvent.isComposing) return
                        if (event.key === 'Escape') {
                          event.preventDefault()
                          setRename(undefined)
                        }
                      }}
                    />
                    {rename.error && <span role="alert" className="error-line">{rename.error}</span>}
                    <div className="comfy-rename-actions">
                      <button
                        type="submit"
                        className="btn small primary"
                        disabled={renaming || !rename.value.trim()}
                      >
                        保存
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        disabled={renaming}
                        onClick={() => setRename(undefined)}
                      >
                        取消
                      </button>
                    </div>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      className="comfy-item-select"
                      aria-pressed={isSelected}
                      title={item.title}
                      onClick={() => {
                        setActive(item)
                        setEditingForm(false)
                      }}
                    >
                      <span className="comfy-item-name">{item.title}</span>
                    </button>
                    <div className="comfy-item-actions">
                      <button
                        type="button"
                        className="comfy-icon-btn"
                        title="重命名"
                        aria-label={`重命名「${item.title}」`}
                        disabled={renaming}
                        onClick={() => {
                          if (editingForm && active?.id === item.id) {
                            formName.current?.select()
                            return
                          }
                          setRename({ id: item.id, value: item.title })
                        }}
                      >
                        <IconEdit size={13} />
                      </button>
                      <button
                        type="button"
                        className="comfy-icon-btn"
                        title="发到画布"
                        aria-label={`发到画布「${item.title}」`}
                        onClick={() => sendWorkflowToCanvas(item)}
                      >
                        <IconCanvas size={13} />
                      </button>
                      <button
                        type="button"
                        className="comfy-icon-btn danger"
                        title="删除"
                        aria-label={`删除「${item.title}」`}
                        onClick={() => void remove(item)}
                      >
                        <IconTrash size={13} />
                      </button>
                    </div>
                  </>
                )}
              </article>
            )
          })}
        </div>
      </aside>

      <div className="comfy-library-main">
        {active ? (
          <>
            <div className="comfy-runner-host" hidden={editingForm}>
              <WorkflowRunner
                key={active.id}
                item={active}
                url={url}
                connected={connected}
                onRename={() => setRename({ id: active.id, value: active.title })}
                onEditForm={() => {
                  if (rename?.id === active.id) {
                    if (renaming) return
                    setRename(undefined)
                  }
                  setEditingForm(true)
                }}
                onRemove={() => void remove(active)}
              />
            </div>
            {editingForm && (
              <WorkflowFormEditor
                key={active.id}
                item={active}
                nameRef={formName}
                onCancel={() => setEditingForm(false)}
                onSave={saved => {
                  setItems(list => list.map(entry => entry.id === saved.id ? saved : entry))
                  setActive(saved)
                  setEditingForm(false)
                }}
              />
            )}
          </>
        ) : connected ? (
          <div className="comfy-empty-stage">
            <div className="comfy-empty-icon" aria-hidden="true">
              <IconImageTool tool="workflow" size={26} />
            </div>
            <strong>导入一个工作流开始使用</strong>
            <p className="muted">在 ComfyUI 里点「导出 (API)」得到 JSON 文件，再点左上角「导入」即可。</p>
            <button type="button" className="btn primary" onClick={() => picker.current?.click()}>
              <IconPlus size={14} /> 导入工作流文件
            </button>
          </div>
        ) : offline}
      </div>
    </div>
  )
}

function WorkflowFormEditor({ item, onSave, onCancel, nameRef }: {
  nameRef: React.RefObject<HTMLInputElement | null>
  item: ComfyWorkflow
  onSave: (saved: ComfyWorkflow) => void
  onCancel: () => void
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
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="comfy-runner">
      <form
        className="comfy-stage comfy-form-editor"
        aria-label="自定义选项名称与顺序"
        onSubmit={event => {
          event.preventDefault()
          if (!saving && title.trim()) void save()
        }}
      >
        <header className="comfy-form-editor-head">
          <h2>自定义选项名称与顺序</h2>
          <button type="button" className="btn small" disabled={saving} onClick={onCancel}>
            返回
          </button>
        </header>

        <label className="field">
          <span>显示名称</span>
          <input
            ref={nameRef}
            aria-label="显示名称"
            value={title}
            maxLength={160}
            required
            disabled={saving}
            onChange={event => setTitle(event.target.value)}
          />
        </label>

        {fields.length > 0 && (
          <div className="comfy-form-editor-list">
            <span className="comfy-field-label">可调整的选项</span>
            {fields.map((field, index) => (
              <div key={JSON.stringify([field.nodeId, field.input])} className="comfy-form-field">
                <input
                  aria-label={`选项 ${index + 1} 名称`}
                  title={`原参数：${field.input}（#${field.nodeId}）`}
                  value={field.label ?? ''}
                  maxLength={80}
                  disabled={saving}
                  onChange={event => {
                    const label = event.target.value
                    setFields(fields.map((entry, i) => i === index ? { ...entry, label } : entry))
                  }}
                />
                <div className="comfy-form-field-move">
                  <button
                    type="button"
                    className="comfy-icon-btn"
                    title="上移"
                    aria-label={`上移选项 ${index + 1}`}
                    disabled={saving || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <IconArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="comfy-icon-btn"
                    title="下移"
                    aria-label={`下移选项 ${index + 1}`}
                    disabled={saving || index === fields.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <IconArrowDown size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {error && <p role="alert" className="error-line">{error}</p>}

        <div className="comfy-form-editor-footer">
          <button className="btn primary" type="submit" disabled={saving || !title.trim()}>
            {saving ? '正在保存…' : '保存修改'}
          </button>
          <button type="button" className="btn" disabled={saving} onClick={onCancel}>
            取消
          </button>
        </div>
      </form>
    </div>
  )
}

function WorkflowRunner({ item, url, connected, onRename, onEditForm, onRemove }: {
  item: ComfyWorkflow
  url: string
  connected: boolean
  onRename: () => void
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
  const manageId = useId()
  const manageRef = useRef<HTMLDivElement>(null)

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
          setNote(status.images.length ? '' : '运行结束，这个工作流没有输出图片。')
        } else if (status.state === 'failed') {
          setError(status.message)
        } else {
          setNote('等太久了，任务可能还在后台跑，点下方继续查看结果。')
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
      pushToast({ title: asAsset ? '已存入素材库' : '已保存到电脑', body: path, tone: 'success' })
    } catch (err) {
      setError(String(err))
    } finally {
      setSaving(false)
    }
  }

  function change(nodeId: string, key: string, value: unknown) {
    setGraph((current) => ({
      ...current,
      [nodeId]: {
        ...current[nodeId],
        inputs: { ...current[nodeId].inputs, [key]: value },
      },
    }))
  }

  const busy = submitting || watching
  const allFields = useMemo(() => describeComfyFields(item), [item])
  const { primary, advanced } = useMemo(() => partitionComfyFields(allFields), [allFields])
  const needsImage = primary.some(field => field.image)
  const hasPickedImage = primary.some(field => field.image && Boolean(inputs[field.nodeId]))

  function renderField(field: DescribedComfyField) {
    const { nodeId, input, image, value: initial, label, node } = field
    const key = `${nodeId}/${input}`
    const value = graph[nodeId]?.inputs[input] ?? initial
    const dimension = node.class_type === 'ImageScale' && (input === 'width' || input === 'height')
    const seed = isComfySeedInput(input)

    if (image) {
      return (
        <LocalPickedImage
          key={key}
          label={label}
          path={inputs[nodeId]}
          disabled={busy}
          onPick={async () => {
            const [path] = await pickImageFiles(false)
            if (path) setInputs(current => ({ ...current, [nodeId]: path }))
          }}
          onClear={() => setInputs(current => {
            const next = { ...current }
            delete next[nodeId]
            return next
          })}
        />
      )
    }

    if (typeof initial === 'boolean') {
      return (
        <label key={key} className="comfy-toggle-field">
          <input
            type="checkbox"
            checked={Boolean(value)}
            disabled={busy}
            onChange={event => change(nodeId, input, event.target.checked)}
          />
          <span>{label}</span>
        </label>
      )
    }

    if (typeof initial === 'number') {
      return (
        <label className={`field comfy-param-field${seed ? ' is-full-span' : ''}`} key={key}>
          <span>{label}</span>
          <div className="comfy-number-row">
            <input
              type="number"
              min={dimension ? 0 : undefined}
              max={dimension ? 16384 : undefined}
              step={dimension || seed ? 1 : 'any'}
              required
              value={String(value)}
              disabled={busy}
              onChange={event => change(nodeId, input, event.target.value === '' ? '' : event.target.valueAsNumber)}
            />
            {seed && (
              <button
                type="button"
                className="comfy-icon-btn comfy-seed-roll"
                title="随机换一个编号"
                aria-label={`随机换一个${label}`}
                disabled={busy}
                onClick={() => change(nodeId, input, generateRandomComfySeed())}
              >
                <IconImageTool tool="dice" size={14} />
              </button>
            )}
          </div>
          {seed && <small className="comfy-field-hint">默认即可，换个数字会生成不同细节</small>}
        </label>
      )
    }

    if (isComfyPromptInput(input, initial)) {
      return (
        <label className="field comfy-param-field is-full-span" key={key}>
          <span>{label}</span>
          <textarea
            rows={3}
            value={String(value)}
            disabled={busy}
            placeholder="写下想要的效果或画面描述…"
            onChange={event => change(nodeId, input, event.target.value)}
          />
        </label>
      )
    }

    return (
      <label className="field comfy-param-field" key={key}>
        <span>{label}</span>
        <input
          value={String(value)}
          disabled={busy}
          onChange={event => change(nodeId, input, event.target.value)}
        />
      </label>
    )
  }

  return (
    <div className="comfy-runner">
      <header className="comfy-runner-header">
        <h2 title={item.title}>{item.title}</h2>
        <div className="comfy-runner-actions">
          <button type="button" className="btn small" onClick={() => sendWorkflowToCanvas(item)}>
            <IconCanvas size={14} />
            <span>发到画布</span>
          </button>

          <button
            type="button"
            className="btn small comfy-more-btn"
            popoverTarget={manageId}
          >
            <span>管理</span>
            <IconChevronDown size={13} />
          </button>

          <div
            id={manageId}
            ref={manageRef}
            popover="auto"
            className="comfy-popover-panel"
            aria-label="管理当前工作流"
          >
            <button
              type="button"
              className="comfy-popover-item"
              onClick={() => {
                manageRef.current?.hidePopover?.()
                onEditForm()
              }}
            >
              <IconSliders size={14} />
              <span>自定义选项</span>
            </button>
            <button
              type="button"
              className="comfy-popover-item"
              onClick={() => {
                manageRef.current?.hidePopover?.()
                onRename()
              }}
            >
              <IconEdit size={14} />
              <span>重命名</span>
            </button>
            <hr className="comfy-popover-divider" />
            <button
              type="button"
              className="comfy-popover-item danger"
              onClick={() => {
                manageRef.current?.hidePopover?.()
                onRemove()
              }}
            >
              <IconTrash size={14} />
              <span>删除工作流</span>
            </button>
          </div>
        </div>
      </header>

      <div className="comfy-stage">
        <form
          className="comfy-params-pane"
          aria-label="生成设置"
          onSubmit={(event) => {
            event.preventDefault()
            if (!busy) void submit()
          }}
        >
          <div className="comfy-params-scroll">
            {primary.map(renderField)}

            {primary.length === 0 && advanced.length === 0 && (
              <p className="muted">这个工作流无需额外填写，直接点下方开始生成即可。</p>
            )}

            {advanced.length > 0 && (
              <details className="comfy-disclosure comfy-more-fields">
                <summary>
                  <IconChevronDown size={14} />
                  <span>更多设置</span>
                  <small>{advanced.length} 项</small>
                </summary>
                <div className="comfy-disclosure-body comfy-advanced-grid">
                  {advanced.map(renderField)}
                </div>
              </details>
            )}
          </div>

          <div className="comfy-params-footer">
            {!connected && <p className="comfy-offline-hint">先连上 ComfyUI 才能开始生成</p>}
            <button type="submit" className="btn primary comfy-run-btn" disabled={!connected || busy}>
              {!busy && <IconImageTool tool="play" size={15} />}
              <span>{submitting ? '正在提交…' : watching ? '正在生成…' : '开始生成'}</span>
            </button>
          </div>
        </form>

        <section className="comfy-preview-pane" aria-label="生成结果">
          {error && <p className="error-line comfy-preview-alert" role="alert">{error}</p>}

          {watching && (
            <div className="comfy-preview-state" role="status">
              <span className="comfy-pulse-dot" aria-hidden="true" />
              <strong>正在生成，请稍候…</strong>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setWatching(false)
                  setNote('已暂停等待，后台仍在跑，随时可继续查看。')
                }}
              >
                先不看了
              </button>
            </div>
          )}

          {!watching && note && !images.length && (
            <div className="comfy-preview-state" role="status">
              <p>{note}</p>
              {run && (
                <button
                  type="button"
                  className="btn small"
                  disabled={submitting}
                  onClick={() => {
                    setError('')
                    setNote('')
                    setRun({ ...run, startedAt: Date.now() })
                    setWatching(true)
                  }}
                >
                  继续查看结果
                </button>
              )}
            </div>
          )}

          {!images.length && !watching && !note && !error && (
            <div className="comfy-preview-empty">
              <span className="comfy-preview-empty-icon" aria-hidden="true">
                <IconImage size={26} />
              </span>
              <p>
                {needsImage
                  ? (hasPickedImage ? '图片已就绪，点「开始生成」' : '选好图片后，点「开始生成」')
                  : '确认选项后，点「开始生成」'}
              </p>
            </div>
          )}

          {run && images.length > 0 && (
            <div className={`comfy-preview-gallery${images.length > 1 ? ' is-grid' : ''}`}>
              {images.map((image, index) => (
                <figure key={`${image.subfolder}/${image.filename}/${index}`} className="comfy-result-figure">
                  <div className="comfy-result-media">
                    <img src={previewUrl(run.url, image)} alt={image.filename} />
                  </div>
                  <figcaption className="comfy-result-actions">
                    <button
                      type="button"
                      className="btn small"
                      disabled={saving}
                      onClick={() => void save(image, false)}
                    >
                      <IconDownload size={13} />
                      <span>保存到电脑</span>
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      disabled={saving}
                      onClick={() => void save(image, true)}
                    >
                      <IconFolder size={13} />
                      <span>存入素材库</span>
                    </button>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
