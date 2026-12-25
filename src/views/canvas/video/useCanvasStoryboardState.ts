import { useEffect, useId, useRef, useState } from 'react'
import { useNodeConnections, useUpdateNodeInternals } from '@xyflow/react'
import { useStoryboard } from './useStoryboard'
import type { CanvasStoryboard } from './CanvasStoryboard'
import * as M from './canvasStoryboardModel'

type SourceProps = Parameters<typeof CanvasStoryboard>[0]

interface Inputs {
  id: SourceProps['id']
  data: SourceProps['data']
  patch: SourceProps['patch']
}

export function useCanvasStoryboardState({ id, data, patch }: Inputs) {

  const c = useStoryboard(id, data, patch)
  const updateNodeInternals = useUpdateNodeInternals()
  const targetConnections = useNodeConnections({ id, handleType: 'target' })
  const sourceConnections = useNodeConnections({ id, handleType: 'source' })
  const scriptInputId = useId()
  const exportMenuId = useId()
  const exportMenuRef = useRef<HTMLDivElement>(null)

  const { state: s, draft: d, change, save, update, progress } = c
  const { mode, modes } = s
  const meta = M.STORYBOARD_MODE_MAP[mode]
  const busy = !!progress
  const grid = mode === 'grid9'
  const product = mode === 'ecommerce'

  const [showUpstream, setShowUpstream] = useState(false)
  const [showSubjects, setShowSubjects] = useState(false)
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [manualGrid, setManualGrid] = useState(false)
  const [videoSelectMode, setVideoSelectMode] = useState(false)
  const [showExportMenu, setShowExportMenu] = useState(false)

  const linkedSubjects = data.connected?.image ?? []
  const linkedStyles = data.connected?.['image:style'] ?? []
  const promptWired = targetConnections.some(conn => conn.targetHandle === 'prompt') || Boolean(data.upstreamText)
  const subjectWired = targetConnections.some(conn => conn.targetHandle === 'image') || linkedSubjects.length > 0
  const styleWired = targetConnections.some(conn => conn.targetHandle === 'image:style') || linkedStyles.length > 0
  const promptOutWired = sourceConnections.some(conn => conn.sourceHandle === 'prompt')
  const imageOutWired = sourceConnections.some(conn => conn.sourceHandle === 'image')

  const subjectImages = [...new Set([...linkedSubjects, ...s.subjects.flatMap(sub => sub.imagePaths)])]
  const localOnlySubjects = (() => {
    const seen = new Set<string>(linkedSubjects)
    const entries: { path: string; name: string }[] = []
    for (const sub of s.subjects) {
      for (const p of sub.imagePaths) {
        if (seen.has(p)) continue
        seen.add(p)
        entries.push({ path: p, name: sub.name })
      }
    }
    return entries
  })()
  const styleImages = [...new Set([...linkedStyles, ...s.localStylePaths])]
  const localOnlyStyles = s.localStylePaths.filter(p => !linkedStyles.includes(p))
  const hasCustomSubjectSpec = s.subjects.length > 1 || s.subjects.some(sub => Boolean(sub.description?.trim()))

  const hasPlanItems = grid
    ? Boolean(d.lastPlannedAt || manualGrid || d.items.some(i => i.prompt.trim() || i.imageHistory.length > 0))
    : d.items.length > 0

  const editingItem = !videoSelectMode && editingItemId ? d.items.find(i => i.id === editingItemId) : undefined
  const editingIndex = editingItem ? d.items.findIndex(i => i.id === editingItem.id) : -1
  const editingPath = M.getActiveItemImagePath(editingItem)

  const totalImages = M.getOrderedOutputImages(d).length
  const hasOutputScript = d.items.some(i => i.prompt.trim())
  const picks = d.videoPickIds.flatMap(key => {
    const selected = d.items.find(i => i.id === key)
    const image = M.getActiveItemImagePath(selected)
    return image && selected ? [{ image, selected }] : []
  })

  const selectedItems = d.items.filter(i => i.selected)
  const selectedIds = selectedItems.map(i => i.id)
  const selectedImageCount = selectedItems.filter(i => Boolean(M.getActiveItemImagePath(i))).length
  const allPending = M.computePendingItemIds(d, 'all', s.skipExisting).targetIds
  const stalePending = M.computePendingItemIds(d, 'stale', s.skipExisting).targetIds
  const gridPath = grid && d.gridPreviewSignature === M.getGrid9SlotSignature(d.items) ? d.gridPreviewPath : undefined
  const activeVideoMode = videoSelectMode && totalImages >= 2

  useEffect(() => {
    const raf = requestAnimationFrame(() => updateNodeInternals(id))
    return () => cancelAnimationFrame(raf)
  }, [id, mode, showUpstream, showSubjects, editingItemId, hasPlanItems, d.items.length, totalImages, activeVideoMode, showExportMenu, updateNodeInternals])

  useEffect(() => {
    if (!showExportMenu) return
    const handlePointerDown = (event: PointerEvent) => {
      if (!exportMenuRef.current?.contains(event.target as Node)) setShowExportMenu(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowExportMenu(false)
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [showExportMenu])

  return {
    update, d, product, s, mode, save, modes, c, selectedIds, change, styleImages, grid, busy,
    exportMenuRef, showExportMenu, exportMenuId, setShowExportMenu, gridPath, totalImages,
    setEditingItemId, setVideoSelectMode, selectedImageCount, meta, progress, promptWired,
    scriptInputId, showUpstream, setShowUpstream, hasPlanItems, subjectWired, subjectImages,
    linkedSubjects, setShowSubjects, localOnlySubjects, showSubjects, hasCustomSubjectSpec, styleWired,
    linkedStyles, localOnlyStyles, setManualGrid, activeVideoMode, picks, editingItem, editingIndex,
    editingPath, hasOutputScript, allPending, stalePending, promptOutWired, imageOutWired,
  }
}
