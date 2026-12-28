import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { api } from '../../api'
import { IconChat, IconCheck, IconPlay } from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import { STATUS_LABEL, sourceLabel, type UnifiedHistoryItem } from './historyFilters'

export function HistoryMedia({ item, selecting, checked, onActivate }: {
  item: UnifiedHistoryItem
  selecting: boolean
  checked: boolean
  onActivate: () => void
}) {
  const video = item.mediaType === 'video'
  const path = video ? item.downloadPaths[0] : item.thumbPath
  const dragPath = !selecting && item.kind === 'image_task' && item.mediaType === 'image'
    ? item.task.resultPaths[0] : undefined
  const origin = useRef<{ id: number; x: number; y: number } | null>(null)
  const preview = useWorkbench(s => path && s.canvasPreviewCache[path]?.url)
  const original = useWorkbench(s => path && s.imageCache[path])
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [useOriginal, setUseOriginal] = useState(false)
  const url = video ? preview : useOriginal ? original : preview || original
  const failed = failedUrl === (url || '')

  useEffect(() => {
    if (!path || url || failed) return
    let active = true
    const store = useWorkbench.getState()
    const load = useOriginal ? store.ensureImageUrl(path) : store.ensureCanvasPreview(path, video ? 'video' : 'image')
    void load.then(() => {
      const state = useWorkbench.getState()
      if (active && !state.imageCache[path] && (useOriginal || !state.canvasPreviewCache[path])) {
        setFailedUrl('')
      }
    })
    return () => { active = false }
  }, [path, url, useOriginal, failed, video])

  const error = item.kind === 'image_task' ? item.task.error : item.kind === 'video_job' ? item.job.error : null
  const status = item.status === 'succeeded' ? '' : STATUS_LABEL[item.status]
  const canRetryPreview = failed && item.mediaType === 'image'
  return (
    <button
      type="button"
      className="history-visual-media"
      style={dragPath ? { cursor: 'grab', userSelect: 'none' } : undefined}
      onPointerDown={event => {
        if (!dragPath || !event.isPrimary || event.button !== 0 || event.pointerType === 'touch') return
        event.currentTarget.setPointerCapture(event.pointerId)
        origin.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
      }}
      onLostPointerCapture={() => { origin.current = null }}
      onPointerMove={event => {
        const start = origin.current
        if (!dragPath || !start || start.id !== event.pointerId || !(event.buttons & 1)) return
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) return
        origin.current = null
        event.preventDefault()
        event.currentTarget.releasePointerCapture(event.pointerId)
        // Unmount the source and remove the inert overlay before Windows starts hit testing.
        const store = useWorkbench.getState()
        flushSync(() => store.closeHistory())
        void api.dragHistoryImage(dragPath).catch(error =>
          store.pushToast({ title: '拖出原图失败', body: String(error), tone: 'error' }))
      }}
      disabled={video && !path && !selecting}
      aria-label={video && path && !selecting ? '播放视频' : undefined}
      title={canRetryPreview ? '重新读取本地图片' : error || undefined}
      onClick={(e) => {
        if (selecting) e.stopPropagation()
        if (!selecting && canRetryPreview) {
          setFailedUrl(null)
          return
        }
        onActivate()
      }}
    >
      {selecting && (
        <span className={`hm-check-circle ${checked ? 'is-checked' : ''}`} aria-hidden="true">
          {checked && <IconCheck size={11} />}
        </span>
      )}
      <span className={`history-source-tag ${selecting ? 'is-shifted' : ''}`}>
        {sourceLabel(item.source)}
      </span>
      {video && path ? (
        <>
          {url && !failed && <img src={url} alt="" draggable={false} onError={() => setFailedUrl(url)} />}
          <span className="history-video-play"><IconPlay size={18} /></span>
        </>
      ) : url && !failed ? (
        <img src={url} alt="" draggable={false} decoding="async" onError={() => {
          if (!useOriginal && url !== original) setUseOriginal(true)
          else setFailedUrl(url)
        }} />
      ) : item.kind === 'chat_session' ? (
        <IconChat size={26} />
      ) : (
        <span className="history-media-state">
          {failed ? '预览加载失败' : status || (path ? '加载中…' : '暂无生成结果')}
          {canRetryPreview && !selecting && <small>点击重新加载</small>}
          {!path && error && <small>{error}</small>}
        </span>
      )}
      {url && !failed && dragPath && (
        <span className="history-drag-hint" title="拖到画布、桌面或其他应用，保留原始分辨率">
          拖出原图
        </span>
      )}
    </button>
  )
}
