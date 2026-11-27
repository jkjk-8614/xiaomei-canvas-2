import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import {
  IconDownload,
  IconEdit,
  IconFolder,
  IconFolderAdd,
  IconImageTool,
  IconSearch,
  IconSparkle,
  IconStar,
  IconTasks,
  IconTrash,
  IconUpload,
} from '../components/NavIcons'
import { useWorkbench } from '../store'
import type { CanvasWorkflow, Skill } from '../types'
import { downloadGraph, graphNodeCount } from './canvasGraph'
import './AssetHubPanels.css'

const WORKFLOW_GROUPS_KEY = 'xiaomei-workflow-groups-v1'

interface WorkflowMetaStore {
  groups: string[]
  assignments: Record<string, string>
  favorites: string[]
}

function loadWorkflowMeta(): WorkflowMetaStore {
  try {
    const raw = localStorage.getItem(WORKFLOW_GROUPS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<WorkflowMetaStore>
      return {
        groups: Array.isArray(parsed.groups) && parsed.groups.length ? parsed.groups : ['主图', '详情页'],
        assignments: parsed.assignments ?? {},
        favorites: Array.isArray(parsed.favorites) ? parsed.favorites : [],
      }
    }
  } catch {
    // ignore
  }
  return { groups: ['主图', '详情页'], assignments: {}, favorites: [] }
}

function saveWorkflowMeta(meta: WorkflowMetaStore) {
  try {
    localStorage.setItem(WORKFLOW_GROUPS_KEY, JSON.stringify(meta))
  } catch {
    // ignore
  }
}

function inspectWorkflow(graphJson: string) {
  try {
    const parsed = JSON.parse(graphJson) as {
      nodes?: Array<{ type?: string; data?: { title?: string } }>
      edges?: unknown[]
    }
    const nodes = Array.isArray(parsed.nodes) ? parsed.nodes : []
    const edges = Array.isArray(parsed.edges) ? parsed.edges : []
    const labels = nodes
      .map((n) => (typeof n.data?.title === 'string' && n.data.title.trim() ? n.data.title.trim() : n.type || '节点'))
      .slice(0, 6)
    return { nodeCount: nodes.length, edgeCount: edges.length, labels }
  } catch {
    return { nodeCount: graphNodeCount(graphJson), edgeCount: 0, labels: [] }
  }
}

function WorkflowMiniTopology({ labels, count }: { labels: string[]; count: number }) {
  const pills = labels.length ? labels.slice(0, 4) : ['节点']
  return (
    <div className="wf-mini-graph" aria-hidden="true">
      {pills.map((label, idx) => (
        <span key={`${label}-${idx}`} className="wf-mini-node-wrap">
          <span className={`wf-mini-node tone-${idx % 4}`}>{label.slice(0, 5)}</span>
          {idx < pills.length - 1 && <span className="wf-mini-edge" />}
        </span>
      ))}
      {count > 4 && <span className="wf-mini-more">+{count - 4}</span>}
    </div>
  )
}

