export interface ScheduledPlan {
  id: string
  name: string
  eventText: string
  triggerMode: 'cron' | 'interval' | 'once'
  scheduleExpr: string
  timezone: string
  handleMode: 'main_event' | 'isolated_chat'
  status: 'scheduled' | 'paused'
  createdAt: number
}

export interface ProductCollectRecord {
  id: string
  url: string
  title: string
  summary: string
  report?: string
  updatedAt: number
}

const PLANS_STORAGE_KEY = 'xm_commerce_scheduled_plans_v1'
const COLLECT_STORAGE_KEY = 'xm_commerce_collect_records_v1'
const HISTORY_STORAGE_KEY = 'xm_commerce_browser_history_v1'
const BOOKMARKS_STORAGE_KEY = 'xm_commerce_bookmarks_v1'

export interface CommerceBookmark {
  url: string
  title: string
  readLater?: boolean
}

export function commerceWebUrl(value: string): string | undefined {
  try {
    const url = new URL(value.trim())
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href
  } catch {
    return undefined
  }
}

function loadBrowserList(key: string): unknown[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
    return Array.isArray(data) ? data : []
  } catch {
    return []
  }
}

export type CommerceVisit = { url: string; title?: string }

export function loadCommerceHistory(): CommerceVisit[] {
  return loadBrowserList(HISTORY_STORAGE_KEY).flatMap((item) => {
    const entry = typeof item === 'string' ? { url: item } : item
    if (!entry || typeof entry !== 'object' || !('url' in entry) || typeof entry.url !== 'string') return []
    const url = commerceWebUrl(entry.url)
    const title = 'title' in entry && typeof entry.title === 'string' ? entry.title.trim() : ''
    return url ? [{ url, title }] : []
  })
}

export function updateCommerceHistory(links: CommerceVisit[], value: string, pageTitle?: string) {
  const url = commerceWebUrl(value)
  if (!url) return links
  const previous = links.find((item) => item.url === url)
  if (pageTitle !== undefined) {
    // Late titles must never reorder visits or restore cleared history.
    const title = pageTitle.trim().slice(0, 500)
    const host = new URL(url).hostname.replace(/^www\./, '')
    if (!previous || !title || title === previous.title || /^https?:\/\//i.test(title)
      || title.replace(/^www\./, '') === host || title.startsWith(host + '/')) return links
    return links.map((item) => item === previous ? { url, title } : item)
  }
  if (links[0]?.url === url) return links
  return [previous ?? { url }, ...links.filter((item) => item.url !== url)].slice(0, 200)
}

export function commerceHistoryTitle({ url, title }: CommerceVisit, source: string) {
  if (title) return title
  const { hostname, pathname, searchParams } = new URL(url)
  const site = /(^|\.)tmall\.com$/.test(hostname) ? '天猫'
    : /(^|\.)taobao\.com$/.test(hostname) ? '淘宝' : source
  if (site === '天猫' || site === '淘宝') {
    if (hostname.startsWith('passport.') || hostname.startsWith('login.')) return site + '登录'
    if (hostname === 'click.mz.simba.taobao.com') return '淘宝推广链接'
    if (pathname === '/category.htm') return site + '店铺分类'
    if (pathname === '/item.htm') {
      const id = searchParams.get('id')
      return site + '商品详情' + (id && /^\d+$/.test(id) ? ' · ' + id : '')
    }
  }
  return site
}

export function saveCommerceHistory(links: CommerceVisit[]) {
  localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(links))
}

export function loadCommerceBookmarks(): CommerceBookmark[] {
  return loadBrowserList(BOOKMARKS_STORAGE_KEY).flatMap((item) => {
    if (!item || typeof item !== 'object' || !('url' in item) || typeof item.url !== 'string') return []
    const url = commerceWebUrl(item.url)
    if (!url) return []
    const title = 'title' in item && typeof item.title === 'string' ? item.title : url
    return [{ url, title, readLater: 'readLater' in item && item.readLater === true }]
  })
}

export function saveCommerceBookmarks(bookmarks: CommerceBookmark[]) {
  localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks))
}

export function parseCommerceBookmarkFile(html: string): CommerceBookmark[] {
  const template = document.createElement('template')
  template.innerHTML = html
  const bookmarks = new Map<string, CommerceBookmark>()
  for (const link of template.content.querySelectorAll('a[href]')) {
    const url = commerceWebUrl(link.getAttribute('href') ?? '')
    if (url && !bookmarks.has(url)) {
      bookmarks.set(url, { url, title: link.textContent?.trim().slice(0, 250) || url })
    }
  }
  return [...bookmarks.values()]
}

export function loadScheduledPlans(): ScheduledPlan[] {
  try {
    const raw = localStorage.getItem(PLANS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveScheduledPlans(plans: ScheduledPlan[]) {
  try {
    localStorage.setItem(PLANS_STORAGE_KEY, JSON.stringify(plans))
  } catch {
    // ignore storage quota errors
  }
}

export function loadCollectRecords(): ProductCollectRecord[] {
  try {
    const raw = localStorage.getItem(COLLECT_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export function saveCollectRecords(records: ProductCollectRecord[]) {
  try {
    localStorage.setItem(COLLECT_STORAGE_KEY, JSON.stringify(records.slice(0, 80)))
  } catch {
    // ignore storage quota errors
  }
}

export function appendCollectRecord(url: string, summary?: string, report?: string) {
  const hostPath = (() => {
    try {
      const u = new URL(url)
      return `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`
    } catch {
      return url
    }
  })()
  const existing = loadCollectRecords()
  const next: ProductCollectRecord = {
    id: crypto.randomUUID(),
    url,
    title: hostPath || url,
    summary: summary || '已读取商品页部分可见内容；未返回的模块不会使用演示数据填充。',
    report,
    updatedAt: Date.now(),
  }
  saveCollectRecords([next, ...existing])
  return next
}
