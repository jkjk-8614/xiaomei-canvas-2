import { useCallback, useMemo, useState } from 'react'
import { buildCanvasWorkspaceIndex, normalizeFsPath } from '../assets/assetWorkspaceIndex'
import { buildCalendarMonths, toDayKey, type UnifiedHistoryItem } from './historyFilters'
import type { useHistoryViewState } from './useHistoryViewState'

interface Inputs {
  historyViewState: ReturnType<typeof useHistoryViewState>
}

export function useHistoryFilters({ historyViewState }: Inputs) {
  const {
    workspace, tasks, videoJobs, chatSessions, query, category, quickFilter, sourceFilter, mediaFilter,
    projectFilter, selectedDays, sortOrder, dateGroupOpen, manageLimit,
  } = historyViewState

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
      const folders = new Set<string>()
      for (const path of item.downloadPaths) {
        const links = workspaceIndex.pathToCanvases.get(normalizeFsPath(path))
        for (const link of links ?? []) folders.add(link.folderId)
      }
      return [...folders]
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

  return { manageVisible, drawerVisible, manageCounts, workspaceIndex, calendarMonths, groupedByDay }
}
