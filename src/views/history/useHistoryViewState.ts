import { useSettings } from '../../globalSettings'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import { previewAnchor, zoomPreview } from '../canvas/images/canvasImagePreview'
import { useWorkbench, type Toast } from '../../store'
import type { CanvasWorkspace, ChatSession, VideoWorkbenchJob } from '../../types'
import {
  loadIdSet, RATED_KEY, BOOKMARKED_KEY, type SourceCategory, type QuickFilter, type MediaTypeFilter,
} from './historyFilters'

// Manual refreshes and polling can finish after a successful deletion or retry.
function useHistoryList<T>() {
  const [items, setItems] = useState<T[]>([])
  const requested = useRef(0)
  const applied = useRef(0)
  const beginRead = useCallback(() => {
    const request = ++requested.current
    return (rows: T[]) => {
      if (request < applied.current) return
      applied.current = request
      setItems(rows)
    }
  }, [])
  const update = useCallback((change: (rows: T[]) => T[]) => {
    applied.current = ++requested.current
    setItems(change)
  }, [])
  return [items, update, beginRead] as const
}

export function useHistoryViewState() {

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
    openChatSession,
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
  const [videoJobs, setVideoJobs, beginVideoRead] = useHistoryList<VideoWorkbenchJob>()
  const [chatSessions, setChatSessions, beginChatRead] = useHistoryList<ChatSession>()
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
    const applyVideos = beginVideoRead()
    const applyChats = beginChatRead()
    void Promise.allSettled([
      api.listVideoJobs(),
      api.listChatSessions(),
      api.getCanvasWorkspace(),
    ]).then(([vJobs, sessions, ws]) => {
      if (!active) return
      if (vJobs.status === 'fulfilled') applyVideos(vJobs.value)
      if (sessions.status === 'fulfilled') applyChats(sessions.value)
      if (ws.status === 'fulfilled') setWorkspace(ws.value)
      const failure = [vJobs, sessions, ws].find(result => result.status === 'rejected')
      if (failure) notify({ title: '部分历史记录读取失败', body: String(failure.reason), tone: 'error' })
    })
    return () => {
      active = false
    }
  }, [historyRevision, notify, beginVideoRead, beginChatRead])

  // Downloads continue without a mounted canvas. Read local progress only.
  useEffect(() => {
    if (!videoJobs.some(job => job.status === 'running' || job.status === 'queued')) return
    let active = true
    let timer: number
    async function refreshVideos() {
      try {
        const applyVideos = beginVideoRead()
        const jobs = await api.listVideoJobs()
        if (active) applyVideos(jobs)
      } catch {
        if (active) timer = window.setTimeout(refreshVideos, 10000)
      }
    }
    timer = window.setTimeout(refreshVideos, 5000)
    return () => { active = false; window.clearTimeout(timer) }
  }, [videoJobs, beginVideoRead])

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

  return {
    workspace, tasks, videoJobs, chatSessions, query, category, quickFilter, sourceFilter, mediaFilter,
    projectFilter, selectedDays, sortOrder, dateGroupOpen, manageLimit, setFeedback, refreshTasks,
    setHistoryRevision, setSelectedIds, setSelectedDays, setSelectMode, selectedIds, deleting, notify,
    setDeleting, setVideoJobs, setChatSessions, cleaning, setCleaning, manageDialogRef, refreshAssets,
    setLightboxList, setLightboxIndex, setLightboxView, lightboxList, ensureImageUrl, bookmarking,
    bookmarkedIds, setBookmarking, importAsset, setBookmarkedIds, setRetrying, ratedIds, setRatedIds,
    selectMode, setManageOpen, openChatSession, reuseTaskToDraft, retrying, activeLightbox, imageCache,
    canvasPreviewCache, setQuery, setLimit, setCategory, cards, limit, manageDismiss, setQuickFilter,
    setSourceFilter, setProjectFilter, feedback, setManageLimit, setMediaFilter, setSortOrder,
    setDateGroupOpen, manageOpen, lightboxDialogRef, lightboxDismiss, lightboxIndex, lightboxCanvasRef,
    zoom, pan, draggingRef, lightboxImgRef,
  }
}
