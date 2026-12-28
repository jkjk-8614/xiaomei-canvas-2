import { type ChatSession, type Task, type TaskStatus, type VideoWorkbenchJob } from '../../types'

export type SourceCategory = 'all' | 'deepseek' | 'canvas' | 'comfyui' | 'video'
export type MediaTypeFilter = 'all' | 'image' | 'video'
export type QuickFilter = 'all' | 'recent7' | 'failed'

export const CATEGORY_TABS: Array<{ key: SourceCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'deepseek', label: 'DeepSeek 对话' },
  { key: 'canvas', label: '小美画布' },
  { key: 'comfyui', label: 'ComfyUI 工作台' },
  { key: 'video', label: '视频' },
]

export const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export const RATED_KEY = 'xiaomei-history-rated-ids-v1'
export const BOOKMARKED_KEY = 'xiaomei-history-bookmarked-ids-v1'

export type UnifiedHistoryItem =
  | {
      kind: 'image_task'
      source: 'canvas' | 'comfyui'
      mediaType: 'image' | 'video'
      id: string
      title: string
      model: string
      status: TaskStatus
      createdAt: number
      thumbPath?: string
      downloadPaths: string[]
      task: Task
    }
  | {
      kind: 'video_job'
      source: 'video'
      mediaType: 'video'
      id: string
      title: string
      model: string
      status: VideoWorkbenchJob['status']
      createdAt: number
      thumbPath?: undefined
      downloadPaths: string[]
      job: VideoWorkbenchJob
    }
  | {
      kind: 'chat_session'
      source: 'deepseek'
      mediaType: 'chat'
      id: string
      title: string
      model: string
      status: 'succeeded'
      createdAt: number
      thumbPath?: undefined
      downloadPaths: string[]
      session: ChatSession
    }

export function canRemove(item: UnifiedHistoryItem) {
  return item.status !== 'running' && !(item.kind === 'video_job' && item.status === 'queued')
}

export function loadIdSet(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

export function saveIdSet(key: string, ids: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(ids))
  } catch {
    // ignore
  }
}

export function formatShortTime(ts: number): string {
  const d = new Date(ts * 1000)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

export function toDayKey(ts: number): string {
  const d = new Date(ts * 1000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function formatDayHeading(dayKey: string): string {
  const [, m, d] = dayKey.split('-')
  return `${Number(m)}月${Number(d)}日`
}

export function sourceLabel(src: UnifiedHistoryItem['source']) {
  switch (src) {
    case 'canvas':
      return '小美画布'
    case 'comfyui':
      return 'ComfyUI'
    case 'video':
      return '视频'
    case 'deepseek':
      return 'DeepSeek'
  }
}

export interface CalendarMonthData {
  year: number
  month: number // 1-12
  label: string
  total: number
  dayKeys: string[]
  cells: Array<{ day: number; key: string; count: number } | null>
}

export function buildCalendarMonths(items: UnifiedHistoryItem[]): CalendarMonthData[] {
  const dayCounts = new Map<string, number>()
  const monthSet = new Set<string>()

  for (const item of items) {
    const key = toDayKey(item.createdAt)
    dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1)
    monthSet.add(key.slice(0, 7))
  }

  // 至少展示最近 3 个月（优先有数据的最近 3 个月，不够用当前月往前补齐）
  const sortedMonths = [...monthSet].sort((a, b) => b.localeCompare(a))
  const now = new Date()
  let yCursor = now.getFullYear()
  let mCursor = now.getMonth() + 1
  while (sortedMonths.length < 3) {
    const ym = `${yCursor}-${String(mCursor).padStart(2, '0')}`
    if (!sortedMonths.includes(ym)) sortedMonths.push(ym)
    mCursor -= 1
    if (mCursor < 1) {
      mCursor = 12
      yCursor -= 1
    }
  }

  return sortedMonths.slice(0, 3).map((ym) => {
    const [yStr, mStr] = ym.split('-')
    const year = Number(yStr)
    const month = Number(mStr)
    const firstWeekday = (new Date(year, month - 1, 1).getDay() + 6) % 7 // 周一=0 .. 周日=6
    const daysInMonth = new Date(year, month, 0).getDate()
    const cells: Array<{ day: number; key: string; count: number } | null> = []
    for (let i = 0; i < firstWeekday; i += 1) cells.push(null)
    let total = 0
    const dayKeys: string[] = []
    for (let day = 1; day <= daysInMonth; day += 1) {
      const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
      const count = dayCounts.get(key) ?? 0
      total += count
      if (count > 0) dayKeys.push(key)
      cells.push({ day, key, count })
    }
    return {
      year,
      month,
      label: `${year}年${month}月`,
      total,
      dayKeys,
      cells,
    }
  })
}
