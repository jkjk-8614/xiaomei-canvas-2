import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type {
  CommerceDetailLongPreview,
  CommerceQaItem,
  CommerceReviewItem,
} from '../api'
import type { CanvasProject } from '../types'
import {
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconDownload,
  IconExternal,
  IconImage,
  IconImageTool,
  IconLayers,
  IconRefresh,
  IconSearch,
  IconSparkle,
  IconX,
} from '../components/NavIcons'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import {
  filterQaItems,
  filterReviewItems,
  type QaFilterMode,
  type ReviewFilterMode,
} from './commerceFeedbackUtils'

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

/* =========================================================================
 * 2. 高清详情长图预览与发送弹窗
 * ========================================================================= */
export function CommerceDetailLongModal({
  open,
  productTitle,
  previewSrc,
  meta,
  loading,
  detailCount,
  canvases,
  selectedCanvasId,
  onSelectCanvasId,
  sendingToCanvas,
  downloading,
  onClose,
  onAutoScrollDetails,
  onSendToCanvas,
  onDownloadLong,
  onInsertRef,
  onOpenGallery,
}: {
  open: boolean
  productTitle: string
  previewSrc: string | null
  meta: CommerceDetailLongPreview | null
  loading: boolean
  detailCount: number
  canvases: CanvasProject[]
  selectedCanvasId: string
  onSelectCanvasId: (id: string) => void
  sendingToCanvas: boolean
  downloading: boolean
  onClose: () => void
  onAutoScrollDetails: () => void
  onSendToCanvas: () => void
  onDownloadLong: () => void
  onInsertRef: () => void
  onOpenGallery: () => void
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const [zoomMode, setZoomMode] = useState<'fit' | 'actual'>('fit')
  const [zoomScale, setZoomScale] = useState(100)

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  const dimensionLabel = meta
    ? `由 ${meta.imageCount} 张详情图高清拼接 · ${meta.width} × ${meta.height} px${meta.scaled ? '（已完整等比适配，无截断）' : ''}`
    : `共 ${detailCount} 张详情图`

  return (
    <dialog
      ref={dialogRef}
      className="cxm-modal-dialog is-long"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onClose={onClose}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="cxm-modal-shell">
        <header className="cxm-modal-head">
          <div className="cxm-modal-head-copy">
            <h2 id={titleId}>详情长图预览</h2>
            <small title={productTitle}>{productTitle.slice(0, 32)} · {dimensionLabel}</small>
          </div>
          <div className="cxm-modal-head-ops">
            <button
              type="button"
              className="cxm-mini-btn is-accent"
              disabled={loading}
              onClick={onAutoScrollDetails}
            >
              <IconRefresh size={12} />
              <span>自动滚屏补全</span>
            </button>
            <button type="button" className="cxm-mini-btn" onClick={onOpenGallery}>
              逐张挑选 ({detailCount})
            </button>
            <button
              type="button"
              className="cxm-modal-close"
              aria-label="关闭详情长图预览"
              onClick={onClose}
            >
              <IconX size={16} />
            </button>
          </div>
        </header>

        <div className="cxm-modal-toolbar">
          <div className="cxm-modal-toolbar-left">
            <button
              type="button"
              className={`cxm-chip-btn ${zoomMode === 'fit' ? 'is-active' : ''}`}
              onClick={() => {
                setZoomMode('fit')
                setZoomScale(100)
              }}
            >
              适应窗口宽度
            </button>
            <button
              type="button"
              className={`cxm-chip-btn ${zoomMode === 'actual' ? 'is-active' : ''}`}
              onClick={() => {
                setZoomMode('actual')
                setZoomScale(100)
              }}
            >
              100% 原始清晰度
            </button>
            <div className="cxm-zoom-stepper">
              <button
                type="button"
                className="cxm-mini-btn"
                aria-label="缩小"
                onClick={() => {
                  setZoomMode('fit')
                  setZoomScale((v) => Math.max(50, v - 20))
                }}
              >
                −
              </button>
              <span>{zoomScale}%</span>
              <button
                type="button"
                className="cxm-mini-btn"
                aria-label="放大"
                onClick={() => {
                  setZoomMode('fit')
                  setZoomScale((v) => Math.min(200, v + 20))
                }}
              >
                +
              </button>
            </div>
          </div>
          <span className="cxm-modal-tip">高清无截断拼接，可直接下载或一键发送到画布</span>
        </div>

        <div className="cxm-modal-body is-long-scroll">
          {loading ? (
            <div className="cxm-modal-empty">
              <span className="cxm-pulse-dot" aria-hidden="true" />
              <p>正在高清拼接完整详情长图（最多 48 屏无截断）…</p>
            </div>
          ) : previewSrc ? (
            <div className={`cxm-long-stage ${zoomMode === 'actual' ? 'is-actual' : ''}`}>
              <img
                src={previewSrc}
                alt="商品高清详情长图"
                style={zoomMode === 'fit' ? { width: `${zoomScale}%` } : undefined}
              />
            </div>
          ) : (
            <div className="cxm-modal-empty">
              <IconLayers size={28} />
              <p>暂未生成详情长图，可先点击「自动滚屏补全」抓取完整详情图片。</p>
              <button type="button" className="cxm-primary-btn" onClick={onAutoScrollDetails}>
                自动滚屏采集详情图
              </button>
            </div>
          )}
        </div>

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
          </div>
          <div className="cxm-modal-foot-actions">
            <button type="button" className="cxm-mini-btn" onClick={onInsertRef}>
              引用 @详情页长图
            </button>
            <button
              type="button"
              className="cxm-mini-btn"
              disabled={detailCount === 0 || downloading}
              onClick={onDownloadLong}
            >
              <IconDownload size={12} />
              <span>{downloading ? '保存中…' : '下载高清长图 PNG'}</span>
            </button>
            <button
              type="button"
              className="cxm-primary-btn"
              disabled={detailCount === 0 || sendingToCanvas}
              onClick={onSendToCanvas}
            >
              <IconLayers size={13} />
              <span>{sendingToCanvas ? '正在发送到画布…' : '一键发送到画布'}</span>
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  )
}

/* =========================================================================
 * 3. 结构化「用户评价 / 问大家」浏览、筛选、导出与诊断弹窗
 * ========================================================================= */
export function CommerceFeedbackModal({
  open,
  kind,
  productTitle,
  reviews,
  qa,
  totalHint,
  totalLabel,
  canvases,
  selectedCanvasId,
  onSelectCanvasId,
  sendingToCanvas,
  exporting,
  onClose,
  onCollectMore,
  onExportCsv,
  onExportTxt,
  onCopyAll,
  onSendTextToCanvas,
  onAnalyzeWithXiaomei,
  onSendReviewImagesToCanvas,
  onOpenExternalImage,
}: {
  open: boolean
  kind: 'reviews' | 'qa'
  productTitle: string
  reviews: CommerceReviewItem[]
  qa: CommerceQaItem[]
  totalHint?: number | null
  totalLabel?: string
  canvases: CanvasProject[]
  selectedCanvasId: string
  onSelectCanvasId: (id: string) => void
  sendingToCanvas: boolean
  exporting: boolean
  onClose: () => void
  onCollectMore: () => void
  onExportCsv: (filteredReviews: CommerceReviewItem[], filteredQa: CommerceQaItem[]) => void
  onExportTxt: (filteredReviews: CommerceReviewItem[], filteredQa: CommerceQaItem[]) => void
  onCopyAll: (filteredReviews: CommerceReviewItem[], filteredQa: CommerceQaItem[]) => void
  onSendTextToCanvas: (filteredReviews: CommerceReviewItem[], filteredQa: CommerceQaItem[]) => void
  onAnalyzeWithXiaomei: () => void
  onSendReviewImagesToCanvas: (urls: string[], label: string) => void
  onOpenExternalImage: (url: string) => void
}) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  const [keyword, setKeyword] = useState('')
  const [reviewFilter, setReviewFilter] = useState<ReviewFilterMode>('all')
  const [qaFilter, setQaFilter] = useState<QaFilterMode>('all')
  const [previewImg, setPreviewImg] = useState<string | null>(null)

  useEffect(() => {
    const el = dialogRef.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  const reviewStats = useMemo(() => ({
    total: reviews.length,
    withImages: reviews.filter((r) => r.images.length > 0).length,
    withAppend: reviews.filter((r) => Boolean(r.appendContent.trim())).length,
    withReply: reviews.filter((r) => Boolean(r.merchantReply.trim())).length,
  }), [reviews])

  const qaStats = useMemo(() => ({
    total: qa.length,
    answered: qa.filter((q) => q.answers.length > 0 || q.answerCount > 0).length,
    multiAnswer: qa.filter((q) => Math.max(q.answerCount, q.answers.length) >= 2).length,
  }), [qa])

  const visibleReviews = useMemo(
    () => (kind === 'reviews' ? filterReviewItems(reviews, keyword, reviewFilter) : []),
    [kind, reviews, keyword, reviewFilter],
  )
  const visibleQa = useMemo(
    () => (kind === 'qa' ? filterQaItems(qa, keyword, qaFilter) : []),
    [kind, qa, keyword, qaFilter],
  )

  const isReviews = kind === 'reviews'
  const visibleCount = isReviews ? visibleReviews.length : visibleQa.length
  const totalCount = isReviews ? reviews.length : qa.length
  const headingText = isReviews ? '用户评价档案' : '问大家档案'
  const pageTotal = totalLabel ? `（页面显示 ${totalLabel} 条）` : totalHint ? `（页面显示约 ${totalHint} 条）` : ''
  const subtitleText = isReviews
    ? `已采集 ${reviews.length} 条${pageTotal} · 含图 ${reviewStats.withImages} · 追评 ${reviewStats.withAppend}`
    : `已采集 ${qa.length} 个问题${pageTotal} · 已回复 ${qaStats.answered}`

  return (
    <dialog
      ref={dialogRef}
      className="cxm-modal-dialog is-feedback"
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(event) => {
        event.preventDefault()
        if (previewImg) {
          setPreviewImg(null)
          return
        }
        onClose()
      }}
      onClose={() => {
        setPreviewImg(null)
        onClose()
      }}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape' && previewImg) {
          event.preventDefault()
          setPreviewImg(null)
        }
      }}
    >
      <div className="cxm-modal-shell">
        <header className="cxm-modal-head">
          <div className="cxm-modal-head-copy">
            <h2 id={titleId}>{headingText}</h2>
            <small title={productTitle}>{productTitle.slice(0, 28)} · {subtitleText}</small>
          </div>
          <div className="cxm-modal-head-ops">
            <button type="button" className="cxm-mini-btn is-accent" onClick={onCollectMore}>
              <IconRefresh size={12} />
              <span>深度采集更多</span>
            </button>
            <button
              type="button"
              className="cxm-modal-close"
              aria-label={`关闭${headingText}`}
              onClick={onClose}
            >
              <IconX size={16} />
            </button>
          </div>
        </header>

        {/* 搜索 + 快捷筛选栏 */}
        <div className="cxm-modal-toolbar is-wrap">
          <label className="cxm-modal-search">
            <IconSearch size={13} />
            <input
              type="search"
              aria-label={isReviews ? '搜索评价关键词、规格或买家' : '搜索提问或回答关键词'}
              placeholder={isReviews ? '搜索评价正文、已购规格、买家…' : '搜索提问或买家回答…'}
              value={keyword}
              onChange={(event) => setKeyword(event.target.value)}
            />
          </label>
          <div className="cxm-filter-chips" role="group" aria-label="快捷筛选">
            {isReviews ? (
              <>
                <button
                  type="button"
                  className={`cxm-chip-btn ${reviewFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => setReviewFilter('all')}
                >
                  全部 ({reviewStats.total})
                </button>
                <button
                  type="button"
                  className={`cxm-chip-btn ${reviewFilter === 'with_images' ? 'is-active' : ''}`}
                  onClick={() => setReviewFilter('with_images')}
                >
                  仅看有图 ({reviewStats.withImages})
                </button>
                <button
                  type="button"
                  className={`cxm-chip-btn ${reviewFilter === 'with_append' ? 'is-active' : ''}`}
                  onClick={() => setReviewFilter('with_append')}
                >
                  含追评 ({reviewStats.withAppend})
                </button>
                <button
                  type="button"
                  className={`cxm-chip-btn ${reviewFilter === 'with_reply' ? 'is-active' : ''}`}
                  onClick={() => setReviewFilter('with_reply')}
                >
                  含商家回复 ({reviewStats.withReply})
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={`cxm-chip-btn ${qaFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => setQaFilter('all')}
                >
                  全部 ({qaStats.total})
                </button>
                <button
                  type="button"
                  className={`cxm-chip-btn ${qaFilter === 'answered' ? 'is-active' : ''}`}
                  onClick={() => setQaFilter('answered')}
                >
                  已有回答 ({qaStats.answered})
                </button>
                <button
                  type="button"
                  className={`cxm-chip-btn ${qaFilter === 'multi_answer' ? 'is-active' : ''}`}
                  onClick={() => setQaFilter('multi_answer')}
                >
                  热门多答 ({qaStats.multiAnswer})
                </button>
              </>
            )}
          </div>
        </div>

        {/* 结构化列表主体 */}
        <div className="cxm-modal-body">
          {visibleCount === 0 ? (
            <div className="cxm-modal-empty">
              <p>
                {totalCount === 0
                  ? `暂未采集到${isReviews ? '用户评价' : '问大家'}正文`
                  : '没有符合当前筛选条件的记录'}
              </p>
              {totalCount === 0 ? (
                <button type="button" className="cxm-primary-btn" onClick={onCollectMore}>
                  立即自动展开并深度采集
                </button>
              ) : (
                <button
                  type="button"
                  className="cxm-mini-btn"
                  onClick={() => {
                    setKeyword('')
                    setReviewFilter('all')
                    setQaFilter('all')
                  }}
                >
                  清除筛选条件
                </button>
              )}
            </div>
          ) : isReviews ? (
            <div className="cxm-review-list">
              {visibleReviews.map((item, idx) => (
                <article key={item.id || idx} className="cxm-review-card">
                  <header className="cxm-review-head">
                    <div className="cxm-review-user">
                      <span className="cxm-review-avatar" aria-hidden="true">
                        {(item.author || '买').slice(0, 1)}
                      </span>
                      <strong>{item.author || '匿名买家'}</strong>
                      {item.vipTag && <span className="cxm-review-vip">{item.vipTag}</span>}
                    </div>
                    <div className="cxm-review-meta">
                      {item.date && <time>{item.date}</time>}
                      <span>#{idx + 1}</span>
                    </div>
                  </header>

                  {item.sku && <div className="cxm-review-sku">{item.sku}</div>}

                  <p className="cxm-review-body">{item.content}</p>

                  {item.images.length > 0 && (
                    <div className="cxm-review-photos">
                      {item.images.map((imgUrl, pIdx) => (
                        <button
                          key={imgUrl}
                          type="button"
                          className="cxm-review-photo"
                          title="点击放大查看买家秀"
                          onClick={() => setPreviewImg(imgUrl)}
                        >
                          <img src={imgUrl} alt={`评价附图 ${pIdx + 1}`} loading="lazy" />
                        </button>
                      ))}
                      <button
                        type="button"
                        className="cxm-mini-btn cxm-review-photo-send"
                        disabled={sendingToCanvas}
                        onClick={() =>
                          onSendReviewImagesToCanvas(item.images, `${item.author || '买家'}晒单图`)
                        }
                      >
                        <IconLayers size={11} />
                        <span>附图送画布</span>
                      </button>
                    </div>
                  )}

                  {item.appendContent && (
                    <div className="cxm-review-callout is-append">
                      <strong>买家追评</strong>
                      <p>{item.appendContent}</p>
                    </div>
                  )}

                  {item.merchantReply && (
                    <div className="cxm-review-callout is-reply">
                      <strong>商家回复</strong>
                      <p>{item.merchantReply}</p>
                    </div>
                  )}
                </article>
              ))}
            </div>
          ) : (
            <div className="cxm-qa-list">
              {visibleQa.map((item, idx) => {
                const count = Math.max(item.answerCount, item.answers.length)
                return (
                  <article key={item.id || idx} className="cxm-qa-card">
                    <header className="cxm-qa-head">
                      <span className="cxm-qa-badge is-q" aria-hidden="true">问</span>
                      <strong className="cxm-qa-question">{item.question}</strong>
                      <span className="cxm-qa-count">{count > 0 ? `${count} 个回答` : '待回答'}</span>
                    </header>
                    {item.answers.length > 0 ? (
                      <ul className="cxm-qa-answers">
                        {item.answers.map((ans, aIdx) => (
                          <li key={aIdx}>
                            <span className="cxm-qa-badge is-a" aria-hidden="true">答</span>
                            <span>{ans}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="cxm-qa-empty-ans">暂未抓取到该问题的展开回答，可点右上角「深度采集更多」。</p>
                    )}
                  </article>
                )
              })}
            </div>
          )}

          {/* 评价晒单图放大层 */}
          {previewImg && (
            <div className="cxm-lightbox" role="region" aria-label="买家秀大图">
              <div className="cxm-lightbox-bar">
                <strong>评价晒单大图</strong>
                <div className="cxm-lightbox-ops">
                  <button
                    type="button"
                    className="cxm-mini-btn"
                    onClick={() => onOpenExternalImage(previewImg)}
                  >
                    <IconExternal size={12} />
                    <span>原图标签</span>
                  </button>
                  <button
                    type="button"
                    className="cxm-mini-btn is-accent"
                    disabled={sendingToCanvas}
                    onClick={() => onSendReviewImagesToCanvas([previewImg], '评价买家秀')}
                  >
                    <IconLayers size={12} />
                    <span>发送到画布</span>
                  </button>
                  <button
                    type="button"
                    className="cxm-modal-close"
                    aria-label="关闭大图"
                    onClick={() => setPreviewImg(null)}
                  >
                    <IconX size={15} />
                  </button>
                </div>
              </div>
              <div className="cxm-lightbox-stage">
                <img src={previewImg} alt="评价买家秀大图" />
              </div>
            </div>
          )}
        </div>

        {/* 底部操作栏：导出 CSV / TXT / 复制 / 送画布 / 交给小美深度诊断 */}
        <footer className="cxm-modal-foot">
          <div className="cxm-modal-canvas-target">
            <label className="cxm-canvas-select-wrap">
              <span>画布</span>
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
          </div>
          <div className="cxm-modal-foot-actions">
            <button
              type="button"
              className="cxm-mini-btn"
              disabled={visibleCount === 0 || exporting}
              onClick={() => onExportCsv(visibleReviews, visibleQa)}
            >
              <IconDownload size={12} />
              <span>导出 CSV (Excel)</span>
            </button>
            <button
              type="button"
              className="cxm-mini-btn"
              disabled={visibleCount === 0 || exporting}
              onClick={() => onExportTxt(visibleReviews, visibleQa)}
            >
              <span>导出 TXT</span>
            </button>
            <button
              type="button"
              className="cxm-mini-btn"
              disabled={visibleCount === 0}
              onClick={() => onCopyAll(visibleReviews, visibleQa)}
            >
              <IconImageTool tool="copy" size={12} />
              <span>复制 ({visibleCount})</span>
            </button>
            <button
              type="button"
              className="cxm-mini-btn"
              disabled={visibleCount === 0 || sendingToCanvas}
              onClick={() => onSendTextToCanvas(visibleReviews, visibleQa)}
            >
              <IconLayers size={12} />
              <span>送到画布</span>
            </button>
            <button
              type="button"
              className="cxm-primary-btn"
              disabled={totalCount === 0}
              onClick={onAnalyzeWithXiaomei}
            >
              <IconSparkle size={13} />
              <span>交给小美深度诊断</span>
            </button>
          </div>
        </footer>
      </div>
    </dialog>
  )
}

export function CommerceCheckIcon() {
  return <IconCheck size={12} />
}
