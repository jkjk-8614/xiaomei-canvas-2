import { useCallback } from 'react'
import { type XYPosition } from '@xyflow/react'
import { api } from '../../../api'
import { useEdgeEraser } from './useEdgeEraser'
import { useGalleryDrag } from './useGalleryDrag'
import { useContextPreview } from './useContextPreview'
import { useNodeDrag } from './useNodeDrag'
import { type useStageGraph } from './useStageGraph'
import { type useStagePanels } from './useStagePanels'
import { type usePointerState } from './usePointerState'
import { type useStageDocument } from './useStageDocument'
import { type useStageActions } from './useStageActions'
import { type useStageCatalog } from './useStageCatalog'

interface Inputs {
  graphState: ReturnType<typeof useStageGraph>
  panels: ReturnType<typeof useStagePanels>
  pointerState: ReturnType<typeof usePointerState>
  documentState: ReturnType<typeof useStageDocument>
  actions: ReturnType<typeof useStageActions>
  catalogState: ReturnType<typeof useStageCatalog>
}

export function useStageDrag({
  graphState, panels, pointerState, documentState, actions, catalogState,
}: Inputs) {
  const {
    stageRef, reactFlow, pushToast, recordEdit, graphRef, setNodes, setEdges, followDownstream,
    alignGuides, contextHoverTimer, contextMenuTarget, contextSwap,
  } = graphState
  const {
    setShowShortcuts, shortcutRef, shortcutTrigger, setShowWorkflows, setPicker, setShowFavorites,
    favoritesRef, favoritesTrigger, showFavorites, setAlignmentLines, dragFollowRef,
  } = panels
  const {
    setDraggedNodeIds, setDropHoverGroupId, eraser, setEraserTrail, suppressCopyContextMenu,
    setGalleryAnnouncement, galleryDropMarkerRef, galleryExtractDrag, galleryGhostRef,
    setGalleryDragGhost,
  } = pointerState
  const { addCanvasFiles, imagePathsByNodeRef, patchNodeData } = documentState
  const { ungroupByIds } = actions
  const { groupMembers, selectionImagePaths, showNodePicker } = catalogState

  const closeShortcuts = useCallback(() => {
    setShowShortcuts(false)
    if (shortcutRef.current?.contains(document.activeElement)) {
      shortcutTrigger.current?.focus({ preventScroll: true })
    }
  }, [shortcutRef, shortcutTrigger, setShowShortcuts])

  function openCanvasDialog(dialog: HTMLDialogElement | null) {
    setShowShortcuts(false)
    setShowWorkflows(false)
    closeFavorites()
    setPicker(null)
    dialog?.showModal()
  }

  const closeFavorites = useCallback(() => {
    setShowFavorites(false)
    if (favoritesRef.current?.contains(document.activeElement)) favoritesTrigger.current?.focus({ preventScroll: true })
  }, [favoritesTrigger, favoritesRef, setShowFavorites])

  function toggleFavorites() {
    setShowShortcuts(false)
    setShowWorkflows(false)
    setPicker(null)
    if (showFavorites) closeFavorites()
    else setShowFavorites(true)
  }

  const insertAsset = useCallback((path: string, point?: XYPosition) => {
    const bounds = stageRef.current?.getBoundingClientRect()
    if (!bounds) return
    const flowPosition = reactFlow.screenToFlowPosition(point ?? {
      x: bounds.left + Math.max(20, (bounds.width - 300) / 2 - 100),
      y: bounds.top + bounds.height / 2 - 90,
    })
    if (/^https?:\/\//i.test(path)) {
      const label = (() => {
        try {
          const decoded = decodeURIComponent(new URL(path).pathname.split('/').pop() || '')
          return decoded || '图床图片.png'
        } catch {
          return '图床图片.png'
        }
      })()
      void api.downloadMediaStorageImage(path).then(
        (localPath) => {
          addCanvasFiles([localPath], flowPosition, { labels: [label] })
        },
        (error: unknown) => {
          pushToast({ title: '图床图片导入画布失败', body: String(error), tone: 'error' })
        },
      )
      return
    }
    addCanvasFiles([path], flowPosition)
  }, [stageRef, addCanvasFiles, pushToast, reactFlow])

  const {
    groupImages, isValidCanvasConnection, handleBeforeDelete, handleNodeDragStart, handleNodeDrag,
    handleNodeDragStop, handleSelectionDragStart, handlePaneClick, handlePaneContextMenu,
  } = useNodeDrag({
    groupMembers, pushToast, recordEdit, imagePathsByNodeRef, graphRef, setNodes, setEdges,
    selectionImagePaths, stageRef, reactFlow, setAlignmentLines, dragFollowRef, followDownstream,
    setDraggedNodeIds, alignGuides, setDropHoverGroupId, patchNodeData, setPicker, showNodePicker,
  })

  function ungroupImages(warnWhenEmpty = false) {
    const current = graphRef.current.nodes
    const directIds = new Set<string>()
    for (const node of current) {
      if (!node.selected) continue
      if (node.type === 'group') directIds.add(node.id)
      else if (node.parentId && current.some((item) => item.id === node.parentId && item.type === 'group')) {
        directIds.add(node.parentId)
      }
    }
    if (!directIds.size) {
      if (warnWhenEmpty) pushToast({ title: '请先选中要释放的分组', body: '', tone: 'success' })
      return
    }
    ungroupByIds([...directIds])
  }

  const {
    startEraser, traceEraser,
  } = useEdgeEraser({
    eraser, setEraserTrail, suppressCopyContextMenu,
  })

  const {
    announceGalleryReorder, resolveGalleryTilePayload, canStartAltDrag, sizeForExtractedUploadItem,
    stopGalleryAutoScroll, clearGalleryDropMarker, updateGalleryDragFeedback, commitGalleryExtract,
    evaluateGalleryReorder, commitGalleryReorder,
  } = useGalleryDrag({
    graphRef, setGalleryAnnouncement, galleryDropMarkerRef, galleryExtractDrag, galleryGhostRef,
    setGalleryDragGhost, recordEdit, setNodes, addCanvasFiles, reactFlow, setEdges, pushToast,
  })

  const {
    openImageMenu, restoreContextImage, prepareContextImage, hoverContextImage,
  } = useContextPreview({
    contextHoverTimer, contextMenuTarget, contextSwap,
  })

  return {
    openImageMenu, restoreContextImage, prepareContextImage, startEraser, resolveGalleryTilePayload, canStartAltDrag,
    sizeForExtractedUploadItem, stopGalleryAutoScroll, clearGalleryDropMarker,
    updateGalleryDragFeedback, traceEraser, commitGalleryExtract, evaluateGalleryReorder,
    commitGalleryReorder, insertAsset, announceGalleryReorder, closeShortcuts, closeFavorites,
    toggleFavorites, ungroupImages, groupImages, hoverContextImage, openCanvasDialog,
    isValidCanvasConnection, handleBeforeDelete, handleNodeDragStart, handleNodeDrag,
    handleNodeDragStop, handleSelectionDragStart, handlePaneClick, handlePaneContextMenu,
  }
}
