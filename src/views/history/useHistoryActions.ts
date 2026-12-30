import { api } from '../../api'
import { useWorkbench } from '../../store'
import { copyImageDataUrlToClipboard, assetCleanupIds } from '../assets/assetWorkspaceIndex'
import { RATED_KEY, BOOKMARKED_KEY, canRemove, saveIdSet, type UnifiedHistoryItem, type CalendarMonthData } from './historyFilters'
import type { useHistoryViewState } from './useHistoryViewState'
import type { useHistoryFilters } from './useHistoryFilters'

interface Inputs {
  historyViewState: ReturnType<typeof useHistoryViewState>
  historyFilters: ReturnType<typeof useHistoryFilters>
}

export function useHistoryActions({ historyViewState, historyFilters }: Inputs) {
  const {
    setFeedback, refreshTasks, setHistoryRevision, setSelectedIds, setSelectedDays, selectedDays,
    setSelectMode, selectedIds, deleting, notify, setDeleting, setVideoJobs, setChatSessions, cleaning,
    setCleaning, manageDialogRef, refreshAssets, setLightboxList, setLightboxIndex, setLightboxView,
    lightboxList, ensureImageUrl, bookmarking, bookmarkedIds, setBookmarking, importAsset,
    setBookmarkedIds, setRetrying, ratedIds, setRatedIds,
  } = historyViewState
  const { manageVisible } = historyFilters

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
          if (item.kind === 'image_task') await useWorkbench.getState().deleteTask(item.task.id)
          else if (item.kind === 'video_job') await api.deleteVideoWorkbenchJob(item.job.id)
          else await api.deleteChatSession(item.session.id)
          removed.add(item.id)
        } catch (error) {
          firstError ||= String(error)
        }
      }
      if (targets.some(item => item.kind === 'video_job' && removed.has(item.id))) {
        setVideoJobs(curr => curr.filter(job => !removed.has(`video:${job.id}`)))
      }
      if (targets.some(item => item.kind === 'chat_session' && removed.has(item.id))) {
        setChatSessions(curr => curr.filter(session => !removed.has(`chat:${session.id}`)))
      }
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

  function openLightboxFor(item: UnifiedHistoryItem, listSource: UnifiedHistoryItem[], selectedPath = item.thumbPath) {
    if (!item.thumbPath) return
    const previewables = listSource
      .filter((u): u is UnifiedHistoryItem & { thumbPath: string } => Boolean(u.thumbPath))
      .flatMap(u => (u.kind === 'image_task' ? u.task.resultPaths : [u.thumbPath])
        .map(path => ({ id: u.id, path, title: u.title })))
    const idx = Math.max(0, previewables.findIndex((p) => p.id === item.id && p.path === selectedPath))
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
        const queued = await api.retryTask(item.task.id)
        useWorkbench.getState().trackSubmittedTask(queued)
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

  return {
    selected, toggleSelect, openLightboxFor, handleCopyImage, handleBookmarkItem, retryHistoryItem,
    handleRateItem, removeHistory, refreshAll, selectedItems, handleCleanUnreferencedFiles,
    toggleMonthDays, toggleDay, selectWholeDayItems, stepLightbox,
  }
}
