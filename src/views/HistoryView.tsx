import { useMemo, useState } from 'react'
import { useWorkbench } from '../store'
import type { TaskStatus } from '../types'

type SourceCategory = 'all' | 'deepseek' | 'canvas' | 'comfyui' | 'video'

const CATEGORY_TABS: Array<{ key: SourceCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'deepseek', label: 'DeepSeek 对话' },
  { key: 'canvas', label: '小美画布' },
  { key: 'comfyui', label: 'ComfyUI 工作台' },
  { key: 'video', label: '视频' },
]

const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export function HistoryView() {
  const {
    tasks,
    providers,
    imageCache,
    refreshTasks,
    reuseTaskToDraft,
    cancelTask,
    retryTask,
    deleteTask,
  } = useWorkbench()

  const [category, setCategory] = useState<SourceCategory>('all')
  const [query, setQuery] = useState('')
  const [manageMode, setManageMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [previewPath, setPreviewPath] = useState<string | null>(null)

  const providerName = (id: string) =>
    providers.find((p) => p.id === id)?.name ?? id.slice(0, 8)

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return tasks.filter((t) => {
      if (category === 'canvas' && t.kind !== 'text2image' && t.kind !== 'image2image') {
        return false
      }
      if (!q) return true
      return (
        t.prompt.toLowerCase().includes(q) ||
        t.model.toLowerCase().includes(q)
      )
    })
  }, [tasks, category, query])

  function toggleSelect(id: string) {
    setSelectedIds((curr) =>
      curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id],
    )
  }

  async function handleBulkDelete() {
    for (const id of selectedIds) {
      await deleteTask(id)
    }
    setSelectedIds([])
    setManageMode(false)
  }

  return (
    <div className="page-container">
      {/* 原版历史记录顶部 Banner */}
      <header className="page-banner">
        <div>
          <h1>历史记录</h1>
          <p className="muted">
            查看、下载和管理所有生成图片和视频；图片拖到画布保留原图，拖到外部会自动压缩。
          </p>
        </div>
        <div className="row">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索历史记录…"
          />
          <button
            type="button"
            className={`btn ${manageMode ? 'primary' : ''}`}
            onClick={() => {
              setManageMode((v) => !v)
              setSelectedIds([])
            }}
          >
            管理历史
          </button>
          {manageMode && selectedIds.length > 0 && (
            <button
              type="button"
              className="btn danger"
              onClick={handleBulkDelete}
            >
              删除选中 ({selectedIds.length})
            </button>
          )}
          <button
            type="button"
            className="btn"
            onClick={() => void refreshTasks()}
          >
            刷新
          </button>
        </div>
      </header>

      {/* 原版五分类胶囊栏 + 记录数统计 */}
      <div className="row between">
        <div className="segmented">
          {CATEGORY_TABS.map((c) => (
            <button
              key={c.key}
              type="button"
              className={category === c.key ? 'active' : ''}
              onClick={() => setCategory(c.key)}
            >
              {c.label}
            </button>
          ))}
        </div>
        <span className="muted">{visible.length} 条记录</span>
      </div>

      <section className="card">
        {visible.length === 0 ? (
          <p className="muted">当前分类下暂无历史记录。</p>
        ) : (
          <ul className="task-list">
            {visible.map((t) => (
              <li key={t.id} className="task-item">
                <div className="row between">
                  <div className="row">
                    {manageMode && (
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(t.id)}
                        onChange={() => toggleSelect(t.id)}
                      />
                    )}
                    <span className={`badge status-${t.status}`}>
                      {STATUS_LABEL[t.status]}
                    </span>
                    <strong>
                      {t.kind === 'image2image' ? '图生图' : '文生图'}
                    </strong>
                    <span className="muted">
                      {providerName(t.providerId)} / {t.model}
                    </span>
                  </div>
                  <span className="muted mono">
                    {new Date(t.createdAt * 1000).toLocaleString()}
                  </span>
                </div>

                <p className="prompt-line">{t.prompt}</p>
                {t.error && <p className="error-line">{t.error}</p>}

                {t.resultPaths.length > 0 && (
                  <div className="thumb-row">
                    {t.resultPaths.map((p) =>
                      imageCache[p] ? (
                        <img
                          key={p}
                          src={imageCache[p]}
                          alt={t.prompt}
                          className="thumb clickable"
                          onClick={() => setPreviewPath(p)}
                        />
                      ) : (
                        <span key={p} className="mono muted">
                          {p}
                        </span>
                      ),
                    )}
                  </div>
                )}

                <div className="row">
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => reuseTaskToDraft(t)}
                  >
                    复用参数
                  </button>
                  {(t.status === 'queued' || t.status === 'running') && (
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => cancelTask(t.id)}
                    >
                      取消
                    </button>
                  )}
                  {(t.status === 'failed' || t.status === 'cancelled') && (
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => retryTask(t.id)}
                    >
                      重试
                    </button>
                  )}
                  {t.status !== 'running' && (
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={() => deleteTask(t.id)}
                    >
                      删除记录
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {previewPath && imageCache[previewPath] && (
        <div className="lightbox" onClick={() => setPreviewPath(null)}>
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img src={imageCache[previewPath]} alt="预览" />
            <div className="row between">
              <span className="mono muted">{previewPath}</span>
              <button
                type="button"
                className="btn small"
                onClick={() => setPreviewPath(null)}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
