import { useMemo } from 'react'
import type { CommerceProductSnapshot, CommerceQaItem, CommerceReviewItem } from '../../api'
import {
  IconChat, IconChevronDown, IconChevronRight, IconDoc, IconDownload, IconHelpCircle, IconImage,
  IconImagesStack, IconImageTool, IconLayers, IconListBullets, IconRefresh, IconVideoCam, IconX,
} from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import { buildQaCsv, buildQaPlainText, buildReviewsCsv, buildReviewsPlainText } from './commerceFeedbackUtils'
import { CommerceDetailLongModal, CommerceFeedbackModal, CommerceGalleryModal, type GalleryImageEntry } from './CommerceModals'
import type { CommerceProductTab, ResourceRefKey } from './commerceXiaomeiUtils'
import { useCommerceArchiveSectionState } from './useCommerceArchiveSectionState'
import { useArchiveTransfer } from './useArchiveTransfer'
import { useArchiveCollection } from './useArchiveCollection'

export function CommerceArchiveSection({
  tab,
  extracting,
  onRefreshSnapshot,
  onUpdateTab,
  onPickLocalImages,
  onOpenImageTab,
  onInsertRef,
  onQuickAnalyze,
}: {
  tab: CommerceProductTab
  extracting: boolean
  onRefreshSnapshot: (loadJdDetails?: boolean) => Promise<CommerceProductSnapshot | undefined>
  onUpdateTab: (updater: (curr: CommerceProductTab) => CommerceProductTab) => void
  onPickLocalImages: () => void
  onOpenImageTab: (url: string) => void
  onInsertRef: (key: ResourceRefKey) => void
  onQuickAnalyze: (prompt: string, refs: ResourceRefKey[]) => void
}) {
  const commerceArchiveSectionState = useCommerceArchiveSectionState({ tab })
  const archiveTransfer = useArchiveTransfer({ commerceArchiveSectionState, tab })
  const archiveCollection = useArchiveCollection({ commerceArchiveSectionState, archiveTransfer, tab, onRefreshSnapshot, onUpdateTab })

  const {
    galleryKind, imageCache, snap, productTitle, reviewImageUrls, collectingKind, reviewTotalLabel,
    reviewCount, reviewTotalHint, qaCount, qaTotalHint, collectProgress, open, setOpen, mainCount,
    skuCount, detailCount, coverUrl, itemId, category, lastSentCanvas, setLastSentCanvas, inlinePreview,
    infoReady, downloadingKey, folderLabel, sendingToCanvas, skuImageCount, longPreviewLoading,
    videoCount, setInlinePreview, canvases, selectedCanvasId, setGalleryKind, pushToast, longModalOpen,
    longPreviewSrc, longPreviewMeta, setLongModalOpen, feedbackModalKind, structuredReviews,
    structuredQa, setFeedbackModalKind,
  } = commerceArchiveSectionState
  const { copyValue, handleDownload, buildInfoMarkdown, sendPayloadToCanvas, handleSelectCanvasId } = archiveTransfer
  const {
    handleStopCollect, toggleInlinePreview, openGallery, buildAndOpenDetailLong,
    handleCollectDetailImages, openFeedbackModal, handleCollectFeedback,
  } = archiveCollection

  // 构建当前多选画廊弹窗的数据源
  const galleryConfig = useMemo((): {
    title: string
    subtitle: string
    prefix: string
    refKey?: ResourceRefKey
    refTag?: string
    entries: GalleryImageEntry[]
    canAutoScrollDetails?: boolean
    allowLocalPick?: boolean
  } => {
    if (galleryKind === 'mainImages') {
      const localEntries: GalleryImageEntry[] = tab.localImages.map((path, idx) => ({
        id: `local:${path}`,
        src: imageCache[path] || '',
        localPath: path,
        label: `本地主图_${String(idx + 1).padStart(2, '0')}`,
      }))
      const remoteEntries: GalleryImageEntry[] = (snap?.mainImages ?? []).map((url, idx) => ({
        id: `remote:${url}`,
        src: url,
        remoteUrl: url,
        label: `主图_${String(idx + 1).padStart(2, '0')}`,
      }))
      return {
        title: '商品主图画廊',
        subtitle: `${productTitle.slice(0, 28)} · 共 ${localEntries.length + remoteEntries.length} 张`,
        prefix: '主图',
        refKey: 'mainImages',
        refTag: '@主图',
        entries: [...remoteEntries, ...localEntries].filter((e) => Boolean(e.src)),
        allowLocalPick: true,
      }
    }
    if (galleryKind === 'skuImages') {
      const entries: GalleryImageEntry[] = (snap?.skuImages ?? []).map((url, idx) => ({
        id: `sku:${url}`,
        src: url,
        remoteUrl: url,
        label: snap?.skus?.[idx] ? `SKU · ${snap.skus[idx].slice(0, 14)}` : `SKU图_${String(idx + 1).padStart(2, '0')}`,
      }))
      return {
        title: 'SKU 图片画廊',
        subtitle: `${productTitle.slice(0, 28)} · 共 ${entries.length} 张`,
        prefix: 'SKU',
        refKey: 'skus',
        refTag: '@SKU规格',
        entries,
      }
    }
    if (galleryKind === 'detailImages') {
      const entries: GalleryImageEntry[] = (snap?.detailImages ?? []).map((url, idx) => ({
        id: `detail:${url}`,
        src: url,
        remoteUrl: url,
        label: `详情_${String(idx + 1).padStart(2, '0')}`,
      }))
      return {
        title: '商品详情图片画廊',
        subtitle: `${productTitle.slice(0, 28)} · 共 ${entries.length} 张`,
        prefix: '详情',
        refKey: 'detailLong',
        refTag: '@详情页长图',
        entries,
        canAutoScrollDetails: true,
        allowLocalPick: true,
      }
    }
    if (galleryKind === 'reviewImages') {
      const entries: GalleryImageEntry[] = reviewImageUrls.map((url, idx) => ({
        id: `review:${url}`,
        src: url,
        remoteUrl: url,
        label: `买家秀_${String(idx + 1).padStart(2, '0')}`,
      }))
      return {
        title: '评价买家秀图集',
        subtitle: `${productTitle.slice(0, 28)} · 来自已采集评价 · 共 ${entries.length} 张`,
        prefix: '评价买家秀',
        refKey: 'reviews',
        refTag: '@评价',
        entries,
      }
    }
    return { title: '', subtitle: '', prefix: '商品图', entries: [] }
  }, [galleryKind, imageCache, productTitle, reviewImageUrls, snap, tab.localImages])

  const reviewSubLabel = collectingKind === 'reviews'
    ? '深度采集中…'
    : reviewTotalLabel
      ? reviewCount > 0
        ? `已采集 ${reviewCount} 条 · 页面 ${reviewTotalLabel}`
        : `页面 ${reviewTotalLabel} 条 · 点击采集`
      : reviewCount > 0
        ? reviewTotalHint && reviewTotalHint > reviewCount
          ? `已采集 ${reviewCount} / ${reviewTotalHint} 条`
          : `已采集 ${reviewCount} 条`
        : reviewTotalHint
          ? `约 ${reviewTotalHint} 条 · 点采集`
          : '点击采集正文'

  const qaSubLabel = collectingKind === 'qa'
    ? '深度采集中…'
    : qaCount > 0
      ? qaTotalHint && qaTotalHint > qaCount
        ? `已采集 ${qaCount} / ${qaTotalHint} 条`
        : `已采集 ${qaCount} 条`
      : qaTotalHint
        ? `约 ${qaTotalHint} 条 · 点采集`
        : '点击采集正文'

  const collectPercent = collectProgress && collectProgress.maxRounds > 0
    ? Math.min(96, Math.max(8, Math.round((collectProgress.round / collectProgress.maxRounds) * 100)))
    : 12

  return (
    <section className="cxm-archive-bar">
      <button
        type="button"
        className="cxm-archive-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="cxm-archive-title">商品档案与资料</span>
        <span className="cxm-archive-meta">
          {!open && snap && (mainCount > 0 || skuCount > 0)
            ? `主图 ${mainCount} · 详情 ${detailCount}${skuCount ? ` · SKU ${skuCount}` : ''}`
            : null}
          {open ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
        </span>
      </button>

      {/* 单一清晰实时采集进度条（即使折叠档案区时依然可见并可随时停止） */}
      {collectingKind && collectProgress && (
        <div className="cxm-collect-banner" role="status" aria-live="polite">
          <div className="cxm-collect-banner-top">
            <span className="cxm-pulse-dot" aria-hidden="true" />
            <span className="cxm-collect-banner-text">{collectProgress.message}</span>
            <button
              type="button"
              className="cxm-stop-btn"
              onClick={() => void handleStopCollect()}
            >
              停止采集
            </button>
          </div>
          <div className="cxm-collect-track" aria-hidden="true">
            <span className="cxm-collect-fill" style={{ width: `${collectPercent}%` }} />
          </div>
        </div>
      )}

      {open && (
        <div className="cxm-archive-body">
          {/* 1. 顶部商品摘要卡 */}
          <div className="cxm-product-card">
            <div className="cxm-product-thumb">
              {coverUrl ? (
                <img src={coverUrl} alt={productTitle} />
              ) : (
                <IconImage size={20} />
              )}
            </div>
            <div className="cxm-product-meta">
              <strong className="cxm-product-name" title={productTitle}>{productTitle}</strong>
              <div className="cxm-product-subline">
                <span className="cxm-meta-pair">
                  <span>商品ID {itemId}</span>
                  <button
                    type="button"
                    className="cxm-meta-copy"
                    title="复制商品ID"
                    aria-label="复制商品ID"
                    onClick={() => copyValue('商品ID', itemId)}
                  >
                    <IconImageTool tool="copy" size={12} />
                  </button>
                </span>
                <span className="cxm-meta-dot" aria-hidden="true">·</span>
                <span className="cxm-meta-pair">
                  <span>类目 {category}</span>
                  <button
                    type="button"
                    className="cxm-meta-copy"
                    title="复制类目"
                    aria-label="复制类目"
                    onClick={() => copyValue('类目', category)}
                  >
                    <IconImageTool tool="copy" size={12} />
                  </button>
                </span>
              </div>
            </div>
            <button
              type="button"
              className="cxm-product-refresh"
              title="重新抓取当前商品页资料"
              aria-label="重新抓取页面"
              disabled={extracting}
              onClick={() => void onRefreshSnapshot()}
            >
              <IconRefresh size={13} />
            </button>
          </div>

          {/* 刚发送到画布后的轻快跳转提示条 */}
          {lastSentCanvas && (
            <div className="cxm-sent-bar">
              <span>已发送到画布「{lastSentCanvas.title}」</span>
              <div className="cxm-sent-bar-ops">
                <button
                  type="button"
                  className="cxm-mini-btn is-accent"
                  onClick={() => {
                    useWorkbench.setState({ requestedCanvas: lastSentCanvas, tab: 'canvas' })
                    setLastSentCanvas(null)
                  }}
                >
                  去画布查看 →
                </button>
                <button
                  type="button"
                  className="cxm-pop-close"
                  aria-label="关闭发送提示"
                  onClick={() => setLastSentCanvas(null)}
                >
                  <IconX size={11} />
                </button>
              </div>
            </div>
          )}

          {/* 2. | 商品素材 标准卡片组 */}
          <div className="cxm-archive-group">
            <div className="cxm-section-heading">
              <i className="cxm-section-bar" aria-hidden="true" />
              <strong>商品素材</strong>
            </div>

            <div className="cxm-asset-grid">
              {/* 商品信息 */}
              <div className={`cxm-asset-card ${inlinePreview === 'info' ? 'is-selected' : ''}`}>
                <button type="button" className="cxm-asset-main" onClick={() => toggleInlinePreview('info')}>
                  <span className="cxm-asset-badge tone-amber" aria-hidden="true">
                    <IconDoc size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>商品信息</strong>
                    <small>{infoReady ? '已准备' : '待抓取'}</small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="下载商品信息"
                    aria-label="下载商品信息"
                    disabled={downloadingKey !== null}
                    onClick={() =>
                      void handleDownload('info', '商品信息', {
                        folderName: folderLabel,
                        kind: 'info',
                        fileExt: 'md',
                        textContent: buildInfoMarkdown(),
                      })
                    }
                  >
                    <IconDownload size={14} />
                  </button>
                </div>
              </div>

              {/* 主图（点击打开宽大多选画廊；快捷送画布 + 下载） */}
              <div className="cxm-asset-card">
                <button
                  type="button"
                  className="cxm-asset-main"
                  title="点击打开主图大图画廊（支持多选、放大与发送到画布）"
                  onClick={() => openGallery('mainImages')}
                >
                  <span className="cxm-asset-badge tone-blue" aria-hidden="true">
                    <IconImage size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>主图</strong>
                    <small>×{mainCount}</small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="一键将全部主图发送到画布（打包多图合集）"
                    aria-label="发送主图到画布"
                    disabled={sendingToCanvas || mainCount === 0}
                    onClick={() =>
                      void sendPayloadToCanvas({
                        title: `${productTitle.slice(0, 18)} · 主图`,
                        imageUrls: snap?.mainImages ?? [],
                        localImagePaths: tab.localImages,
                        groupAsGallery: true,
                      })
                    }
                  >
                    <IconLayers size={13} />
                  </button>
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="下载全部主图"
                    aria-label="下载主图"
                    disabled={downloadingKey !== null || (snap?.mainImages?.length ?? 0) === 0}
                    onClick={() =>
                      void handleDownload('mainImages', '主图', {
                        folderName: folderLabel,
                        kind: 'images',
                        prefix: '主图',
                        urls: snap?.mainImages ?? [],
                      })
                    }
                  >
                    <IconDownload size={14} />
                  </button>
                </div>
              </div>

              {/* SKU图片 */}
              <div className="cxm-asset-card">
                <button
                  type="button"
                  className="cxm-asset-main"
                  title="点击打开 SKU 图片多选画廊"
                  onClick={() => openGallery('skuImages')}
                >
                  <span className="cxm-asset-badge tone-brown" aria-hidden="true">
                    <IconImage size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>SKU图片</strong>
                    <small>×{skuImageCount}</small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="发送全部 SKU 图到画布"
                    aria-label="发送SKU图片到画布"
                    disabled={sendingToCanvas || skuImageCount === 0}
                    onClick={() =>
                      void sendPayloadToCanvas({
                        title: `${productTitle.slice(0, 18)} · SKU图`,
                        imageUrls: snap?.skuImages ?? [],
                        groupAsGallery: true,
                      })
                    }
                  >
                    <IconLayers size={13} />
                  </button>
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="下载 SKU 图片"
                    aria-label="下载SKU图片"
                    disabled={downloadingKey !== null || skuImageCount === 0}
                    onClick={() =>
                      void handleDownload('skuImages', 'SKU图片', {
                        folderName: folderLabel,
                        kind: 'images',
                        prefix: 'SKU',
                        urls: snap?.skuImages ?? [],
                      })
                    }
                  >
                    <IconDownload size={14} />
                  </button>
                </div>
              </div>

              {/* SKU规格列表 */}
              <div className={`cxm-asset-card ${inlinePreview === 'skus' ? 'is-selected' : ''}`}>
                <button type="button" className="cxm-asset-main" onClick={() => toggleInlinePreview('skus')}>
                  <span className="cxm-asset-badge tone-purple" aria-hidden="true">
                    <IconListBullets size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>SKU规格列表</strong>
                    <small>×{skuCount}</small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="下载 SKU 规格列表"
                    aria-label="下载SKU规格列表"
                    disabled={downloadingKey !== null || skuCount === 0}
                    onClick={() =>
                      void handleDownload('skus', 'SKU规格列表', {
                        folderName: folderLabel,
                        kind: 'sku_list',
                        fileExt: 'txt',
                        textContent: (snap?.skus ?? []).map((s, i) => `${i + 1}. ${s}`).join('\n'),
                      })
                    }
                  >
                    <IconDownload size={14} />
                  </button>
                </div>
              </div>

              {/* 详情长图（点击打开高清长图预览弹窗；支持自动滚屏采全 + 一键送画布） */}
              <div className="cxm-asset-card">
                <button
                  type="button"
                  className="cxm-asset-main"
                  disabled={longPreviewLoading || collectingKind === 'detail_images'}
                  title="点击查看高清无截断详情长图（支持自动滚屏补全与一键发送到画布）"
                  onClick={() => void buildAndOpenDetailLong()}
                >
                  <span className="cxm-asset-badge tone-green" aria-hidden="true">
                    <IconLayers size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>详情长图</strong>
                    <small>
                      {collectingKind === 'detail_images'
                        ? '滚屏采集中…'
                        : longPreviewLoading
                          ? '高清拼接中…'
                          : detailCount > 0
                            ? `×${detailCount}`
                            : '点此采全'}
                    </small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="高清预览详情长图"
                    aria-label="预览详情长图"
                    disabled={longPreviewLoading || collectingKind === 'detail_images'}
                    onClick={() => void buildAndOpenDetailLong()}
                  >
                    <IconImageTool tool="eye" size={14} />
                  </button>
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="下载高清完整详情长图 PNG"
                    aria-label="下载详情长图"
                    disabled={downloadingKey !== null || detailCount === 0}
                    onClick={() =>
                      void handleDownload('detailLong', '高清详情长图', {
                        folderName: folderLabel,
                        kind: 'detail_long',
                        urls: snap?.detailImages ?? [],
                      })
                    }
                  >
                    <IconDownload size={14} />
                  </button>
                </div>
              </div>

              {/* 详情图片（打开多选画廊 + 支持自动滚屏采全） */}
              <div className="cxm-asset-card">
                <button
                  type="button"
                  className="cxm-asset-main"
                  disabled={collectingKind === 'detail_images'}
                  title="点击打开详情单图多选画廊（支持自动滚屏采全、勾选发送画布）"
                  onClick={() => {
                    if (detailCount > 0) openGallery('detailImages')
                    else void handleCollectDetailImages('gallery')
                  }}
                >
                  <span className="cxm-asset-badge tone-rose" aria-hidden="true">
                    <IconImagesStack size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>详情图片</strong>
                    <small>
                      {collectingKind === 'detail_images'
                        ? '滚屏采集中…'
                        : detailCount > 0
                          ? `×${detailCount}`
                          : '点击采全'}
                    </small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="自动滚屏采全完整详情图"
                    aria-label="自动滚屏采集详情图"
                    disabled={collectingKind !== null}
                    onClick={() => void handleCollectDetailImages('gallery')}
                  >
                    <IconRefresh size={13} />
                  </button>
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="批量下载详情图片"
                    aria-label="下载详情图片"
                    disabled={downloadingKey !== null || detailCount === 0}
                    onClick={() =>
                      void handleDownload('detailImages', '详情图片', {
                        folderName: folderLabel,
                        kind: 'images',
                        prefix: '详情',
                        urls: snap?.detailImages ?? [],
                      })
                    }
                  >
                    <IconDownload size={14} />
                  </button>
                </div>
              </div>

              {/* 商品视频 */}
              <div className={`cxm-asset-card ${inlinePreview === 'videos' ? 'is-selected' : ''}`}>
                <button type="button" className="cxm-asset-main" onClick={() => toggleInlinePreview('videos')}>
                  <span className="cxm-asset-badge tone-violet" aria-hidden="true">
                    <IconVideoCam size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>商品视频</strong>
                    <small>×{videoCount}</small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="下载商品视频"
                    aria-label="下载商品视频"
                    disabled={downloadingKey !== null || videoCount === 0}
                    onClick={() =>
                      void handleDownload('videos', '商品视频', {
                        folderName: folderLabel,
                        kind: 'video',
                        urls: snap?.videos ?? [],
                      })
                    }
                  >
                    <IconDownload size={14} />
                  </button>
                </div>
              </div>

              {/* 当已采评价中含有买家秀图片时自动呈现的聚合图集卡 */}
              {reviewImageUrls.length > 0 && (
                <div className="cxm-asset-card">
                  <button
                    type="button"
                    className="cxm-asset-main"
                    title="点击打开评价买家秀图集（支持多选送画布与下载）"
                    onClick={() => openGallery('reviewImages')}
                  >
                    <span className="cxm-asset-badge tone-amber" aria-hidden="true">
                      <IconImagesStack size={16} />
                    </span>
                    <span className="cxm-asset-copy">
                      <strong>评价买家秀</strong>
                      <small>×{reviewImageUrls.length}</small>
                    </span>
                  </button>
                  <div className="cxm-asset-ops">
                    <button
                      type="button"
                      className="cxm-asset-op-btn"
                      title="发送全部评价买家秀到画布"
                      aria-label="发送评价买家秀到画布"
                      disabled={sendingToCanvas}
                      onClick={() =>
                        void sendPayloadToCanvas({
                          title: `${productTitle.slice(0, 16)} · 买家秀`,
                          imageUrls: reviewImageUrls,
                          groupAsGallery: true,
                        })
                      }
                    >
                      <IconLayers size={13} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <hr className="cxm-archive-divider" />

          {/* 3. | 用户反馈 2 张深度采集卡片 */}
          <div className="cxm-archive-group">
            <div className="cxm-section-heading">
              <i className="cxm-section-bar" aria-hidden="true" />
              <strong>用户反馈</strong>
            </div>

            <div className="cxm-feedback-grid">
              <div className={`cxm-asset-card ${collectingKind === 'reviews' ? 'is-selected' : ''}`}>
                <button
                  type="button"
                  className="cxm-asset-main"
                  disabled={collectingKind !== null}
                  title={reviewCount > 0 ? '点击打开结构化用户评价浏览弹窗' : '点击自动展开并深度采集用户评价'}
                  onClick={() => {
                    if (reviewCount > 0) openFeedbackModal('reviews')
                    else void handleCollectFeedback('reviews')
                  }}
                >
                  <span className="cxm-asset-badge tone-amber" aria-hidden="true">
                    <IconChat size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>用户评价</strong>
                    <small>{reviewSubLabel}</small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="深度滚动采集更多用户评价"
                    aria-label="深度采集用户评价"
                    disabled={collectingKind !== null}
                    onClick={() => void handleCollectFeedback('reviews')}
                  >
                    <IconImageTool tool="play" size={13} />
                  </button>
                </div>
              </div>

              <div className={`cxm-asset-card ${collectingKind === 'qa' ? 'is-selected' : ''}`}>
                <button
                  type="button"
                  className="cxm-asset-main"
                  disabled={collectingKind !== null}
                  title={qaCount > 0 ? '点击打开结构化问大家浏览弹窗' : '点击自动展开并深度采集问大家'}
                  onClick={() => {
                    if (qaCount > 0) openFeedbackModal('qa')
                    else void handleCollectFeedback('qa')
                  }}
                >
                  <span className="cxm-asset-badge tone-blue" aria-hidden="true">
                    <IconHelpCircle size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>问大家</strong>
                    <small>{qaSubLabel}</small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="深度滚动采集更多问大家"
                    aria-label="深度采集问大家"
                    disabled={collectingKind !== null}
                    onClick={() => void handleCollectFeedback('qa')}
                  >
                    <IconImageTool tool="play" size={13} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 4. 商品信息 / SKU规格 / 视频 保留轻量内联预览 */}
          {inlinePreview && (
            <div className="cxm-asset-preview">
              <header className="cxm-asset-preview-head">
                <strong>
                  {inlinePreview === 'info' && '商品信息与补充'}
                  {inlinePreview === 'skus' && `SKU 规格列表（${skuCount} 项）`}
                  {inlinePreview === 'videos' && `商品视频（${videoCount} 条）`}
                </strong>
                <div className="cxm-asset-preview-actions">
                  {inlinePreview === 'info' && (
                    <button
                      type="button"
                      className="cxm-mini-btn is-accent"
                      disabled={sendingToCanvas}
                      onClick={() =>
                        void sendPayloadToCanvas({
                          title: `${productTitle.slice(0, 18)} · 商品信息`,
                          promptText: tab.materials['商品信息']?.trim() || buildInfoMarkdown(),
                        })
                      }
                    >
                      送到画布
                    </button>
                  )}
                  <button
                    type="button"
                    className="cxm-pop-close"
                    aria-label="收起详情预览"
                    onClick={() => setInlinePreview(null)}
                  >
                    <IconX size={12} />
                  </button>
                </div>
              </header>

              {inlinePreview === 'info' && (
                <div className="cxm-preview-info">
                  <textarea
                    className="cxm-archive-textarea"
                    rows={4}
                    placeholder="可补充商品卖点、成本价、核心参数等信息，对话分析会自动带入…"
                    value={tab.materials['商品信息'] ?? buildInfoMarkdown()}
                    onChange={(e) => {
                      const val = e.target.value
                      onUpdateTab((curr) => ({
                        ...curr,
                        materials: { ...curr.materials, 商品信息: val },
                      }))
                    }}
                  />
                </div>
              )}

              {inlinePreview === 'skus' && (
                <div className="cxm-sku-chips">
                  {(snap?.skus ?? []).length > 0 ? (
                    snap!.skus.map((sku) => (
                      <span key={sku} className="cxm-sku-tag">{sku}</span>
                    ))
                  ) : (
                    <span className="cxm-preview-empty">暂未识别到 SKU 规格。</span>
                  )}
                </div>
              )}

              {inlinePreview === 'videos' && (
                <div className="cxm-text-list">
                  {(snap?.videos ?? []).length > 0 ? (
                    snap!.videos.map((vUrl, idx) => (
                      <div key={vUrl} className="cxm-text-item">
                        <span className="cxm-text-item-body">视频 {idx + 1}：{vUrl}</span>
                        <button type="button" className="cxm-mini-btn" onClick={() => copyValue('视频链接', vUrl)}>
                          复制
                        </button>
                      </div>
                    ))
                  ) : (
                    <span className="cxm-preview-empty">当前商品页暂未检测到商品视频。</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 弹窗 1：大图画廊多选弹窗（通过 key 切换类目时自动复位选中态） */}
      <CommerceGalleryModal
        key={galleryKind ?? 'closed'}
        open={galleryKind !== null}
        title={galleryConfig.title}
        subtitle={galleryConfig.subtitle}
        entries={galleryConfig.entries}
        canvases={canvases}
        selectedCanvasId={selectedCanvasId}
        onSelectCanvasId={handleSelectCanvasId}
        sendingToCanvas={sendingToCanvas}
        downloading={downloadingKey !== null}
        canAutoScrollDetails={galleryConfig.canAutoScrollDetails}
        refTagLabel={galleryConfig.refTag}
        onClose={() => setGalleryKind(null)}
        onAutoScrollDetails={() => void handleCollectDetailImages('gallery')}
        onPickLocalImages={galleryConfig.allowLocalPick ? onPickLocalImages : undefined}
        onOpenExternal={onOpenImageTab}
        onInsertRef={
          galleryConfig.refKey
            ? () => {
                onInsertRef(galleryConfig.refKey!)
                setGalleryKind(null)
              }
            : undefined
        }
        onDownloadSelected={(selected) => {
          const urls = selected.map((item) => item.remoteUrl).filter((u): u is string => Boolean(u))
          if (!urls.length) {
            pushToast({ title: '已选图片均为本地文件', body: '无需重复下载，可直接发送到画布。', tone: 'error' })
            return
          }
          void handleDownload(`gallery-${galleryKind}`, galleryConfig.prefix, {
            folderName: folderLabel,
            kind: 'images',
            prefix: galleryConfig.prefix,
            urls,
          })
        }}
        onSendToCanvas={(selected, groupAsGallery) => {
          const remoteUrls = selected.map((item) => item.remoteUrl).filter((u): u is string => Boolean(u))
          const localPaths = selected.map((item) => item.localPath).filter((p): p is string => Boolean(p))
          void sendPayloadToCanvas({
            title: `${productTitle.slice(0, 18)} · ${galleryConfig.prefix}`,
            imageUrls: remoteUrls,
            localImagePaths: localPaths,
            groupAsGallery,
          }).then(() => setGalleryKind(null))
        }}
      />

      {/* 弹窗 2：高清无截断详情长图预览与发送弹窗 */}
      <CommerceDetailLongModal
        open={longModalOpen}
        productTitle={productTitle}
        previewSrc={longPreviewSrc}
        meta={longPreviewMeta}
        loading={longPreviewLoading}
        detailCount={detailCount}
        canvases={canvases}
        selectedCanvasId={selectedCanvasId}
        onSelectCanvasId={handleSelectCanvasId}
        sendingToCanvas={sendingToCanvas}
        downloading={downloadingKey !== null}
        onClose={() => setLongModalOpen(false)}
        onAutoScrollDetails={() => void handleCollectDetailImages('long')}
        onOpenGallery={() => {
          setLongModalOpen(false)
          openGallery('detailImages')
        }}
        onInsertRef={() => {
          setLongModalOpen(false)
          onInsertRef('detailLong')
        }}
        onDownloadLong={() =>
          void handleDownload('detailLong', '高清详情长图', {
            folderName: folderLabel,
            kind: 'detail_long',
            urls: snap?.detailImages ?? [],
          })
        }
        onSendToCanvas={() =>
          void sendPayloadToCanvas({
            title: `${productTitle.slice(0, 18)} · 详情长图`,
            imageUrls: snap?.detailImages ?? [],
            stitchLong: true,
            groupAsGallery: false,
          }).then(() => setLongModalOpen(false))
        }
      />

      {/* 弹窗 3：结构化用户评价 / 问大家浏览、筛选、导出与诊断弹窗 */}
      <CommerceFeedbackModal
        key={feedbackModalKind ?? 'closed-feedback'}
        open={feedbackModalKind !== null}
        kind={feedbackModalKind ?? 'reviews'}
        productTitle={productTitle}
        reviews={structuredReviews}
        qa={structuredQa}
        totalHint={feedbackModalKind === 'qa' ? qaTotalHint : reviewTotalHint}
        totalLabel={feedbackModalKind === 'reviews' ? reviewTotalLabel : undefined}
        canvases={canvases}
        selectedCanvasId={selectedCanvasId}
        onSelectCanvasId={handleSelectCanvasId}
        sendingToCanvas={sendingToCanvas}
        exporting={downloadingKey !== null}
        onClose={() => setFeedbackModalKind(null)}
        onCollectMore={() => {
          const targetKind = feedbackModalKind ?? 'reviews'
          void handleCollectFeedback(targetKind)
        }}
        onExportCsv={(filteredReviews: CommerceReviewItem[], filteredQa: CommerceQaItem[]) => {
          const isReviews = feedbackModalKind === 'reviews'
          const csv = isReviews ? buildReviewsCsv(filteredReviews) : buildQaCsv(filteredQa)
          void handleDownload(`csv-${feedbackModalKind}`, isReviews ? '用户评价 CSV' : '问大家 CSV', {
            folderName: folderLabel,
            kind: 'feedback',
            prefix: isReviews ? '用户评价' : '问大家',
            fileExt: 'csv',
            utf8Bom: true,
            textContent: csv,
          })
        }}
        onExportTxt={(filteredReviews: CommerceReviewItem[], filteredQa: CommerceQaItem[]) => {
          const isReviews = feedbackModalKind === 'reviews'
          const text = isReviews
            ? buildReviewsPlainText(productTitle, filteredReviews)
            : buildQaPlainText(productTitle, filteredQa)
          void handleDownload(`txt-${feedbackModalKind}`, isReviews ? '用户评价 TXT' : '问大家 TXT', {
            folderName: folderLabel,
            kind: 'feedback',
            prefix: isReviews ? '用户评价' : '问大家',
            fileExt: 'txt',
            utf8Bom: false,
            textContent: text,
          })
        }}
        onCopyAll={(filteredReviews: CommerceReviewItem[], filteredQa: CommerceQaItem[]) => {
          const isReviews = feedbackModalKind === 'reviews'
          const text = isReviews
            ? buildReviewsPlainText(productTitle, filteredReviews)
            : buildQaPlainText(productTitle, filteredQa)
          copyValue(isReviews ? '用户评价' : '问大家', text)
        }}
        onSendTextToCanvas={(filteredReviews: CommerceReviewItem[], filteredQa: CommerceQaItem[]) => {
          const isReviews = feedbackModalKind === 'reviews'
          const text = isReviews
            ? buildReviewsPlainText(productTitle, filteredReviews)
            : buildQaPlainText(productTitle, filteredQa)
          void sendPayloadToCanvas({
            title: `${productTitle.slice(0, 16)} · ${isReviews ? '用户评价' : '问大家'}`,
            promptText: text,
          }).then(() => setFeedbackModalKind(null))
        }}
        onSendReviewImagesToCanvas={(urls, label) => {
          void sendPayloadToCanvas({
            title: `${productTitle.slice(0, 14)} · ${label}`,
            imageUrls: urls,
            groupAsGallery: urls.length > 1,
          })
        }}
        onOpenExternalImage={onOpenImageTab}
        onAnalyzeWithXiaomei={() => {
          const isReviews = feedbackModalKind === 'reviews'
          setFeedbackModalKind(null)
          onQuickAnalyze(
            isReviews
              ? '请结合当前商品已采集的全部用户评价（含买家规格、追评与高频口碑词），深度拆解核心好评卖点、差评/顾虑痛点，并给出可直接落地的详情页与主图转化优化建议。'
              : '请结合当前商品已采集的问大家高频提问与买家回复，归纳购买前决策卡点，并给出详情页 FAQ 补充与主图文案应答方案。',
            ['basic', isReviews ? 'reviews' : 'qa'],
          )
        }}
      />
    </section>
  )
}
