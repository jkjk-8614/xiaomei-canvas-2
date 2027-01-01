import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { type Node } from '@xyflow/react'
import { api } from '../../../api'
import { cloneRunState } from '../graph/canvasNodeData'
import { canvasFileKind, canvasPorts, canvasUploadItems, fileName } from '../graph/canvasNodePorts'
import { ArchivedCanvasNode } from '../media/CanvasImportedMedia'
import { serializeCanvasGraph, type ScreenInputEdge } from '../graph/canvasGraph'
import { type UploadNodeData } from '../graph/nodeTypes'
import { pruneUploadEdges } from '../graph/nodeInputs'
import { RemovableEdge } from '../graph/CanvasEdges'
import { UploadNodeCard, LayerOutputCard } from '../media/UploadNodeCard'
import { PromptNodeCard } from '../paint/PromptNodeCard'
import { ChatNodeCard } from '../chat/ChatNodeCard'
import { PaintNodeCard } from '../paint/PaintNodeCard'
import { detachPaintReferences } from '../paint/canvasReferenceImages'
import { linkedOutputImages } from '../batch/batchOutputs'
import { StoryboardGroupCard } from '../video/StoryboardGroupCard'
import { SpecialistNodeCard } from '../graph/SpecialistNodeCard'
import { GroupNodeCard } from '../graph/GroupNodeCard'
import { useCanvasResults } from './useCanvasResults'
import { useImageProtection } from './useImageProtection'
import { useCanvasUploads } from './useCanvasUploads'
import { type CanvasStageProps } from './stageTypes'
import { type useStageGraph } from './useStageGraph'
import { type useStagePanels } from './useStagePanels'
import { type usePointerState } from './usePointerState'

import { openCanvasWriters, pendingCanvasSaves } from './editorSaves'

interface Inputs {
  props: CanvasStageProps
  graphState: ReturnType<typeof useStageGraph>
  panels: ReturnType<typeof useStagePanels>
  pointerState: ReturnType<typeof usePointerState>
}

