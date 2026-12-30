import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ReactFlowProvider } from '@xyflow/react'
import { api } from '../../api'
import { useWorkbench } from '../../store'
import { type CanvasProject } from '../../types'
import { CanvasWorkspace } from './CanvasWorkspace'
import { recordCanvasUse } from './canvasRecents'
import { readCanvasGraph, serializeCanvasGraph, type CanvasGraph } from './graph/canvasGraph'
import { comfyCanvasNode } from './graph/nodeInputs'
import { flushCanvasEditors, pendingCanvasSaves } from './stage/editorSaves'

const CanvasStageInner = lazy(() => import('./CanvasStage').then(module => ({ default: module.CanvasStageInner })))

export type { BlueprintKind } from './graph/nodeCatalog'
export type { NodeCatalogEntry } from './graph/nodeCatalog'
export type { RetouchUploadTask } from './graph/nodeTypes'
export type { UploadNodeData } from './graph/nodeTypes'
export type { PromptNodeData } from './graph/nodeTypes'
export type { ChatNodeData } from './graph/nodeTypes'
export type { PaintNodeData } from './graph/nodeTypes'
export type { SpecialistNodeData } from './graph/nodeTypes'
export type { StoryboardScreenItem } from './graph/nodeTypes'
export type { StoryboardNodeData } from './graph/nodeTypes'
const OPEN_CANVAS_KEY = 'xiaomei-open-canvas'

function readOpenCanvasId(): string | null {
  try {
    return localStorage.getItem(OPEN_CANVAS_KEY)
  } catch {
    return null
  }
}

function rememberOpenCanvas(id: string | null) {
  try {
    if (id) localStorage.setItem(OPEN_CANVAS_KEY, id)
    else localStorage.removeItem(OPEN_CANVAS_KEY)
  } catch {
    // 画布仍可打开和关闭。
  }
}

interface CanvasEditorSession {
  canvas: CanvasProject
  graph: CanvasGraph
  pendingSave?: Promise<void>
}

