import { useSettings } from '../globalSettings'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import { previewAnchor, zoomPreview } from './canvasImagePreview'
import {
  IconArrowDown,
  IconArrowUp,
  IconBookmark,
  IconCalendar,
  IconCanvas,
  IconChat,
  IconCheck,
  IconChevronLeft,
  IconChevronRight,
  IconClock,
  IconComfy,
  IconDownload,
  IconFilm,
  IconFolder,
  IconImage,
  IconImageTool,
  IconLayers,
  IconRefresh,
  IconSearch,
  IconStar,
  IconTasks,
  IconTrash,
  IconX,
  IconZoomIn,
  IconZoomOut,
} from '../components/NavIcons'
import { useWorkbench, type Toast } from '../store'
import type { CanvasWorkspace, ChatSession, Task, TaskStatus, VideoWorkbenchJob } from '../types'
import {
  buildCanvasWorkspaceIndex,
  copyImageDataUrlToClipboard,
  assetCleanupIds,
  normalizeFsPath,
} from './assetWorkspaceIndex'
import './AssetHubPanels.css'

type SourceCategory = 'all' | 'deepseek' | 'canvas' | 'comfyui' | 'video'
type MediaTypeFilter = 'all' | 'image' | 'video'
type QuickFilter = 'all' | 'recent7' | 'failed'

const CATEGORY_TABS: Array<{ key: SourceCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'deepseek', label: 'DeepSeek 对话' },
  { key: 'canvas', label: '小美画布' },
  { key: 'comfyui', label: 'ComfyUI 工作台' },
  { key: 'video', label: '视频' },
]

const STATUS_LABEL: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

const RATED_KEY = 'xiaomei-history-rated-ids-v1'
const BOOKMARKED_KEY = 'xiaomei-history-bookmarked-ids-v1'

type UnifiedHistoryItem =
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
      thumbPath?: string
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

function canRemove(item: UnifiedHistoryItem) {
  return item.status !== 'running' && !(item.kind === 'video_job' && item.status === 'queued')
}

function loadIdSet(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    const parsed = raw ? (JSON.parse(raw) as unknown) : []
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function saveIdSet(key: string, ids: string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(ids))
  } catch {
    // ignore
  }
}

