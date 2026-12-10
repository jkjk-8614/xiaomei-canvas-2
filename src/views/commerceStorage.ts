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

export function loadCommerceHistory(): string[] {
  return loadBrowserList(HISTORY_STORAGE_KEY).flatMap((item) => {
    const url = typeof item === 'string' ? commerceWebUrl(item) : undefined
    return url ? [url] : []
  })
}

export function saveCommerceHistory(links: string[]) {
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
