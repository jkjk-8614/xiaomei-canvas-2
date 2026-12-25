import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../api'
import {
  IconCube,
  IconDownload,
  IconExternal,
  IconLibrary,
  IconSearch,
  IconX,
} from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import type { CanvasWorkflow } from '../../../types'
import { downloadGraph, graphNodeCount, type CanvasGraph } from '../graph/canvasGraph'
import { importCanvasWorkflow, parseCanvasWorkflow } from './canvasWorkflowImport'

const RECENT_WORKFLOWS_KEY = 'xm_canvas_recent_workflows_v1'

function loadRecentIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_WORKFLOWS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.slice(0, 5) : []
  } catch {
    return []
  }
}

function pushRecentId(id: string): string[] {
  const next = [id, ...loadRecentIds().filter((item) => item !== id)].slice(0, 5)
  try {
    localStorage.setItem(RECENT_WORKFLOWS_KEY, JSON.stringify(next))
  } catch {
    // ignore storage errors
  }
  return next
}

export function CanvasWorkflowPanel({ selectedGraph, selectedCount, onInsert, onClose }: {
  selectedGraph: string
  selectedCount: number
  onInsert: (graph: CanvasGraph) => void
  onClose: () => void
}) {
  const setTab = useWorkbench((state) => state.setTab)
  const [items, setItems] = useState<CanvasWorkflow[]>([])
  const [recentIds, setRecentIds] = useState<string[]>(() => loadRecentIds())
  const [modeTab, setModeTab] = useState<'library' | 'import'>('library')
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [title, setTitle] = useState('')
  const [saveFormOpen, setSaveFormOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const importSectionRef = useRef<HTMLElement>(null)

  useEffect(() => {
    let active = true
    void api.listCanvasWorkflows().then(
      (list) => { if (active) setItems(list) },
      (err) => { if (active) setError(String(err)) },
    )
    return () => { active = false }
  }, [])

  async function update(action: () => Promise<void | string>, message: string) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const details = await action()
      setNotice(details ? message + '，' + details : message)
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }

  async function insert(json: string, workflowId: string) {
    const { graph, notice } = await parseCanvasWorkflow(json)
    setRecentIds(pushRecentId(workflowId))
    onInsert(graph)
    return notice
  }

  async function handleImportFile(file: File) {
    const { graph, notice } = await importCanvasWorkflow(file)
    onInsert(graph)
    return notice
  }

  const feedback = error ? <div className="workspace-error" role="alert">{error}</div>
    : notice && <small className="cw-notice" role="status">{notice}</small>

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase()
    return items.filter((item) => {
      if (q && !item.title.toLowerCase().includes(q)) return false
      if (category === 'main' && !item.title.includes('主图')) return false
      if (category === 'detail' && !item.title.includes('详情')) return false
      return true
    })
  }, [items, query, category])

  const recentItems = useMemo(
    () => recentIds.map((id) => items.find((item) => item.id === id)).filter((item): item is CanvasWorkflow => Boolean(item)),
    [recentIds, items],
  )

  return (
    <aside className="canvas-workflow-panel canvas-toolbar-surface" aria-label="工作流">
      <header className="cw-header">
        <div>
          <strong>工作流</strong>
          <small>从收藏模板快速添加，或导入 JSON / ZIP</small>
        </div>
        <button type="button" className="btn small canvas-panel-close" aria-label="关闭工作流" onClick={onClose}>
          <IconX size={14} />
        </button>
      </header>

      <div className="canvas-workflow-content">
        <div className="cw-mode-row" role="tablist" aria-label="工作流模式">
          <button
            type="button"
            role="tab"
            aria-selected={modeTab === 'library'}
            className={`cw-mode-pill ${modeTab === 'library' ? 'active' : ''}`}
            onClick={() => setModeTab('library')}
          >
            <IconLibrary size={14} />
            从收藏库添加
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={modeTab === 'import'}
            className={`cw-mode-pill ${modeTab === 'import' ? 'active' : ''}`}
            onClick={() => {
              setModeTab('import')
              importSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
            }}
          >
            <IconDownload size={14} />
            导入 JSON / ZIP
          </button>
        </div>

        <label className="cw-search-box">
          <IconSearch size={14} />
          <input
            type="search"
            aria-label="搜索工作流"
            placeholder="搜索工作流"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>

        <select
          className="cw-category-select"
          aria-label="按分类筛选工作流"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="all">全部分类</option>
          <option value="main">主图模板</option>
          <option value="detail">详情页模板</option>
        </select>

        {modeTab === 'library' && feedback}

        <div className="cw-subhead">
          <strong>最近使用</strong>
          <span>最多显示 5 个</span>
        </div>
        {recentItems.length === 0 ? (
          <div className="cw-empty-strip">还没有最近使用的工作流</div>
        ) : (
          <div className="cw-card-stack">
            {recentItems.map((item) => (
              <div className="cw-workflow-card" key={`recent-${item.id}`}>
                <span className="cw-wf-icon" aria-hidden="true"><IconCube size={15} /></span>
                <div className="cw-wf-copy">
                  <strong>{item.title}</strong>
                  <small>默认资产库 · {graphNodeCount(item.graphJson)} 个节点</small>
                </div>
                <button
                  type="button"
                  className="cw-insert-btn"
                  disabled={busy}
                  onClick={() => void update(async () => insert(item.graphJson, item.id), '已插入画布')}
                >
                  ↵ 插入画布
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="cw-subhead">
          <strong>我的收藏</strong>
          <span>{shown.length} 个 · 星标优先</span>
        </div>
        {shown.length === 0 ? (
          <div className="cw-empty-strip">{query.trim() ? '没有匹配的工作流' : '暂无收藏的工作流'}</div>
        ) : (
          <div className="cw-card-stack">
            {shown.map((item) => (
              <div className="cw-workflow-card" key={item.id}>
                <span className="cw-wf-icon" aria-hidden="true"><IconCube size={15} /></span>
                <div className="cw-wf-copy">
                  <strong title={item.title}>{item.title}</strong>
                  <small>默认资产库 · {graphNodeCount(item.graphJson)} 个节点</small>
                </div>
                <button
                  type="button"
                  className="cw-insert-btn"
                  disabled={busy}
                  onClick={() => void update(async () => insert(item.graphJson, item.id), '已插入画布')}
                >
                  ↵ 插入画布
                </button>
              </div>
            ))}
          </div>
        )}

        <section className="cw-box-card">
          <div className="cw-box-title">↑ 导出或收藏工作流</div>
          <p className="cw-box-desc">使用当前选中的节点和它们之间的连线导出文件，或收藏为可复用模板。</p>
          <div className={`cw-selection-strip ${selectedCount > 0 ? 'has-selection' : ''}`}>
            {selectedCount > 0 ? `已选择 ${selectedCount} 个节点，可收藏或导出` : '未选择节点，请先选中要导出的组件'}
          </div>
          {saveFormOpen && selectedCount > 0 && (
            <form
              className="canvas-workflow-form"
              onSubmit={(event) => {
                event.preventDefault()
                if (!selectedCount || !title.trim() || busy) return
                void update(async () => {
                  await api.saveCanvasWorkflow(title.trim(), selectedGraph)
                  setTitle('')
                  setSaveFormOpen(false)
                  setItems(await api.listCanvasWorkflows())
                }, '已收藏工作流')
              }}
            >
              <input
                aria-label="工作流名称"
                placeholder="输入模板名称…"
                value={title}
                autoFocus
                disabled={busy}
                onChange={(event) => setTitle(event.target.value)}
              />
              <button type="submit" className="btn small primary" disabled={busy || !title.trim()}>确认收藏</button>
            </form>
          )}
          <div className="cw-action-grid">
            <button
              type="button"
              className="cw-dark-btn"
              disabled={!selectedCount || busy}
              onClick={() => setSaveFormOpen((v) => !v)}
            >
              收藏模板
            </button>
            <button
              type="button"
              className="cw-light-btn"
              disabled={!selectedCount}
              onClick={() => downloadGraph(title.trim() || '工作流', selectedGraph)}
            >
              导出 JSON
            </button>
            <button
              type="button"
              className="cw-dark-btn"
              disabled={!selectedCount}
              onClick={() => downloadGraph(`${title.trim() || '工作流'}-bundle`, selectedGraph)}
            >
              导出并包含资源
            </button>
          </div>
        </section>

        <section ref={importSectionRef} className="cw-box-card">
          <div className="cw-box-title">↓ 导入工作流</div>
          {modeTab === 'import' && feedback}
          <p className="cw-box-desc">支持小美画布 1.0 和 2.0 的工作流 JSON 或 ZIP 包。导入内容会追加到当前画布。</p>
          <button
            type="button"
            className={`cw-dropzone ${dragOver ? 'is-over' : ''}`}
            disabled={busy}
            onClick={() => input.current?.click()}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              if (busy) return
              setModeTab('import')
              const file = e.dataTransfer.files?.[0]
              if (file) void update(() => handleImportFile(file), '已导入工作流')
            }}
          >
            <IconDownload size={20} />
            <span>点击选择或拖入 JSON / ZIP 文件</span>
          </button>
          <input
            ref={input}
            type="file"
            accept=".json,.zip,application/json,application/zip"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              setModeTab('import')
              if (file) void update(() => handleImportFile(file), '已导入工作流')
            }}
          />
        </section>
      </div>

      <footer className="cw-footer">
        <button
          type="button"
          className="cw-manage-link"
          onClick={() => {
            onClose()
            setTab('assets')
          }}
        >
          管理收藏库 <IconExternal size={12} />
        </button>
      </footer>
    </aside>
  )
}
