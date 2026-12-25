import { api } from '../../api'
import { formatQaSummaryLines, formatReviewSummaryLines, mergeStructuredQa, mergeStructuredReviews } from './commerceFeedbackUtils'
import { jdProductKey } from './commerceXiaomeiUtils'
import { type GalleryModalKind, type FeedbackModalKind, ensureBaseSnapshot, type InlinePreviewKey } from './archiveModel'
import type { useCommerceArchiveSectionState } from './useCommerceArchiveSectionState'
import type { useArchiveTransfer } from './useArchiveTransfer'
import type { CommerceArchiveSection } from './CommerceArchiveSection'

type SourceProps = Parameters<typeof CommerceArchiveSection>[0]

interface Inputs {
  commerceArchiveSectionState: ReturnType<typeof useCommerceArchiveSectionState>
  archiveTransfer: ReturnType<typeof useArchiveTransfer>
  tab: SourceProps['tab']
  onRefreshSnapshot: SourceProps['onRefreshSnapshot']
  onUpdateTab: SourceProps['onUpdateTab']
}

export function useArchiveCollection({ commerceArchiveSectionState, archiveTransfer, tab, onRefreshSnapshot, onUpdateTab }: Inputs) {
  const {
    setInlinePreview, setGalleryKind, setFeedbackModalKind, snap, setLongModalOpen,
    setLongPreviewLoading, setLongPreviewMeta, setLongPreviewSrc, pushToast, longPreviewSrc,
    collectingKind, setCollectingKind, setCollectProgress, isJdProduct, reviewCount, qaCount,
    reviewTotalHint, qaTotalHint, structuredReviews, structuredQa,
  } = commerceArchiveSectionState
  const { loadAvailableCanvases } = archiveTransfer

  function openGallery(kind: Exclude<GalleryModalKind, null>) {
    setInlinePreview(null)
    setGalleryKind(kind)
    void loadAvailableCanvases()
  }

  function openFeedbackModal(kind: Exclude<FeedbackModalKind, null>) {
    setInlinePreview(null)
    setFeedbackModalKind(kind)
    void loadAvailableCanvases()
  }

  async function buildAndOpenDetailLong(overrideUrls?: string[]) {
    const urls = overrideUrls ?? snap?.detailImages ?? []
    if (!urls.length) {
      await handleCollectDetailImages('long')
      return
    }
    setLongModalOpen(true)
    setLongPreviewLoading(true)
    void loadAvailableCanvases()
    try {
      const meta = await api.buildCommerceDetailLong(urls)
      setLongPreviewMeta(meta)
      const dataUrl = await api.readImageDataUrl(meta.path).catch(() => '')
      setLongPreviewSrc(dataUrl || urls[0])
    } catch (err) {
      pushToast({ title: '生成高清详情长图失败', body: String(err), tone: 'error' })
      if (!longPreviewSrc && urls[0]) setLongPreviewSrc(urls[0])
    } finally {
      setLongPreviewLoading(false)
    }
  }

  async function handleCollectDetailImages(afterAction: 'long' | 'gallery' = 'long') {
    if (collectingKind) return
    // 收起全屏弹窗让左侧网页可见并顺利触发 IntersectionObserver 懒加载
    setLongModalOpen(false)
    setGalleryKind(null)
    setFeedbackModalKind(null)
    setCollectingKind('detail_images')
    setCollectProgress({
      tabId: tab.id,
      kind: 'detail_images',
      collected: snap?.detailImages?.length ?? 0,
      round: 0,
      maxRounds: 12,
      done: false,
      stopped: false,
      message: '正在自动滚屏加载完整详情图…',
    })
    try {
      const res = await api.collectCommerceDetailImages(tab.id)
      let mergedUrls = Array.from(new Set([...(snap?.detailImages ?? []), ...res.images]))
      if (!mergedUrls.length && isJdProduct) {
        mergedUrls = (await onRefreshSnapshot(true))?.detailImages ?? []
      }
      if (mergedUrls.length > 0) {
        onUpdateTab((curr) => {
          const base = ensureBaseSnapshot(curr)
          return {
            ...curr,
            snapshot: { ...base, detailImages: mergedUrls },
            snapshotUpdatedAt: Date.now(),
            materials: {
              ...curr.materials,
              详情图: mergedUrls.join('\n'),
            },
          }
        })
        pushToast({
          title: res.stopped
            ? `已停止详情滚屏，保留 ${mergedUrls.length} 张`
            : `已采集完整详情图 ${mergedUrls.length} 张`,
          body: afterAction === 'long' ? '正在为你高清拼接详情长图…' : '已为你打开详情图多选画廊',
          tone: 'success',
        })
        if (afterAction === 'long') {
          void buildAndOpenDetailLong(mergedUrls)
        } else {
          openGallery('detailImages')
        }
      } else {
        pushToast({
          title: '暂未抓取到详情图',
          body: '请确认左侧已打开完整商品详情页后重试。',
          tone: 'error',
        })
      }
    } catch (err) {
      pushToast({ title: '自动采集详情图失败', body: String(err), tone: 'error' })
    } finally {
      setCollectingKind(null)
      setCollectProgress(null)
    }
  }

  async function handleCollectFeedback(kind: 'reviews' | 'qa') {
    if (collectingKind) return
    // 收起全屏弹窗以确保左侧 WebView2 完整显示、可点击「查看全部」并真实滚动加载
    setFeedbackModalKind(null)
    setGalleryKind(null)
    setLongModalOpen(false)
    setCollectingKind(kind)
    const label = kind === 'reviews' ? '用户评价' : '问大家'
    setCollectProgress({
      tabId: tab.id,
      kind,
      collected: kind === 'reviews' ? reviewCount : qaCount,
      totalHint: kind === 'reviews' ? reviewTotalHint : qaTotalHint,
      round: 0,
      maxRounds: kind === 'reviews' ? 14 : 10,
      done: false,
      stopped: false,
      message: `正在展开并深度采集${label}…`,
    })
    const jdKey = jdProductKey(tab.url)
    try {
      const res = await api.collectCommerceFeedback(tab.id, kind)
      const incomingReviews = res.reviews ?? []
      const incomingQa = res.qa ?? []
      const incomingLines = res.lines ?? []
      const nextReviews = kind === 'reviews'
        ? mergeStructuredReviews(structuredReviews, incomingReviews, incomingLines)
        : structuredReviews
      const nextQa = kind === 'qa'
        ? mergeStructuredQa(structuredQa, incomingQa, incomingLines)
        : structuredQa

      const countNow = kind === 'reviews' ? nextReviews.length : nextQa.length
      const noNewFeedback = Boolean(jdKey) && (
        kind === 'reviews'
          ? JSON.stringify(nextReviews) === JSON.stringify(structuredReviews)
          : JSON.stringify(nextQa) === JSON.stringify(structuredQa)
      )

      if (!(jdKey && countNow === 0)) {
        onUpdateTab((curr) => {
          if (jdKey && jdProductKey(curr.url) !== jdKey) return curr
          const base = ensureBaseSnapshot(curr)
          if (kind === 'reviews') {
            const mergedItems = mergeStructuredReviews(base.reviewItems ?? [], incomingReviews, incomingLines)
            const mergedLines = formatReviewSummaryLines(mergedItems)
            return {
              ...curr,
              snapshot: {
                ...base,
                reviews: mergedLines.length ? mergedLines : Array.from(new Set([...base.reviews, ...incomingLines])),
                reviewItems: mergedItems,
                reviewTotalHint: res.totalHint ?? base.reviewTotalHint ?? null,
              },
              snapshotUpdatedAt: Date.now(),
              materials: {
                ...curr.materials,
                用户评价: (mergedLines.length ? mergedLines : base.reviews).join('\n'),
              },
            }
          }
          const mergedQaItems = mergeStructuredQa(base.qaItems ?? [], incomingQa, incomingLines)
          const mergedQaLines = formatQaSummaryLines(mergedQaItems)
          return {
            ...curr,
            snapshot: {
              ...base,
              qa: mergedQaLines.length ? mergedQaLines : Array.from(new Set([...base.qa, ...incomingLines])),
              qaItems: mergedQaItems,
              qaTotalHint: res.totalHint ?? base.qaTotalHint ?? null,
            },
            snapshotUpdatedAt: Date.now(),
            materials: {
              ...curr.materials,
              问大家: (mergedQaLines.length ? mergedQaLines : base.qa).join('\n'),
            },
          }
        })
      }

      if (countNow > 0) {
        pushToast({
          title: res.stopped
            ? `已停止采集${label}，保留 ${countNow} 条`
            : noNewFeedback
              ? `本次没有新增${label}，保留 ${countNow} 条`
              : `已深度采集${label} ${countNow} 条`,
          body: noNewFeedback ? '可在档案中继续查看和筛选。' : '已为你打开结构化浏览窗口，支持筛选、导出 Excel CSV 与一键诊断',
          tone: 'success',
        })
        openFeedbackModal(kind)
      } else {
        pushToast({
          title: `页面暂未加载出更多${label}`,
          body: '可在左侧先手动点开评价或问大家弹层后再点一次 ▷ 采集',
          tone: 'error',
        })
      }
    } catch (err) {
      pushToast({ title: `采集${label}失败`, body: String(err), tone: 'error' })
    } finally {
      setCollectingKind(null)
      setCollectProgress(null)
    }
  }

  async function handleStopCollect() {
    try {
      await api.cancelCommerceCollect(tab.id)
    } catch {
      // 静默忽略已结束任务
    }
  }

  function toggleInlinePreview(key: Exclude<InlinePreviewKey, null>) {
    setInlinePreview((prev) => (prev === key ? null : key))
  }

  return {
    handleStopCollect, toggleInlinePreview, openGallery, buildAndOpenDetailLong,
    handleCollectDetailImages, openFeedbackModal, handleCollectFeedback,
  }
}
