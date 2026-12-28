import type { MouseEvent, PointerEvent } from 'react'
import { type Node, type XYPosition } from '@xyflow/react'
import { api } from '../../../api'
import { useWorkbench } from '../../../store'
import { canvasUploadItems, fileName } from '../graph/canvasNodePorts'
import { isPointerOutsideGallery } from '../media/canvasUploadReorder'
import { canvasSelectionIds, prepareAltDragNodes, selectedCanvasGraph, bindCanvasCopy } from '../graph/canvasGraph'
import { selectableCanvasPaths, isTextInput, acceptsReferenceFile } from '../graph/nodeInputs'
import { IMAGE_OUTPUT_HOVER_REACH, IMAGE_OUTPUT_HOVER_HALF_HEIGHT } from '../media/uploadGeometry'
import { type CanvasStageProps } from './stageTypes'
import { type useStageGraph } from './useStageGraph'
import { type useStagePanels } from './useStagePanels'
import { type usePointerState } from './usePointerState'
import { type useStageDocument } from './useStageDocument'
import { type useStageDrag } from './useStageDrag'

interface Inputs {
  props: CanvasStageProps
  graphState: ReturnType<typeof useStageGraph>
  panels: ReturnType<typeof useStagePanels>
  pointerState: ReturnType<typeof usePointerState>
  documentState: ReturnType<typeof useStageDocument>
  dragActions: ReturnType<typeof useStageDrag>
}

