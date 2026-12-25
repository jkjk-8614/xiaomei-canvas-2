import type { CommerceProductSnapshot } from '../../api'
import { extractItemIdFromUrl, type CommerceProductTab } from './commerceXiaomeiUtils'

export type InlinePreviewKey = null | 'info' | 'skus' | 'videos'
export type GalleryModalKind = null | 'mainImages' | 'skuImages' | 'detailImages' | 'reviewImages'
export type FeedbackModalKind = null | 'reviews' | 'qa'
export type ActiveCollectKind = 'reviews' | 'qa' | 'detail_images'

export const LAST_CANVAS_KEY = 'xm_commerce_last_canvas_id'

export function ensureBaseSnapshot(curr: CommerceProductTab): CommerceProductSnapshot {
  return curr.snapshot ?? {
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
    reviewItems: [],
    reviewTotalHint: null,
    qa: [],
    qaItems: [],
    qaTotalHint: null,
    videos: [],
    params: [],
  }
}