function formatShortTime(ts: number): string {
  const d = new Date(ts * 1000)
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  const hh = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${mm}-${dd} ${hh}:${mi}`
}

function toDayKey(ts: number): string {
  const d = new Date(ts * 1000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function formatDayHeading(dayKey: string): string {
  const [, m, d] = dayKey.split('-')
  return `${Number(m)}月${Number(d)}日`
}

function sourceLabel(src: UnifiedHistoryItem['source']) {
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

interface CalendarMonthData {
  year: number
  month: number // 1-12
  label: string
  total: number
  dayKeys: string[]
  cells: Array<{ day: number; key: string; count: number } | null>
}

function buildCalendarMonths(items: UnifiedHistoryItem[]): CalendarMonthData[] {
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

function HistoryMedia({ item, selecting, checked, onActivate }: {
  item: UnifiedHistoryItem
  selecting: boolean
  checked: boolean
  onActivate: () => void
}) {
  const path = item.thumbPath
  const preview = useWorkbench(s => path && s.canvasPreviewCache[path]?.url)
  const original = useWorkbench(s => path && s.imageCache[path])
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const [useOriginal, setUseOriginal] = useState(false)
  const url = useOriginal ? original : preview || original
  const failed = failedUrl === (url || '')

  useEffect(() => {
    if (!path || url || failed) return
    let active = true
    const store = useWorkbench.getState()
    const load = useOriginal ? store.ensureImageUrl : store.ensureCanvasPreview
    void load(path).then(() => {
      const state = useWorkbench.getState()
      if (active && !state.imageCache[path] && (useOriginal || !state.canvasPreviewCache[path])) {
        setFailedUrl('')
      }
    })
    return () => { active = false }
  }, [path, url, useOriginal, failed])

  const error = item.kind === 'image_task' ? item.task.error : item.kind === 'video_job' ? item.job.error : null
  const status = item.status === 'succeeded' ? '' : STATUS_LABEL[item.status]
  const canRetryPreview = failed && item.mediaType === 'image'
  return (
    <button
      type="button"
      className="history-visual-media"
      title={canRetryPreview ? '重新读取本地图片' : error || undefined}
      onClick={(e) => {
        if (selecting) e.stopPropagation()
        if (!selecting && canRetryPreview) {
          setFailedUrl(null)
          return
        }
        onActivate()
      }}
    >
      {selecting && (
        <span className={`hm-check-circle ${checked ? 'is-checked' : ''}`} aria-hidden="true">
          {checked && <IconCheck size={11} />}
        </span>
      )}
      <span className={`history-source-tag ${selecting ? 'is-shifted' : ''}`}>
        {sourceLabel(item.source)}
      </span>
      {url && !failed ? (
        <img src={url} alt="" decoding="async" onError={() => {
          if (!useOriginal && url !== original) setUseOriginal(true)
          else setFailedUrl(url)
        }} />
      ) : item.kind === 'chat_session' ? (
        <IconChat size={26} />
      ) : item.mediaType === 'video' && item.downloadPaths.length ? (
        <IconFilm size={26} />
      ) : (
        <span className="history-media-state">
          {failed ? '预览加载失败' : status || (path ? '加载中…' : '暂无生成结果')}
          {canRetryPreview && !selecting && <small>点击重新加载</small>}
          {!path && error && <small>{error}</small>}
        </span>
      )}
      {url && !failed && item.mediaType === 'image' && (
        <span className="history-drag-hint" title="拖到画布保留原图；拖到外部自动压缩">
          拖到画布 · 拖出自动压缩
        </span>
      )}
    </button>
  )
}

export function HistoryView({ onClose }: { onClose: () => void }) {
  const {
    tasks,
    imageCache,
    canvasPreviewCache,
    ensureImageUrl,
    refreshTasks,
    reuseTaskToDraft,
    refreshAssets,
    importAsset,
    pushToast,
    setTab,
  } = useWorkbench()

  // 抽屉状态
  const [category, setCategory] = useState<SourceCategory>('all')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(24)

  // 管理大模态窗状态
  const [manageOpen, setManageOpen] = useState(false)
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all')
  const [sourceFilter, setSourceFilter] = useState<'all' | 'deepseek' | 'canvas' | 'comfyui'>('all')
  const [projectFilter, setProjectFilter] = useState<'all' | 'comfyui' | 'unassigned' | string>('all')
  const [mediaFilter, setMediaFilter] = useState<MediaTypeFilter>('all')
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc')
  const [dateGroupOpen, setDateGroupOpen] = useState(false)
  const [selectedDays, setSelectedDays] = useState<string[]>([])
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [manageLimit, setManageLimit] = useState(30)
  const [deleting, setDeleting] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const [bookmarking, setBookmarking] = useState(false)
  const [retrying, setRetrying] = useState<string[]>([])
  const [feedback, setFeedback] = useState<Omit<Toast, 'id'> | null>(null)

  // 关联数据
  const [videoJobs, setVideoJobs] = useState<VideoWorkbenchJob[]>([])
  const [chatSessions, setChatSessions] = useState<ChatSession[]>([])
  const [workspace, setWorkspace] = useState<CanvasWorkspace | null>(null)
  const [historyRevision, setHistoryRevision] = useState(0)
  const [ratedIds, setRatedIds] = useState<string[]>(() => loadIdSet(RATED_KEY))
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() => loadIdSet(BOOKMARKED_KEY))

  // 专业全屏预览灯箱状态
  const [lightboxList, setLightboxList] = useState<Array<{ id: string; path: string; title: string }>>([])
  const [lightboxIndex, setLightboxIndex] = useState(0)
  const [lightboxView, setLightboxView] = useState({ zoom: 1, x: 0, y: 0 })
  const zoom = lightboxView.zoom
  const pan = lightboxView
  const lightboxCanvasRef = useRef<HTMLDivElement>(null)
  const lightboxImgRef = useRef<HTMLImageElement>(null)
  const draggingRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)

  const manageDialogRef = useRef<HTMLDialogElement>(null)
  const lightboxDialogRef = useRef<HTMLDialogElement>(null)
  const manageDismiss = useDialogLightDismiss()
  const lightboxDismiss = useDialogLightDismiss()

  const cards = useSettings(p => p.cards)
  const notify = useCallback((message: Omit<Toast, 'id'>) => {
    if (manageDialogRef.current?.open) setFeedback(message)
    else pushToast(message)
  }, [pushToast])

  useEffect(() => {
    let active = true
    void Promise.allSettled([
      api.listVideoJobs(),
      api.listChatSessions(),
      api.getCanvasWorkspace(),
    ]).then(([vJobs, sessions, ws]) => {
      if (!active) return
      if (vJobs.status === 'fulfilled') setVideoJobs(vJobs.value)
      if (sessions.status === 'fulfilled') setChatSessions(sessions.value)
      if (ws.status === 'fulfilled') setWorkspace(ws.value)
      const failure = [vJobs, sessions, ws].find(result => result.status === 'rejected')
      if (failure) notify({ title: '部分历史记录读取失败', body: String(failure.reason), tone: 'error' })
    })
    return () => {
      active = false
    }
  }, [historyRevision, notify])

  // Downloads continue without a mounted canvas. Read local progress only.
  useEffect(() => {
    if (!videoJobs.some(job => job.status === 'running' || job.status === 'queued')) return
    let active = true
    let timer: number
    async function refreshVideos() {
      try {
        const jobs = await api.listVideoJobs()
        if (active) setVideoJobs(jobs)
      } catch {
        if (active) timer = window.setTimeout(refreshVideos, 10000)
      }
    }
    timer = window.setTimeout(refreshVideos, 5000)
    return () => { active = false; window.clearTimeout(timer) }
  }, [videoJobs])

  // 同步管理大模态窗 <dialog>
  useEffect(() => {
    const dlg = manageDialogRef.current
    if (!dlg) return
    if (manageOpen && !dlg.open) dlg.showModal()
    if (!manageOpen && dlg.open) dlg.close()
  }, [manageOpen])

  // 同步灯箱 <dialog>
  const activeLightbox = lightboxList[lightboxIndex] ?? null
  useEffect(() => {
    const dlg = lightboxDialogRef.current
    if (!dlg) return
    if (activeLightbox && !dlg.open) dlg.showModal()
    if (!activeLightbox && dlg.open) dlg.close()
  }, [activeLightbox])

  useEffect(() => {
    const canvas = lightboxCanvasRef.current
    if (!canvas || !activeLightbox) return
    function handleWheel(event: WheelEvent) {
      if (!event.deltaY || !lightboxImgRef.current) return
      event.preventDefault()
      const anchor = previewAnchor(lightboxImgRef.current, event.clientX, event.clientY, true)
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
      setLightboxView((current) => zoomPreview(current, factor, 4, anchor, 0.25))
    }
    canvas.addEventListener('wheel', handleWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', handleWheel)
  }, [activeLightbox])

  // 加载灯箱原图
  useEffect(() => {
    if (activeLightbox?.path) {
      void ensureImageUrl(activeLightbox.path)
    }
  }, [activeLightbox?.path, ensureImageUrl])

  const workspaceIndex = useMemo(() => buildCanvasWorkspaceIndex(workspace), [workspace])

  const unified = useMemo<UnifiedHistoryItem[]>(() => {
    const items: UnifiedHistoryItem[] = []
    for (const t of tasks) {
      const isComfy = t.model.toLowerCase().includes('comfy')
      items.push({
        kind: 'image_task',
        source: isComfy ? 'comfyui' : 'canvas',
        mediaType: t.kind === 'video' ? 'video' : 'image',
        id: `task:${t.id}`,
        title: t.prompt || '未命名生图任务',
        model: t.model,
        status: t.status,
        createdAt: t.createdAt,
        thumbPath: t.kind === 'video' ? undefined : t.resultPaths[0],
        downloadPaths: [...t.resultPaths, ...(t.svgPaths ?? [])],
        task: t,
      })
    }
    for (const j of videoJobs) {
      items.push({
        kind: 'video_job',
        source: 'video',
        mediaType: 'video',
        id: `video:${j.id}`,
        title: `${j.groupName} · ${j.prompt}`,
        model: j.model,
        status: j.status,
        createdAt: j.createdAt,
        thumbPath: j.imagePaths[0],
        downloadPaths: j.resultPath ? [j.resultPath] : [],
        job: j,
      })
    }
    for (const s of chatSessions) {
      items.push({
        kind: 'chat_session',
        source: 'deepseek',
        mediaType: 'chat',
        id: `chat:${s.id}`,
        title: s.title || '新会话',
        model: s.model || 'DeepSeek',
        status: 'succeeded',
        createdAt: s.updatedAt,
        downloadPaths: [],
        session: s,
      })
    }
    return items.sort((a, b) => b.createdAt - a.createdAt)
  }, [tasks, videoJobs, chatSessions])

  // 判断某条历史属于哪个项目文件夹
  const itemProjectIds = useCallback(
    (item: UnifiedHistoryItem): string[] => {
      if (item.source === 'comfyui') return ['comfyui']
      if (!item.thumbPath) return []
      const links = workspaceIndex.pathToCanvases.get(normalizeFsPath(item.thumbPath))
      if (!links?.length) return []
      return [...new Set(links.map((l) => l.folderId))]
    },
    [workspaceIndex],
  )

  // 抽屉视图可见列表
  const drawerVisible = useMemo(() => {
    const q = query.trim().toLowerCase()
    return unified.filter((item) => {
      if (category !== 'all' && item.source !== category) return false
      if (!q) return true
      return item.title.toLowerCase().includes(q) || item.model.toLowerCase().includes(q)
    })
  }, [unified, category, query])

  // 管理大窗左侧统计（按统一数据即时计算）
  const [sevenDaysAgo] = useState(() => Math.floor(Date.now() / 1000) - 7 * 86400)
  const manageCounts = useMemo(() => {
    let recent7 = 0
    let failed = 0
    let deepseek = 0
    let canvas = 0
    let comfyui = 0
    let unassigned = 0
    const byProject = new Map<string, number>()

    for (const item of unified) {
      if (item.createdAt >= sevenDaysAgo) recent7 += 1
      if (item.status === 'failed') failed += 1
      if (item.source === 'deepseek') deepseek += 1
      if (item.source === 'canvas') canvas += 1
      if (item.source === 'comfyui') comfyui += 1
      const pids = itemProjectIds(item)
      if (pids.length === 0) {
        unassigned += 1
      } else {
        for (const pid of pids) {
          byProject.set(pid, (byProject.get(pid) ?? 0) + 1)
        }
      }
    }
    return {
      total: unified.length,
      recent7,
      failed,
      deepseek,
      canvas,
      comfyui,
      unassigned,
      byProject,
    }
  }, [unified, sevenDaysAgo, itemProjectIds])

  // 管理大窗未按日期勾选过滤前的基准集（供多月日历渲染准确红蓝圆点与每日条数）
  const manageBaseFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return unified.filter((item) => {
      if (quickFilter === 'recent7' && item.createdAt < sevenDaysAgo) return false
      if (quickFilter === 'failed' && item.status !== 'failed') return false
      if (sourceFilter !== 'all' && item.source !== sourceFilter) return false
      if (mediaFilter === 'image' && item.mediaType !== 'image') return false
      if (mediaFilter === 'video' && item.mediaType !== 'video') return false
      if (projectFilter !== 'all') {
        const pids = itemProjectIds(item)
        if (projectFilter === 'unassigned') {
          if (pids.length > 0) return false
        } else if (!pids.includes(projectFilter)) {
          return false
        }
      }
      if (!q) return true
      return item.title.toLowerCase().includes(q) || item.model.toLowerCase().includes(q)
    })
  }, [unified, query, quickFilter, sevenDaysAgo, sourceFilter, mediaFilter, projectFilter, itemProjectIds])

  const calendarMonths = useMemo(() => buildCalendarMonths(manageBaseFiltered), [manageBaseFiltered])

  const manageVisible = useMemo(() => {
    const daySet = selectedDays.length > 0 ? new Set(selectedDays) : null
    const list = daySet
      ? manageBaseFiltered.filter((item) => daySet.has(toDayKey(item.createdAt)))
      : manageBaseFiltered
    return [...list].sort((a, b) =>
      sortOrder === 'desc' ? b.createdAt - a.createdAt : a.createdAt - b.createdAt,
    )
  }, [manageBaseFiltered, selectedDays, sortOrder])

  // 按天分组数据（开启日期分组时渲染）
  const groupedByDay = useMemo(() => {
    const groups = new Map<string, { items: UnifiedHistoryItem[]; visibleCount: number }>()
    if (dateGroupOpen) {
      for (const [index, item] of manageVisible.entries()) {
        const day = toDayKey(item.createdAt)
        let group = groups.get(day)
        if (!group) {
          if (index >= manageLimit) break
          group = { items: [], visibleCount: 0 }
          groups.set(day, group)
        }
        group.items.push(item)
        if (index < manageLimit) group.visibleCount++
      }
    }
    return [...groups.entries()]
  }, [dateGroupOpen, manageVisible, manageLimit])

  function refreshAll() {
    setFeedback(null)
    void refreshTasks()
    setHistoryRevision(current => current + 1)
  }

  function toggleSelect(id: string) {
    setSelectedIds((curr) => (curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id]))
  }

  function toggleDay(dayKey: string) {
    setSelectedDays((curr) =>
      curr.includes(dayKey) ? curr.filter((d) => d !== dayKey) : [...curr, dayKey],
    )
  }

  function toggleMonthDays(monthData: CalendarMonthData) {
    if (!monthData.dayKeys.length) return
    const allChosen = monthData.dayKeys.every((d) => selectedDays.includes(d))
    if (allChosen) {
      setSelectedDays((curr) => curr.filter((d) => !monthData.dayKeys.includes(d)))
    } else {
      setSelectedDays((curr) => [...new Set([...curr, ...monthData.dayKeys])])
    }
  }

  function selectWholeDayItems(items: UnifiedHistoryItem[]) {
    setSelectMode(true)
    const ids = items.map((i) => i.id)
    const allChecked = ids.every((id) => selectedIds.includes(id))
    if (allChecked) {
      setSelectedIds((curr) => curr.filter((id) => !ids.includes(id)))
    } else {
      setSelectedIds((curr) => [...new Set([...curr, ...ids])])
    }
  }

  const selected = new Set(selectedIds)
  const selectedItems = manageVisible.filter(item => selected.has(item.id))

  async function removeHistory(items: UnifiedHistoryItem[], bulk = false) {
    if (deleting || !items.length) return
    const targets = items.filter(canRemove)
    if (!targets.length) {
      notify({ title: '无法移除', body: '请先取消正在处理的任务。', tone: 'error' })
      return
    }
    const skipped = items.length - targets.length
    const skipText = skipped ? `已跳过 ${skipped} 条正在处理的任务。` : ''
    if (bulk && !window.confirm(`确定从历史记录中移除选中的 ${targets.length} 条记录吗？${skipText}`)) return
    setDeleting(true)
    setFeedback(null)
    const removed = new Set<string>()
    let firstError = ''
    try {
      for (const item of targets) {
        try {
          if (item.kind === 'image_task') await api.deleteTask(item.task.id)
          else if (item.kind === 'video_job') await api.deleteVideoWorkbenchJob(item.job.id)
          else await api.deleteChatSession(item.session.id)
          removed.add(item.id)
        } catch (error) {
          firstError ||= String(error)
        }
      }
      setVideoJobs(curr => curr.filter(job => !removed.has(`video:${job.id}`)))
      setChatSessions(curr => curr.filter(session => !removed.has(`chat:${session.id}`)))
      setSelectedIds(curr => curr.filter(id => !removed.has(id)))
      if (targets.some(item => item.kind === 'image_task')) await refreshTasks()
      const failed = targets.length - removed.size
      if (bulk && !failed && !skipped) {
        setSelectedIds([])
        setSelectMode(false)
      }
      if (bulk || failed) notify({
        title: `已移除 ${removed.size} 条记录`,
        body: skipText + (failed ? `${failed} 条移除失败。${firstError}` : ''),
        tone: failed ? 'error' : 'success',
      })
    } finally {
      setDeleting(false)
    }
  }

  async function handleCleanUnreferencedFiles() {
    if (cleaning) return
    setCleaning(true)
    setFeedback(null)
    try {
      const { assets, draft } = useWorkbench.getState()
      const ids = assetCleanupIds(assets, draft.referencePaths)
      const candidates = await api.listUnreferencedAssets(ids)
      if (!manageDialogRef.current?.open) return
      if (!candidates.length) {
        notify({ title: '没有未引用文件', body: '', tone: 'success' })
        return
      }
      if (!window.confirm(`将 ${candidates.length} 个未引用文件移入素材回收站吗？可随时恢复。`)) return
      const count = await api.trashUnreferencedAssets(candidates)
      await refreshAssets()
      notify({ title: `已将 ${count} 个文件移入素材回收站`, body: count < candidates.length
        ? `另有 ${candidates.length - count} 个文件状态已变化，已跳过。` : '', tone: 'success' })
    } catch (error) {
      notify({ title: '清理未完成', body: String(error), tone: 'error' })
    } finally {
      setCleaning(false)
    }
  }

  function openLightboxFor(item: UnifiedHistoryItem, listSource: UnifiedHistoryItem[]) {
    if (!item.thumbPath) return
    const previewables = listSource
      .filter((u): u is UnifiedHistoryItem & { thumbPath: string } => Boolean(u.thumbPath))
      .map((u) => ({ id: u.id, path: u.thumbPath, title: u.title }))
    const idx = Math.max(0, previewables.findIndex((p) => p.id === item.id))
    setLightboxList(previewables)
    setLightboxIndex(idx)
    setLightboxView({ zoom: 1, x: 0, y: 0 })
  }

  function stepLightbox(delta: number) {
    if (lightboxList.length <= 1) return
    setLightboxIndex((curr) => (curr + delta + lightboxList.length) % lightboxList.length)
    setLightboxView({ zoom: 1, x: 0, y: 0 })
  }

  async function handleCopyImage(path?: string) {
    if (!path) return
    await ensureImageUrl(path)
    const dataUrl = useWorkbench.getState().imageCache[path]
    if (!dataUrl) {
      notify({ title: '无法读取原图', body: '请检查原文件是否存在。', tone: 'error' })
      return
    }
    const ok = await copyImageDataUrlToClipboard(dataUrl)
    notify({
      title: ok ? '已复制图片' : '复制图片失败',
      body: ok ? '可直接粘贴到画布或外部软件' : '请检查系统剪贴板权限',
      tone: ok ? 'success' : 'error',
    })
  }

  async function handleBookmarkItem(item: UnifiedHistoryItem) {
    if (bookmarking) return
    const already = bookmarkedIds.includes(item.id)
    if (!already && item.kind === 'image_task' && item.task.resultPaths[0]) {
      setBookmarking(true)
      const imported = await importAsset({ path: item.task.resultPaths[0], folder: '灵感收藏' })
      setBookmarking(false)
      if (!imported) {
        notify({ title: '收藏失败', body: useWorkbench.getState().bannerError ?? '无法读取生成结果。', tone: 'error' })
        return
      }
    }
    const next = already
      ? bookmarkedIds.filter((x) => x !== item.id)
      : [...bookmarkedIds, item.id]
    setBookmarkedIds(next)
    saveIdSet(BOOKMARKED_KEY, next)
    notify({ title: already ? '已取消灵感收藏' : '已收藏', body: !already && item.kind === 'image_task' && item.task.resultPaths.length
      ? '已加入素材库「灵感收藏」文件夹' : '', tone: 'success' })
  }

  async function retryHistoryItem(item: UnifiedHistoryItem) {
    setRetrying(current => [...current, item.id])
    try {
      if (item.kind === 'image_task') {
        await api.retryTask(item.task.id)
        await refreshTasks()
      } else if (item.kind === 'video_job') {
        const updated = await api.retryVideoWorkbenchJob(item.job.id)
        setVideoJobs(current => current.map(job => job.id === updated.id ? updated : job))
      }
    } catch (error) {
      notify({ title: '重试失败', body: String(error), tone: 'error' })
    } finally {
      setRetrying(current => current.filter(id => id !== item.id))
    }
  }

  function handleRateItem(item: UnifiedHistoryItem) {
    const next = ratedIds.includes(item.id)
      ? ratedIds.filter((x) => x !== item.id)
      : [...ratedIds, item.id]
    setRatedIds(next)
    saveIdSet(RATED_KEY, next)
  }

  function renderHistoryCard(
    item: UnifiedHistoryItem,
    listSource: UnifiedHistoryItem[],
    isManageView: boolean,
    index: number,
  ) {
    const checked = selected.has(item.id)
    const isBookmarked = bookmarkedIds.includes(item.id)
    const reuse = item.kind === 'image_task' && item.mediaType === 'image' && !item.task.resultPaths.length
    const bookmarkLabel = reuse ? '复用生成参数' : isBookmarked ? '取消灵感收藏' : '收藏到灵感库'
    const retry = item.status === 'failed' || (item.kind === 'image_task' && item.status === 'cancelled')
    const isRated = ratedIds.includes(item.id)
    const deferClass = isManageView && index >= 10 ? 'hm-card-deferred' : ''

    return (
      <li
        key={item.id}
        className={`history-visual-card ${checked && selectMode && isManageView ? 'selected' : ''} ${isManageView && selectMode ? 'is-selectable' : ''} ${deferClass}`}
        onClick={() => {
          if (isManageView && selectMode) {
            toggleSelect(item.id)
          }
        }}
      >
        <HistoryMedia
          key={item.thumbPath}
          item={item}
          selecting={isManageView && selectMode}
          checked={checked}
          onActivate={() => {
            if (isManageView && selectMode) {
              toggleSelect(item.id)
              return
            }
            if (item.kind === 'chat_session') {
              setManageOpen(false)
              onClose()
              setTab('deepseek')
              return
            }
            if (item.mediaType === 'video' && item.downloadPaths.length) {
              void api.openCanvasFile(item.downloadPaths[0])
            } else if (item.thumbPath) {
              openLightboxFor(item, listSource)
            }
          }}
        />

        <p className="history-visual-title" title={item.title}>
          {item.title}
        </p>
        <div className="history-visual-meta">
          {formatShortTime(item.createdAt)} · {item.model}
          {item.thumbPath && item.status !== 'succeeded' ? ` · ${STATUS_LABEL[item.status]}` : ''}
        </div>

        <div
          className="history-visual-actions"
          onClick={(e) => {
            if (isManageView && selectMode) e.stopPropagation()
          }}
        >
          <button
            type="button"
            className="history-icon-act"
            title="预览"
            aria-label="预览"
            disabled={item.kind !== 'chat_session' && !item.thumbPath && !(item.mediaType === 'video' && item.downloadPaths.length)}
            onClick={() => {
              if (item.kind === 'chat_session') {
                setManageOpen(false)
                onClose()
                setTab('deepseek')
              } else if (item.mediaType === 'video' && item.downloadPaths.length) {
                void api.openCanvasFile(item.downloadPaths[0])
              } else {
                openLightboxFor(item, listSource)
              }
            }}
          >
            <IconImageTool tool="expand" size={13} />
          </button>

          <button
            type="button"
            className="history-icon-act"
            title={item.kind === 'image_task' && item.task.svgPaths?.length ? '下载 SVG 和 PNG 预览' : '下载'}
            aria-label={item.kind === 'image_task' && item.task.svgPaths?.length ? '下载 SVG 和 PNG 预览' : '下载'}
            disabled={item.downloadPaths.length === 0}
            onClick={() => void api.saveCanvasFiles(item.downloadPaths)}
          >
            <IconDownload size={13} />
          </button>

          <button
            type="button"
            className="history-icon-act"
            title="复制图片"
            aria-label="复制图片"
            disabled={item.kind === 'chat_session' || !item.thumbPath}
            onClick={() => void handleCopyImage(item.thumbPath)}
          >
            <IconImage size={13} />
          </button>

          <button
            type="button"
            className="history-icon-act"
            title="复制提示词"
            aria-label="复制提示词"
            onClick={() => {
              const text = item.kind === 'video_job' ? item.job.prompt : item.title
              void navigator.clipboard.writeText(text).then(() => {
                notify({
                  title: '已复制提示词',
                  body: text.slice(0, 48),
                  tone: 'success',
                })
              }, error => notify({ title: '复制提示词失败', body: String(error), tone: 'error' }))
            }}
          >
            <IconImageTool tool="copy" size={13} />
          </button>

          <button
            type="button"
            className={`history-icon-act ${isBookmarked ? 'is-marked' : ''}`}
            title={bookmarkLabel}
            aria-label={bookmarkLabel}
            disabled={bookmarking}
            onClick={() => reuse ? reuseTaskToDraft(item.task) : void handleBookmarkItem(item)}
          >
            {reuse ? <IconImageTool tool="copy" size={13} /> : <IconBookmark size={13} filled={isBookmarked} />}
          </button>

          <button
            type="button"
            className={`history-icon-act ${isRated ? 'is-starred' : ''}`}
            title={retry ? '重试任务' : '质量评价'}
            aria-label={retry ? '重试任务' : '质量评价'}
            disabled={retrying.includes(item.id)}
            onClick={() => retry ? void retryHistoryItem(item) : handleRateItem(item)}
          >
            {retry ? <IconRefresh size={13} /> : <IconStar size={13} filled={isRated} />}
          </button>

          <button
            type="button"
            className="history-icon-act danger"
            title="从历史记录移除"
            aria-label="从历史记录移除"
            disabled={deleting || retrying.includes(item.id) || !canRemove(item)}
            onClick={() => void removeHistory([item])}
          >
            <IconTrash size={13} />
          </button>
        </div>
      </li>
    )
  }

  const lightboxUrl = activeLightbox
    ? (imageCache[activeLightbox.path] ?? canvasPreviewCache[activeLightbox.path]?.url)
    : undefined

  return (
    <div className="page-container history-workspace">
      {/* 1. 左侧 370px 历史记录抽屉 */}
      <header className="card history-heading">
        <button
          type="button"
          className="btn small history-close"
          aria-label="关闭历史记录"
          onClick={onClose}
        >
          ×
        </button>
        <div>
          <h1>
            <IconClock size={20} /> 历史记录
          </h1>
          <p className="muted">
            查看、下载和管理所有生成图片和视频；图片拖到画布保留原图，拖到外部会自动压缩。
          </p>
        </div>

        <label className="am-search-input-wrap" style={{ width: '100%' }}>
          <IconSearch size={14} />
          <input
            type="search"
            aria-label="搜索历史记录"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setLimit(24)
            }}
            placeholder="搜索提示词或模型"
          />
        </label>

        <div className="row between" style={{ marginTop: 2 }}>
          <button
            type="button"
            className="btn small primary history-manage-entry"
            title="进入历史记录管理"
            onClick={() => {
              setManageOpen(true)
              setSelectMode(false)
              setSelectedIds([])
            }}
          >
            <IconTasks size={13} /> 管理历史
          </button>
          <button
            type="button"
            className="btn small history-refresh"
            title="刷新历史记录"
            onClick={() => void refreshAll()}
          >
            <IconRefresh size={13} /> 刷新
          </button>
        </div>
      </header>

      <div className="history-filters">
        <div className="segmented" aria-label="历史记录分类">
          {CATEGORY_TABS.map((c) => (
            <button
              key={c.key}
              type="button"
              className={category === c.key ? 'active' : ''}
              aria-pressed={category === c.key}
              onClick={() => {
                setCategory(c.key)
                setLimit(24)
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <section className="card history-results">
        {drawerVisible.length === 0 ? (
          <div className="nx-desktop-empty">
            <IconClock size={26} />
            <span>当前分类下暂无历史记录</span>
          </div>
        ) : (
          <ul className="history-card-grid" style={cards ? { gridTemplateColumns: "minmax(0, 1fr)" } : undefined}>
            {drawerVisible.slice(0, limit).map((item, idx) =>
              renderHistoryCard(item, drawerVisible, false, idx),
            )}
          </ul>
        )}
      </section>

      {drawerVisible.length > limit && (
        <button
          type="button"
          className="btn history-more"
          onClick={() => setLimit((current) => current + 24)}
        >
          加载更多
        </button>
      )}

      {/* 2.「历史记录管理」全量居中模态工作台（原生 <dialog closedby="any">） */}
      <dialog
        ref={manageDialogRef}
        className="hm-modal-dialog"
        aria-labelledby="hm-modal-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            // 阻止 Escape 冒泡到外层 .history-overlay，关闭管理大窗时保留底层 370px 抽屉
            e.stopPropagation()
          }
        }}
        onClose={() => {
          setManageOpen(false)
          setFeedback(null)
          setSelectMode(false)
          setSelectedIds([])
        }}
        onPointerDown={manageDismiss.onPointerDown}
        onPointerUp={manageDismiss.onPointerUp}
      >
        <div className="hm-modal-shell">
          {/* 左栏筛选导航（196px） */}
          <aside className="hm-modal-sidebar" aria-label="历史筛选导航">
            <div className="hm-sidebar-title">历史记录管理</div>

            <div className="hm-sidebar-scroll">
              <div className="hm-side-group">
                <div className="hm-side-group-label">快速筛选</div>
                <button
                  type="button"
                  className={`hm-side-item ${quickFilter === 'all' && sourceFilter === 'all' && projectFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => {
                    setQuickFilter('all')
                    setSourceFilter('all')
                    setProjectFilter('all')
                  }}
                >
                  <span className="hm-side-item-left"><IconLayers size={13} /> 全部记录</span>
                  <span className="hm-side-count">{manageCounts.total}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${quickFilter === 'recent7' ? 'is-active' : ''}`}
                  onClick={() => setQuickFilter((v) => (v === 'recent7' ? 'all' : 'recent7'))}
                >
                  <span className="hm-side-item-left"><IconClock size={13} /> 最近 7 天</span>
                  <span className="hm-side-count">{manageCounts.recent7}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${quickFilter === 'failed' ? 'is-active' : ''}`}
                  onClick={() => setQuickFilter((v) => (v === 'failed' ? 'all' : 'failed'))}
                >
                  <span className="hm-side-item-left"><IconX size={13} /> 生成失败</span>
                  <span className="hm-side-count">{manageCounts.failed}</span>
                </button>
              </div>

              <div className="hm-side-group">
                <div className="hm-side-group-label">按来源</div>
                <button
                  type="button"
                  className={`hm-side-item ${sourceFilter === 'deepseek' ? 'is-active' : ''}`}
                  onClick={() => setSourceFilter((v) => (v === 'deepseek' ? 'all' : 'deepseek'))}
                >
                  <span className="hm-side-item-left"><IconChat size={13} /> DeepSeek 对话</span>
                  <span className="hm-side-count">{manageCounts.deepseek}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${sourceFilter === 'canvas' ? 'is-active' : ''}`}
                  onClick={() => setSourceFilter((v) => (v === 'canvas' ? 'all' : 'canvas'))}
                >
                  <span className="hm-side-item-left"><IconCanvas size={13} /> 小美画布</span>
                  <span className="hm-side-count">{manageCounts.canvas}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${sourceFilter === 'comfyui' ? 'is-active' : ''}`}
                  onClick={() => setSourceFilter((v) => (v === 'comfyui' ? 'all' : 'comfyui'))}
                >
                  <span className="hm-side-item-left"><IconComfy size={13} /> ComfyUI 工作台</span>
                  <span className="hm-side-count">{manageCounts.comfyui}</span>
                </button>
              </div>

              <div className="hm-side-group">
                <div className="hm-side-group-label">按项目</div>
                <button
                  type="button"
                  className={`hm-side-item ${projectFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => setProjectFilter('all')}
                >
                  <span className="hm-side-item-left"><IconLayers size={13} /> 全部项目</span>
                  <span className="hm-side-count">{manageCounts.total}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${projectFilter === 'comfyui' ? 'is-active' : ''}`}
                  onClick={() => setProjectFilter('comfyui')}
                >
                  <span className="hm-side-item-left"><IconComfy size={13} /> ComfyUI 工作台</span>
                  <span className="hm-side-count">{manageCounts.comfyui}</span>
                </button>
                {workspaceIndex.projects.map((proj) => (
                  <button
                    key={proj.id}
                    type="button"
                    className={`hm-side-item ${projectFilter === proj.id ? 'is-active' : ''}`}
                    onClick={() => setProjectFilter(proj.id)}
                  >
                    <span className="hm-side-item-left" title={proj.title}>
                      <IconFolder size={13} />
                      <span className="hm-side-ellipsis">{proj.title}</span>
                    </span>
                    <span className="hm-side-count">{manageCounts.byProject.get(proj.id) ?? 0}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className={`hm-side-item ${projectFilter === 'unassigned' ? 'is-active' : ''}`}
                  onClick={() => setProjectFilter('unassigned')}
                >
                  <span className="hm-side-item-left"><IconFolder size={13} /> 未归属项目</span>
                  <span className="hm-side-count">{manageCounts.unassigned}</span>
                </button>
              </div>
            </div>

            <p className="hm-sidebar-foot">
              图片可拖到画布继续使用，拖到外部应用会自动压缩副本。
            </p>
          </aside>

          {/* 右栏主视图 */}
          <div className="hm-modal-main">
            {/* 顶栏 */}
            <header className="hm-modal-header">
              <div className="hm-modal-title-group">
                <h1 id="hm-modal-title">
                  <span className="hm-title-icon"><IconClock size={18} /></span>
                  <span>历史记录管理</span>
                </h1>
                {feedback ? (
                  <p className={feedback.tone === 'error' ? 'error-line' : 'muted'} role={feedback.tone === 'error' ? 'alert' : 'status'}>
                    {feedback.title} {feedback.body}
                  </p>
                ) : <p className="muted">查看、下载并批量整理所有生成图片和视频。</p>}
              </div>

              <label className="am-search-input-wrap hm-modal-search">
                <IconSearch size={14} />
                <input
                  type="search"
                  aria-label="在历史记录管理中搜索"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setManageLimit(30)
                  }}
                  placeholder="搜索提示词或模型"
                />
              </label>

              <button
                type="button"
                className="hm-modal-close-btn"
                aria-label="关闭历史记录管理"
                onClick={() => manageDialogRef.current?.close()}
              >
                <IconX size={16} />
              </button>
            </header>

            {/* 工具栏行 */}
            <div className="hm-toolbar-row">
              <div className="hm-toolbar-left">
                <div className="hm-media-segmented" role="group" aria-label="媒体类型筛选">
                  {(
                    [
                      ['all', '全部'],
                      ['image', '图片'],
                      ['video', '视频'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={mediaFilter === key ? 'active' : ''}
                      aria-pressed={mediaFilter === key}
                      onClick={() => setMediaFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {selectMode ? (
                  <div className="hm-selection-bar" role="group" aria-label="批量选择操作">
                    <button
                      type="button"
                      className="btn small is-pressed"
                      onClick={() => {
                        setSelectMode(false)
                        setSelectedIds([])
                      }}
                    >
                      <IconCheck size={12} /> 选择模式
                    </button>
                    <span className="hm-selection-count">已选 {selectedItems.length} 个</span>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setSelectedIds(manageVisible.map((i) => i.id))}
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      disabled={deleting || !selectedItems.length}
                      onClick={() => void removeHistory(selectedItems, true)}
                    >
                      <IconTrash size={12} /> 删除所选
                    </button>
                    <button
                      type="button"
                      className="btn small dark-run"
                      onClick={() => {
                        setSelectMode(false)
                        setSelectedIds([])
                      }}
                    >
                      完成
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setSelectMode(true)
                      setSelectedIds([])
                    }}
                  >
                    <IconCheck size={12} /> 选择模式
                  </button>
                )}

                <button
                  type="button"
                  className="btn small"
                  title="把图片空间中不再被历史记录、画布或素材收藏引用的文件移入回收站（可恢复）"
                  disabled={cleaning || deleting}
                  onClick={() => void handleCleanUnreferencedFiles()}
                >
                  <IconImageTool tool="eraser" size={13} /> {cleaning ? '正在核对素材…' : '清理未引用文件'}
                </button>
              </div>

              <div className="hm-toolbar-right">
                <span className="hm-sort-label">生成日期</span>
                <div className="hm-sort-toggle" role="group" aria-label="按生成日期排序">
                  <button
                    type="button"
                    className={sortOrder === 'asc' ? 'active' : ''}
                    title="按生成日期升序"
                    aria-label="按生成日期升序"
                    onClick={() => setSortOrder('asc')}
                  >
                    <IconArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className={sortOrder === 'desc' ? 'active' : ''}
                    title="按生成日期降序"
                    aria-label="按生成日期降序"
                    onClick={() => setSortOrder('desc')}
                  >
                    <IconArrowDown size={13} />
                  </button>
                </div>

                <button
                  type="button"
                  className={`btn small ${dateGroupOpen ? 'is-teal-active' : ''}`}
                  aria-pressed={dateGroupOpen}
                  onClick={() => setDateGroupOpen((v) => !v)}
                >
                  <IconCalendar size={13} /> 日期分组
                </button>

                <button
                  type="button"
                  className="btn small"
                  onClick={() => void refreshAll()}
                >
                  <IconRefresh size={13} /> 刷新
                </button>
              </div>
            </div>

            {/* 可滚动主体（多月日历 + 5 列网格 / 按日分组网格） */}
            <div className="hm-modal-scroll">
              {dateGroupOpen && (
                <section className="hm-calendar-panel" aria-label="按日期筛选">
                  <div className="hm-calendar-head">
                    <div className="row" style={{ gap: '0.75rem' }}>
                      <strong className="row" style={{ gap: '0.35rem' }}>
                        <IconCalendar size={14} /> 日期选择
                      </strong>
                      <span className="hm-legend-item"><i className="is-has" /> 有生图</span>
                      <span className="hm-legend-item"><i className="is-none" /> 无生图</span>
                    </div>
                    <div className="row" style={{ gap: '0.55rem' }}>
                      <small className="muted">点击日期选中当天全部记录，可多选</small>
                      <button
                        type="button"
                        className="btn small"
                        disabled={selectedDays.length === 0}
                        onClick={() => setSelectedDays([])}
                      >
                        清空选择
                      </button>
                    </div>
                  </div>

                  <div className="hm-calendar-months">
                    {calendarMonths.map((m) => (
                      <div key={m.label} className="hm-month-card">
                        <div className="hm-month-head">
                          <div>
                            <strong>{m.label}</strong>
                            <small className="muted"> {m.total} 条</small>
                          </div>
                          <button
                            type="button"
                            className="btn small"
                            disabled={m.dayKeys.length === 0}
                            onClick={() => toggleMonthDays(m)}
                          >
                            全选本月
                          </button>
                        </div>

                        <div className="hm-week-header">
                          {['一', '二', '三', '四', '五', '六', '日'].map((w) => (
                            <span key={w}>{w}</span>
                          ))}
                        </div>

                        <div className="hm-month-grid">
                          {m.cells.map((cell, idx) => {
                            if (!cell) return <span key={`empty-${idx}`} className="hm-day-empty" />
                            const isPicked = selectedDays.includes(cell.key)
                            const hasData = cell.count > 0
                            return (
                              <button
                                key={cell.key}
                                type="button"
                                disabled={!hasData}
                                className={`hm-day-cell ${hasData ? 'has-data' : ''} ${isPicked ? 'is-picked' : ''}`}
                                onClick={() => toggleDay(cell.key)}
                              >
                                <span className="hm-day-num">{cell.day}</span>
                                {hasData && <span className="hm-day-count">{cell.count}</span>}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {!manageOpen ? null : manageVisible.length === 0 ? (
                <div className="nx-desktop-empty">
                  <IconClock size={28} />
                  <span>当前筛选条件下暂无历史记录</span>
                </div>
              ) : dateGroupOpen ? (
                <div className="hm-day-groups">
                  {groupedByDay.map(([dayKey, { items, visibleCount }]) => (
                    <section key={dayKey} className="hm-day-section">
                      <div className="hm-day-section-head">
                        <div className="row" style={{ gap: '0.45rem' }}>
                          <IconCalendar size={14} />
                          <strong>{formatDayHeading(dayKey)}</strong>
                          <small className="muted">{items.length} 条</small>
                        </div>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => selectWholeDayItems(items)}
                        >
                          <IconCheck size={12} /> 选择本日
                        </button>
                      </div>
                      <ul className="hm-card-grid-5">
                        {items.slice(0, visibleCount).map((item, idx) => renderHistoryCard(item, manageVisible, true, idx))}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : (
                <ul className="hm-card-grid-5">
                  {manageVisible.slice(0, manageLimit).map((item, idx) =>
                    renderHistoryCard(item, manageVisible, true, idx),
                  )}
                </ul>
              )}

              {manageVisible.length > manageLimit && (
                <div className="hm-load-more-wrap">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setManageLimit((c) => c + 30)}
                  >
                    加载更多（剩余 {manageVisible.length - manageLimit} 条）
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </dialog>

      {/* 3. 全屏专业大图预览灯箱（计数 + 左右翻页 + 缩放平移 + 复制图片） */}
      <dialog
        ref={lightboxDialogRef}
        className="hm-lightbox-dialog"
        aria-label={activeLightbox ? `预览 ${activeLightbox.title}` : '历史图片预览'}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          setLightboxList([])
          setLightboxIndex(0)
          setLightboxView({ zoom: 1, x: 0, y: 0 })
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            // 阻止冒泡到管理大窗和历史抽屉，按 Esc 仅关闭最顶层大图预览灯箱
            e.stopPropagation()
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault()
            stepLightbox(-1)
          } else if (e.key === 'ArrowRight') {
            e.preventDefault()
            stepLightbox(1)
          }
        }}
        onPointerDown={lightboxDismiss.onPointerDown}
        onPointerUp={lightboxDismiss.onPointerUp}
      >
        {activeLightbox && (
          <div className="hm-lightbox-stage">
            <div className="hm-lightbox-counter">
              {lightboxIndex + 1} / {lightboxList.length}
            </div>

            <button
              type="button"
              className="hm-lightbox-close"
              aria-label="关闭预览"
              onClick={() => lightboxDialogRef.current?.close()}
            >
              <IconX size={18} />
            </button>

            {lightboxList.length > 1 && (
              <>
                <button
                  type="button"
                  className="hm-lightbox-nav is-prev"
                  aria-label="上一张"
                  onClick={() => stepLightbox(-1)}
                >
                  <IconChevronLeft size={20} />
                </button>
                <button
                  type="button"
                  className="hm-lightbox-nav is-next"
                  aria-label="下一张"
                  onClick={() => stepLightbox(1)}
                >
                  <IconChevronRight size={20} />
                </button>
              </>
            )}

            <div
              ref={lightboxCanvasRef}
              className="hm-lightbox-canvas"
              onDoubleClick={() => {
                setLightboxView({ zoom: 1, x: 0, y: 0 })
              }}
              onPointerDown={(e) => {
                if (zoom <= 1 && pan.x === 0 && pan.y === 0) return
                e.currentTarget.setPointerCapture(e.pointerId)
                draggingRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y }
              }}
              onPointerMove={(e) => {
                const drag = draggingRef.current
                if (!drag) return
                setLightboxView((current) => ({
                  ...current,
                  x: drag.origX + (e.clientX - drag.startX),
                  y: drag.origY + (e.clientY - drag.startY),
                }))
              }}
              onPointerUp={() => {
                draggingRef.current = null
              }}
            >
              {lightboxUrl ? (
                <img
                  ref={lightboxImgRef}
                  src={lightboxUrl}
                  alt={activeLightbox.title}
                  className="hm-lightbox-img"
                  draggable={false}
                  style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
                />
              ) : (
                <span className="hm-lightbox-loading">正在加载高清原图…</span>
              )}
            </div>

            <div className="hm-lightbox-toolbar" role="toolbar" aria-label="媒体预览工具">
              <button
                type="button"
                title="复制图片"
                aria-label="复制图片"
                onClick={() => void handleCopyImage(activeLightbox.path)}
              >
                <IconImageTool tool="copy" size={15} />
              </button>
              <button
                type="button"
                title="缩小"
                aria-label="缩小"
                onClick={() => setLightboxView((current) => ({ ...current, zoom: Math.max(0.25, Number((current.zoom - 0.25).toFixed(2))) }))}
              >
                <IconZoomOut size={15} />
              </button>
              <span className="hm-lightbox-zoom-pct">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                title="放大"
                aria-label="放大"
                onClick={() => setLightboxView((current) => ({ ...current, zoom: Math.min(4, Number((current.zoom + 0.25).toFixed(2))) }))}
              >
                <IconZoomIn size={15} />
              </button>
              <button
                type="button"
                title="适应窗口"
                aria-label="适应窗口"
                onClick={() => {
                  setLightboxView({ zoom: 1, x: 0, y: 0 })
                }}
              >
                <IconImageTool tool="expand" size={15} />
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  )
}
