import { type Node, type XYPosition } from '@xyflow/react'
import { useWorkbench } from '../../../store'
import { canvasFileKind, canvasPorts, canvasUploadItems, fileName, type CanvasUploadItem } from '../graph/canvasNodePorts'
import { computeGalleryReorderPlan, isPointerOutsideGallery, type GalleryLayoutMode, type GalleryReorderPlan } from '../media/canvasUploadReorder'
import { type UploadNodeData } from '../graph/nodeTypes'
import { pruneUploadEdges } from '../graph/nodeInputs'
import { uploadedImagePreviewSize } from '../media/uploadGeometry'
import { extractGhostPosition } from '../graph/resultLayout'
import { type RefObject, type Dispatch, type SetStateAction } from 'react'
import { type StageBindings } from './stageTypes'

type Options = Pick<StageBindings,
  'graphRef' | 'recordEdit' | 'setNodes' | 'addCanvasFiles' | 'reactFlow' | 'setEdges' | 'pushToast'
> & {
  setGalleryAnnouncement: Dispatch<SetStateAction<string>>
  galleryDropMarkerRef: RefObject<HTMLDivElement | null>
  galleryExtractDrag: RefObject<{
    sourceNodeId: string
    items: CanvasUploadItem[]
    hitPath: string
    pointerId: number
    start: XYPosition
    lastClient: XYPosition
    relX: number
    relY: number
    sourceRect: DOMRect
    gridElement: HTMLElement | null
    layout: GalleryLayoutMode
    canReorder: boolean
    active: boolean
    outsideSource: boolean
    reorderPlan: GalleryReorderPlan | null
    tileElements: HTMLElement[]
    autoScrollRaf: number | null
    lastScrollTime: number
    } | null>
  galleryGhostRef: RefObject<HTMLDivElement | null>
  setGalleryDragGhost: Dispatch<SetStateAction<{
    leadPath: string
    leadLabel: string
    count: number
    canReorder: boolean
    outsideSource: boolean
    reorderTarget: number | null
    x: number
    y: number
    } | null>>
}

