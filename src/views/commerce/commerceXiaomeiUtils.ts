import type { CommerceProductSnapshot } from '../../api'
import type { CommerceMaterials } from './CommerceDesktop'

export type ResourceRefKey =
  | 'basic'
  | 'mainImages'
  | 'detailLong'
  | 'reviews'
  | 'qa'
  | 'skus'
  | 'video'

export interface ResourceRefMeta {
  key: ResourceRefKey
  tag: string
  label: string
  hint: string
}

export const RESOURCE_REFS: ResourceRefMeta[] = [
  { key: 'basic', tag: '@基础信息', label: '基础信息', hint: '标题、价格、销量、参数与页面摘要' },
  { key: 'mainImages', tag: '@主图', label: '主图', hint: '把当前商品主图发给 AI 进行视觉分析' },
  { key: 'detailLong', tag: '@详情页长图', label: '详情页长图', hint: '自动拼接商品详情长图发给 AI 诊断' },
  { key: 'reviews', tag: '@评价', label: '用户评价', hint: '买家真实评价与高频口碑词' },
  { key: 'qa', tag: '@问大家', label: '问大家', hint: '潜在买家高频疑虑与问答记录' },
  { key: 'skus', tag: '@SKU规格', label: '规格型号', hint: '全部 SKU 规格与卖点分层' },
  { key: 'video', tag: '@商品视频', label: '商品视频', hint: '商品主图短视频线索与脚本分析' },
]

export interface XiaomeiChatMessage {
  id: string
  role: 'assistant' | 'user'
  kind?: 'intro' | 'reply' | 'user'
  text: string
  refs?: ResourceRefKey[]
  imageCount?: number
  createdAt: number
}

export interface CommerceProductTab {
  id: string
  url: string
  requestedUrl: string
  title?: string
  navSeq: number
  materials: CommerceMaterials
  snapshot?: CommerceProductSnapshot
  snapshotUpdatedAt?: number
  localImages: string[]
  messages: XiaomeiChatMessage[]
  historySessions: Array<{ id: string; title: string; updatedAt: number; messages: XiaomeiChatMessage[] }>
}

export function jdProductKey(rawUrl: string): string {
  try {
    const { hostname, pathname } = new URL(rawUrl)
    if ((hostname === 'item.jd.com' || hostname === 'item.yiyaojd.com') && /^\/\d{6,16}\.html$/i.test(pathname)) {
      return `${hostname}${pathname.toLowerCase()}`
    }
  } catch {
    // 地址栏输入可能尚未形成有效链接。
  }
  return ''
}

export function jdAccessMessage(rawUrl: string): string {
  try {
    const { hostname } = new URL(rawUrl)
    if (hostname === 'passport.jd.com') return '请在左侧登录京东。返回商品页面后会自动采集。'
    if (hostname === 'pc-frequent-pro.pf.jd.com') return '京东暂未展示商品。请稍后重新打开商品链接。'
  } catch {
    return ''
  }
  return ''
}

export function isProductDetailUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl)
    const host = u.hostname.toLowerCase()
    const path = u.pathname.toLowerCase()
    if (host.includes('item.taobao.com') || host.includes('detail.tmall.com') || host.includes('detail.tmall.hk')) {
      return true
    }
    if (host.includes('detail.1688.com') || host.includes('item.jd.com') || host.includes('item.yiyaojd.com')) {
      return true
    }
    if (host.includes('xiaohongshu.com') && (path.includes('/explore/') || path.includes('/goods/'))) {
      return true
    }
    if (host.includes('amazon.') && (path.includes('/dp/') || path.includes('/gp/product/'))) {
      return true
    }
    if (host.includes('aliexpress.') && path.includes('/item/')) return true
    if (host.includes('yangkeduo.com') && path.includes('goods')) return true
    if (path.includes('/product/') || path.includes('/item.htm') || path.includes('/offer/')) return true
    return false
  } catch {
    return false
  }
}

export function extractItemIdFromUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    const fromQuery = u.searchParams.get('id') || u.searchParams.get('itemId') || u.searchParams.get('skuId')
    if (fromQuery?.trim()) return fromQuery.trim()
    const patterns = [
      /\/offer\/(\d+)/i,
      /\/dp\/([A-Z0-9]{8,14})/i,
      /\/item\/(\d+)/i,
      /\/goods\/([a-zA-Z0-9_-]+)/i,
      /\/(\d{6,16})\.html/i,
    ]
    for (const pattern of patterns) {
      const m = u.pathname.match(pattern)
      if (m?.[1]) return m[1]
    }
  } catch {
    // 忽略非法 URL
  }
  return ''
}

export function loginPortalFor(rawUrl: string): { label: string; url: string } {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase()
    if (host.includes('jd.com')) return { label: '登录京东', url: 'https://passport.jd.com/new/login.aspx' }
    if (host.includes('1688.com')) return { label: '登录1688', url: 'https://login.1688.com/' }
    if (host.includes('xiaohongshu.com')) return { label: '登录小红书', url: 'https://www.xiaohongshu.com/' }
    if (host.includes('douyin.com')) return { label: '登录抖音', url: 'https://www.douyin.com/' }
  } catch {
    // 默认登录淘宝
  }
  return { label: '登录淘宝', url: 'https://login.taobao.com/' }
}
