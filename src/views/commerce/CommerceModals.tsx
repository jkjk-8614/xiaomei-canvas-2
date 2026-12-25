import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { type CanvasProject } from '../../types'
import { IconChevronLeft, IconChevronRight, IconDownload, IconExternal, IconImage, IconLayers, IconRefresh, IconX } from '../../components/NavIcons'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
export { CommerceDetailLongModal } from './CommerceDetailLongModal'
export { CommerceFeedbackModal } from './CommerceFeedbackModal'

export interface GalleryImageEntry {
  id: string
  src: string
  remoteUrl?: string
  localPath?: string
  label: string
}

/* =========================================================================
 * 1. 商品大图画廊多选弹窗（主图 / SKU图 / 详情单图 / 评价附图）
 * ========================================================================= */
export function CommerceGalleryModal({
  open,
  title,
  subtitle,
  entries,
  canvases,
  selectedCanvasId,
  onSelectCanvasId,
  sendingToCanvas,
  downloading,
  canAutoScrollDetails,
  refTagLabel,
  onClose,
  onAutoScrollDetails,
  onSendToCanvas,
  onDownloadSelected,
  onInsertRef,
  onOpenExternal,
  onPickLocalImages,
}: {
  open: boolean
  title: string
  subtitle: string
  entries: GalleryImageEntry[]
  canvases: CanvasProject[]
  selectedCanvasId: string
  onSelectCanvasId: (id: string) => void
  sendingToCanvas: boolean
  downloading: boolean
  canAutoScrollDetails?: boolean
  refTagLabel?: string
  onClose: () => void
  onAutoScrollDetails?: () => void
  onSendToCanvas: (selected: GalleryImageEntry[], groupAsGallery: boolean) => void
  onDownloadSelected: (selected: GalleryImageEntry[]) => void
  onInsertRef?: () => void
  onOpenExternal: (url: string) => void
  onPickLocalImages?: () => void
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const selectAllRef = useRef<HTMLInputElement>(null)
  const lightDismiss = useDialogLightDismiss()

  // 使用集合记录「未勾选」项，默认打开全选，无需在 effect 中同步 setState
  const [excludedIds, setExcludedIds] = useState<string[]>([])
  const [groupAsGallery, setGroupAsGallery] = useState(true)
  const [zoomIndex, setZoomIndex] = useState<number | null>(null)

  const selectedEntries = useMemo(
    () => entries.filter((item) => !excludedIds.includes(item.id)),
    [entries, excludedIds],
  )
  const selectedIdSet = useMemo(() => new Set(selectedEntries.map((item) => item.id)), [selectedEntries])
  const allSelected = entries.length > 0 && selectedEntries.length === entries.length
  const someSelected = selectedEntries.length > 0 && selectedEntries.length < entries.length

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someSelected
    }
  }, [someSelected])

  const activeZoom = zoomIndex !== null && zoomIndex >= 0 && zoomIndex < entries.length
    ? entries[zoomIndex]
    : null

  function toggleOne(id: string) {
    setExcludedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]))
  }

  function toggleSelectAll() {
    if (allSelected) {
      setExcludedIds(entries.map((item) => item.id))
    } else {
      setExcludedIds([])
    }
  }

  function invertSelection() {
    setExcludedIds(entries.filter((item) => selectedIdSet.has(item.id)).map((item) => item.id))
  }

  return (
    <dialog
      ref={dialogRef}
      className="cxm-modal-dialog is-gallery"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(event) => {
        event.preventDefault()
        if (zoomIndex !== null) {
          setZoomIndex(null)
          return
        }
        onClose()
      }}
      onClose={() => {
        setZoomIndex(null)
        onClose()
      }}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (zoomIndex !== null) {
          if (event.key === 'ArrowLeft') {
            event.preventDefault()
            setZoomIndex((idx) => (idx === null ? null : (idx - 1 + entries.length) % entries.length))
          } else if (event.key === 'ArrowRight') {
            event.preventDefault()
            setZoomIndex((idx) => (idx === null ? null : (idx + 1) % entries.length))
          } else if (event.key === 'Escape') {
            event.preventDefault()
            setZoomIndex(null)
          }
        }
      }}
    >
      <div className="cxm-modal-shell">
        <header className="cxm-modal-head">
          <div className="cxm-modal-head-copy">
            <h2 id={titleId}>{title}</h2>
            <small>{subtitle}</small>
          </div>
          <div className="cxm-modal-head-ops">
            {canAutoScrollDetails && onAutoScrollDetails && (
              <button
                type="button"
                className="cxm-mini-btn is-accent"
                onClick={onAutoScrollDetails}
              >
                <IconRefresh size={12} />
                <span>自动滚屏采全详情图</span>
              </button>
            )}
            {onPickLocalImages && (
              <button type="button" className="cxm-mini-btn" onClick={onPickLocalImages}>
                + 导入本地图
              </button>
            )}
            <button
              type="button"
              className="cxm-modal-close"
              aria-label={`关闭${title}`}
              onClick={onClose}
            >
              <IconX size={16} />
            </button>
          </div>
        </header>

        {/* 选择工具行 */}
        <div className="cxm-modal-toolbar">
          <div className="cxm-modal-toolbar-left">
            <label className="cxm-check-label">
              <input
                ref={selectAllRef}
                type="checkbox"
                className="cxm-checkbox"
                checked={allSelected}
                disabled={entries.length === 0}
                onChange={toggleSelectAll}
              />
              <span>全选（已选 {selectedEntries.length} / {entries.length}）</span>
            </label>
            {entries.length > 1 && (
              <button type="button" className="cxm-mini-btn" onClick={invertSelection}>
                反选
              </button>
            )}
          </div>
          <span className="cxm-modal-tip">点击图片可放大预览，勾选后可一键发送到画布或批量下载</span>
        </div>

        {/* 宽大画廊主体 */}
        <div className="cxm-modal-body">
          {entries.length === 0 ? (
            <div className="cxm-modal-empty">
              <IconImage size={28} />
              <p>暂未抓取到该类商品图片</p>
              {canAutoScrollDetails && onAutoScrollDetails && (
                <button type="button" className="cxm-primary-btn" onClick={onAutoScrollDetails}>
                  自动滚屏采集完整详情图
                </button>
              )}
            </div>
          ) : (
            <div className="cxm-gallery-grid">
              {entries.map((item, idx) => {
                const checked = selectedIdSet.has(item.id)
                return (
                  <article key={item.id} className={`cxm-gallery-tile ${checked ? 'is-checked' : ''}`}>
                    <button
                      type="button"
                      className="cxm-gallery-thumb"
                      title="点击放大查看大图"
                      onClick={() => setZoomIndex(idx)}
                    >
                      <img src={item.src} alt={item.label} loading="lazy" />
                      <span className="cxm-gallery-index">{String(idx + 1).padStart(2, '0')}</span>
                    </button>
                    <div className="cxm-gallery-foot">
                      <label className="cxm-check-label is-compact">
                        <input
                          type="checkbox"
                          className="cxm-checkbox"
                          checked={checked}
                          onChange={() => toggleOne(item.id)}
                        />
                        <span title={item.label}>{item.label}</span>
                      </label>
                      {item.remoteUrl && (
                        <button
                          type="button"
                          className="cxm-asset-op-btn"
                          title="在新标签页打开原图"
                          aria-label={`打开${item.label}原图`}
                          onClick={() => onOpenExternal(item.remoteUrl!)}
                        >
                          <IconExternal size={12} />
                        </button>
                      )}
                    </div>
                  </article>
                )
              })}
            </div>
          )}

          {/* 弹窗内大图放大预览层 */}
          {activeZoom && (
            <div className="cxm-lightbox" role="region" aria-label="大图预览">
              <div className="cxm-lightbox-bar">
                <strong>
                  {activeZoom.label}（{(zoomIndex ?? 0) + 1} / {entries.length}）
                </strong>
                <div className="cxm-lightbox-ops">
                  {activeZoom.remoteUrl && (
                    <button
                      type="button"
                      className="cxm-mini-btn"
                      onClick={() => onOpenExternal(activeZoom.remoteUrl!)}
                    >
                      <IconExternal size={12} />
                      <span>原图标签</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="cxm-mini-btn is-accent"
                    disabled={sendingToCanvas}
                    onClick={() => onSendToCanvas([activeZoom], false)}
                  >
                    <IconLayers size={12} />
                    <span>单张送画布</span>
                  </button>
                  <button
                    type="button"
                    className="cxm-modal-close"
                    aria-label="退出大图预览"
                    onClick={() => setZoomIndex(null)}
                  >
                    <IconX size={15} />
                  </button>
                </div>
              </div>
              <div className="cxm-lightbox-stage">
                {entries.length > 1 && (
                  <button
                    type="button"
                    className="cxm-lightbox-nav is-prev"
                    aria-label="上一张"
                    onClick={() =>
                      setZoomIndex((idx) => (idx === null ? null : (idx - 1 + entries.length) % entries.length))
                    }
                  >
                    <IconChevronLeft size={18} />
                  </button>
                )}
                <img src={activeZoom.src} alt={activeZoom.label} />
                {entries.length > 1 && (
                  <button
                    type="button"
                    className="cxm-lightbox-nav is-next"
                    aria-label="下一张"
                    onClick={() =>
                      setZoomIndex((idx) => (idx === null ? null : (idx + 1) % entries.length))
                    }
                  >
                    <IconChevronRight size={18} />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* 底部操作栏：选画布 + 发送画布 + 下载已选 + 引用 */}
        <footer className="cxm-modal-foot">
          <div className="cxm-modal-canvas-target">
            <label className="cxm-canvas-select-wrap">
              <span>目标画布</span>
              <select
                aria-label="选择目标画布"
                className="cxm-canvas-select"
                value={selectedCanvasId}
                disabled={canvases.length === 0 || sendingToCanvas}
                onChange={(event) => onSelectCanvasId(event.target.value)}
              >
                {canvases.length === 0 ? (
                  <option value="">自动新建商品画布</option>
                ) : (
                  canvases.map((c) => (
                    <option key={c.id} value={c.id}>{c.title}</option>
                  ))
                )}
              </select>
            </label>
            {selectedEntries.length > 1 && (
              <label className="cxm-check-label is-compact">
                <input
                  type="checkbox"
                  className="cxm-checkbox"
                  checked={groupAsGallery}
                  onChange={(event) => setGroupAsGallery(event.target.checked)}
                />
                <span>合并为多图合集</span>
              </label>
            )}
          </div>
          <div className="cxm-modal-foot-actions">
            {refTagLabel && onInsertRef && (
              <button type="button" className="cxm-mini-btn" onClick={onInsertRef}>
                引用 {refTagLabel}
              </button>
            )}
            <button
              type="button"
              className="cxm-mini-btn"
              disabled={selectedEntries.length === 0 || downloading}
              onClick={() => onDownloadSelected(selectedEntries)}
            >
              <IconDownload size={12} />
              <span>{downloading ? '下载中…' : `下载已选 (${selectedEntries.length})`}</span>
            </button>
            <button
              type="button"
              className="cxm-primary-btn"
              disabled={selectedEntries.length === 0 || sendingToCanvas}
              onClick={() => onSendToCanvas(selectedEntries, groupAsGallery)}
            >
              <IconLayers size={13} />
              <span>{sendingToCanvas ? '正在发送到画布…' : `发送到画布 (${selectedEntries.length})`}</span>
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  )
}