export function useStageDocument({ props, graphState, panels, pointerState }: Inputs) {
  const { initialGraph: storedGraph, canvas, onBack } = props
  const {
    nodes, tasks, edges, graphRef, takeRetouchNode, setNodes, setEdges, initialGraph, draftKey, nodePlacement,
    recordEdit, resolveAutoAvoid, setGroupCutout, pushToast, stageRef, reactFlow,
  } = graphState
  const {
    setSaveError, favoritesRef, favoritesActions, setPicker, setReturning, runningNodePromises,
  } = panels
  const { galleryExtractDrag } = pointerState

  const {
    imagePathsByNodeRef, isAnyNodeInteracting, taskByIdRef, structuralNodes, imagePathsByNode, taskById,
    comfyResults, cloneRuns, canvasImages, retouchRuns, contentNodes, canvasTasks,
  } = useCanvasResults({
    nodes, tasks, edges, graphRef, setNodes, setEdges, initialGraph,
  })
  const protection = useImageProtection(contentNodes, taskById, setNodes, recordEdit)
  const savedGraph = useRef<string | null>(null)
  if (savedGraph.current === null) savedGraph.current = serializeCanvasGraph(storedGraph.nodes, storedGraph.edges)

  const saveGraph = useCallback((json: string) => {
    const previous = pendingCanvasSaves.get(canvas.id) ?? Promise.resolve()
    const save = previous.then(async () => {
      if (json !== savedGraph.current) {
        await api.updateCanvasGraph(canvas.id, json)
        savedGraph.current = json
        window.dispatchEvent(new Event('xiaomei:canvas-graph-saved'))
      }
      try {
        // A restored draft may have been normalized or edited before the first save.
        if (sessionStorage.getItem(draftKey) !== null &&
          json === serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)) {
          sessionStorage.removeItem(draftKey)
        }
      } catch (error) { console.error('Unable to clear canvas draft', error) }
    })
    const settled = save.catch(() => {})
    pendingCanvasSaves.set(canvas.id, settled)
    void settled.then(() => {
      if (pendingCanvasSaves.get(canvas.id) === settled) pendingCanvasSaves.delete(canvas.id)
    })
    return save
  }, [graphRef, canvas.id, draftKey])

  useLayoutEffect(() => {
    const snapshot = () => serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
    const flush = async () => {
      try {
        let json
        do {
          json = snapshot()
          await saveGraph(json)
        } while (json !== snapshot())
        setSaveError('')
      } catch (error) {
        setSaveError(String(error))
        throw error
      }
    }
    // A page reload can tear down IPC before a queued write starts.
    const backup = () => {
      const json = snapshot()
      try {
        if (json !== savedGraph.current || pendingCanvasSaves.has(canvas.id)) sessionStorage.setItem(draftKey, json)
        else sessionStorage.removeItem(draftKey)
      } catch (error) { console.error('Unable to back up canvas draft', error) }
      void saveGraph(json).catch(console.error)
    }
    openCanvasWriters.add(flush)
    window.addEventListener('pagehide', backup)
    return () => {
      openCanvasWriters.delete(flush)
      window.removeEventListener('pagehide', backup)
    }
  }, [setSaveError, graphRef, canvas.id, draftKey, saveGraph])

  const {
    addCanvasFiles, removeGroupBackground, importGroupImages, appendCanvasUploads,
  } = useCanvasUploads({
    nodePlacement, recordEdit, setNodes, imagePathsByNodeRef, resolveAutoAvoid, graphRef, setEdges,
    setGroupCutout, pushToast, stageRef, favoritesRef, favoritesActions, reactFlow,
    setPicker,
  })

  // 修图回传必须在编辑器接收新节点后写入同一条保存队列，避免旧快照覆盖。
  useLayoutEffect(() => {
    const image = takeRetouchNode(nodes)
    if (!image) return
    const json = serializeCanvasGraph(nodes, edges)
    void saveGraph(json).then(() => {
      setSaveError('')
      pushToast({ title: '已保存到画布', body: String(image.data.label), tone: 'success' })
    }, err => {
      setSaveError(String(err))
      pushToast({ title: '图片已插入，画布保存失败', body: String(err), tone: 'error' })
    })
  }, [nodes, edges, takeRetouchNode, pushToast, saveGraph, setSaveError])

  useEffect(() => {
    if (isAnyNodeInteracting) return
    const timer = window.setTimeout(() => {
      const json = serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
      void saveGraph(json).then(() => setSaveError(''), (err) => setSaveError(String(err)))
    }, 500)
    return () => window.clearTimeout(timer)
  }, [setSaveError, graphRef, nodes, edges, isAnyNodeInteracting, saveGraph])

  useEffect(() => () => {
    const raf = galleryExtractDrag.current?.autoScrollRaf
    if (raf != null) window.cancelAnimationFrame(raf)
    const json = serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
    void saveGraph(json).catch(console.error)
  }, [galleryExtractDrag, graphRef, saveGraph])

  async function returnToWorkspace() {
    setReturning(true)
    try {
      const json = serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
      await saveGraph(json)
      // A result may have arrived during the first write, even if the run has already settled.
      const needsFinalSave = runningNodePromises.current.size > 0
        || json !== serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
      const pendingSave = needsFinalSave ? (async () => {
        while (runningNodePromises.current.size > 0) {
          await Promise.allSettled(runningNodePromises.current.values())
        }
        await saveGraph(serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges))
      })() : undefined
      setReturning(false)
      onBack(pendingSave)
    } catch (err) {
      setSaveError(String(err))
      setReturning(false)
    }
  }

  const nodeTypes = useMemo(
    () => ({
      uploadNode: UploadNodeCard,
      assetNode: UploadNodeCard,
      promptNode: PromptNodeCard,
      layerOutputNode: LayerOutputCard,
      chatNode: ChatNodeCard,
      paintNode: PaintNodeCard,
      generatorNode: PaintNodeCard,
      storyboardNode: StoryboardGroupCard,
      specialistNode: SpecialistNodeCard,
      group: GroupNodeCard,
      archivedNode: ArchivedCanvasNode,
    }),
    [],
  )

  const edgeTypes = useMemo(
    () => ({
      removable: RemovableEdge,
    }),
    [],
  )

  const patchNodeData = useCallback(
    (id: string, patch: Record<string, unknown> | ((data: Node['data']) => Node['data']), undoable = true) => {
      if (undoable) recordEdit(`${id}:${Object.keys(patch).join(',')}`)
      const node = graphRef.current.nodes.find(item => item.id === id)
      if (typeof patch !== 'function' && typeof patch.path === 'string' &&
        (node?.type === 'uploadNode' || node?.type === 'assetNode')) {
        const ports = canvasPorts({ type: node.type, data: { ...node.data, ...patch } })
        setEdges(current => pruneUploadEdges(current, id, ports))
      }
      if (typeof patch !== 'function' && Array.isArray(patch.excludedLinkedPaths) && patch.excludedLinkedPaths.length) {
        const { nodes, edges } = graphRef.current
        const removal = (node?.type === 'paintNode' || node?.type === 'chatNode') && !node.data.workshopManaged
          ? detachPaintReferences(edges, node, patch.excludedLinkedPaths, edge => {
            const source = nodes.find(item => item.id === edge.source)
            return source ? linkedOutputImages(source, node, nodes, edges, imagePathsByNodeRef.current, edge.sourceHandle) : []
          }) : undefined
        const excluded = new Set(patch.excludedLinkedPaths)
        if (removal) patch = { ...patch, excludedLinkedPaths: removal.excludedLinkedPaths }
        setEdges(current => current.filter((edge: ScreenInputEdge) =>
          !removal?.disconnect.has(edge.id) &&
          (edge.target !== id || !edge.screenInputPath || !excluded.has(edge.screenInputPath))))
      }
      const story = typeof patch === 'function' ? undefined : patch.story as import('../video/storyboard/types').StoryboardState | undefined
      const applyPatch = (curr: Node[]) => curr.map(n => {
        if (story?.mode === 'film' && n.data.workshopManaged && n.data.workshopOwner === id && n.type === 'paintNode') {
          const row = story.modes.film.items.find(item => item.id === n.data.workshopRow)
          const path = row?.imageHistory[row.activeVersionIndex]?.path
          if (path && n.data.workshopImage !== path) return { ...n, data:{...n.data,workshopImage:path} }
        }
        if (story?.mode === 'film' && !n.data.workshopManaged && n.data.workshopOwner === id) {
          const row = story.modes.film.items.find(item => item.id === n.data.workshopRow)
          if (!row) return n
          const path = row.imageHistory[row.activeVersionIndex]?.path
          if (n.type === 'uploadNode' && path && n.data.path === n.data.workshopPath && path !== n.data.path) {
            return { ...n, data: { ...n.data, path, workshopPath: path } }
          }
          if (n.data.kind === 'video' && n.data.resultPath === n.data.workshopPath &&
            n.data.request === n.data.workshopRequest && !n.data.videoTask) {
            const request = row.videoPrompt?.trim() || row.prompt
            const resultPath = row.clip?.resultPath
            if (request !== n.data.request || resultPath !== n.data.resultPath || path !== n.data.workshopImage) {
              return { ...n, data: { ...n.data, request, workshopRequest: request, resultPath,
                workshopPath: resultPath, workshopImage: path, videoDuration: row.duration,
                videoStatus: resultPath ? 'SUCCEEDED' : undefined,
                ...(n.data.videoMode === 'image' && { videoReferences: path ? [path] : [] }) } }
            }
          }
        }
        if (n.id !== id) return n
        const change = typeof patch === 'function' ? patch(n.data) : patch
        const resetSize = (n.type === 'uploadNode' || n.type === 'assetNode') && typeof change.path === 'string'
          && canvasFileKind(change.path) !== canvasFileKind(String(n.data.path ?? ''))
        return { ...n, ...(resetSize && { width: undefined, height: undefined }), data: { ...n.data, ...change } }
      })
      graphRef.current = { ...graphRef.current, nodes: applyPatch(graphRef.current.nodes) }
      setNodes(applyPatch)
    },
    [graphRef, recordEdit, setNodes, setEdges, imagePathsByNodeRef],
  )

  const deleteNode = useCallback(
    (id: string) => {
      recordEdit()
      setNodes((curr) => curr.filter((n) => n.id !== id))
      setEdges((curr) =>
        curr.filter((e) => e.source !== id && e.target !== id),
      )
    },
    [recordEdit, setNodes, setEdges],
  )

  const manageUploadGallery = useCallback((id: string, patch: Partial<UploadNodeData>, resetSize = false) => {
    if (Object.keys(patch).some(key => key !== 'uploadSelection')) recordEdit()
    if ('uploadImages' in patch) {
      stageRef.current?.focus({ preventScroll: true })
      const node = graphRef.current.nodes.find(node => node.id === id)
      if (node) {
        const ports = canvasPorts({ type: node.type, data: { ...node.data, ...patch } })
        setEdges(current => pruneUploadEdges(current, id, ports))
      }
    }
    setNodes(current => current.map(node => node.id === id ? {
      ...node, selected: true, ...(resetSize && { width: undefined, height: undefined }), data: { ...node.data, ...patch },
    } : { ...node, selected: false }))
  }, [stageRef, graphRef, recordEdit, setEdges, setNodes])

  const replaceCloneResult = useCallback((id: string, original: string, replacement: string) => {
    const node = graphRef.current.nodes.find(item => item.id === id)
    const data = node?.data as UploadNodeData | undefined
    const batch = data?.cloneBatch
    if (!data || !batch) return
    const previous = data.resultReplacements?.[original] ?? original
    if (previous === replacement) return
    const items = canvasUploadItems(data)
    const paths = batch.finishedAt === undefined
      ? cloneRunState(batch, taskByIdRef.current, Boolean(data.running), data.resultReplacements).rows.flatMap(row => row.paths)
      : items.map(item => item.path)
    if (!paths.includes(previous)) return
    if (paths.includes(replacement)) throw new Error('此图片已在当前节点中')
    recordEdit()
    setNodes(current => current.map(node => {
      if (node.id !== id) return node.selected ? { ...node, selected: false } : node
      const latest = node.data as UploadNodeData
      if (!latest.cloneBatch) return node
      const currentPath = latest.resultReplacements?.[original] ?? original
      const next: Partial<UploadNodeData> = {
        resultReplacements: { ...latest.resultReplacements, [original]: replacement },
        uploadSelection: [replacement],
      }
      if (latest.cloneBatch.finishedAt !== undefined) {
        const images = canvasUploadItems(latest)
        if (!images.some(image => image.path === currentPath) || images.some(image => image.path === replacement)) return node
        const updated = images.map(image => image.path === currentPath ? { path: replacement, label: fileName(replacement) } : image)
        Object.assign(next, updated[0], { uploadImages: updated.length > 1 ? updated : undefined })
      }
      return { ...node, selected: true, data: { ...latest, ...next } }
    }))
  }, [graphRef, taskByIdRef, recordEdit, setNodes])

  const removeEdgeById = useCallback(
    (edgeId: string) => {
      recordEdit()
      setEdges((curr) => curr.filter((e) => e.id !== edgeId))
    },
    [recordEdit, setEdges],
  )

  return {
    imagePathsByNodeRef, taskByIdRef, patchNodeData, addCanvasFiles, removeGroupBackground,
    structuralNodes, imagePathsByNode, isAnyNodeInteracting, taskById, comfyResults, cloneRuns,
    importGroupImages, canvasImages, retouchRuns, deleteNode, appendCanvasUploads, manageUploadGallery,
    replaceCloneResult, contentNodes, removeEdgeById, returnToWorkspace, saveGraph, nodeTypes,
    edgeTypes, canvasTasks, protection,
  }
}
