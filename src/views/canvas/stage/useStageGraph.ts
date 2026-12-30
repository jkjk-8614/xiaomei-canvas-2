import { useNavSettings, useSettings } from '../../../globalSettings'
import { createPromptRuns } from '../paint/canvasPromptRuns'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  useEdgesState, useNodesState, useStoreApi, useReactFlow, type Edge, type Node, type NodeChange,
  type Viewport, type XYPosition,
} from '@xyflow/react'
import { api, type CanvasLayerSource } from '../../../api'
import { estimateInitialCanvasZoom, isFlowRectInViewport, pickCanvasPreviewEdge } from '../../../canvasPreviewLoader'
import { canvasImageOptions } from '../../../providerCapabilities'
import { useWorkbench, type CanvasPreviewPromoteTarget } from '../../../store'
import { type Task } from '../../../types'
import { savedTask } from '../graph/imageProtection'
import {
  MAX_CANVAS_ZOOM, MIN_CANVAS_ZOOM, readCanvasViewport, rememberCanvasViewport,
  type CanvasInitialViewportHint,
} from '../canvasViewport'
import { findNonOverlappingPosition } from '../canvasNavHelpers'
import { arrangeWorkshop } from './workshopLayout'
import { trackOpenCanvas } from '../../assets/assetWorkspaceIndex'
import { type CanvasSelectionMedia } from '../graph/CanvasNodeTools'
import { DEFAULT_COMPOSER_INSETS } from '../graph/canvasNodeData'
import { canvasFileKind, canvasUploadItems } from '../graph/canvasNodePorts'
import { canvasNodePosition, fitCanvasGroups, readCanvasGraph, type CanvasGraph } from '../graph/canvasGraph'
import { useCanvasUndo } from '../graph/useCanvasUndo'
import { type PaintNodeData } from '../graph/nodeTypes'
import { cachedPaintSize, paintSizeSource, samePaintRequest, buildPaintRequest } from '../paint/paintRequest'
import { comfyCanvasNode } from '../graph/nodeInputs'
import { type CanvasStageProps } from './stageTypes'

interface Inputs {
  props: CanvasStageProps
}

