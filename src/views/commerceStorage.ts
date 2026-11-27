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
