import { useEffect, useId, useRef, useState } from 'react'
import { type CommerceDetailLongPreview } from '../../api'
import { type CanvasProject } from '../../types'
import { IconDownload, IconLayers, IconRefresh, IconX } from '../../components/NavIcons'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'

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
