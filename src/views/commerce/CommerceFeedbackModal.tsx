import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { type CommerceQaItem, type CommerceReviewItem } from '../../api'
import { type CanvasProject } from '../../types'
import { IconDownload, IconExternal, IconImageTool, IconLayers, IconRefresh, IconSearch, IconSparkle, IconX } from '../../components/NavIcons'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import { filterQaItems, filterReviewItems, type QaFilterMode, type ReviewFilterMode } from './commerceFeedbackUtils'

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