export function CanvasView() {
  useEffect(() => {
    if (!isTauri()) return
    let closing = false
    const listener = getCurrentWindow().onCloseRequested(async event => {
      if (closing) return event.preventDefault()
      closing = true
      try {
        await flushCanvasEditors()
      } catch (error) {
        event.preventDefault()
        closing = false
        useWorkbench.getState().pushToast({ title: '画布保存失败，已暂停关闭', body: String(error), tone: 'error' })
      }
    })
    return () => { void listener.then(unlisten => unlisten()) }
  }, [])
  const canvasVisible = useWorkbench((state) => state.tab === 'canvas')
  const requestedCanvas = useWorkbench((state) => state.requestedCanvas)
  const requestedComfyWorkflow = useWorkbench((state) => state.requestedComfyWorkflow)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [{ activeId, editors }, setEditors] = useState<{ activeId: string | null; editors: CanvasEditorSession[] }>({
    activeId: null,
    editors: [],
  })
  const [restoreId, setRestoreId] = useState(readOpenCanvasId)
  const backgroundSaves = useRef(new Set<string>())
  const [openError, setOpenError] = useState('')
  const [creatingComfyCanvas, setCreatingComfyCanvas] = useState(false)

  const activate = useCallback((canvas: CanvasProject, graph: CanvasGraph) => {
    backgroundSaves.current.delete(canvas.id)
    setEditors(current => {
      const others = current.editors.filter(editor => editor.canvas.id !== current.activeId && editor.canvas.id !== canvas.id)
      const existing = current.editors.find(editor => editor.canvas.id === canvas.id)
      return { activeId: canvas.id, editors: [...others, { canvas, graph: existing?.graph ?? graph }] }
    })
    setFolderId(canvas.folderId)
    setOpenError('')
  }, [])

  const openCanvas = useCallback((canvas: CanvasProject) => {
    setRestoreId(null)
    try {
      const graph = canvas.graphJson === '{}' ? { nodes: [], edges: [] } : readCanvasGraph(canvas.graphJson)
      activate(canvas, graph)
    } catch {
      setOpenError(`无法读取画布「${canvas.title}」的节点和连线。`)
    }
  }, [activate])

  function openFromWorkspace(canvas: CanvasProject) {
    // The list may have loaded its graph snapshot before a background run finished.
    if (backgroundSaves.current.has(canvas.id)) setRestoreId(canvas.id)
    else openCanvas(canvas)
  }

  useEffect(() => {
    useWorkbench.setState({ activeCanvasId: activeId ?? undefined })
    if (activeId) {
      rememberOpenCanvas(activeId)
      recordCanvasUse(activeId)
    }
  }, [activeId])

  function closeEditor(id: string, pendingSave: Promise<void> | undefined) {
    if (readOpenCanvasId() === id) rememberOpenCanvas(null)
    setEditors(current => ({
      activeId: current.activeId === id ? null : current.activeId,
      editors: pendingSave
        ? current.editors.map(editor => editor.canvas.id === id ? { ...editor, pendingSave } : editor)
        : current.editors.filter(editor => editor.canvas.id !== id),
    }))
    if (pendingSave) {
      void pendingSave.then(() => {
        backgroundSaves.current.add(id)
        setEditors(current => ({
          ...current,
          editors: current.editors.filter(editor => editor.canvas.id !== id || editor.pendingSave !== pendingSave),
        }))
      }, error => setOpenError(`无法保存画布运行结果。 ${String(error)}`))
    }
  }

  useEffect(() => {
    if (!canvasVisible || !requestedCanvas) return
    const timer = window.setTimeout(() => {
      if (useWorkbench.getState().requestedCanvas !== requestedCanvas) return
      openCanvas(requestedCanvas)
      useWorkbench.setState({ requestedCanvas: undefined })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [canvasVisible, requestedCanvas, openCanvas])

  useEffect(() => {
    if (!canvasVisible || !restoreId || requestedCanvas || requestedComfyWorkflow || activeId) return
    let cancelled = false
    async function restoreCanvas(id: string) {
      try {
        await pendingCanvasSaves.get(id)
        if (cancelled) return
        const { canvases, folders } = await api.getCanvasWorkspace()
        if (cancelled) return
        const canvas = canvases.find(item => item.id === id && item.deletedAt === null)
        if (canvas && folders.some(folder => folder.id === canvas.folderId && folder.deletedAt === null)) {
          openCanvas(canvas)
        } else {
          rememberOpenCanvas(null)
        }
      } catch (error) {
        if (!cancelled) setOpenError(String(error))
      } finally {
        if (!cancelled) setRestoreId(null)
      }
    }
    void restoreCanvas(restoreId)
    return () => { cancelled = true }
  }, [canvasVisible, restoreId, requestedCanvas, requestedComfyWorkflow, activeId, openCanvas])

  useEffect(() => {
    if (!requestedComfyWorkflow || activeId) return
    const timer = window.setTimeout(() => {
      if (useWorkbench.getState().requestedComfyWorkflow !== requestedComfyWorkflow) return
      useWorkbench.setState({ requestedComfyWorkflow: undefined })
      setRestoreId(null)
      setCreatingComfyCanvas(true)
      const node = comfyCanvasNode(requestedComfyWorkflow, { x: 180, y: 140 })
      const folder = folderId ? { folderId } : {}
      void api.createCanvas({
        title: requestedComfyWorkflow.title, ...folder, graphJson: serializeCanvasGraph([node], []),
      }).then(canvas => {
        activate(canvas, { nodes: [{ ...node, selected: true }], edges: [] })
      }).catch(error => setOpenError(`无法创建 ComfyUI 工作流画布。 ${String(error)}`))
        .finally(() => setCreatingComfyCanvas(false))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [requestedComfyWorkflow, activeId, folderId, activate])

  return <>
    {!activeId && canvasVisible && <>
      {openError && <div className="workspace-error" role="alert">{openError}</div>}
      {creatingComfyCanvas ? <p role="status">正在创建 ComfyUI 工作流画布…</p>
        : restoreId ? <p role="status">正在打开画布…</p>
        : <CanvasWorkspace folderId={folderId} onFolderChange={setFolderId} onOpen={openFromWorkspace} />}
    </>}
    {editors.map(({ canvas, graph }) => (
      <div key={canvas.id} className="canvas-view-host" hidden={activeId !== canvas.id}>
        <Suspense fallback={<p role="status">正在打开画布…</p>}>
          <ReactFlowProvider>
            <CanvasStageInner canvas={canvas} initialGraph={graph} visible={canvasVisible && activeId === canvas.id}
              onBack={pendingSave => closeEditor(canvas.id, pendingSave)} />
          </ReactFlowProvider>
        </Suspense>
      </div>
    ))}
  </>
}
