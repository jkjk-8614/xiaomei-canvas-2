import { useState } from 'react'
import { useWorkbench } from '../store'
import type { TaskStatus } from '../types'

const FILTERS: Array<{ value: 'all' | TaskStatus; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'succeeded', label: '已完成' },
  { value: 'running', label: '生成中' },
  { value: 'queued', label: '排队中' },
  { value: 'failed', label: '失败' },
  { value: 'cancelled', label: '已取消' },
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
    reuseTaskToDraft,
    cancelTask,
    retryTask,
    deleteTask,
  } = useWorkbench()

  const [filter, setFilter] = useState<'all' | TaskStatus>('all')
  const [previewPath, setPreviewPath] = useState<string | null>(null)

  const providerName = (id: string) =>
    providers.find((p) => p.id === id)?.name ?? id.slice(0, 8)

  const visible =
    filter === 'all' ? tasks : tasks.filter((t) => t.status === filter)

  return (
    <section className="card">
      <div className="row between">
        <h2>历史记录（{visible.length}）</h2>
        <div className="segmented">
          {FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className={filter === f.value ? 'active' : ''}
              onClick={() => setFilter(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="muted">当前筛选下没有历史记录。</p>
      ) : (
        <ul className="task-list">
          {visible.map((t) => (
            <li key={t.id} className="task-item">
              <div className="row between">
                <div className="row">
                  <span className={`badge status-${t.status}`}>
                    {STATUS_LABEL[t.status]}
                  </span>
                  <strong>{t.kind === 'image2image' ? '图生图' : '文生图'}</strong>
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
    </section>
  )
}
