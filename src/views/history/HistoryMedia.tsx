import { useEffect, useState } from 'react'
import { IconChat, IconCheck, IconFilm } from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import { STATUS_LABEL, sourceLabel, type UnifiedHistoryItem } from './historyFilters'

export function HistoryMedia({ item, selecting, checked, onActivate }: {
  item: UnifiedHistoryItem
  selecting: boolean
  checked: boolean
  onActivate: () => void
}) {
  const path = item.thumbPath
  const preview = useWorkbench(s => path && s.canvasPreviewCache[path]?.url)
  const original = useWorkbench(s => path && s.imageCache[path])
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [useOriginal, setUseOriginal] = useState(false)
  const url = useOriginal ? original : preview || original
  const failed = failedUrl === (url || '')

  useEffect(() => {
    if (!path || url || failed) return
    let active = true
    const store = useWorkbench.getState()
    const load = useOriginal ? store.ensureImageUrl : store.ensureCanvasPreview
    void load(path).then(() => {
      const state = useWorkbench.getState()
      if (active && !state.imageCache[path] && (useOriginal || !state.canvasPreviewCache[path])) {
        setFailedUrl('')
      }
    })
    return () => { active = false }
  }, [path, url, useOriginal, failed])

  const error = item.kind === 'image_task' ? item.task.error : item.kind === 'video_job' ? item.job.error : null
  const status = item.status === 'succeeded' ? '' : STATUS_LABEL[item.status]
  const canRetryPreview = failed && item.mediaType === 'image'
  return (
    <button
      type="button"
      className="history-visual-media"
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
      {url && !failed ? (
        <img src={url} alt="" decoding="async" onError={() => {
          if (!useOriginal && url !== original) setUseOriginal(true)
          else setFailedUrl(url)
        }} />
      ) : item.kind === 'chat_session' ? (
        <IconChat size={26} />
      ) : item.mediaType === 'video' && item.downloadPaths.length ? (
        <IconFilm size={26} />
      ) : (
        <span className="history-media-state">
          {failed ? '预览加载失败' : status || (path ? '加载中…' : '暂无生成结果')}
          {canRetryPreview && !selecting && <small>点击重新加载</small>}
          {!path && error && <small>{error}</small>}
        </span>
      )}
      {url && !failed && item.mediaType === 'image' && (
        <span className="history-drag-hint" title="拖到画布保留原图；拖到外部自动压缩">
          拖到画布 · 拖出自动压缩
        </span>
      )}
    </button>
  )
}
