import { useEffect, useMemo, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { CommerceCollectProgressEvent, CommerceDetailLongPreview } from '../../api'
import type { CanvasProject } from '../../types'
import { useWorkbench } from '../../store'
import { commerceHost } from './commerceSources'
import { collectReviewImageUrls, mergeStructuredQa, mergeStructuredReviews } from './commerceFeedbackUtils'
import { extractItemIdFromUrl, jdProductKey } from './commerceXiaomeiUtils'
import {
  type InlinePreviewKey, type GalleryModalKind, type FeedbackModalKind, LAST_CANVAS_KEY,
  type ActiveCollectKind,
} from './archiveModel'
import type { CommerceArchiveSection } from './CommerceArchiveSection'

type SourceProps = Parameters<typeof CommerceArchiveSection>[0]

interface Inputs {
  tab: SourceProps['tab']
}

export function useCommerceArchiveSectionState({ tab }: Inputs) {

  const imageCache = useWorkbench((s) => s.imageCache)
  const pushToast = useWorkbench((s) => s.pushToast)

  const [open, setOpen] = useState(false)
  const [inlinePreview, setInlinePreview] = useState<InlinePreviewKey>(null)
  const [galleryKind, setGalleryKind] = useState<GalleryModalKind>(null)
  const [feedbackModalKind, setFeedbackModalKind] = useState<FeedbackModalKind>(null)
  const [longModalOpen, setLongModalOpen] = useState(false)

  const [downloadingKey, setDownloadingKey] = useState<string | null>(null)
  const [sendingToCanvas, setSendingToCanvas] = useState(false)
  const [lastSentCanvas, setLastSentCanvas] = useState<CanvasProject | null>(null)

  const [canvases, setCanvases] = useState<CanvasProject[]>([])
  const [selectedCanvasId, setSelectedCanvasId] = useState<string>(() => {
    try {
      return localStorage.getItem(LAST_CANVAS_KEY) ?? ''
    } catch {
      return ''
    }
  })

  const [collectingKind, setCollectingKind] = useState<ActiveCollectKind | null>(null)
  const [collectProgress, setCollectProgress] = useState<CommerceCollectProgressEvent | null>(null)

  const [longPreviewSrc, setLongPreviewSrc] = useState<string | null>(null)
  const [longPreviewMeta, setLongPreviewMeta] = useState<CommerceDetailLongPreview | null>(null)
  const [longPreviewLoading, setLongPreviewLoading] = useState(false)

  const snap = tab.snapshot
  const isJdProduct = Boolean(jdProductKey(tab.url))
  const productTitle = snap?.title || tab.title || commerceHost(tab.url)
  const itemId = snap?.itemId?.trim() || extractItemIdFromUrl(tab.url) || '未识别'
  const category = snap?.category?.trim() || '未返回'
  const coverUrl = snap?.mainImages?.[0] || (tab.localImages[0] ? imageCache[tab.localImages[0]] : '')

  const structuredReviews = useMemo(
    () => mergeStructuredReviews(snap?.reviewItems ?? [], [], snap?.reviews ?? []),
    [snap?.reviewItems, snap?.reviews],
  )
  const structuredQa = useMemo(
    () => mergeStructuredQa(snap?.qaItems ?? [], [], snap?.qa ?? []),
    [snap?.qaItems, snap?.qa],
  )
  const reviewImageUrls = useMemo(
    () => collectReviewImageUrls(structuredReviews),
    [structuredReviews],
  )

  const mainCount = (snap?.mainImages?.length ?? 0) + tab.localImages.length
  const skuImageCount = snap?.skuImages?.length ?? 0
  const skuCount = snap?.skus?.length ?? 0
  const detailCount = snap?.detailImages?.length ?? 0
  const videoCount = snap?.videos?.length ?? 0
  const reviewCount = structuredReviews.length
  const qaCount = structuredQa.length
  const reviewTotalHint = snap?.reviewTotalHint ?? null
  const reviewTotalLabel = snap?.reviewTotalLabel?.trim()
  const qaTotalHint = snap?.qaTotalHint ?? null

  const infoReady = Boolean(
    snap?.title || snap?.price || snap?.sales || tab.materials['商品信息']?.trim(),
  )
  const folderLabel = itemId !== '未识别' ? `${productTitle.slice(0, 20)}_${itemId}` : productTitle.slice(0, 28)

  // 订阅后端实时采集进度（评价 / 问大家 / 详情图自动滚屏）
  useEffect(() => {
    if (!isTauri()) return
    let active = true
    const sub = listen<CommerceCollectProgressEvent>('commerce-collect-progress', (event) => {
      if (!active || !event.payload || event.payload.tabId !== tab.id) return
      setCollectProgress(event.payload)
    })
    void sub.catch(() => undefined)
    return () => {
      active = false
      void sub.then((unlisten) => unlisten(), () => undefined)
    }
  }, [tab.id])

  return {
    setCanvases, setSelectedCanvasId, selectedCanvasId, canvases, pushToast, productTitle, itemId,
    category, snap, downloadingKey, setDownloadingKey, sendingToCanvas, setSendingToCanvas,
    setLastSentCanvas, setInlinePreview, setGalleryKind, setFeedbackModalKind, setLongModalOpen,
    setLongPreviewLoading, setLongPreviewMeta, setLongPreviewSrc, longPreviewSrc, collectingKind,
    setCollectingKind, setCollectProgress, isJdProduct, reviewCount, qaCount, reviewTotalHint,
    qaTotalHint, structuredReviews, structuredQa, galleryKind, imageCache, reviewImageUrls,
    reviewTotalLabel, collectProgress, open, setOpen, mainCount, skuCount, detailCount, coverUrl,
    lastSentCanvas, inlinePreview, infoReady, folderLabel, skuImageCount, longPreviewLoading,
    videoCount, longModalOpen, longPreviewMeta, feedbackModalKind,
  }
}