export function useGalleryDrag({
  graphRef, setGalleryAnnouncement, galleryDropMarkerRef, galleryExtractDrag, galleryGhostRef,
  setGalleryDragGhost, recordEdit, setNodes, addCanvasFiles, reactFlow, setEdges, pushToast,
}: Options) {

  const ALT_DRAG_EXCLUDED_SELECTOR = [
    'input',
    'textarea',
    'select',
    'option',
    'a[href]',
    '[contenteditable="true"]',
    'dialog',
    '.react-flow__handle',
    '.canvas-node-resize-control',
    '.paint-result-resize',
    '.canvas-magnetic-zone',
    '.canvas-upload-gallery-bar',
    '.canvas-upload-stack-bar',
    '.paint-result-actions',
    '.paint-composer',
    '.canvas-reverse-floating-bar',
    '.canvas-layer-card-tools',
    '.canvas-document-toolbar',
    '.canvas-prompt-fold-bar',
    '.canvas-batch-overview',
    '.canvas-uploaded-delete',
    '.canvas-uploaded-preview-btn',
    '.canvas-clone-tile-replace',
    '.canvas-upload-tile-play',
    '.node-close',
    '.canvas-batch-header-delete',
    '.canvas-retouch-result-origin',
    '.paint-result-pages',
    '.canvas-node-popover',
    '.paint-popover',
  ].join(', ')

  function canStartAltDrag(target: Element) {
    if (target.closest(ALT_DRAG_EXCLUDED_SELECTOR)) return false
    return Boolean(target.closest('.react-flow__node'))
  }

  function resolveGalleryTilePayload(target: Element, clientX: number, clientY: number) {
    if (target.closest(ALT_DRAG_EXCLUDED_SELECTOR)) return null
    const hitTile = target.closest<HTMLElement>('.canvas-upload-tile[data-upload-tile-path], [data-story-tile][data-upload-tile-path]')
    const hitTilePath = hitTile?.dataset.uploadTilePath
    const hitNodeEl = hitTile?.closest<HTMLElement>('.react-flow__node')
    const nodeId = hitNodeEl?.dataset.id
    if (!hitTile || !hitTilePath || !hitNodeEl || !nodeId) return null
    const currentGraph = graphRef.current
    const hitNode = currentGraph.nodes.find((node) => node.id === nodeId)
    if (hitNode?.data.kind === 'smart_storyboard' && hitTile.hasAttribute('data-story-tile')) {
      return {
        sourceNode: hitNode,
        sourceRect: hitNodeEl.getBoundingClientRect(),
        gridElement: null,
        layout: 'grid' as GalleryLayoutMode,
        canReorder: false,
        hitPath: hitTilePath,
        items: [{ path: hitTilePath, label: fileName(hitTilePath) }],
        relX: 0.5,
        relY: 0.5,
        tileElements: [hitTile],
      }
    }
    if (!hitNode || (hitNode.type !== 'uploadNode' && hitNode.type !== 'assetNode') || hitNode.data.uploadFolded) return null
    const galleryItems = canvasUploadItems(hitNode.data)
    if (galleryItems.length <= 1) return null
    const itemByPath = new Map(galleryItems.map((item) => [item.path, item]))
    const currentSelection = Array.isArray(hitNode.data.uploadSelection)
      ? (hitNode.data.uploadSelection as string[]).filter((path) => itemByPath.has(path))
      : []
    const extractPaths = currentSelection.includes(hitTilePath) ? currentSelection : [hitTilePath]
    const extractItems = extractPaths.flatMap((path) => {
      const item = itemByPath.get(path)
      return item ? [item] : []
    })
    if (!extractItems.length) return null
    const orderedItems = extractItems.length > 1
      ? [itemByPath.get(hitTilePath)!, ...extractItems.filter((item) => item.path !== hitTilePath)]
      : extractItems
    const tileRect = hitTile.getBoundingClientRect()
    const relX = tileRect.width > 0 ? Math.min(1, Math.max(0, (clientX - tileRect.left) / tileRect.width)) : 0.5
    const relY = tileRect.height > 0 ? Math.min(1, Math.max(0, (clientY - tileRect.top) / tileRect.height)) : 0.5
    const pathSet = new Set(orderedItems.map((item) => item.path))
    const gridElement = hitNodeEl.querySelector<HTMLElement>('.canvas-upload-grid')
    if (gridElement) {
      for (const el of gridElement.querySelectorAll<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]')) {
        el.getAnimations?.().forEach((animation) => animation.finish())
      }
    }
    const rawLayout = gridElement?.dataset.uploadLayout ?? (typeof hitNode.data.uploadLayout === 'string' ? hitNode.data.uploadLayout : 'grid')
    const layout: GalleryLayoutMode = rawLayout === 'horizontal' || rawLayout === 'vertical' ? rawLayout : 'grid'
    const canReorder = Boolean(gridElement?.dataset.uploadReorderable === 'true') && galleryItems.length > 1
    const tileElements = Array.from(hitNodeEl.querySelectorAll<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]'))
      .filter((el) => el.dataset.uploadTilePath && pathSet.has(el.dataset.uploadTilePath))
    return {
      sourceNode: hitNode,
      sourceRect: gridElement?.getBoundingClientRect() ?? hitNodeEl.getBoundingClientRect(),
      gridElement,
      layout,
      canReorder,
      hitPath: hitTilePath,
      items: orderedItems,
      relX,
      relY,
      tileElements,
    }
  }

  function announceGalleryReorder(message: string) {
    setGalleryAnnouncement('')
    window.requestAnimationFrame(() => setGalleryAnnouncement(message))
  }

  function clearGalleryDropMarker() {
    const markerEl = galleryDropMarkerRef.current
    if (!markerEl) return
    markerEl.removeAttribute('data-gallery-drop')
    markerEl.style.removeProperty('--gallery-drop-x')
    markerEl.style.removeProperty('--gallery-drop-y')
    markerEl.style.removeProperty('--gallery-drop-w')
    markerEl.style.removeProperty('--gallery-drop-h')
  }

  function applyGalleryDropMarker(plan: GalleryReorderPlan | null) {
    const markerEl = galleryDropMarkerRef.current
    if (!markerEl) return
    if (!plan) {
      clearGalleryDropMarker()
      return
    }
    const { marker } = plan
    markerEl.setAttribute('data-gallery-drop', marker.orientation)
    markerEl.style.setProperty('--gallery-drop-x', `${marker.x}px`)
    markerEl.style.setProperty('--gallery-drop-y', `${marker.y}px`)
    markerEl.style.setProperty('--gallery-drop-w', `${marker.width}px`)
    markerEl.style.setProperty('--gallery-drop-h', `${marker.height}px`)
  }

  function stopGalleryAutoScroll() {
    const extract = galleryExtractDrag.current
    if (extract && extract.autoScrollRaf !== null) {
      window.cancelAnimationFrame(extract.autoScrollRaf)
      extract.autoScrollRaf = null
      extract.lastScrollTime = 0
    }
  }

  function evaluateGalleryReorder(
    extract: NonNullable<typeof galleryExtractDrag.current>,
    clientX: number,
    clientY: number,
  ): GalleryReorderPlan | null {
    if (!extract.canReorder || !extract.gridElement?.isConnected) return null
    const sourceNode = graphRef.current.nodes.find((node) => node.id === extract.sourceNodeId)
    if (!sourceNode || (sourceNode.type !== 'uploadNode' && sourceNode.type !== 'assetNode') || sourceNode.data.uploadFolded) {
      return null
    }
    const items = canvasUploadItems(sourceNode.data)
    if (items.length < 2) return null
    const containerRect = extract.gridElement.getBoundingClientRect()
    const tileRects = Array.from(extract.gridElement.querySelectorAll<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]'))
      .flatMap((el) => {
        const path = el.dataset.uploadTilePath
        if (!path) return []
        el.getAnimations?.().forEach((animation) => animation.finish())
        const rect = el.getBoundingClientRect()
        return [{
          path,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        }]
      })
    return computeGalleryReorderPlan({
      items,
      tileRects,
      movingPaths: extract.items.map((item) => item.path),
      layout: extract.layout,
      pointerX: clientX,
      pointerY: clientY,
      containerRect,
    })
  }

  function startGalleryAutoScroll(extract: NonNullable<typeof galleryExtractDrag.current>) {
    if (extract.autoScrollRaf !== null || !extract.gridElement) return
    const tick = (now: number) => {
      if (
        galleryExtractDrag.current !== extract
        || !extract.active
        || !extract.canReorder
        || extract.outsideSource
        || !extract.gridElement?.isConnected
      ) {
        stopGalleryAutoScroll()
        return
      }
      const grid = extract.gridElement
      const dt = extract.lastScrollTime ? Math.min(0.05, (now - extract.lastScrollTime) / 1000) : 0.016
      extract.lastScrollTime = now
      const rect = grid.getBoundingClientRect()
      let scrolled = false

      if (grid.scrollHeight > grid.clientHeight + 1) {
        const edgeY = Math.min(44, rect.height / 3)
        let vy = 0
        if (extract.lastClient.y < rect.top + edgeY) {
          const depth = Math.min(1.5, (rect.top + edgeY - extract.lastClient.y) / Math.max(1, edgeY))
          vy = -480 * depth
        } else if (extract.lastClient.y > rect.bottom - edgeY) {
          const depth = Math.min(1.5, (extract.lastClient.y - (rect.bottom - edgeY)) / Math.max(1, edgeY))
          vy = 480 * depth
        }
        if (vy !== 0) {
          const before = grid.scrollTop
          grid.scrollTop += vy * dt
          if (grid.scrollTop !== before) scrolled = true
        }
      }

      if (grid.scrollWidth > grid.clientWidth + 1) {
        const edgeX = Math.min(44, rect.width / 3)
        let vx = 0
        if (extract.lastClient.x < rect.left + edgeX) {
          const depth = Math.min(1.5, (rect.left + edgeX - extract.lastClient.x) / Math.max(1, edgeX))
          vx = -480 * depth
        } else if (extract.lastClient.x > rect.right - edgeX) {
          const depth = Math.min(1.5, (extract.lastClient.x - (rect.right - edgeX)) / Math.max(1, edgeX))
          vx = 480 * depth
        }
        if (vx !== 0) {
          const before = grid.scrollLeft
          grid.scrollLeft += vx * dt
          if (grid.scrollLeft !== before) scrolled = true
        }
      }

      if (scrolled) {
        updateGalleryDragFeedback(extract, extract.lastClient.x, extract.lastClient.y, false)
      }
      extract.autoScrollRaf = window.requestAnimationFrame(tick)
    }
    extract.autoScrollRaf = window.requestAnimationFrame(tick)
  }

  function updateGalleryDragFeedback(
    extract: NonNullable<typeof galleryExtractDrag.current>,
    clientX: number,
    clientY: number,
    forceGhostUpdate = false,
  ) {
    extract.lastClient = { x: clientX, y: clientY }
    const containerRect = extract.gridElement?.isConnected
      ? extract.gridElement.getBoundingClientRect()
      : extract.sourceRect
    const outside = isPointerOutsideGallery(clientX, clientY, containerRect, extract.canReorder ? undefined : 0)
    let plan: GalleryReorderPlan | null = null
    if (!outside && extract.canReorder) {
      plan = evaluateGalleryReorder(extract, clientX, clientY)
      applyGalleryDropMarker(plan)
      startGalleryAutoScroll(extract)
    } else {
      clearGalleryDropMarker()
      stopGalleryAutoScroll()
    }
    const prevOutside = extract.outsideSource
    const prevTarget = extract.reorderPlan?.targetPosition ?? null
    const nextTarget = plan?.targetPosition ?? null
    extract.outsideSource = outside
    extract.reorderPlan = plan

    if (galleryGhostRef.current) {
      galleryGhostRef.current.style.transform = extractGhostPosition(clientX, clientY)
    }
    if (forceGhostUpdate || outside !== prevOutside || nextTarget !== prevTarget) {
      const lead = extract.items[0]
      setGalleryDragGhost({
        leadPath: lead.path,
        leadLabel: lead.label,
        count: extract.items.length,
        canReorder: extract.canReorder,
        outsideSource: outside,
        reorderTarget: nextTarget,
        x: clientX,
        y: clientY,
      })
    }
  }

  function commitGalleryReorder(
    extract: NonNullable<typeof galleryExtractDrag.current>,
    plan: GalleryReorderPlan,
  ) {
    const currentNodes = graphRef.current.nodes
    const sourceNode = currentNodes.find((node) => node.id === extract.sourceNodeId)
    if (!sourceNode || (sourceNode.type !== 'uploadNode' && sourceNode.type !== 'assetNode') || sourceNode.data.uploadFolded) {
      return
    }
    const currentItems = canvasUploadItems(sourceNode.data)
    if (currentItems.length !== plan.nextItems.length) return
    const currentSet = new Set(currentItems.map((item) => item.path))
    if (plan.nextItems.some((item) => !currentSet.has(item.path))) return
    const unchanged = currentItems.every((item, idx) => item.path === plan.nextItems[idx].path)
    if (unchanged) return

    const nextFirst = plan.nextItems[0]
    const movingPaths = new Set(extract.items.map((item) => item.path))
    const prevSelection = Array.isArray(sourceNode.data.uploadSelection)
      ? (sourceNode.data.uploadSelection as string[]).filter((path) => currentSet.has(path))
      : []
    const selectionBase = prevSelection.some((path) => movingPaths.has(path))
      ? new Set(prevSelection)
      : movingPaths
    const nextSelection = plan.nextItems
      .filter((item) => selectionBase.has(item.path))
      .map((item) => item.path)

    recordEdit()
    setNodes((current) => current.map((node) => (
      node.id === sourceNode.id
        ? {
            ...node,
            selected: true,
            data: {
              ...node.data,
              path: nextFirst.path,
              label: nextFirst.label,
              uploadImages: plan.nextItems,
              uploadSelection: nextSelection.length ? nextSelection : [nextFirst.path],
            },
          }
        : node.selected ? { ...node, selected: false } : node
    )))

    const leadLabel = extract.items[0]?.label ?? nextFirst.label
    announceGalleryReorder(
      extract.items.length > 1
        ? `已将 ${extract.items.length} 项移至第 ${plan.targetPosition} 位`
        : `已将「${leadLabel}」移至第 ${plan.targetPosition} 位`,
    )
  }

  function sizeForExtractedUploadItem(item: CanvasUploadItem) {
    if (canvasFileKind(item.path) !== 'image') return { width: 316, height: 194 }
    const cached = useWorkbench.getState().canvasPreviewCache[item.path]
    const ratio = cached?.width && cached?.height ? cached.width / cached.height : 4 / 3
    return uploadedImagePreviewSize(ratio)
  }

  function commitGalleryExtract(
    extract: { sourceNodeId: string; items: CanvasUploadItem[]; relX: number; relY: number },
    dropClient: XYPosition,
  ) {
    const currentNodes = graphRef.current.nodes
    const sourceNode = currentNodes.find((node) => node.id === extract.sourceNodeId)
    if (sourceNode?.data.kind === 'smart_storyboard') {
      addCanvasFiles(extract.items.map(item => item.path), reactFlow.screenToFlowPosition(dropClient), { center: true })
      return
    }
    if (!sourceNode || (sourceNode.type !== 'uploadNode' && sourceNode.type !== 'assetNode')) return
    const allItems = canvasUploadItems(sourceNode.data)
    if (allItems.length <= 1) return
    const extractPaths = new Set(extract.items.map((item) => item.path))
    const movingItems = extract.items.filter((item) => allItems.some((candidate) => candidate.path === item.path))
    if (!movingItems.length) return
    const remaining = allItems.filter((item) => !extractPaths.has(item.path))
    const pointerFlow = reactFlow.screenToFlowPosition(dropClient)
    const firstSize = sizeForExtractedUploadItem(movingItems[0])
    let cursorX = Math.round(pointerFlow.x - firstSize.width * extract.relX)
    const baseY = Math.round(pointerFlow.y - firstSize.height * extract.relY)
    const createdNodes: Node[] = movingItems.map((item, idx) => {
      const size = idx === 0 ? firstSize : sizeForExtractedUploadItem(item)
      const position = { x: cursorX, y: baseY }
      cursorX += size.width + 24
      return {
        id: crypto.randomUUID(),
        type: 'uploadNode',
        position,
        selected: true,
        data: { path: item.path, label: item.label },
      }
    })
    recordEdit()
    if (remaining.length === 0) {
      setNodes((current) => [
        ...current.filter((node) => node.id !== sourceNode.id).map((node) => (node.selected ? { ...node, selected: false } : node)),
        ...createdNodes,
      ])
      setEdges((current) => current.filter((edge) => edge.source !== sourceNode.id && edge.target !== sourceNode.id))
    } else {
      const nextFirst = remaining[0]
      const prevSelection = Array.isArray(sourceNode.data.uploadSelection) ? (sourceNode.data.uploadSelection as string[]) : []
      const nextSelection = prevSelection.filter((path) => remaining.some((item) => item.path === path))
      const becameSingle = remaining.length === 1
      const patchData: Partial<UploadNodeData> = {
        path: nextFirst.path,
        label: nextFirst.label,
        uploadImages: becameSingle ? undefined : remaining,
        uploadSelection: becameSingle ? undefined : (nextSelection.length ? nextSelection : [nextFirst.path]),
        uploadFolded: becameSingle ? false : Boolean(sourceNode.data.uploadFolded),
        ...(becameSingle ? { cardSized: undefined } : {}),
      }
      const nextPorts = canvasPorts({ type: sourceNode.type, data: { ...sourceNode.data, ...patchData } })
      setNodes((current) => [
        ...current.map((node) => {
          if (node.id !== sourceNode.id) return node.selected ? { ...node, selected: false } : node
          return {
            ...node,
            selected: false,
            ...(becameSingle ? { width: undefined, height: undefined, style: undefined } : {}),
            data: { ...node.data, ...patchData },
          }
        }),
        ...createdNodes,
      ])
      setEdges((current) => pruneUploadEdges(current, sourceNode.id, nextPorts))
    }
    const allImages = movingItems.every((item) => canvasFileKind(item.path) === 'image')
    pushToast({
      title: `已移出 ${movingItems.length} ${allImages ? '张图片' : '项素材'}`,
      body: '可按 Ctrl+Z 撤销移出',
      tone: 'success',
    })
  }

  return {
    announceGalleryReorder, resolveGalleryTilePayload, canStartAltDrag, sizeForExtractedUploadItem,
    stopGalleryAutoScroll, clearGalleryDropMarker, updateGalleryDragFeedback, commitGalleryExtract,
    evaluateGalleryReorder, commitGalleryReorder,
  }
}
