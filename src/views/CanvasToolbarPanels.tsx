import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { api } from '../api'
import { IconImage, IconKeyboard, IconTrash, IconX } from '../components/NavIcons'
import { useWorkbench } from '../store'
import type { Provider, Task, TaskStatus } from '../types'

const shortcuts = [
  [['Ctrl/Cmd', '5'], '刷新画布'],
  [['Ctrl/Cmd', 'Enter'], '运行当前节点'],
  [['Shift'], '按住并拖拽加选节点'],
  [['Ctrl'], '按住并拖拽减选节点'],
  [['Ctrl', '鼠标右键'], '按住并拖动擦除连线'],
  [['Ctrl', 'G'], '合并选中的图片为组'],
  [['Ctrl', 'Shift', 'G'], '释放选中的分组'],
  [['Ctrl', 'Z'], '撤销上一步操作'],
  [['Ctrl', 'Shift', 'Z'], '恢复上一步操作'],
  [['Ctrl', 'C'], '复制选中的节点'],
  [['Ctrl', 'V'], '粘贴节点或剪贴板图片'],
  [['Alt'], 'Alt + 左键拖动：带输入连线复制；Alt + 右键拖动：不带连线复制'],
  [['A'], '打开/关闭资源库'],
  [['Z'], '缩小画布视图'],
  [['双击'], '打开快捷菜单'],
  [['空白处'], '拖动画布'],
  [['滚轮'], '缩放画布或预览图片'],
  [['Del'], '删除选中节点'],
] as const

