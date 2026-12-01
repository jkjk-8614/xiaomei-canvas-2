import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import {
  IconChat,
  IconChevronDown,
  IconChevronRight,
  IconDoc,
  IconDownload,
  IconHelpCircle,
  IconImage,
  IconImagesStack,
  IconImageTool,
  IconLayers,
  IconListBullets,
  IconRefresh,
  IconVideoCam,
  IconX,
} from '../components/NavIcons'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import { useWorkbench } from '../store'
import { commerceHost } from './commerceSources'
import {
  extractItemIdFromUrl,
  type CommerceProductTab,
  type ResourceRefKey,
} from './commerceXiaomeiUtils'

type ArchivePreviewKey =
  | null
  | 'info'
  | 'mainImages'
  | 'skuImages'
  | 'skus'
  | 'detailImages'
  | 'videos'
  | 'reviews'
  | 'qa'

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
  onRefreshSnapshot: () => void
  onUpdateTab: (updater: (curr: CommerceProductTab) => CommerceProductTab) => void
  onPickLocalImages: () => void
  onOpenImageTab: (url: string) => void
  onInsertRef: (key: ResourceRefKey) => void
  onQuickAnalyze: (prompt: string, refs: ResourceRefKey[]) => void
}) {
  const imageCache = useWorkbench((s) => s.imageCache)
  const pushToast = useWorkbench((s) => s.pushToast)

  const [open, setOpen] = useState(false)
  const [previewKey, setPreviewKey] = useState<ArchivePreviewKey>(null)
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null)
  const [collectingKind, setCollectingKind] = useState<'reviews' | 'qa' | null>(null)
  const [longPreviewSrc, setLongPreviewSrc] = useState<string | null>(null)
  const [longPreviewLoading, setLongPreviewLoading] = useState(false)

  const longDialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  useEffect(() => {
    const el = longDialogRef.current
    if (!el) return
    if (longPreviewSrc && !el.open) el.showModal()
    if (!longPreviewSrc && el.open) el.close()
  }, [longPreviewSrc])

  const snap = tab.snapshot
  const productTitle = snap?.title || tab.title || commerceHost(tab.url)
  const itemId = snap?.itemId?.trim() || extractItemIdFromUrl(tab.url) || '未识别'
  const category = snap?.category?.trim() || '未返回'
  const coverUrl = snap?.mainImages?.[0] || (tab.localImages[0] ? imageCache[tab.localImages[0]] : '')

  const mainCount = (snap?.mainImages?.length ?? 0) + tab.localImages.length
  const skuImageCount = snap?.skuImages?.length ?? 0
  const skuCount = snap?.skus?.length ?? 0
  const detailCount = snap?.detailImages?.length ?? 0
  const videoCount = snap?.videos?.length ?? 0
  const reviewCount = snap?.reviews?.length ?? 0
  const qaCount = snap?.qa?.length ?? 0

  const infoReady = Boolean(
    snap?.title || snap?.price || snap?.sales || tab.materials['商品信息']?.trim(),
  )
  const folderLabel = itemId !== '未识别' ? `${productTitle.slice(0, 20)}_${itemId}` : productTitle.slice(0, 28)

  function copyValue(label: string, value: string) {
    if (!value || value === '未返回' || value === '未识别') {
      pushToast({ title: `当前暂无可复制的${label}`, body: '', tone: 'error' })
      return
    }
    void navigator.clipboard?.writeText(value).then(() => {
      pushToast({ title: `已复制${label}`, body: value, tone: 'success' })
    })
  }

  function buildInfoMarkdown(): string {
    return [
      `# ${productTitle}`,
      `- 商品链接：${tab.url}`,
      `- 商品ID：${itemId}`,
      `- 类目：${category}`,
      snap?.price ? `- 价格：¥${snap.price}` : '',
      snap?.sales ? `- 销量：${snap.sales}` : '',
      snap?.params?.length ? `\n## 参数信息\n${snap.params.map((p) => `- ${p}`).join('\n')}` : '',
      snap?.description ? `\n## 页面摘要\n${snap.description}` : '',
      tab.materials['商品信息']?.trim() ? `\n## 补充说明\n${tab.materials['商品信息'].trim()}` : '',
    ].filter(Boolean).join('\n')
  }

  async function handleDownload(
    key: string,
    label: string,
    payload: Parameters<typeof api.exportCommerceMaterials>[0],
  ) {
    if (downloadingKey) return
    setDownloadingKey(key)
    try {
      const res = await api.exportCommerceMaterials(payload)
      pushToast({
        title: `已下载${label}（${res.count} 项）`,
        body: res.dirPath,
        tone: 'success',
      })
      void api.openFolder(res.dirPath).catch(() => undefined)
    } catch (err) {
      pushToast({ title: `下载${label}失败`, body: String(err), tone: 'error' })
    } finally {
      setDownloadingKey(null)
    }
  }

  async function handlePreviewDetailLong() {
    const urls = snap?.detailImages ?? []
    if (!urls.length) {
      pushToast({ title: '暂未抓取到详情图', body: '请先在左侧商品页向下滚动加载详情图后再点刷新抓取。', tone: 'error' })
      return
    }
    setLongPreviewLoading(true)
    try {
      const paths = await api.prepareCommerceReferenceImages(urls, true)
      if (!paths.length) throw new Error('未能生成详情长图')
      const dataUrl = await api.readImageDataUrl(paths[0]).catch(() => '')
      setLongPreviewSrc(dataUrl || urls[0])
    } catch (err) {
      // 回退为第一张详情图或友好提示
      pushToast({ title: '生成详情长图预览失败', body: String(err), tone: 'error' })
    } finally {
      setLongPreviewLoading(false)
    }
  }

  async function handleCollectFeedback(kind: 'reviews' | 'qa') {
    if (collectingKind) return
    setCollectingKind(kind)
    const label = kind === 'reviews' ? '用户评价' : '问大家'
    try {
      const items = await api.collectCommerceFeedback(tab.id, kind)
      onUpdateTab((curr) => {
        const base = curr.snapshot ?? {
          url: curr.url,
          itemId: extractItemIdFromUrl(curr.url),
          category: '',
          title: curr.title || '',
          price: '',
          sales: '',
          description: '',
          skus: [],
          skuImages: [],
          mainImages: [],
          detailImages: [],
          reviews: [],
          qa: [],
          videos: [],
          params: [],
        }
        const merged = Array.from(new Set([...(kind === 'reviews' ? base.reviews : base.qa), ...items]))
        return {
          ...curr,
          snapshot: kind === 'reviews' ? { ...base, reviews: merged } : { ...base, qa: merged },
          snapshotUpdatedAt: Date.now(),
          materials: {
            ...curr.materials,
            [label]: merged.join('\n') || curr.materials[label] || '',
          },
        }
      })
      setPreviewKey(kind)
      pushToast({
        title: items.length > 0 ? `已采集${label} ${items.length} 条` : `页面暂未加载出更多${label}`,
        body: items.length > 0 ? '点击卡片即可预览正文或一键交给小美诊断' : '可在左侧点开评价/问大家区域后再点一次采集',
        tone: items.length > 0 ? 'success' : 'error',
      })
    } catch (err) {
      pushToast({ title: `采集${label}失败`, body: String(err), tone: 'error' })
    } finally {
      setCollectingKind(null)
    }
  }

  function togglePreview(key: ArchivePreviewKey) {
    setPreviewKey((prev) => (prev === key ? null : key))
  }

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

      {open && (
        <div className="cxm-archive-body">
          {/* 1. 顶部商品摘要卡（缩略图 + 标题 + 商品ID/类目复制） */}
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
              onClick={onRefreshSnapshot}
            >
              <IconRefresh size={13} />
            </button>
          </div>

          {/* 2. | 商品素材 7 张标准卡片 */}
          <div className="cxm-archive-group">
            <div className="cxm-section-heading">
              <i className="cxm-section-bar" aria-hidden="true" />
              <strong>商品素材</strong>
            </div>

            <div className="cxm-asset-grid">
              {/* 商品信息 */}
              <div className={`cxm-asset-card ${previewKey === 'info' ? 'is-selected' : ''}`}>
                <button type="button" className="cxm-asset-main" onClick={() => togglePreview('info')}>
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
                        textContent: buildInfoMarkdown(),
                      })
                    }
                  >
                    <IconDownload size={14} />
                  </button>
                </div>
              </div>

              {/* 主图 */}
              <div className={`cxm-asset-card ${previewKey === 'mainImages' ? 'is-selected' : ''}`}>
                <button type="button" className="cxm-asset-main" onClick={() => togglePreview('mainImages')}>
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
              <div className={`cxm-asset-card ${previewKey === 'skuImages' ? 'is-selected' : ''}`}>
                <button type="button" className="cxm-asset-main" onClick={() => togglePreview('skuImages')}>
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
              <div className={`cxm-asset-card ${previewKey === 'skus' ? 'is-selected' : ''}`}>
                <button type="button" className="cxm-asset-main" onClick={() => togglePreview('skus')}>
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
                        textContent: (snap?.skus ?? []).map((s, i) => `${i + 1}. ${s}`).join('\n'),
                      })
                    }
                  >
                    <IconDownload size={14} />
                  </button>
                </div>
              </div>

              {/* 详情长图（含眼睛预览 + 下载） */}
              <div className="cxm-asset-card">
                <button
                  type="button"
                  className="cxm-asset-main"
                  disabled={longPreviewLoading}
                  onClick={() => void handlePreviewDetailLong()}
                >
                  <span className="cxm-asset-badge tone-green" aria-hidden="true">
                    <IconLayers size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>详情长图</strong>
                    <small>{longPreviewLoading ? '拼接中…' : `×${detailCount}`}</small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="预览拼接后的详情长图"
                    aria-label="预览详情长图"
                    disabled={longPreviewLoading || detailCount === 0}
                    onClick={() => void handlePreviewDetailLong()}
                  >
                    <IconImageTool tool="eye" size={14} />
                  </button>
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="下载高清详情长图 PNG"
                    aria-label="下载详情长图"
                    disabled={downloadingKey !== null || detailCount === 0}
                    onClick={() =>
                      void handleDownload('detailLong', '详情长图', {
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

              {/* 详情图片 */}
              <div className={`cxm-asset-card ${previewKey === 'detailImages' ? 'is-selected' : ''}`}>
                <button type="button" className="cxm-asset-main" onClick={() => togglePreview('detailImages')}>
                  <span className="cxm-asset-badge tone-rose" aria-hidden="true">
                    <IconImagesStack size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>详情图片</strong>
                    <small>×{detailCount}</small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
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
              <div className={`cxm-asset-card ${previewKey === 'videos' ? 'is-selected' : ''}`}>
                <button type="button" className="cxm-asset-main" onClick={() => togglePreview('videos')}>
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
            </div>
          </div>

          <hr className="cxm-archive-divider" />

          {/* 3. | 用户反馈 2 张采集卡片 */}
          <div className="cxm-archive-group">
            <div className="cxm-section-heading">
              <i className="cxm-section-bar" aria-hidden="true" />
              <strong>用户反馈</strong>
            </div>

            <div className="cxm-feedback-grid">
              <div className={`cxm-asset-card ${previewKey === 'reviews' ? 'is-selected' : ''}`}>
                <button
                  type="button"
                  className="cxm-asset-main"
                  disabled={collectingKind === 'reviews'}
                  onClick={() => {
                    if (reviewCount > 0) togglePreview('reviews')
                    else void handleCollectFeedback('reviews')
                  }}
                >
                  <span className="cxm-asset-badge tone-amber" aria-hidden="true">
                    <IconChat size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>用户评价</strong>
                    <small>
                      {collectingKind === 'reviews'
                        ? '采集中…'
                        : reviewCount > 0
                          ? `已采集 ${reviewCount} 条`
                          : '点击采集正文'}
                    </small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="采集当前页面用户评价正文"
                    aria-label="采集用户评价正文"
                    disabled={collectingKind === 'reviews'}
                    onClick={() => void handleCollectFeedback('reviews')}
                  >
                    <IconImageTool tool="play" size={13} />
                  </button>
                </div>
              </div>

              <div className={`cxm-asset-card ${previewKey === 'qa' ? 'is-selected' : ''}`}>
                <button
                  type="button"
                  className="cxm-asset-main"
                  disabled={collectingKind === 'qa'}
                  onClick={() => {
                    if (qaCount > 0) togglePreview('qa')
                    else void handleCollectFeedback('qa')
                  }}
                >
                  <span className="cxm-asset-badge tone-blue" aria-hidden="true">
                    <IconHelpCircle size={16} />
                  </span>
                  <span className="cxm-asset-copy">
                    <strong>问大家</strong>
                    <small>
                      {collectingKind === 'qa'
                        ? '采集中…'
                        : qaCount > 0
                          ? `已采集 ${qaCount} 条`
                          : '点击采集正文'}
                    </small>
                  </span>
                </button>
                <div className="cxm-asset-ops">
                  <button
                    type="button"
                    className="cxm-asset-op-btn"
                    title="采集当前页面问大家正文"
                    aria-label="采集问大家正文"
                    disabled={collectingKind === 'qa'}
                    onClick={() => void handleCollectFeedback('qa')}
                  >
                    <IconImageTool tool="play" size={13} />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 4. 点击任意卡片后的轻量详情/预览小抽屉（默认收起，保持图 2 极致整洁） */}
          {previewKey && (
            <div className="cxm-asset-preview">
              <header className="cxm-asset-preview-head">
                <strong>
                  {previewKey === 'info' && '商品信息与补充'}
                  {previewKey === 'mainImages' && `商品主图（${mainCount} 张）`}
                  {previewKey === 'skuImages' && `SKU 图片（${skuImageCount} 张）`}
                  {previewKey === 'skus' && `SKU 规格列表（${skuCount} 项）`}
                  {previewKey === 'detailImages' && `详情图片（${detailCount} 张）`}
                  {previewKey === 'videos' && `商品视频（${videoCount} 条）`}
                  {previewKey === 'reviews' && `用户评价（${reviewCount} 条）`}
                  {previewKey === 'qa' && `问大家（${qaCount} 条）`}
                </strong>
                <div className="cxm-asset-preview-actions">
                  {(previewKey === 'mainImages' || previewKey === 'detailImages') && (
                    <button type="button" className="cxm-mini-btn" onClick={onPickLocalImages}>
                      导入本地图
                    </button>
                  )}
                  {previewKey === 'mainImages' && (
                    <button type="button" className="cxm-mini-btn is-accent" onClick={() => onInsertRef('mainImages')}>
                      引用 @主图
                    </button>
                  )}
                  {previewKey === 'detailImages' && (
                    <button type="button" className="cxm-mini-btn is-accent" onClick={() => onInsertRef('detailLong')}>
                      引用 @详情页长图
                    </button>
                  )}
                  {(previewKey === 'reviews' || previewKey === 'qa') && (
                    <>
                      <button
                        type="button"
                        className="cxm-mini-btn"
                        disabled={collectingKind === previewKey}
                        onClick={() => void handleCollectFeedback(previewKey)}
                      >
                        {collectingKind === previewKey ? '采集中…' : '重新采集'}
                      </button>
                      <button
                        type="button"
                        className="cxm-mini-btn"
                        disabled={downloadingKey !== null || (previewKey === 'reviews' ? reviewCount : qaCount) === 0}
                        onClick={() => {
                          const isReviews = previewKey === 'reviews'
                          const lines = isReviews ? (snap?.reviews ?? []) : (snap?.qa ?? [])
                          void handleDownload(previewKey, isReviews ? '用户评价' : '问大家', {
                            folderName: folderLabel,
                            kind: 'feedback',
                            prefix: isReviews ? '用户评价' : '问大家',
                            textContent: lines.map((line, i) => `${i + 1}. ${line}`).join('\n'),
                          })
                        }}
                      >
                        导出正文
                      </button>
                      <button
                        type="button"
                        className="cxm-mini-btn is-accent"
                        onClick={() =>
                          onQuickAnalyze(
                            `请结合当前商品采集到的${previewKey === 'reviews' ? '用户评价' : '问大家'}正文，总结核心买家痛点、关注点和转化优化建议。`,
                            ['basic', previewKey === 'reviews' ? 'reviews' : 'qa'],
                          )
                        }
                      >
                        交给小美分析
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="cxm-pop-close"
                    aria-label="收起详情预览"
                    onClick={() => setPreviewKey(null)}
                  >
                    <IconX size={12} />
                  </button>
                </div>
              </header>

              {previewKey === 'info' && (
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

              {previewKey === 'mainImages' && (
                <div className="cxm-archive-thumbs">
                  {tab.localImages.map((path) => (
                    <div key={path} className="cxm-thumb-cell" title="本地导入图片">
                      {imageCache[path] ? <img src={imageCache[path]} alt="本地主图" /> : <span>图</span>}
                    </div>
                  ))}
                  {(snap?.mainImages ?? []).map((imgUrl) => (
                    <button
                      key={imgUrl}
                      type="button"
                      className="cxm-thumb-cell"
                      title="点击在新标签查看大图"
                      onClick={() => onOpenImageTab(imgUrl)}
                    >
                      <img src={imgUrl} alt="商品主图" loading="lazy" />
                    </button>
                  ))}
                  {mainCount === 0 && <span className="cxm-preview-empty">暂无主图，可点击右上角刷新或导入本地图。</span>}
                </div>
              )}

              {previewKey === 'skuImages' && (
                <div className="cxm-archive-thumbs">
                  {(snap?.skuImages ?? []).map((imgUrl) => (
                    <button
                      key={imgUrl}
                      type="button"
                      className="cxm-thumb-cell"
                      title="点击在新标签查看 SKU 图"
                      onClick={() => onOpenImageTab(imgUrl)}
                    >
                      <img src={imgUrl} alt="SKU图片" loading="lazy" />
                    </button>
                  ))}
                  {skuImageCount === 0 && <span className="cxm-preview-empty">当前商品页暂未检测到带图 SKU。</span>}
                </div>
              )}

              {previewKey === 'detailImages' && (
                <div className="cxm-archive-thumbs">
                  {(snap?.detailImages ?? []).slice(0, 18).map((imgUrl) => (
                    <button
                      key={imgUrl}
                      type="button"
                      className="cxm-thumb-cell"
                      title="点击在新标签查看详情图"
                      onClick={() => onOpenImageTab(imgUrl)}
                    >
                      <img src={imgUrl} alt="详情图片" loading="lazy" />
                    </button>
                  ))}
                  {detailCount === 0 && <span className="cxm-preview-empty">请先在左侧商品页滚动浏览图文详情区后再点刷新抓取。</span>}
                </div>
              )}

              {previewKey === 'skus' && (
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

              {previewKey === 'videos' && (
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

              {previewKey === 'reviews' && (
                <div className="cxm-text-list">
                  {(snap?.reviews ?? []).length > 0 ? (
                    snap!.reviews.map((line, i) => (
                      <div key={`${i}-${line.slice(0, 12)}`} className="cxm-text-item">
                        <span className="cxm-text-item-body">{i + 1}. {line}</span>
                      </div>
                    ))
                  ) : (
                    <span className="cxm-preview-empty">尚未采集到评价正文，请点击卡片右侧播放图标采集。</span>
                  )}
                </div>
              )}

              {previewKey === 'qa' && (
                <div className="cxm-text-list">
                  {(snap?.qa ?? []).length > 0 ? (
                    snap!.qa.map((line, i) => (
                      <div key={`${i}-${line.slice(0, 12)}`} className="cxm-text-item">
                        <span className="cxm-text-item-body">{i + 1}. {line}</span>
                      </div>
                    ))
                  ) : (
                    <span className="cxm-preview-empty">尚未采集到问大家正文，请点击卡片右侧播放图标采集。</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 详情页长图预览弹窗 */}
      <dialog
        ref={longDialogRef}
        className="cxm-long-dialog"
        aria-label="详情长图预览"
        {...({ closedby: 'any' } as Record<string, string>)}
        onCancel={(e) => { e.preventDefault(); setLongPreviewSrc(null) }}
        onClose={() => setLongPreviewSrc(null)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <div className="cxm-long-dialog-card">
          <header className="cxm-long-dialog-head">
            <div>
              <strong>详情长图预览</strong>
              <small>已由 {detailCount} 张详情图片自动纵向拼接</small>
            </div>
            <div className="cxm-long-dialog-ops">
              <button
                type="button"
                className="cxm-mini-btn is-accent"
                onClick={() => {
                  setLongPreviewSrc(null)
                  onInsertRef('detailLong')
                }}
              >
                引用 @详情页长图
              </button>
              <button
                type="button"
                className="cxm-mini-btn"
                onClick={() =>
                  void handleDownload('detailLong', '详情长图', {
                    folderName: folderLabel,
                    kind: 'detail_long',
                    urls: snap?.detailImages ?? [],
                  })
                }
              >
                <IconDownload size={12} /> 下载长图
              </button>
              <button
                type="button"
                className="cxm-pop-close"
                aria-label="关闭详情长图预览"
                onClick={() => setLongPreviewSrc(null)}
              >
                <IconX size={14} />
              </button>
            </div>
          </header>
          <div className="cxm-long-dialog-body">
            {longPreviewSrc && <img src={longPreviewSrc} alt="商品详情长图" />}
          </div>
        </div>
      </dialog>
    </section>
  )
}