export function useStageGestures({
  props, graphState, panels, pointerState, documentState, dragActions,
}: Inputs) {
  const { canvas } = props
  const {
    contextHoverTimer, imageSelection, controls, spaceHeld, panGesture, reactFlow, graphRef, nodes,
    setImageSelection, selectingLocalFiles, setSelectingLocalFiles, imageSelectionRef, pushToast,
    nearbyImageOutput, lastCanvasPointer, stageRef, setNodes, recordEdit, setEdges,
  } = graphState
  const { showFavorites, setPicker, favoritesRef, favoritesActions } = panels
  const {
    suppressCopyContextMenu, suppressAltClick, imageDrag, galleryExtractDrag, boxSelection, altDrag,
    setDragOverLibrary, setGalleryDragGhost, setLibraryDragGhost, dragPreviewRef, setSelectionBox,
    setAltDraggedIds, eraser, setEraserTrail,
  } = pointerState
  const { imagePathsByNodeRef, imagePathsByNode } = documentState
  const {
    openImageMenu, restoreContextImage, prepareContextImage, startEraser, resolveGalleryTilePayload, canStartAltDrag,
    sizeForExtractedUploadItem, stopGalleryAutoScroll, clearGalleryDropMarker,
    updateGalleryDragFeedback, traceEraser, commitGalleryExtract, evaluateGalleryReorder,
    commitGalleryReorder, insertAsset,
  } = dragActions

  function captureStageClick(event: MouseEvent<HTMLDivElement>) {
    if (suppressAltClick.current) {
      suppressAltClick.current = false
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if (imageSelection && event.target instanceof Element && toggleImageSelection(event.target)) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  function releaseStagePointer(event: PointerEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) {
      altDrag.current = null
      setAltDraggedIds(null)
      if (galleryExtractDrag.current) {
        stopGalleryAutoScroll()
        clearGalleryDropMarker()
        for (const el of galleryExtractDrag.current.tileElements) el.classList.remove('is-extracting')
        galleryExtractDrag.current = null
      }
      setGalleryDragGhost(null)
      imageDrag.current = null
      setLibraryDragGhost(null)
      setDragOverLibrary(false)
      if (eraser.current) {
        eraser.current = null
        setEraserTrail(null)
      }
    }
  }

  function captureStageMenu(event: MouseEvent<HTMLDivElement>) {
    if (suppressCopyContextMenu.current || eraser.current) {
      suppressCopyContextMenu.current = false
      event.preventDefault()
      event.stopPropagation()
    } else if (event.ctrlKey || event.metaKey) {
      event.preventDefault()
      event.stopPropagation()
    } else if (event.target instanceof HTMLImageElement) {
      if (openImageMenu(event.target, event.clientX, event.clientY)) {
        event.preventDefault()
        event.stopPropagation()
      } else {
        prepareContextImage(event.target)
      }
    }
  }

  function startCanvasPointer(event: PointerEvent<HTMLDivElement>) {
    if (event.target instanceof Element && event.target.closest('.xm-codex-panel')) return
    if (!event.isPrimary) return
    window.clearTimeout(contextHoverTimer.current)
    if (event.button !== 2) restoreContextImage()
    setNearbyImageOutput(null)
    // Only the browser menu needs to preload the original on pointer down.
    if (event.button === 2) prepareContextImage(event.target)
    if (imageSelection && event.target instanceof Element && event.target.closest('.canvas-image-pick-candidate')) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    suppressCopyContextMenu.current = false
    suppressAltClick.current = false
    startEraser(event)
    if (event.defaultPrevented || !(event.target instanceof Element)) return
    const leftButton = event.button === 0
    const rightButton = event.button === 2
    if (!event.altKey && ((rightButton && controls.rightPan) || (leftButton && controls.spacePan && spaceHeld.current))
      && event.target.closest('.react-flow__renderer') && !isTextInput(event.target)) {
      panGesture.current = { x: event.clientX, y: event.clientY, origin: reactFlow.getViewport(), moved: false }
      event.preventDefault()
      event.stopPropagation()
      if (leftButton) event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    if (!leftButton && !(rightButton && event.altKey)) return
    const start = { x: event.clientX, y: event.clientY }
    const asset = event.target.closest<HTMLElement>('[data-canvas-image], [data-library-image]')
    const imagePath = asset?.dataset.canvasImage || asset?.dataset.libraryImage
    if (showFavorites && imagePath && !event.altKey && !event.ctrlKey && !event.shiftKey) {
      const source = asset?.dataset.canvasImage ? 'canvas' : 'library'
      const capturesPointer = source === 'library' || Boolean(asset?.closest('.nodrag'))
      const previewUrl = source === 'library'
        ? (asset?.dataset.libraryPreview || asset?.querySelector('img')?.getAttribute('src') || undefined)
        : (useWorkbench.getState().canvasPreviewCache[imagePath]?.url ?? useWorkbench.getState().imageCache[imagePath])
      const label = source === 'library'
        ? (asset?.dataset.libraryName || fileName(imagePath))
        : fileName(imagePath)
      const hitNodeId = source === 'canvas' ? asset?.closest<HTMLElement>('.react-flow__node')?.dataset.id : undefined
      const hitNode = hitNodeId ? graphRef.current.nodes.find((node) => node.id === hitNodeId) : undefined
      const originPos = hitNode && !hitNode.parentId && !capturesPointer
        ? { x: hitNode.position.x, y: hitNode.position.y }
        : undefined
      imageDrag.current = {
        assetId: asset?.dataset.libraryId,
        start,
        path: imagePath,
        label,
        previewUrl,
        source,
        sourceNodeId: hitNodeId,
        originPos,
        active: false,
        capturesPointer,
        dropRect: null,
        panelRect: null,
        flowRect: null,
        overLibrary: false,
        overFlow: false,
      }
      if (source === 'canvas' && leftButton) {
        const payload = resolveGalleryTilePayload(event.target, event.clientX, event.clientY)
        if (payload) {
          galleryExtractDrag.current = {
            sourceNodeId: payload.sourceNode.id,
            items: payload.items,
            hitPath: payload.hitPath,
            pointerId: event.pointerId,
            start,
            lastClient: start,
            relX: payload.relX,
            relY: payload.relY,
            sourceRect: payload.sourceRect,
            gridElement: payload.gridElement,
            layout: payload.layout,
            canReorder: payload.canReorder,
            active: false,
            outsideSource: false,
            reorderPlan: null,
            tileElements: payload.tileElements,
            autoScrollRaf: null,
            lastScrollTime: 0,
          }
        }
      }
      return
    }
    if (leftButton && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const payload = resolveGalleryTilePayload(event.target, event.clientX, event.clientY)
      if (payload) {
        galleryExtractDrag.current = {
          sourceNodeId: payload.sourceNode.id,
          items: payload.items,
          hitPath: payload.hitPath,
          pointerId: event.pointerId,
          start,
          lastClient: start,
          relX: payload.relX,
          relY: payload.relY,
          sourceRect: payload.sourceRect,
          gridElement: payload.gridElement,
          layout: payload.layout,
          canReorder: payload.canReorder,
          active: false,
          outsideSource: false,
          reorderPlan: null,
          tileElements: payload.tileElements,
          autoScrollRaf: null,
          lastScrollTime: 0,
        }
        return
      }
    }
    const onCanvasBlank = event.target.classList.contains('react-flow__pane')
      || event.target.classList.contains('react-flow__selectionpane')
      || event.target.classList.contains('react-flow__renderer')
    if (leftButton && onCanvasBlank && (controls.box || event.shiftKey || (controls.ctrlBox && (event.ctrlKey || event.metaKey)))) {
      boxSelection.current = { start, subtract: controls.box && (event.ctrlKey || event.metaKey), replace: !event.shiftKey && !(controls.box && (event.ctrlKey || event.metaKey)) }
    } else if (event.altKey && canStartAltDrag(event.target)) {
      const id = event.target.closest<HTMLElement>('.react-flow__node')?.dataset.id
      if (!id) return
      const currentGraph = graphRef.current
      const hitNode = currentGraph.nodes.find((node) => node.id === id)
      const hitTile = event.target.closest<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]')
      const hitTilePath = hitTile?.dataset.uploadTilePath
      const picked = selectedCanvasGraph(currentGraph.nodes, currentGraph.edges)
      const selectedTopCount = currentGraph.nodes.filter((node) => node.selected && !node.parentId).length
      const galleryItems = hitNode && (hitNode.type === 'uploadNode' || hitNode.type === 'assetNode') && !hitNode.data.uploadFolded
        ? canvasUploadItems(hitNode.data)
        : []
      if (hitNode && hitTile && hitTilePath && galleryItems.length > 1 && selectedTopCount <= 1) {
        const itemByPath = new Map(galleryItems.map((item) => [item.path, item]))
        const currentSelection = Array.isArray(hitNode.data.uploadSelection)
          ? (hitNode.data.uploadSelection as string[]).filter((path) => itemByPath.has(path))
          : []
        const extractPaths = currentSelection.includes(hitTilePath) ? currentSelection : [hitTilePath]
        const extractItems = extractPaths.flatMap((path) => {
          const item = itemByPath.get(path)
          return item ? [item] : []
        })
        if (!extractItems.length) return
        const tileRect = hitTile.getBoundingClientRect()
        const relX = tileRect.width > 0 ? Math.min(1, Math.max(0, (event.clientX - tileRect.left) / tileRect.width)) : 0.5
        const relY = tileRect.height > 0 ? Math.min(1, Math.max(0, (event.clientY - tileRect.top) / tileRect.height)) : 0.5
        const pointerFlow = reactFlow.screenToFlowPosition(start)
        // 将鼠标按中的那张子图对齐指针相对位置，若多选了多张则按顺序横向排开
        const orderedItems = extractItems.length > 1
          ? [itemByPath.get(hitTilePath)!, ...extractItems.filter((item) => item.path !== hitTilePath)]
          : extractItems
        const firstSize = sizeForExtractedUploadItem(orderedItems[0])
        let cursorX = Math.round(pointerFlow.x - firstSize.width * relX)
        const baseY = Math.round(pointerFlow.y - firstSize.height * relY)
        const extractedNodes: Node[] = orderedItems.map((item, idx) => {
          const size = idx === 0 ? firstSize : sizeForExtractedUploadItem(item)
          const position = { x: cursorX, y: baseY }
          cursorX += size.width + 24
          return {
            id: `extract-${idx}-${crypto.randomUUID()}`,
            type: 'uploadNode',
            position,
            data: { path: item.path, label: item.label },
          }
        })
        altDrag.current = { nodes: extractedNodes, start, includeInputs: false }
        suppressCopyContextMenu.current = rightButton
      } else {
        const selectedIds = new Set(picked.nodes.map((node) => node.id))
        const ids = selectedIds.has(id) ? selectedIds : canvasSelectionIds(currentGraph.nodes, [id])
        // 翻页和替换后的当前图片由绘画卡片维护，不能直接取任务的第一张结果。
        const hitResult = event.target.closest<HTMLElement>('[data-paint-result]')
        const getPaintResult = (node: Node) => {
          const frame = node.id === id && hitResult ? hitResult : event.currentTarget.querySelector<HTMLElement>(
            `.react-flow__node[data-id="${CSS.escape(node.id)}"] .paint-result-frame[data-paint-result]`,
          )
          // 折叠分组中的子节点没有挂载图片框。
          const path = frame?.dataset.paintResult ?? (node.parentId ? imagePathsByNodeRef.current.get(node.id)?.[0] : undefined)
          if (!path) return
          if (!frame || node.parentId) return { path }
          // 仅取图片区域，排除翻页栏，并让宫格裁片从鼠标按下的位置开始移动。
          const { left, top } = frame.getBoundingClientRect()
          const position = reactFlow.screenToFlowPosition({ x: left, y: top }, { snapToGrid: false })
          return { path, position, width: frame.offsetWidth, height: frame.offsetHeight }
        }
        const cleanNodes = prepareAltDragNodes(currentGraph.nodes, ids, rightButton ? getPaintResult : undefined)
        if (!cleanNodes.length) return
        altDrag.current = { nodes: cleanNodes, start, includeInputs: leftButton }
        suppressCopyContextMenu.current = rightButton
      }
    } else {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 忽略部分环境中 pointer capture 不可用的情况
    }
    event.currentTarget.focus({ preventScroll: true })
    setPicker(null)
  }

  function toggleImageSelection(target: Element) {
    const id = target.closest<HTMLElement>('.canvas-image-pick-candidate')?.dataset.id
    const node = id && imageSelection ? nodes.find(item => item.id === id) : undefined
    if (!node || !imageSelection) return false
    const paths = selectableCanvasPaths(node, imagePathsByNode, imageSelection.media)
    const hit = target.closest<HTMLElement>('[data-canvas-image], [data-canvas-media]')
    const hitPath = hit?.dataset.canvasImage ?? hit?.dataset.canvasMedia
    const path = hitPath && paths.includes(hitPath) ? hitPath : paths[0]
    if (!path) return false
    setImageSelection(current => {
      if (!current) return current
      if (current.paths.includes(path)) return { ...current, paths: current.paths.filter(item => item !== path) }
      if (current.limit === 1) return { ...current, paths: [path] }
      if (current.paths.length >= current.limit) return current
      return { ...current, paths: [...current.paths, path] }
    })
    return true
  }

  async function selectReferenceFiles() {
    if (!imageSelection || selectingLocalFiles) return
    const selection = imageSelection
    setSelectingLocalFiles(true)
    try {
      const paths = selection.media === 'image'
        ? await api.pickImageFiles(selection.limit > 1) : await api.pickCanvasFiles(selection.limit > 1)
      const current = imageSelectionRef.current
      if (!current || current.apply !== selection.apply || !paths.length) return
      const invalid = paths.find(path => !acceptsReferenceFile(path, selection.media))
      if (invalid) throw new Error(`当前选择不支持 ${fileName(invalid)}`)
      const next = selection.limit > 1 && selection.media !== 'image' ? [...new Set([...current.paths, ...paths])] : paths
      if (next.length > selection.limit) {
        pushToast({ title: `最多选择 ${selection.limit} ${selection.media === 'image' ? '张图片' : '个文件'}`,
          body: '请减少选择数量后重试', tone: 'error' })
      } else {
        selection.apply(next)
        setImageSelection(undefined)
      }
    } catch (error) {
      if (imageSelectionRef.current?.apply === selection.apply) {
        pushToast({ title: selection.media === 'image' ? '无法选择本地图片' : '无法选择参考素材', body: String(error), tone: 'error' })
      }
    } finally {
      setSelectingLocalFiles(false)
    }
  }

  function setNearbyImageOutput(port: HTMLElement | null) {
    if (nearbyImageOutput.current === port) return
    nearbyImageOutput.current?.removeAttribute('data-nearby')
    port?.setAttribute('data-nearby', '')
    nearbyImageOutput.current = port
  }

  function updateNearbyImageOutput(event: PointerEvent<HTMLDivElement>) {
    const stage = event.currentTarget
    if (event.buttons || event.pointerType === 'touch' || imageSelection || stage.hasAttribute('data-connecting') ||
      !(event.target instanceof Element) || !event.target.classList.contains('react-flow__pane')) {
      setNearbyImageOutput(null)
      return
    }

    const point = { x: event.clientX, y: event.clientY }
    const flowPoint = reactFlow.screenToFlowPosition(point, { snapToGrid: false })
    const candidates = reactFlow.getIntersectingNodes({
      x: flowPoint.x - IMAGE_OUTPUT_HOVER_REACH,
      y: flowPoint.y - IMAGE_OUTPUT_HOVER_HALF_HEIGHT,
      width: IMAGE_OUTPUT_HOVER_REACH,
      height: IMAGE_OUTPUT_HOVER_HALF_HEIGHT * 2,
    })
    const zoom = reactFlow.getZoom()
    let nearest: HTMLElement | null = null
    let nearestDistance = Infinity
    for (const node of candidates) {
      if (node.hidden) continue
      const port = stage.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"] .canvas-image-output`)
      if (!port) continue
      const rect = port.getBoundingClientRect()
      const x = point.x - (rect.left + rect.width / 2)
      const y = point.y - (rect.top + rect.height / 2)
      if (x < 0 || x > IMAGE_OUTPUT_HOVER_REACH * zoom || Math.abs(y) > IMAGE_OUTPUT_HOVER_HALF_HEIGHT * zoom) continue
      const distance = Math.hypot(x, y)
      if (distance < nearestDistance) {
        nearest = port
        nearestDistance = distance
      }
    }
    setNearbyImageOutput(nearest)
  }

  function moveCanvasPointer(event: PointerEvent<HTMLDivElement>) {
    const pan = panGesture.current
    if (pan) {
      if (!event.buttons) { panGesture.current = null; return }
      const dx = event.clientX - pan.x
      const dy = event.clientY - pan.y
      if (!pan.moved && Math.hypot(dx, dy) < 5) return
      if (!pan.moved) event.currentTarget.setPointerCapture(event.pointerId)
      pan.moved = true
      suppressCopyContextMenu.current = true
      void reactFlow.setViewport({ ...pan.origin, x: pan.origin.x + dx, y: pan.origin.y + dy })
      return
    }
    if (!event.isPrimary) return
    updateNearbyImageOutput(event)
    if (event.target instanceof Element && event.target.closest('.react-flow')) {
      lastCanvasPointer.current = { x: event.clientX, y: event.clientY }
    }
    const image = imageDrag.current
    if (image && (image.active || Math.hypot(event.clientX - image.start.x, event.clientY - image.start.y) >= 5)) {
      if (event.buttons === 0 && image.active) {
        finishCanvasPointer(event)
        return
      }
      const newlyActivated = !image.active
      if (newlyActivated) {
        if (image.capturesPointer) {
          try {
            event.currentTarget.setPointerCapture(event.pointerId)
          } catch {
            // 忽略部分环境中 pointer capture 不可用的情况
          }
        }
        if (image.source === 'library') suppressAltClick.current = true
        image.active = true
        image.dropRect = favoritesRef.current?.querySelector('.canvas-assets-drop')?.getBoundingClientRect() ?? null
        image.panelRect = favoritesRef.current?.getBoundingClientRect() ?? null
        image.flowRect = stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect() ?? null
      }
      const inRect = (rect: DOMRect | null) => Boolean(
        rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
      )
      const overPanel = inRect(image.panelRect) || inRect(image.dropRect)
      const overLibrary = image.source === 'canvas' && overPanel
      const overFlow = image.source === 'library' && inRect(image.flowRect) && !overPanel
      const category = image.assetId && overPanel
        ? document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-collection-scope]:not([data-collection-scope="all"])')
        : null
      const dropScope = category?.dataset.collectionScope
      const stateChanged = newlyActivated || image.overLibrary !== overLibrary || image.overFlow !== overFlow || image.dropScope !== dropScope
      image.dropScope = dropScope
      const prevOverLibrary = image.overLibrary
      if (image.overLibrary !== overLibrary) {
        image.overLibrary = overLibrary
        setDragOverLibrary(overLibrary)
      }
      image.overFlow = overFlow
      const extractInFav = galleryExtractDrag.current
      if (extractInFav && extractInFav.pointerId === event.pointerId) {
        if (overLibrary) {
          if (extractInFav.active) {
            extractInFav.active = false
            extractInFav.outsideSource = false
            extractInFav.reorderPlan = null
            stopGalleryAutoScroll()
            clearGalleryDropMarker()
            setGalleryDragGhost(null)
          }
        } else {
          const activatingExtract = !extractInFav.active
          if (activatingExtract) {
            extractInFav.active = true
            suppressAltClick.current = true
            for (const el of extractInFav.tileElements) el.classList.add('is-extracting')
          }
          if (activatingExtract || prevOverLibrary) setLibraryDragGhost(null)
          updateGalleryDragFeedback(extractInFav, event.clientX, event.clientY, activatingExtract || prevOverLibrary)
          return
        }
      }
      const showGhost = image.source === 'library' || overLibrary
      const ghostX = Math.min(event.clientX + 14, Math.max(12, window.innerWidth - 220))
      const ghostY = Math.min(event.clientY + 14, Math.max(12, window.innerHeight - 68))
      if (stateChanged) {
        if (showGhost) {
          setLibraryDragGhost({
            source: image.source,
            previewUrl: image.previewUrl,
            label: image.label,
            dropScope,
            dropLabel: category?.querySelector('.canvas-favorites-cat-label')?.textContent ?? undefined,
            ready: image.source === 'library' ? overFlow || !!dropScope : overLibrary,
            x: ghostX,
            y: ghostY,
          })
        } else {
          setLibraryDragGhost(null)
        }
      }
      if (dragPreviewRef.current && showGhost) {
        dragPreviewRef.current.style.transform = `translate3d(${ghostX}px, ${ghostY}px, 0)`
      }
      return
    }
    const extract = galleryExtractDrag.current
    if (extract) {
      if (extract.pointerId !== event.pointerId) return
      if (event.buttons === 0) {
        finishCanvasPointer(event)
        return
      }
      const dist = Math.hypot(event.clientX - extract.start.x, event.clientY - extract.start.y)
      if (!extract.active && dist >= 6) {
        extract.active = true
        suppressAltClick.current = true
        try {
          event.currentTarget.setPointerCapture(event.pointerId)
        } catch {
          // 忽略部分环境中 pointer capture 不可用的情况
        }
        for (const el of extract.tileElements) el.classList.add('is-extracting')
        updateGalleryDragFeedback(extract, event.clientX, event.clientY, true)
      } else if (extract.active) {
        updateGalleryDragFeedback(extract, event.clientX, event.clientY, false)
      }
      return
    }
    traceEraser(event.clientX, event.clientY)
    const selection = boxSelection.current
    if (selection) {
      const bounds = event.currentTarget.getBoundingClientRect()
      setSelectionBox({
        x: Math.min(selection.start.x, event.clientX) - bounds.left,
        y: Math.min(selection.start.y, event.clientY) - bounds.top,
        width: Math.abs(event.clientX - selection.start.x),
        height: Math.abs(event.clientY - selection.start.y),
      })
    }
    const copy = altDrag.current
    if (!copy) return
    if (event.buttons === 0) {
      finishCanvasPointer(event)
      return
    }
    const dx = event.clientX - copy.start.x
    const dy = event.clientY - copy.start.y
    const currentZoom = reactFlow.getZoom()
    const offset = (position: XYPosition) => ({ x: position.x + dx / currentZoom, y: position.y + dy / currentZoom })
    const origins = copy.copyOrigins
    if (origins) {
      setNodes((current) => current.map((node) => {
        const origin = origins.get(node.id)
        return origin ? { ...node, position: offset(origin) } : node
      }))
    } else if (Math.hypot(dx, dy) >= 4) {
      const ids = new Map(copy.nodes.map((node) => [node.id, crypto.randomUUID()]))
      const copyOrigins = new Map<string, XYPosition>()
      const copies = copy.nodes.map((node) => {
        const id = ids.get(node.id)!
        const copiedParentId = node.parentId ? ids.get(node.parentId) : undefined
        if (!copiedParentId) copyOrigins.set(id, node.position)
        const bound = bindCanvasCopy(node, id, canvas.id)
        return {
          ...bound,
          parentId: copiedParentId,
          extent: copiedParentId ? node.extent : undefined,
          position: copiedParentId ? node.position : offset(node.position),
          selected: !copiedParentId,
          dragging: false,
          data: { ...bound.data, running: false },
        }
      })
      copy.copyOrigins = copyOrigins
      suppressAltClick.current = true
      setAltDraggedIds(new Set(ids.values()))
      recordEdit()
      setNodes((current) => [
        ...current.map((node) => ({ ...node, selected: false })),
        ...copies,
      ])
      setEdges((current) => {
        const deselected = current.map((edge) => ({ ...edge, selected: false }))
        if (!copy.includeInputs) return deselected
        const inputs = current.filter((edge) => ids.has(edge.target)).map((edge) => ({
          ...edge, id: crypto.randomUUID(), source: ids.get(edge.source) ?? edge.source,
          target: ids.get(edge.target)!, selected: false,
        }))
        return [...deselected, ...inputs]
      })
    }
  }

  function finishCanvasPointer(event: PointerEvent<HTMLDivElement>) {
    if (panGesture.current) { panGesture.current = null; return }
    if (!event.isPrimary) return
    const image = imageDrag.current
    const extract = galleryExtractDrag.current
    if (image?.active) {
      if (image.source === 'canvas') {
        const inRect = (rect: DOMRect | null) => Boolean(
          rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
        )
        const hitElement = document.elementFromPoint(event.clientX, event.clientY)
        const insideLibrary = inRect(image.dropRect) || inRect(image.panelRect) || Boolean(hitElement?.closest('.canvas-favorites'))
        if (insideLibrary) {
          void favoritesActions.current?.saveImages([image.path], hitElement)
          if (image.sourceNodeId && image.originPos) {
            const restoreId = image.sourceNodeId
            const restorePos = image.originPos
            const restore = () => {
              setNodes((current) => current.map((node) => (node.id === restoreId ? { ...node, position: restorePos, dragging: false } : node)))
            }
            restore()
            window.requestAnimationFrame(restore)
          }
        } else if (extract && extract.pointerId === event.pointerId && extract.active) {
          const containerRect = extract.gridElement?.isConnected ? extract.gridElement.getBoundingClientRect() : extract.sourceRect
          const outside = isPointerOutsideGallery(event.clientX, event.clientY, containerRect, extract.canReorder ? undefined : 0)
          const flowRect = image.flowRect ?? stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect() ?? null
          const inFlow = Boolean(
            flowRect && event.clientX >= flowRect.left && event.clientX <= flowRect.right && event.clientY >= flowRect.top && event.clientY <= flowRect.bottom,
          )
          if (outside && inFlow) {
            commitGalleryExtract(extract, { x: event.clientX, y: event.clientY })
          } else if (!outside && extract.canReorder) {
            const finalPlan = evaluateGalleryReorder(extract, event.clientX, event.clientY) ?? extract.reorderPlan
            if (finalPlan) commitGalleryReorder(extract, finalPlan)
          }
        }
      } else if (image.source === 'library') {
        const inRect = (rect: DOMRect | null) => Boolean(
          rect && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
        )
        const hit = document.elementFromPoint(event.clientX, event.clientY)
        const scope = hit?.closest<HTMLElement>('[data-collection-scope]')?.dataset.collectionScope
        const overPanel = inRect(image.panelRect) || Boolean(hit?.closest('.canvas-favorites'))
        const inFlow = inRect(image.flowRect) || Boolean(hit?.closest('.react-flow'))
        if (image.assetId && scope && scope !== 'all') {
          void favoritesActions.current?.moveImage(image.assetId, scope)
        } else if (inFlow && !overPanel) {
          insertAsset(image.path, { x: event.clientX, y: event.clientY })
        }
      }
    } else if (extract?.active && extract.pointerId === event.pointerId) {
      const containerRect = extract.gridElement?.isConnected ? extract.gridElement.getBoundingClientRect() : extract.sourceRect
      const outside = isPointerOutsideGallery(event.clientX, event.clientY, containerRect, extract.canReorder ? undefined : 0)
      const flowRect = stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect() ?? null
      const inFlow = Boolean(
        flowRect && event.clientX >= flowRect.left && event.clientX <= flowRect.right && event.clientY >= flowRect.top && event.clientY <= flowRect.bottom,
      )
      if (outside && inFlow) {
        commitGalleryExtract(extract, { x: event.clientX, y: event.clientY })
      } else if (!outside && extract.canReorder) {
        const finalPlan = evaluateGalleryReorder(extract, event.clientX, event.clientY) ?? extract.reorderPlan
        if (finalPlan) commitGalleryReorder(extract, finalPlan)
      }
    }
    stopEraser(event)
    const selection = boxSelection.current
    if (selection?.replace) setEdges(current => current.map(edge => edge.selected ? { ...edge, selected: false } : edge))
    if (selection && Math.hypot(event.clientX - selection.start.x, event.clientY - selection.start.y) >= 4) {
      const left = Math.min(selection.start.x, event.clientX)
      const right = Math.max(selection.start.x, event.clientX)
      const top = Math.min(selection.start.y, event.clientY)
      const bottom = Math.max(selection.start.y, event.clientY)
      const selectedIds = new Set(Array.from(event.currentTarget.querySelectorAll<HTMLElement>('.react-flow__node'))
        .filter((element) => {
          const rect = element.getBoundingClientRect()
          return rect.right > left && rect.left < right && rect.bottom > top && rect.top < bottom
        }).map((element) => element.dataset.id))
      setNodes((current) => current.map((node) => selectedIds.has(node.id)
        ? { ...node, selected: !selection.subtract } : selection.replace && node.selected ? { ...node, selected: false } : node))
    } else if (selection?.replace) {
      setNodes(current => current.map(node => node.selected ? { ...node, selected: false } : node))
    }
    cancelCanvasPointer()
    if (suppressAltClick.current) {
      window.setTimeout(() => {
        suppressAltClick.current = false
      }, 0)
    }
  }

  function cancelCanvasPointer() {
    panGesture.current = null
    boxSelection.current = null
    altDrag.current = null
    setAltDraggedIds(null)
    if (galleryExtractDrag.current) {
      const { pointerId, tileElements } = galleryExtractDrag.current
      stopGalleryAutoScroll()
      clearGalleryDropMarker()
      if (stageRef.current?.hasPointerCapture?.(pointerId)) {
        try {
          stageRef.current.releasePointerCapture(pointerId)
        } catch {
          // 忽略已释放的指针捕获
        }
      }
      for (const el of tileElements) el.classList.remove('is-extracting')
      galleryExtractDrag.current = null
    }
    setGalleryDragGhost(null)
    eraser.current = null
    imageDrag.current = null
    setLibraryDragGhost(null)
    setDragOverLibrary(false)
    setSelectionBox(null)
    setEraserTrail(null)
  }

  function stopEraser(event: PointerEvent<HTMLDivElement>) {
    if (!eraser.current) return
    traceEraser(event.clientX, event.clientY)
    const { ids } = eraser.current
    eraser.current = null
    setEraserTrail(null)
    if (ids.size === 0) return
    recordEdit()
    setEdges((current) => current.filter((edge) => !ids.has(edge.id)))
  }

  return {
    captureStageClick, releaseStagePointer, captureStageMenu,
    cancelCanvasPointer, toggleImageSelection, startCanvasPointer, moveCanvasPointer,
    setNearbyImageOutput, finishCanvasPointer, selectReferenceFiles,
  }
}