export function AssetWorkflowsPanel({
  workflows,
  loading,
  error,
  onReload,
  onDelete,
  onSetError,
}: {
  workflows: CanvasWorkflow[]
  loading: boolean
  error: string
  onReload: () => void
  onDelete: (id: string) => Promise<void>
  onSetError: (msg: string) => void
}) {
  const { pushToast } = useWorkbench()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [wfMeta, setWfMeta] = useState<WorkflowMetaStore>(loadWorkflowMeta)
  const [scope, setScope] = useState<'all' | 'favorites' | string>('all')
  const [query, setQuery] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [batchMode, setBatchMode] = useState(false)
  const [checkedIds, setCheckedIds] = useState<string[]>([])
  const [openingId, setOpeningId] = useState('')

  function persistMeta(next: WorkflowMetaStore) {
    setWfMeta(next)
    saveWorkflowMeta(next)
  }

  const groupOf = (wf: CanvasWorkflow) => wfMeta.assignments[wf.id] || wfMeta.groups[0] || '默认分组'
  const isFav = (id: string) => wfMeta.favorites.includes(id)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return workflows.filter((w) => {
      if (scope === 'favorites' && !wfMeta.favorites.includes(w.id)) return false
      if (scope !== 'all' && scope !== 'favorites' && (wfMeta.assignments[w.id] || wfMeta.groups[0] || '默认分组') !== scope) {
        return false
      }
      if (!q) return true
      return w.title.toLowerCase().includes(q)
    })
  }, [scope, query, workflows, wfMeta])

  const selected = useMemo(
    () => filtered.find((w) => w.id === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  )
  const selectedMeta = useMemo(
    () => (selected ? inspectWorkflow(selected.graphJson) : null),
    [selected],
  )

  function createGroup() {
    const name = window.prompt('新建工作流分组名称')
    if (!name?.trim() || wfMeta.groups.includes(name.trim())) return
    persistMeta({ ...wfMeta, groups: [...wfMeta.groups, name.trim()] })
  }

  function renameGroup(oldName: string) {
    const nextName = window.prompt('重命名工作流分组', oldName)
    if (!nextName?.trim() || nextName.trim() === oldName) return
    const nextAssignments: Record<string, string> = {}
    for (const [k, v] of Object.entries(wfMeta.assignments)) {
      nextAssignments[k] = v === oldName ? nextName.trim() : v
    }
    persistMeta({
      ...wfMeta,
      groups: wfMeta.groups.map((g) => (g === oldName ? nextName.trim() : g)),
      assignments: nextAssignments,
    })
    if (scope === oldName) setScope(nextName.trim())
  }

  function deleteGroup(target: string) {
    if (!window.confirm(`删除工作流分组「${target}」？（分组内工作流将保留在工作流库中）`)) return
    const nextAssignments: Record<string, string> = {}
    for (const [k, v] of Object.entries(wfMeta.assignments)) {
      if (v !== target) nextAssignments[k] = v
    }
    persistMeta({
      ...wfMeta,
      groups: wfMeta.groups.filter((g) => g !== target),
      assignments: nextAssignments,
    })
    if (scope === target) setScope('all')
  }

  async function handleImportJson(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const raw = await file.text()
      const parsed = JSON.parse(raw) as { nodes?: unknown; edges?: unknown; title?: string }
      if (!parsed || !Array.isArray(parsed.nodes)) {
        onSetError('所选 JSON 不是有效的画布工作流（缺少 nodes 数组）')
        return
      }
      const title =
        (typeof parsed.title === 'string' && parsed.title.trim())
        || file.name.replace(/\.json$/i, '')
        || '导入工作流'
      await api.saveCanvasWorkflow(
        title,
        JSON.stringify({
          nodes: parsed.nodes,
          edges: Array.isArray(parsed.edges) ? parsed.edges : [],
        }),
      )
      onSetError('')
      pushToast({ title: '已导入工作流', body: `工作流「${title}」已加入资产库`, tone: 'success' })
      onReload()
    } catch (err) {
      onSetError(`导入工作流失败：${String(err)}`)
    }
  }

  async function handleOpenInNewCanvas(workflow: CanvasWorkflow) {
    setOpeningId(workflow.id)
    try {
      const created = await api.createCanvas({
        title: `${workflow.title}（副本）`,
        graphJson: workflow.graphJson,
      })
      useWorkbench.setState({ requestedCanvas: created, tab: 'canvas' })
      pushToast({ title: '已插入画布', body: `已在画布中打开「${created.title}」`, tone: 'success' })
    } catch (err) {
      onSetError(`打开画布失败：${String(err)}`)
    } finally {
      setOpeningId('')
    }
  }

  async function handleBatchDelete() {
    if (!checkedIds.length) return
    if (!window.confirm(`确定移除选中的 ${checkedIds.length} 个工作流吗？`)) return
    for (const id of checkedIds) {
      await onDelete(id)
    }
    setCheckedIds([])
    setBatchMode(false)
  }

  const scopeTitle = scope === 'all' ? '工作流库' : scope === 'favorites' ? '我的收藏' : scope

  return (
    <div className="am-three-col">
      {/* 左栏：工作流层级 */}
      <aside className="card am-sidebar">
        <div className="am-sidebar-top">
          <div>
            <h2>工作流层级</h2>
            <small>独立管理工作流分组</small>
          </div>
          <button type="button" className="am-icon-sq-btn" title="新建工作流分组" onClick={createGroup}>
            <IconFolderAdd size={14} />
          </button>
        </div>

        <div className="am-sidebar-scroll">
          <div className="am-tree-section">
            <button
              type="button"
              className={`am-tree-pill-row ${scope === 'favorites' ? 'is-active' : ''}`}
              onClick={() => setScope('favorites')}
            >
              <span className="am-tree-row-left">
                <IconStar size={14} filled={scope === 'favorites'} />
                <span>我的收藏</span>
              </span>
              <span className={`am-tree-badge ${scope === 'favorites' ? 'is-active' : ''}`}>
                {wfMeta.favorites.filter((id) => workflows.some((w) => w.id === id)).length}
              </span>
            </button>

            <button
              type="button"
              className={`am-tree-root-card ${scope === 'all' ? 'is-active' : ''}`}
              onClick={() => setScope('all')}
            >
              <span className="am-tree-row-left">
                <IconFolder size={14} />
                <span>工作流库</span>
              </span>
              <span className={`am-tree-badge ${scope === 'all' ? 'is-active' : ''}`}>{workflows.length}</span>
            </button>

            {wfMeta.groups.map((grp) => {
              const count = workflows.filter((w) => groupOf(w) === grp).length
              const active = scope === grp
              return (
                <div key={grp} className="wf-group-item-wrap">
                  <button
                    type="button"
                    className={`am-tree-sub-row ${active ? 'is-active' : ''}`}
                    onClick={() => setScope(grp)}
                  >
                    <span className="am-tree-row-left">
                      <span className="am-tree-dash" aria-hidden="true">—</span>
                      <IconImageTool tool="workflow" size={13} />
                      <span>{grp}</span>
                    </span>
                    <span className={`am-tree-badge ${active ? 'is-active' : ''}`}>{count}</span>
                  </button>
                  {active && (
                    <div className="wf-group-inline-ops">
                      <button type="button" onClick={() => renameGroup(grp)}>
                        <IconEdit size={11} /> 重命名
                      </button>
                      <button type="button" onClick={() => deleteGroup(grp)}>
                        <IconTrash size={11} /> 删除
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </aside>

      {/* 中栏：工作流网格 */}
      <section className="card am-main-pane">
        <header className="am-main-header">
          <div className="am-main-title-block">
            <h2>{scopeTitle}</h2>
            <small>工作流库 / {filtered.length} 个工作流</small>
          </div>
          <div className="am-main-controls">
            <label className="am-search-input-wrap">
              <IconSearch size={14} />
              <input
                aria-label="搜索工作流"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索工作流"
              />
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => void handleImportJson(e)}
            />
            <button
              type="button"
              className={`btn small ${batchMode ? 'dark-run' : ''}`}
              onClick={() => {
                setBatchMode((v) => !v)
                setCheckedIds([])
              }}
            >
              <IconTasks size={13} /> {batchMode ? '完成管理' : '批量管理'}
            </button>
          </div>
        </header>

        {batchMode && (
          <div className="am-batch-panel">
            <div className="am-batch-row">
              <span className="am-batch-caption">已选 {checkedIds.length} 个工作流</span>
              <div className="am-batch-actions">
                <button type="button" className="btn small" onClick={() => setCheckedIds(filtered.map((w) => w.id))}>
                  全选
                </button>
                <button type="button" className="btn small" disabled={!checkedIds.length} onClick={() => setCheckedIds([])}>
                  清空
                </button>
                <button
                  type="button"
                  className="btn small danger"
                  disabled={!checkedIds.length}
                  onClick={() => void handleBatchDelete()}
                >
                  <IconTrash size={12} /> 删除所选
                </button>
              </div>
            </div>
          </div>
        )}

        {error && <p className="error-line" role="alert">{error}</p>}

        <div className="am-main-scroll">
          {loading ? (
            <p className="muted" style={{ padding: '1rem' }}>正在读取工作流…</p>
          ) : (
            <div className="am-card-grid">
              <button
                type="button"
                className="am-upload-slot-card"
                onClick={() => fileInputRef.current?.click()}
              >
                <span className="am-upload-slot-media"><IconUpload size={26} /></span>
                <span className="am-upload-slot-body">
                  <strong>上传工作流</strong>
                  <small>支持 JSON 工作流</small>
                </span>
              </button>

              {filtered.map((item) => {
                const meta = inspectWorkflow(item.graphJson)
                const checked = checkedIds.includes(item.id)
                const active = batchMode ? checked : selected?.id === item.id
                return (
                  <article
                    key={item.id}
                    className={`am-asset-card ${active ? 'is-selected' : ''}`}
                    onClick={() => {
                      if (batchMode) {
                        setCheckedIds((curr) =>
                          curr.includes(item.id) ? curr.filter((x) => x !== item.id) : [...curr, item.id],
                        )
                      } else {
                        setSelectedId(item.id)
                      }
                    }}
                  >
                    <div className="am-asset-card-media wf-card-preview">
                      {batchMode && (
                        <label className="am-card-checkbox" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" checked={checked} readOnly />
                        </label>
                      )}
                      <button
                        type="button"
                        className={`am-card-star ${isFav(item.id) ? 'is-fav' : ''}`}
                        aria-label={isFav(item.id) ? '取消收藏' : '收藏'}
                        onClick={(e) => {
                          e.stopPropagation()
                          const nextFavs = isFav(item.id)
                            ? wfMeta.favorites.filter((id) => id !== item.id)
                            : [...wfMeta.favorites, item.id]
                          persistMeta({ ...wfMeta, favorites: nextFavs })
                        }}
                      >
                        <IconStar size={13} filled={isFav(item.id)} />
                      </button>
                      <WorkflowMiniTopology labels={meta.labels} count={meta.nodeCount} />
                    </div>
                    <div className="am-asset-card-body">
                      <strong title={item.title}>{item.title}</strong>
                      <div className="am-asset-card-sub">
                        <span>JSON 工作流 · {meta.nodeCount} 节点 · {meta.edgeCount} 连线</span>
                        <span className="am-asset-card-origin">{groupOf(item)}</span>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      </section>

      {/* 右栏：工作流详情 */}
      <aside className="card am-detail-pane">
        <header className="am-detail-header">
          <div>
            <h2>工作流详情</h2>
            <small>{selected ? 'JSON 工作流' : '未选择'}</small>
          </div>
          {selected && (
            <div className="am-detail-top-actions">
              <button
                type="button"
                className="btn small dark-run"
                disabled={openingId === selected.id}
                onClick={() => void handleOpenInNewCanvas(selected)}
              >
                {openingId === selected.id ? '打开中…' : '插入画布'}
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => downloadGraph(selected.title, selected.graphJson)}
              >
                <IconDownload size={12} /> 导出桌面
              </button>
              <button
                type="button"
                className="am-icon-sq-btn is-danger"
                title="删除工作流"
                onClick={() => {
                  if (!window.confirm(`确定删除工作流「${selected.title}」吗？`)) return
                  void onDelete(selected.id)
                }}
              >
                <IconTrash size={13} />
              </button>
            </div>
          )}
        </header>

        {!selected || !selectedMeta ? (
          <div className="asset-detail-empty">
            <IconImageTool tool="workflow" size={26} />
            <small>选择一个工作流查看详情</small>
          </div>
        ) : (
          <div className="am-detail-scroll">
            <div className="am-detail-preview-box wf-detail-preview">
              <WorkflowMiniTopology labels={selectedMeta.labels} count={selectedMeta.nodeCount} />
            </div>

            <div className="am-detail-name-box">
              <span>{selected.title}</span>
            </div>

            <div className="am-meta-grid-2x2">
              <div className="am-meta-cell">
                <small>类型</small>
                <strong>画布工作流</strong>
              </div>
              <div className="am-meta-cell">
                <small>结构</small>
                <strong>{selectedMeta.nodeCount} 节点 · {selectedMeta.edgeCount} 连线</strong>
              </div>
              <div className="am-meta-cell">
                <small>位置</small>
                <strong>工作流库</strong>
              </div>
              <div className="am-meta-cell">
                <small>分组</small>
                <select
                  aria-label="工作流分组"
                  className="wf-group-select"
                  value={groupOf(selected)}
                  onChange={(e) =>
                    persistMeta({
                      ...wfMeta,
                      assignments: { ...wfMeta.assignments, [selected.id]: e.target.value },
                    })
                  }
                >
                  {wfMeta.groups.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="am-detail-section-card">
              <strong>包含节点</strong>
              <div className="am-tag-chips">
                {selectedMeta.labels.length ? (
                  selectedMeta.labels.map((label, idx) => (
                    <span key={`${label}-${idx}`} className="chip">{label}</span>
                  ))
                ) : (
                  <p className="am-detail-hint">空白画布模板</p>
                )}
              </div>
            </div>
          </div>
        )}
      </aside>
    </div>
  )
}

const DEFAULT_SKILL_CATEGORIES = ['通用', '全链路运营', '视觉内容', '电商视觉', '文案策划', '摄影布光', '自定义']

interface SkillEditorDialogProps {
  mode: 'create' | 'edit' | 'rename'
  initial?: Skill
  onClose: () => void
  onSubmit: (payload: { name: string; description: string; category: string; systemPrompt: string }) => Promise<void>
}

function SkillEditorDialog({ mode, initial, onClose, onSubmit }: SkillEditorDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const mdInputRef = useRef<HTMLInputElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const [name, setName] = useState(initial?.name ?? '')
  const [category, setCategory] = useState(initial?.category || '通用')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [systemPrompt, setSystemPrompt] = useState(initial?.systemPrompt ?? '')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog || dialog.open) return
    dialog.showModal()
  }, [])

  async function handleImportMarkdown(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const text = await file.text()
    const firstHeading = text.match(/^#\s+(.+)$/m)?.[1]?.trim()
    setName(firstHeading || file.name.replace(/\.(md|txt)$/i, ''))
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    setDescription(lines[0]?.slice(0, 80) ?? '')
    setSystemPrompt(text.trim())
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault()
    if (!name.trim()) return
    if (mode !== 'rename' && !systemPrompt.trim()) return
    setSaving(true)
    try {
      await onSubmit({
        name: name.trim(),
        category: category.trim() || '通用',
        description: description.trim(),
        systemPrompt: systemPrompt.trim(),
      })
      onClose()
    } finally {
      setSaving(false)
    }
  }

  const title =
    mode === 'create'
      ? '安装 Skill'
      : mode === 'rename'
        ? '重命名 Skill'
        : `Skill 详情 · ${initial?.name ?? ''}`

  return (
    <dialog
      ref={dialogRef}
      className="settings-dialog"
      style={{ width: 'min(40rem, calc(100vw - 2rem))' }}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClose={onClose}
      {...lightDismiss}
    >
      <form className="stack" style={{ padding: '1.15rem 1.25rem' }} onSubmit={(e) => void handleSave(e)}>
        <div className="row between">
          <h3 style={{ margin: 0 }}>{title}</h3>
          <div className="row">
            {mode === 'create' && (
              <>
                <input
                  ref={mdInputRef}
                  type="file"
                  accept=".md,.markdown,.txt"
                  hidden
                  onChange={(e) => void handleImportMarkdown(e)}
                />
                <button type="button" className="btn small" onClick={() => mdInputRef.current?.click()}>
                  导入 .md 文件
                </button>
              </>
            )}
            <button type="button" className="btn small" onClick={onClose}>关闭</button>
          </div>
        </div>

        <div className="two-col">
          <label className="field">
            <span>Skill 名称</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：电商高转化视觉总监"
              required
              autoFocus
            />
          </label>
          <label className="field">
            <span>分类</span>
            <input
              list="skill-category-presets"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="通用"
            />
            <datalist id="skill-category-presets">
              {DEFAULT_SKILL_CATEGORIES.map((c) => <option key={c} value={c} />)}
            </datalist>
          </label>
        </div>

        {mode !== 'rename' && (
          <>
            <label className="field">
              <span>功能说明</span>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="简述该 Skill 适用的设计、生图或文案场景"
              />
            </label>
            <label className="field">
              <span>元提示词（系统指令正文）</span>
              <textarea
                rows={9}
                value={systemPrompt}
                onChange={(e) => setSystemPrompt(e.target.value)}
                placeholder="填写该 Skill 的角色设定、输出格式规范与审美要求…"
                required
              />
            </label>
          </>
        )}

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? '保存中…' : mode === 'create' ? '确认安装' : '保存更改'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

export function SkillLibrary() {
  const { skills, createSkill, updateSkill, deleteSkill, pushToast } = useWorkbench()
  const [activeSkillId, setActiveSkillId] = useState('')
  const [query, setQuery] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<'all' | 'enabled' | 'disabled'>('all')
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'name'>('newest')
  const [batchMode, setBatchMode] = useState(false)
  const [checkedIds, setCheckedIds] = useState<string[]>([])
  const [dialogState, setDialogState] = useState<{ mode: 'create' | 'edit' | 'rename'; skill?: Skill } | null>(null)

  useEffect(() => {
    let active = true
    void api.getAppPreferences().then(
      (prefs) => {
        if (active) setActiveSkillId(prefs.activeSkillId || '')
      },
      () => {},
    )
    return () => {
      active = false
    }
  }, [])

  const categories = useMemo(() => {
    const set = new Set<string>(DEFAULT_SKILL_CATEGORIES)
    for (const s of skills) {
      if (s.category?.trim()) set.add(s.category.trim())
    }
    return Array.from(set)
  }, [skills])

  const activeSkill = useMemo(
    () => skills.find((s) => s.id === activeSkillId && !s.disabled) ?? null,
    [skills, activeSkillId],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = skills.filter((s) => {
      if (categoryFilter !== 'all' && (s.category || '通用') !== categoryFilter) return false
      if (statusFilter === 'enabled' && s.disabled) return false
      if (statusFilter === 'disabled' && !s.disabled) return false
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q)
        || s.description.toLowerCase().includes(q)
        || s.systemPrompt.toLowerCase().includes(q)
      )
    })
    return [...list].sort((a, b) => {
      if (sortBy === 'oldest') return a.createdAt - b.createdAt
      if (sortBy === 'name') return a.name.localeCompare(b.name, 'zh-CN')
      return b.createdAt - a.createdAt
    })
  }, [skills, query, categoryFilter, statusFilter, sortBy])

  async function selectGlobalSkill(id: string) {
    setActiveSkillId(id)
    try {
      await api.saveAppPreferences({ activeSkillId: id })
      const picked = skills.find((s) => s.id === id)
      pushToast({
        title: id ? '已切换当前 Skill' : '已恢复通用助手（默认）',
        body: picked ? `「${picked.name}」将供问问小美与工作台使用` : '已切回默认系统指令',
        tone: 'success',
      })
    } catch {
      // ignore outside Tauri
    }
  }

  async function handleToggleDisabled(skill: Skill) {
    const nextDisabled = !skill.disabled
    const updated = await updateSkill(skill.id, { disabled: nextDisabled })
    if (updated && nextDisabled && activeSkillId === skill.id) {
      await selectGlobalSkill('')
    }
  }

  async function handleBatchAction(action: 'enable' | 'disable' | 'delete') {
    if (!checkedIds.length) return
    if (action === 'delete' && !window.confirm(`确定删除选中的 ${checkedIds.length} 个 Skill 吗？`)) return
    for (const id of checkedIds) {
      if (action === 'delete') {
        await deleteSkill(id)
        if (activeSkillId === id) await selectGlobalSkill('')
      } else {
        await updateSkill(id, { disabled: action === 'disable' })
        if (action === 'disable' && activeSkillId === id) await selectGlobalSkill('')
      }
    }
    setCheckedIds([])
    setBatchMode(false)
  }

  return (
    <div className="card skill-hub-shell">
      <section className="skill-active-banner" aria-label="当前使用的 Skill">
        <div className="skill-active-left">
          <span className="skill-icon-badge" aria-hidden="true"><IconSparkle size={16} /></span>
          <div>
            <small className="muted">当前使用的 Skill</small>
            <strong>{activeSkill ? activeSkill.name : '通用助手'}</strong>
          </div>
        </div>
        {activeSkill ? (
          <button type="button" className="btn small" onClick={() => void selectGlobalSkill('')}>
            恢复默认
          </button>
        ) : (
          <span className="skill-default-tag">默认</span>
        )}
      </section>

      <div className="skill-search-bar">
        <label className="am-search-input-wrap" style={{ flex: 1 }}>
          <IconSearch size={14} />
          <input
            aria-label="搜索技能名称或说明"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索技能名称或说明"
          />
        </label>
        <span className="muted skill-total-count">{filtered.length} 个</span>
        <button
          type="button"
          className={`btn small ${batchMode ? 'dark-run' : ''}`}
          onClick={() => {
            setBatchMode((v) => !v)
            setCheckedIds([])
          }}
        >
          {batchMode ? '完成管理' : '批量管理'}
        </button>
        <button
          type="button"
          className="btn small"
          onClick={() => setDialogState({ mode: 'create' })}
        >
          安装 Skill
        </button>
      </div>

      <div className="skill-filter-row">
        <label>
          <span>分类</span>
          <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="all">全部分类</option>
            {categories.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
          </select>
        </label>
        <label>
          <span>状态</span>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}>
            <option value="all">全部状态</option>
            <option value="enabled">对话可用</option>
            <option value="disabled">已停用</option>
          </select>
        </label>
        <label>
          <span>排序</span>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)}>
            <option value="newest">最近安装</option>
            <option value="oldest">最早安装</option>
            <option value="name">名称排序</option>
          </select>
        </label>
        {batchMode && (
          <div className="row" style={{ marginLeft: 'auto', gap: '0.4rem' }}>
            <span className="muted" style={{ fontSize: 'var(--c-font-small)' }}>已选 {checkedIds.length} 项</span>
            <button type="button" className="btn small" onClick={() => setCheckedIds(filtered.map((s) => s.id))}>全选</button>
            <button type="button" className="btn small" disabled={!checkedIds.length} onClick={() => void handleBatchAction('enable')}>启用</button>
            <button type="button" className="btn small" disabled={!checkedIds.length} onClick={() => void handleBatchAction('disable')}>停用</button>
            <button type="button" className="btn small danger" disabled={!checkedIds.length} onClick={() => void handleBatchAction('delete')}>删除</button>
          </div>
        )}
      </div>

      <div className="row between skill-list-heading">
        <strong>已安装 Skill</strong>
        <small className="muted">点击“选择”供问问小美使用，详情可查看指令与资料</small>
      </div>

      {filtered.length === 0 ? (
        <div className="nx-desktop-empty">
          <span>
            {skills.length === 0
              ? '暂无已安装的 Skill，点击右上角「安装 Skill」创建或导入本地 Markdown 技能文档。'
              : '当前筛选条件下没有匹配的 Skill。'}
          </span>
        </div>
      ) : (
        <div className="skill-card-grid-3">
          {filtered.map((skill) => {
            const isCurrent = activeSkill?.id === skill.id
            const checked = checkedIds.includes(skill.id)
            return (
              <article
                key={skill.id}
                className={`skill-item-card ${isCurrent ? 'is-current' : ''} ${skill.disabled ? 'is-disabled' : ''}`}
              >
                <div className="skill-card-head">
                  {batchMode ? (
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={`选择 ${skill.name}`}
                      onChange={(e) =>
                        setCheckedIds((prev) =>
                          e.target.checked ? [...prev, skill.id] : prev.filter((id) => id !== skill.id),
                        )
                      }
                    />
                  ) : (
                    <span className="skill-icon-badge is-mini" aria-hidden="true">
                      <IconSparkle size={13} />
                    </span>
                  )}
                  <div className="skill-card-title-wrap">
                    <strong title={skill.name}>{skill.name}</strong>
                    <div className="skill-card-status-line">
                      <span className={`skill-status-pill ${skill.disabled ? 'disabled' : ''}`}>
                        <i aria-hidden="true" />
                        {skill.disabled ? '已停用' : '对话可用'}
                      </span>
                      <span className="muted">{skill.category || '本地 Skill'}</span>
                    </div>
                  </div>
                </div>

                <p className="skill-card-desc">
                  {skill.description || skill.systemPrompt}
                </p>

                <div className="skill-card-actions">
                  <button type="button" className="btn small" onClick={() => setDialogState({ mode: 'edit', skill })}>
                    详情
                  </button>
                  <button type="button" className="btn small" onClick={() => setDialogState({ mode: 'rename', skill })}>
                    重命名
                  </button>
                  <button type="button" className="btn small" onClick={() => void handleToggleDisabled(skill)}>
                    {skill.disabled ? '启用' : '停用'}
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      if (!window.confirm(`确定删除 Skill「${skill.name}」吗？`)) return
                      void deleteSkill(skill.id).then(() => {
                        if (activeSkillId === skill.id) void selectGlobalSkill('')
                      })
                    }}
                  >
                    删除
                  </button>
                  <button
                    type="button"
                    className={`btn small ${isCurrent ? 'primary' : ''}`}
                    disabled={skill.disabled}
                    onClick={() => void selectGlobalSkill(isCurrent ? '' : skill.id)}
                  >
                    {isCurrent ? '已选' : '选择'}
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {dialogState && (
        <SkillEditorDialog
          key={`${dialogState.mode}-${dialogState.skill?.id ?? 'new'}`}
          mode={dialogState.mode}
          initial={dialogState.skill}
          onClose={() => setDialogState(null)}
          onSubmit={async (payload) => {
            if (dialogState.mode === 'create') {
              await createSkill(payload)
            } else if (dialogState.skill) {
              if (dialogState.mode === 'rename') {
                await updateSkill(dialogState.skill.id, {
                  name: payload.name,
                  category: payload.category,
                })
              } else {
                await updateSkill(dialogState.skill.id, payload)
              }
            }
          }}
        />
      )}
    </div>
  )
}