export const CanvasShortcuts = memo(function CanvasShortcuts({ panelRef, id, onClose }: {
  panelRef: RefObject<HTMLElement | null>
  id: string
  onClose: () => void
}) {
  return (
    <section ref={panelRef} id={id} className="canvas-shortcuts canvas-toolbar-surface" aria-labelledby={`${id}-title`}>
      <header className="canvas-panel-header">
        <h2 id={`${id}-title`}><IconKeyboard /> 快捷键</h2>
        <button type="button" className="btn small canvas-panel-close" aria-label="关闭快捷键" onClick={onClose}><IconX size={15} /></button>
      </header>
      <div className="canvas-panel-scroll">
        <dl className="canvas-shortcut-list">
          {shortcuts.map(([keys, action]) => (
            <div key={action}>
              <dt>{keys.map((key) => <kbd key={key}>{key}</kbd>)}</dt>
              <dd title={action}>{action}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
})

export function CanvasToolDialog({ dialogRef, title, icon, className, children }: {
  dialogRef: RefObject<HTMLDialogElement | null>
  title: string
  icon?: ReactNode
  className?: string
  children: ReactNode
}) {
  const titleId = useId()
  const pointerOnBackdrop = useRef(false)

  return (
    <dialog ref={dialogRef} className={`canvas-tool-dialog canvas-toolbar-surface ${className ?? ''}`}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      onPointerDown={(event) => { pointerOnBackdrop.current = event.target === event.currentTarget }}
      onClick={(event) => {
        if (pointerOnBackdrop.current && event.target === event.currentTarget) event.currentTarget.close()
      }}
      onKeyDown={(event) => event.stopPropagation()}
      onCopy={(event) => event.stopPropagation()}
      onPaste={(event) => event.stopPropagation()}>
      <header className="canvas-panel-header">
        <h2 id={titleId}>{icon}{title}</h2>
        <form method="dialog">
          <button type="submit" className="btn small canvas-panel-close" aria-label={`关闭${title}`}><IconX size={17} /></button>
        </form>
      </header>
      {children}
    </dialog>
  )
}

function duration(task: Task) {
  if (!task.startedAt || task.status === 'running') return null
  const seconds = Math.max(0, task.updatedAt - task.startedAt)
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export const CanvasLogs = memo(function CanvasLogs({ dialogRef, tasks, providers, statusLabels }: {
  dialogRef: RefObject<HTMLDialogElement | null>
  tasks: Task[]
  providers: Provider[]
  statusLabels: Record<TaskStatus, string>
}) {
  const imageCache = useWorkbench((state) => state.imageCache)
  const canvasPreviewCache = useWorkbench((state) => state.canvasPreviewCache)
  const ensureImageUrl = useWorkbench((state) => state.ensureImageUrl)
  const ensureCanvasPreview = useWorkbench((state) => state.ensureCanvasPreview)
  const refreshTasks = useWorkbench((state) => state.refreshTasks)
  const refreshAssets = useWorkbench((state) => state.refreshAssets)
  const previewRef = useRef<HTMLDialogElement>(null)
  const [preview, setPreview] = useState<{ paths: string[]; index: number; loading: boolean } | null>(null)
  const [zoom, setZoom] = useState(1)
  const [sizes, setSizes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const providerNames = useMemo(() => new Map(providers.map(({ id, name }) => [id, name])), [providers])
  const activePreviewPath = preview ? preview.paths[preview.index] : undefined
  const previewUrl = activePreviewPath ? (imageCache[activePreviewPath] ?? canvasPreviewCache[activePreviewPath]?.url) : undefined

  useEffect(() => {
    for (const task of tasks) {
      if (task.resultPaths[0]) void ensureCanvasPreview(task.resultPaths[0])
    }
  }, [tasks, ensureCanvasPreview])

  function showImage(paths: string[], index: number) {
    const path = paths[index]
    const result = { paths, index, loading: !imageCache[path] }
    setZoom(1)
    setPreview(result)
    if (!previewRef.current?.open) previewRef.current?.showModal()
    if (result.loading) void ensureImageUrl(path).then(() => {
      setPreview((current) => current === result ? { ...result, loading: false } : current)
    })
  }

  async function remove(task: Task, cleanMedia: boolean) {
    if (busy || !window.confirm(cleanMedia
      ? '删除这条日志并清理生成图片？使用这些文件的画布节点将无法再读取原图。'
      : '删除这条日志？生成图片会保留。')) return
    setBusy(true)
    setError('')
    try {
      await api.removeCanvasLog(task.id, cleanMedia)
      useWorkbench.setState((state) => {
        const cache = { ...state.imageCache }
        const previews = { ...state.canvasPreviewCache }
        if (cleanMedia) {
          for (const path of task.resultPaths) {
            delete cache[path]
            const existing = previews[path]
            if (existing?.url.startsWith('blob:')) URL.revokeObjectURL(existing.url)
            delete previews[path]
          }
        }
        return {
          imageCache: cache,
          canvasPreviewCache: previews,
          tasks: state.tasks.map((current) => current.id === task.id ? {
            ...current, canvasLogHidden: true, resultPaths: cleanMedia ? [] : current.resultPaths,
          } : current),
        }
      })
      await refreshTasks()
      if (cleanMedia) await refreshAssets()
    } catch (reason) {
      if (cleanMedia) {
        await refreshTasks()
        await refreshAssets()
      }
      setError(`无法删除日志。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <CanvasToolDialog dialogRef={dialogRef} title="生成日志" className="canvas-log-dialog">
        {error && <p className="canvas-panel-feedback canvas-log-error" role="alert">{error}</p>}
        <div className="canvas-panel-scroll">
          {!tasks.length ? <p className="canvas-panel-empty">此画布暂无生成记录。</p> : (
            <ul className="canvas-log-list">
              {tasks.map((task) => {
                const disabled = busy || task.status === 'queued' || task.status === 'running'
                const elapsed = duration(task)
                const paths = task.resultPaths
                const failed = task.status === 'failed'
                const reqSize = task.params?.size ? task.params.size.replace(/x/i, ' x ') : ''
                const actSize = paths[0] ? sizes[paths[0]] : ''
                return (
                  <li key={task.id} className={`canvas-log-entry ${failed ? 'is-failed' : ''}`}>
                    <div className="canvas-log-copy">
                      <div className="canvas-log-badges">
                        <span className={`badge status-${task.status}`}>{task.status === 'succeeded' ? '成功' : statusLabels[task.status]}</span>
                        <span>{providerNames.get(task.providerId) ?? task.providerId}</span>
                        <span>{task.model}</span>
                        {elapsed && <span title="生成耗时">{elapsed}</span>}
                      </div>
                      <div className="canvas-log-meta">
                        <time>{new Date(task.createdAt * 1000).toLocaleString('zh-CN', { hour12: false })}</time>
                        <span>输出 {paths.length}</span>
                        {(reqSize || actSize) && (
                          <span>
                            {reqSize ? `请求 ${reqSize}` : ''}
                            {reqSize && actSize ? ' / ' : ''}
                            {actSize ? `实际 ${actSize}` : ''}
                          </span>
                        )}
                        <span>{task.providerId}</span>
                      </div>
                      {task.error && <p className="canvas-log-error-box">{task.error}</p>}
                      <p className="canvas-log-prompt" title={task.prompt}>{task.prompt}</p>
                      <div className="canvas-log-actions">
                        <button type="button" className="btn small" disabled={disabled}
                          onClick={() => void remove(task, false)}><IconTrash size={12} /> 删日志</button>
                        <button type="button" className="btn small" disabled={disabled || !paths.length}
                          onClick={() => void remove(task, true)}><IconTrash size={12} /> 删日志并清理媒体</button>
                      </div>
                    </div>
                    {paths[0] && <button type="button" className="canvas-log-result" aria-label={`查看生成图片，共 ${paths.length} 张`}
                      onClick={() => showImage(paths, 0)}>
                      {(canvasPreviewCache[paths[0]]?.url ?? imageCache[paths[0]]) ? <img src={canvasPreviewCache[paths[0]]?.url ?? imageCache[paths[0]]} alt="" loading="lazy" decoding="async" onLoad={(event) => {
                        const meta = canvasPreviewCache[paths[0]]
                        const w = meta?.width ?? event.currentTarget.naturalWidth
                        const h = meta?.height ?? event.currentTarget.naturalHeight
                        if (w && h) setSizes((current) => current[paths[0]] === `${w} x ${h}` ? current : { ...current, [paths[0]]: `${w} x ${h}` })
                      }} /> : <IconImage />}
                      <small>{paths.length}</small>
                    </button>}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </CanvasToolDialog>
      <CanvasToolDialog dialogRef={previewRef} title="生成图片" icon={<IconImage />} className="canvas-log-preview">
        {preview && <>
          <div className="canvas-image-viewport" onWheel={(event) => {
            setZoom((value) => Math.min(4, Math.max(1, value * (event.deltaY < 0 ? 1.12 : 1 / 1.12))))
          }}>
            {previewUrl ? <img src={previewUrl} alt={`生成图片 ${preview.index + 1}`} style={{ scale: zoom, transformOrigin: 'top left' }} />
              : <p className="canvas-panel-empty">{preview.loading ? '正在读取生成图片…' : '无法读取这张生成图片。'}</p>}
          </div>
          {preview.paths.length > 1 && <div className="canvas-preview-nav">
            <button type="button" className="btn small" disabled={preview.index === 0}
              onClick={() => showImage(preview.paths, preview.index - 1)}>上一张</button>
            <span>{preview.index + 1} / {preview.paths.length}</span>
            <button type="button" className="btn small" disabled={preview.index === preview.paths.length - 1}
              onClick={() => showImage(preview.paths, preview.index + 1)}>下一张</button>
          </div>}
        </>}
      </CanvasToolDialog>
    </>
  )
})
