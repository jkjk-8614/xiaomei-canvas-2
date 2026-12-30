import { memo, useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { CANVAS_PREVIEW_THUMB_EDGE } from '../../canvasPreviewLoader'
import { IconImage, IconKeyboard, IconPlay, IconTrash, IconX } from '../../components/NavIcons'
import { api } from '../../api'
import { resolveVideoLog, type CanvasLogTask } from './stage/canvasGenerationLogs'
import { useWorkbench } from '../../store'
import { previewAnchor, zoomPreview } from './images/canvasImagePreview'
import type { Provider, Task, TaskStatus, VideoWorkbenchJob } from '../../types'

export type CanvasShortcutId =
  | 'refresh'
  | 'run'
  | 'shift_box'
  | 'ctrl_box'
  | 'erase_edge'
  | 'group'
  | 'ungroup'
  | 'undo'
  | 'redo'
  | 'copy'
  | 'paste'
  | 'alt_drag'
  | 'library'
  | 'zoom_out'
  | 'picker'
  | 'pan'
  | 'wheel'
  | 'delete'

type CanvasShortcutItem = {
  id: CanvasShortcutId
  keys: readonly string[]
  action: string
  gesture?: boolean
}

const shortcuts: readonly CanvasShortcutItem[] = [
  { id: 'refresh', keys: ['Ctrl/Cmd', '5'], action: '刷新画布' },
  { id: 'run', keys: ['Ctrl/Cmd', 'Enter'], action: '运行当前节点' },
  { id: 'shift_box', keys: ['Shift'], action: '按住并拖拽加选节点', gesture: true },
  { id: 'ctrl_box', keys: ['Ctrl'], action: '按住并拖拽减选节点', gesture: true },
  { id: 'erase_edge', keys: ['Ctrl', '鼠标右键'], action: '按住并拖动擦除连线', gesture: true },
  { id: 'group', keys: ['Ctrl', 'G'], action: '合并选中的图片为组' },
  { id: 'ungroup', keys: ['Ctrl', 'Shift', 'G'], action: '释放选中的分组' },
  { id: 'undo', keys: ['Ctrl', 'Z'], action: '撤销上一步操作' },
  { id: 'redo', keys: ['Ctrl', 'Shift', 'Z'], action: '恢复上一步操作' },
  { id: 'copy', keys: ['Ctrl', 'C'], action: '复制选中的节点' },
  { id: 'paste', keys: ['Ctrl', 'V'], action: '粘贴节点或剪贴板图片' },
  { id: 'alt_drag', keys: ['Alt'], action: '左键拖动保留输入连线，右键拖动将结果图复制为上传节点', gesture: true },
  { id: 'library', keys: ['A'], action: '打开/关闭资源库' },
  { id: 'zoom_out', keys: ['Z'], action: '缩小画布视图' },
  { id: 'picker', keys: ['双击'], action: '打开快捷菜单' },
  { id: 'pan', keys: ['空白处'], action: '拖动画布', gesture: true },
  { id: 'wheel', keys: ['滚轮'], action: '缩放画布或预览图片', gesture: true },
  { id: 'delete', keys: ['Del'], action: '删除选中节点' },
]

export const CanvasShortcuts = memo(function CanvasShortcuts({ panelRef, id, onClose, onTrigger }: {
  panelRef: RefObject<HTMLElement | null>
  id: string
  onClose: () => void
  onTrigger?: (shortcut: CanvasShortcutId) => void
}) {
  return (
    <section ref={panelRef} id={id} className="canvas-shortcuts canvas-toolbar-surface" aria-labelledby={`${id}-title`}>
      <header className="canvas-panel-header">
        <div className="canvas-shortcuts-heading">
          <h2 id={`${id}-title`}><IconKeyboard /> 快捷键</h2>
          <small>点击条目可直接触发或查看操作说明</small>
        </div>
        <button type="button" className="btn small canvas-panel-close" aria-label="关闭快捷键" onClick={onClose}><IconX size={15} /></button>
      </header>
      <div className="canvas-panel-scroll">
        <ul className="canvas-shortcut-list">
          {shortcuts.map(({ id: shortcutId, keys, action, gesture }) => (
            <li key={shortcutId}>
              <button
                type="button"
                className={`canvas-shortcut-item${gesture ? ' is-gesture' : ''}`}
                title={action}
                onClick={() => onTrigger?.(shortcutId)}
              >
                <span className="canvas-shortcut-keys">{keys.map((key) => <kbd key={key}>{key}</kbd>)}</span>
                <span className="canvas-shortcut-action">{action}</span>
                <span className="canvas-shortcut-hint" aria-hidden="true">{gesture ? '手势' : '执行'}</span>
              </button>
            </li>
          ))}
        </ul>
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
  if (!task.startedAt || task.status === 'running' || task.status === 'queued') return null
  const seconds = Math.max(0, task.updatedAt - task.startedAt)
  if (seconds < 60) return `${seconds}s`
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

export const CanvasLogs = memo(function CanvasLogs({ dialogRef, tasks, providers, statusLabels }: {
  dialogRef: RefObject<HTMLDialogElement | null>
  tasks: CanvasLogTask[]
  providers: Provider[]
  statusLabels: Record<TaskStatus, string>
}) {
  const [open, setOpen] = useState(false)
  const previewRef = useRef<HTMLDialogElement>(null)
  const [preview, setPreview] = useState<{ paths: string[]; index: number; loading: boolean } | null>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const pictureRef = useRef<HTMLImageElement>(null)
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const activePreviewPath = preview ? preview.paths[preview.index] : undefined
  const previewUrl = useWorkbench((state) => activePreviewPath
    ? (state.imageCache[activePreviewPath] ?? state.canvasPreviewCache[activePreviewPath]?.url)
    : undefined)
  const ensureImageUrl = useWorkbench((state) => state.ensureImageUrl)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    const sync = () => setOpen(dialog.open)
    const observer = new MutationObserver(sync)
    observer.observe(dialog, { attributes: true, attributeFilter: ['open'] })
    dialog.addEventListener('close', sync)
    return () => {
      observer.disconnect()
      dialog.removeEventListener('close', sync)
    }
  }, [dialogRef])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    function wheel(event: WheelEvent) {
      if (!event.deltaY || !pictureRef.current) return
      event.preventDefault()
      const anchor = previewAnchor(pictureRef.current, event.clientX, event.clientY, true)
      setView(current => zoomPreview(current, event.deltaY < 0 ? 1.12 : 1 / 1.12, 4, anchor))
    }
    viewport.addEventListener('wheel', wheel, { passive: false })
    return () => viewport.removeEventListener('wheel', wheel)
  }, [activePreviewPath])

  function showImage(paths: string[], index: number) {
    const path = paths[index]
    const result = { paths, index, loading: !useWorkbench.getState().imageCache[path] }
    setView({ zoom: 1, x: 0, y: 0 })
    setPreview(result)
    if (!previewRef.current?.open) previewRef.current?.showModal()
    if (result.loading) void ensureImageUrl(path).then(() => {
      setPreview((current) => current === result ? { ...result, loading: false } : current)
    })
  }

  return (
    <>
      <CanvasToolDialog dialogRef={dialogRef} title="生成日志" className="canvas-log-dialog">
        {open && <CanvasLogsBody tasks={tasks} providers={providers} statusLabels={statusLabels} onShowImage={showImage} />}
      </CanvasToolDialog>
      <CanvasToolDialog dialogRef={previewRef} title="生成图片" icon={<IconImage />} className="canvas-log-preview">
        {preview && <>
          <div className="canvas-image-viewport" ref={viewportRef}
            onDoubleClick={() => setView({ zoom: 1, x: 0, y: 0 })}
            onPointerDown={event => {
              if (event.button === 0 && pictureRef.current) event.currentTarget.setPointerCapture(event.pointerId)
            }}
            onPointerMove={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return
              const { movementX, movementY } = event
              setView(current => ({ ...current, x: current.x + movementX, y: current.y + movementY }))
            }}>
            {previewUrl ? <img ref={pictureRef} src={previewUrl} alt={`生成图片 ${preview.index + 1}`} draggable={false}
              style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }} />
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

function CanvasLogsBody({ tasks, providers, statusLabels, onShowImage }: {
  tasks: CanvasLogTask[]
  providers: Provider[]
  statusLabels: Record<TaskStatus, string>
  onShowImage: (paths: string[], index: number) => void
}) {
  const imageCache = useWorkbench((state) => state.imageCache)
  const canvasPreviewCache = useWorkbench((state) => state.canvasPreviewCache)
  const ensureCanvasPreview = useWorkbench((state) => state.ensureCanvasPreview)
  const removeCanvasLog = useWorkbench(state => state.removeCanvasLog)
  const [sizes, setSizes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const providerNames = useMemo(() => new Map(providers.map(({ id, name }) => [id, name])), [providers])
  const [copyNotice, setCopyNotice] = useState<{ id: string; message: string }>()

  useEffect(() => {
    if (!copyNotice) return
    const timer = window.setTimeout(() => setCopyNotice(undefined), 2000)
    return () => window.clearTimeout(timer)
  }, [copyNotice])

  async function copyPrompt({ id, prompt }: Task) {
    if (!prompt?.trim()) return
    try {
      await navigator.clipboard.writeText(prompt)
      setCopyNotice({ id, message: '已复制完整提示词' })
    } catch {
      setCopyNotice({ id, message: '复制失败，请重试' })
    }
  }

  useEffect(() => {
    for (const task of tasks) {
      if (task.kind !== 'video' && task.resultPaths[0]) {
        void ensureCanvasPreview(task.resultPaths[0], 'image', { maxEdge: CANVAS_PREVIEW_THUMB_EDGE })
      }
    }
  }, [tasks, ensureCanvasPreview])

  const [videoJobs, setVideoJobs] = useState(new Map<string, VideoWorkbenchJob>())
  const jobIds = JSON.stringify(tasks.flatMap(task => task.workbenchId ? [task.workbenchId] : []))
  useEffect(() => {
    if (jobIds === '[]') return
    const wanted = new Set<string>(JSON.parse(jobIds))
    let active = true
    void api.listVideoJobs().then(jobs => {
      if (active) setVideoJobs(new Map(jobs.filter(job => wanted.has(job.id)).map(job => [job.id, job])))
    }).catch(() => {
      if (active) setError('无法读取视频任务详情，已显示画布中保存的信息。')
    })
    return () => { active = false }
  }, [jobIds])
  const entries = useMemo(() => tasks.map(task => task.workbenchId
    ? resolveVideoLog(task, videoJobs.get(task.workbenchId)) : task)
    .sort((a, b) => b.createdAt - a.createdAt), [tasks, videoJobs])

  async function playVideo(path: string) {
    setError('')
    try {
      await api.openCanvasFile(path)
    } catch (reason) {
      setError(`无法打开视频。 ${String(reason)}`)
    }
  }

  async function remove(task: Task, cleanMedia: boolean) {
    if (busy || !window.confirm(cleanMedia
      ? '删除这条日志并清理生成图片？已保存的画布副本会保留，仍引用原文件的节点可能无法预览。'
      : '删除这条日志？生成图片会保留。')) return
    setBusy(true)
    setError('')
    try {
      await removeCanvasLog(task, cleanMedia)
    } catch (reason) {
      setError(`无法删除日志。 ${String(reason)}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      {error && <p className="canvas-panel-feedback canvas-log-error" role="alert">{error}</p>}
      <div className="canvas-panel-scroll">
        {!tasks.length ? <p className="canvas-panel-empty">此画布暂无生成记录。</p> : (
          <ul className="canvas-log-list">
            {entries.map((task) => {
              const video = task.kind === 'video'
              const disabled = busy || task.status === 'queued' || task.status === 'running'
              const elapsed = duration(task)
              const paths = task.resultPaths
              const failed = task.status === 'failed'
              const reqSize = task.params?.size ? task.params.size.replace(/x/i, ' x ') : ''
              const actSize = paths[0] ? sizes[paths[0]] : ''
              const thumbSrc = paths[0]
                ? (canvasPreviewCache[paths[0]]?.thumbUrl ?? canvasPreviewCache[paths[0]]?.url ?? imageCache[paths[0]])
                : undefined
              return (
                <li key={task.id} className={`canvas-log-entry ${failed ? 'is-failed' : ''}`}>
                  <div className="canvas-log-copy">
                    <div className="canvas-log-badges">
                      <span className={`badge status-${task.status}`}>{task.status === 'succeeded' ? '成功' : statusLabels[task.status]}</span>
                      <span>{providerNames.get(task.providerId) ?? task.providerId}</span>
                      {video && <span>视频</span>}
                      <span>{task.model}</span>
                      {elapsed && <span title="生成耗时">{elapsed}</span>}
                    </div>
                    <div className="canvas-log-meta">
                      {!!task.createdAt && <time>{new Date(task.createdAt * 1000).toLocaleString('zh-CN', { hour12: false })}</time>}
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
                    {!video && task.transferDetails && (
                      <details className="canvas-log-transfer">
                        <summary>图片传输耗时</summary>
                        {task.attempts === 1 && task.startedAt != null && (
                          <div>排队约 {Math.max(0, task.startedAt - task.createdAt)} 秒</div>
                        )}
                        <div>{task.transferDetails}</div>
                      </details>
                    )}
                    {task.error && <p className="canvas-log-error-box">{task.error}</p>}
                    <p className="canvas-log-prompt" title={task.prompt && `双击复制完整提示词\n${task.prompt}`}
                      onDoubleClick={() => void copyPrompt(task)}>{task.prompt}</p>
                    <div className="canvas-log-actions">
                      {video ? paths.map((path, index) => (
                        <button key={path} type="button" className="btn small" onClick={() => void playVideo(path)}>
                          <IconPlay size={12} /> 播放视频{paths.length > 1 ? ` ${index + 1}` : ''}
                        </button>
                      )) : <>
                        <button type="button" className="btn small" disabled={disabled}
                          onClick={() => void remove(task, false)}><IconTrash size={12} /> 删日志</button>
                        <button type="button" className="btn small" disabled={disabled || (!paths.length && !task.svgPaths?.length)}
                          onClick={() => void remove(task, true)}><IconTrash size={12} /> 删日志并清理媒体</button>
                      </>}
                      {copyNotice?.id === task.id && <span role="status">{copyNotice.message}</span>}
                    </div>
                  </div>
                  {!video && paths[0] && <button type="button" className="canvas-log-result" aria-label={`查看生成图片，共 ${paths.length} 张`}
                    onClick={() => onShowImage(paths, 0)}>
                    {thumbSrc ? <img src={thumbSrc} alt="" loading="lazy" decoding="async" onLoad={(event) => {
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
    </>
  )
}