export function useStageGraph({ props }: Inputs) {
  const { canvas, initialGraph: storedGraph, visible } = props

  const draftKey = 'xiaomei:reload-graph:' + canvas.id
  const [initialGraph] = useState(() => {
    try {
      const draft = sessionStorage.getItem(draftKey)
      if (draft) return readCanvasGraph(draft)
    } catch (error) { console.error('Unable to restore canvas draft', error) }
    return storedGraph
  })
  const canvasGridStyle = useWorkbench((state) => state.canvasGridStyle)
  const pendingRetouchNode = useRef<string | null>(null)
  const takeRetouchNode = useCallback((nodes: Node[]) => {
    if (!pendingRetouchNode.current) return
    const image = nodes.find(node => node.id === pendingRetouchNode.current)
    if (image) pendingRetouchNode.current = null
    return image
  }, [])
  const retouch = useWorkbench(state => state.requestedRetouchResult)
  const requestedComfyWorkflow = useWorkbench((state) => state.requestedComfyWorkflow)
  const providers = useWorkbench((state) => state.providers)
  const tasks = useWorkbench((state) => state.tasks)
  const refreshTasks = useWorkbench((state) => state.refreshTasks)
  const pushToast = useWorkbench((state) => state.pushToast)
  const promoteCanvasPreviews = useWorkbench((state) => state.promoteCanvasPreviews)
  const [promptRuns] = useState(() => createPromptRuns(api))
  const activeChatRunIdsRef = useRef(new Map<string, string>())
  const chatStreamBuffersRef = useRef(
    new Map<string, { nodeId: string; rawContent: string; explicitReasoning: string; rafId?: number }>(),
  )

  const imageProviders = useMemo(() => canvasImageOptions(providers).providers, [providers])
  const paintNeedsRefresh = useCallback((node: Node, task: Task, prompts: string[], images: string[]) => {
    const data = node.data as PaintNodeData
    try {
      const size = cachedPaintSize(paintSizeSource(data, imageProviders, images))
      return !samePaintRequest(buildPaintRequest(data, imageProviders, prompts, images, size), task)
    } catch {
      return false
    }
  }, [imageProviders])
  const reactFlow = useReactFlow()
  const flowStoreApi = useStoreApi()
  const [initialViewport] = useState(() => readCanvasViewport(canvas.id))
  const viewportReadyRef = useRef(false)
  const initialViewportHint = useMemo<CanvasInitialViewportHint>(() => {
    const viewportSize = typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 }
    return {
      zoom: estimateInitialCanvasZoom(initialViewport, initialGraph.nodes, viewportSize, 1),
      transform: initialViewport ? [initialViewport.x, initialViewport.y, initialViewport.zoom] : undefined,
      readyRef: viewportReadyRef,
    }
  }, [initialViewport, initialGraph.nodes])
  const pendingViewport = useRef<Viewport | undefined>(undefined)
  function markViewportReady(viewport?: Viewport) {
    viewportReadyRef.current = true
    if (visible && viewport) pendingViewport.current = viewport
  }

  const saveViewport = useCallback(() => {
    if (!pendingViewport.current) return
    rememberCanvasViewport(canvas.id, pendingViewport.current)
    pendingViewport.current = undefined
  }, [canvas.id])
  const handleViewportMoveEnd = useCallback(() => {
    saveViewport()
    promoteCanvasPreviews(() => {
      const flowState = flowStoreApi.getState()
      const tasksById = useWorkbench.getState().tasksById
      const dpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1
      const zoom = flowState.transform[2]
      const visibleItems: CanvasPreviewPromoteTarget[] = []
      for (const internal of flowState.nodeLookup.values()) {
        if (internal.hidden) continue
        const pos = internal.internals.positionAbsolute
        const width = internal.measured.width ?? 360
        const height = internal.measured.height ?? 360
        if (!isFlowRectInViewport(
          { x: pos.x, y: pos.y, width, height },
          flowState.transform,
          { width: flowState.width, height: flowState.height },
        )) continue
        const maxEdge = pickCanvasPreviewEdge({
          displayWidth: width,
          displayHeight: height,
          zoom,
          devicePixelRatio: dpr,
          selected: internal.selected,
        })
        const d = internal.data as Record<string, unknown>
        if (internal.type === 'uploadNode' || internal.type === 'assetNode') {
          const items = canvasUploadItems(d)
          const tileEdge = items.length > 1 ? pickCanvasPreviewEdge({
            displayWidth: 180,
            displayHeight: 180,
            zoom,
            devicePixelRatio: dpr,
          }) : maxEdge
          for (const item of items) {
            if (canvasFileKind(item.path) === 'image') visibleItems.push({ path: item.path, maxEdge: tileEdge })
          }
        } else if (internal.type === 'paintNode' || internal.type === 'generatorNode') {
          const lastTaskId = typeof d.lastTaskId === 'string' ? d.lastTaskId : undefined
          const linked = savedTask(d, lastTaskId ? tasksById[lastTaskId] : undefined)
          const replacements = d.resultReplacements as Record<string, string> | undefined
          if (linked?.resultPaths.length) {
            const idx = typeof d.resultTaskIndex === 'number' ? d.resultTaskIndex : 0
            const chosen = linked.resultPaths[idx] ?? linked.resultPaths[0]
            if (chosen) visibleItems.push({ path: replacements?.[chosen] ?? chosen, maxEdge })
          } else if (typeof d.resultPath === 'string' && d.resultPath) {
            visibleItems.push({ path: d.resultPath, maxEdge })
          } else if (Array.isArray(d.gridSlices) && typeof d.gridSlices[0] === 'string') {
            visibleItems.push({ path: d.gridSlices[0], maxEdge })
          }
        }
      }
      return visibleItems
    })
  }, [flowStoreApi, promoteCanvasPreviews, saveViewport])

  useEffect(() => {
    if (!visible) return
    window.addEventListener('pagehide', saveViewport)
    return () => {
      window.removeEventListener('pagehide', saveViewport)
      saveViewport()
    }
  }, [visible, saveViewport])

  const stageRef = useRef<HTMLDivElement>(null)
  const contextSwap = useRef<{ image: HTMLImageElement; src: string; path: string; original: string } | null>(null)
  const contextMenuTarget = useRef<HTMLImageElement | null>(null)
  const contextHoverTimer = useRef(0)
  const nearbyImageOutput = useRef<HTMLElement | null>(null)
  const topToolbar = useRef<HTMLDivElement>(null)
  const bottomToolbar = useRef<HTMLDivElement>(null)
  const addNodeOrb = useRef<HTMLButtonElement>(null)
  const [composerInsets, setComposerInsets] = useState(DEFAULT_COMPOSER_INSETS)
  const [ocrSource, setOcrSource] = useState<{ id: string; path: string }>()
  const [smartEditSource, setSmartEditSource] = useState<{ id: string; path: string; initialPrompt?: string }>()
  const [layerDialog, setLayerDialog] = useState<{ source: CanvasLayerSource; jobId?: string; nodeId?: string }>()
  const [sliceSource, setSliceSource] = useState<{ id: string; path: string }>()
  const [portraitSource, setPortraitSource] = useState<{ id: string; path: string }>()
  const [imageSelection, setImageSelection] = useState<{
    nodeId: string; paths: string[]; limit: number; apply: (paths: string[]) => void; media: CanvasSelectionMedia
  }>()
  const imageSelectionRef = useRef(imageSelection)
  useLayoutEffect(() => { imageSelectionRef.current = imageSelection }, [imageSelection])
  const [selectingLocalFiles, setSelectingLocalFiles] = useState(false)
  const [groupCutout, setGroupCutout] = useState<{ total: number; processed?: number; single?: boolean; startedAt: number }>()
  const groupCutoutBusy = !!groupCutout
  const openImageSelection = useCallback((
    nodeId: string, paths: string[], limit: number, apply: (paths: string[]) => void, media: CanvasSelectionMedia = 'image',
  ) => {
    setImageSelection({ nodeId, paths, limit, apply, media })
    stageRef.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => { stageRef.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => {
    const stage = stageRef.current
    const top = topToolbar.current
    const bottom = bottomToolbar.current
    const orb = addNodeOrb.current
    if (!stage || !top || !bottom || !orb) return
    const measure = () => {
      const rect = stage.getBoundingClientRect()
      const next = {
        top: Math.ceil(top.getBoundingClientRect().bottom - rect.top) + 8,
        bottom: Math.ceil(rect.bottom - bottom.getBoundingClientRect().top) + 8,
        right: Math.ceil(rect.right - orb.getBoundingClientRect().left) + 8,
      }
      setComposerInsets(current => current.top === next.top && current.bottom === next.bottom && current.right === next.right ? current : next)
    }
    const observer = new ResizeObserver(measure)
    for (const element of [stage, top, bottom, orb]) observer.observe(element)
    measure()
    return () => observer.disconnect()
  }, [])
  const initialNodes = useMemo(() => fitCanvasGroups(initialGraph.nodes), [initialGraph])
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>(initialNodes)
  const openImageOcr = useCallback((id: string, path: string) => {
    setOcrSource({ id, path })
    setNodes(current => current.map(node => node.selected ? { ...node, selected: false } : node))
  }, [setNodes])
  const openSmartEdit = useCallback((id: string, path: string, initialPrompt?: string) => setSmartEditSource({ id, path, initialPrompt }), [])
  const openLongSlices = useCallback((id: string, path: string) => setSliceSource({ id, path }), [])
  const openPortraitRetouch = useCallback((id: string, path: string) => setPortraitSource({ id, path }), [])
  const navPrefs = useNavSettings()
  const { followDownstream, alignGuides, snapGrid, autoAvoid, showMap } = navPrefs
  const controls = useSettings()
  const spaceHeld = useRef(false)
  function beginSpacePan() { spaceHeld.current = true }
  const panGesture = useRef<{ x: number; y: number; origin: { x: number; y: number; zoom: number }; moved: boolean } | null>(null)
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    function release(event: KeyboardEvent | Event) {
      if (event instanceof KeyboardEvent && event.code !== 'Space') return
      spaceHeld.current = false
    }
    function wheel(event: WheelEvent) {
      if (!(event.target instanceof Element) || !event.target.closest('.react-flow__renderer')) return
      if (event.target.closest('.nowheel, dialog')) return
      if (event.target.closest('textarea, input, select, [contenteditable=true], [role=listbox]')) {
        if (!useSettings.getState().wheelPan) event.stopPropagation()
        return
      }
      const p = useSettings.getState()
      if (!p.wheelPan) return
      event.stopPropagation()
      event.preventDefault()
      const v = reactFlow.getViewport()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
      const dx = event.deltaX * unit
      const dy = event.deltaY * unit
      if ((event.ctrlKey || event.metaKey) && (p.ctrlZoom || (event.ctrlKey && Math.abs(dy) < 50))) {
        const rect = event.target.closest('.react-flow__renderer')!.getBoundingClientRect()
        const zoom = Math.max(MIN_CANVAS_ZOOM, Math.min(MAX_CANVAS_ZOOM, v.zoom * 2 ** (-dy * 0.002)))
        const scale = 1 - zoom / v.zoom
        void reactFlow.setViewport({ zoom, x: v.x + (event.clientX - rect.left - v.x) * scale,
          y: v.y + (event.clientY - rect.top - v.y) * scale })
      } else {
        const horizontal = p.shiftPan && event.shiftKey
        void reactFlow.setViewport({ ...v, x: v.x - dx - (horizontal ? dy : 0), y: v.y - (horizontal ? 0 : dy) })
      }
    }
    stage.addEventListener('wheel', wheel, { capture: true, passive: false })
    window.addEventListener('keyup', release)
    window.addEventListener('blur', release)
    return () => {
      stage.removeEventListener('wheel', wheel, true)
      window.removeEventListener('keyup', release)
      window.removeEventListener('blur', release)
    }
  }, [reactFlow])
  const autoAvoidRef = useRef(autoAvoid)
  const snapGridRef = useRef(snapGrid)
  useEffect(() => {
    autoAvoidRef.current = autoAvoid
    snapGridRef.current = snapGrid
  }, [autoAvoid, snapGrid])

  const resolveAutoAvoid = useCallback((desired: XYPosition, size: { width: number; height: number }, existingNodes: Node[], excludeId?: string): XYPosition => {
    const step = snapGridRef.current ? useSettings.getState().gap : 0
    if (!autoAvoidRef.current) {
      return step > 0
        ? { x: Math.round(desired.x / step) * step, y: Math.round(desired.y / step) * step }
        : desired
    }
    return findNonOverlappingPosition(desired, size, existingNodes, {
      excludeId,
      gap: 28,
      snapStep: step,
    })
  }, [])

  const nodePlacement = useRef(new Map<string, XYPosition>())
  const lastCanvasPointer = useRef<XYPosition | null>(null)
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initialGraph.edges)
  const graphRef = useRef<CanvasGraph>({ nodes, edges })
  useLayoutEffect(() => { graphRef.current = { nodes, edges } }, [nodes, edges])
  useEffect(() => trackOpenCanvas(() => graphRef.current), [])
  const { record, undo, redo } = useCanvasUndo({ nodes, edges }, (graph) => {
    setNodes(graph.nodes.map(({ dragging: _dragging, ...node }) => ({
      ...node, data: { ...node.data, running: false },
    })))
    setEdges(graph.edges)
  })
  const recordEdit = useCallback((key?: string) => record(graphRef.current, key), [record])
  const comfyRetries = useRef(new Map<string, (id: string) => void>())
  const registerComfyRetry = useCallback((id: string, retry: (id: string) => void) => {
    comfyRetries.current.set(id, retry)
    return () => { if (comfyRetries.current.get(id) === retry) comfyRetries.current.delete(id) }
  }, [])
  const retryComfy = useCallback((source: string, id: string) => comfyRetries.current.get(source)?.(id), [])

  useEffect(() => {
    if (!visible) return
    const state = useWorkbench.getState()
    const image = retouch && retouch.canvasId === canvas.id && state.requestedRetouchResult === retouch ? retouch : undefined
    if (!image && (!requestedComfyWorkflow || state.requestedComfyWorkflow !== requestedComfyWorkflow)) return
    const stage = stageRef.current
    if (!stage) return
    const bounds = stage.getBoundingClientRect()
    const center = reactFlow.screenToFlowPosition({ x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 })
    const position = { x: center.x - 215, y: center.y - 205 }
    const current = graphRef.current.nodes
    const neighbors = current.filter(node => !node.hidden).map(node => {
      const origin = canvasNodePosition(node, current)
      const width = node.measured?.width ?? node.width ?? 430
      const height = node.measured?.height ?? node.height ?? 410
      return { ...origin, width, height }
    }).filter(node => node.y < position.y + 434 && node.y + node.height > position.y - 24)
      .sort((a, b) => a.x - b.x)
    for (const node of neighbors) {
      if (node.x < position.x + 454) position.x = Math.max(position.x, node.x + node.width + 30)
    }
    const node: Node = image
      ? { id: crypto.randomUUID(), type: 'uploadNode', position, data: { path: image.path, label: image.label } }
      : comfyCanvasNode(requestedComfyWorkflow!, position)
    if (image) pendingRetouchNode.current = node.id
    useWorkbench.setState(image ? { requestedRetouchResult: undefined } : { requestedComfyWorkflow: undefined })
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), { ...node, selected: true }])
    const end = reactFlow.flowToScreenPosition({ x: position.x + 430, y: position.y + 410 })
    if (end.x > bounds.right - 24 || end.y > bounds.bottom - 42) {
      void reactFlow.fitBounds({ ...position, width: 430, height: 410 }, { padding: 0.25 })
    }
    stage.focus({ preventScroll: true })
  }, [visible, canvas.id, retouch, requestedComfyWorkflow, reactFlow, recordEdit, setNodes])

  const measureNewNodes = useCallback((changes: NodeChange<Node>[]) => {
    let hasPendingPlacement = false
    const workshops = new Map<string, Set<boolean>>()
    for (const change of changes) {
      if (change.type === 'remove') nodePlacement.current.delete(change.id)
      else if (change.type === 'dimensions' && change.dimensions) {
        if (nodePlacement.current.has(change.id)) hasPendingPlacement = true
        const node = reactFlow.getNode(change.id)
        if (node?.data.kind === 'smart_storyboard') {
          const modes = workshops.get(node.id) ?? new Set<boolean>()
          modes.add(false)
          workshops.set(node.id, modes)
        }
        if (node?.data.workshopManaged && typeof node.data.workshopOwner === 'string' && !node.parentId) {
          const modes = workshops.get(node.data.workshopOwner) ?? new Set<boolean>()
          modes.add(!!node.data.workshopDirect)
          workshops.set(node.data.workshopOwner, modes)
        }
      }
    }
    if (!hasPendingPlacement && !workshops.size) {
      onNodesChange(changes)
      return
    }
    const positions: NodeChange<Node>[] = []
    const bounds = hasPendingPlacement && stageRef.current?.querySelector('.react-flow')?.getBoundingClientRect()
    if (bounds) {
      const zoom = reactFlow.getZoom()
      for (const change of changes) {
        if (change.type !== 'dimensions' || !change.dimensions) continue
        const origin = nodePlacement.current.get(change.id)
        if (!origin) continue
        nodePlacement.current.delete(change.id)
        const center = reactFlow.flowToScreenPosition(origin)
        const { width, height } = change.dimensions
        const x = Math.max(bounds.left + 12, Math.min(center.x - width * zoom / 2, bounds.right - width * zoom - 12))
        const y = Math.max(bounds.top + composerInsets.top,
          Math.min(center.y - height * zoom / 2, bounds.bottom - height * zoom - composerInsets.bottom))
        const flowPos = reactFlow.screenToFlowPosition({ x, y })
        const placed = resolveAutoAvoid(flowPos, { width, height }, graphRef.current.nodes, change.id)
        positions.push({ id: change.id, type: 'position', position: placed })
      }
    }
    onNodesChange(positions.length ? [...changes, ...positions] : changes)
    for (const [owner, modes] of workshops) {
      for (const direct of modes) setNodes(current => arrangeWorkshop(current, owner, direct))
    }
  }, [composerInsets, onNodesChange, reactFlow, resolveAutoAvoid, setNodes])

  const setNodeSize = useCallback((id: string, width: number, height: number) => {
    recordEdit(`${id}:size`)
    measureNewNodes([{ id, type: 'dimensions', dimensions: { width, height }, setAttributes: true }])
  }, [measureNewNodes, recordEdit])

  return {
    providers, nodes, tasks, edges, graphRef, takeRetouchNode, setNodes, setEdges, initialGraph, draftKey,
    nodePlacement, recordEdit, resolveAutoAvoid, setGroupCutout, pushToast, stageRef, reactFlow,
    chatStreamBuffersRef, activeChatRunIdsRef, imageProviders, promptRuns, refreshTasks,
    paintNeedsRefresh, topToolbar, bottomToolbar, setLayerDialog, imageSelection, openImageSelection,
    composerInsets, groupCutoutBusy, openImageOcr, openSmartEdit, registerComfyRetry, retryComfy,
    openLongSlices, openPortraitRetouch, setNodeSize, lastCanvasPointer, followDownstream, alignGuides, contextHoverTimer,
    contextMenuTarget, contextSwap, controls, spaceHeld, panGesture, setImageSelection,
    selectingLocalFiles, setSelectingLocalFiles, imageSelectionRef, nearbyImageOutput, undo, redo,
    groupCutout, initialViewportHint, measureNewNodes, onEdgesChange, snapGrid, initialViewport,
    markViewportReady, beginSpacePan, handleViewportMoveEnd, canvasGridStyle, navPrefs, showMap,
    addNodeOrb, ocrSource, setOcrSource, smartEditSource, setSmartEditSource, layerDialog, sliceSource,
    setSliceSource, portraitSource, setPortraitSource,
  }
}
