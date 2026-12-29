import { useEffect, useLayoutEffect, useRef } from 'react'
import { api } from '../../../api'
import { type CanvasShortcutId } from '../CanvasToolbarPanels'
import { type CloneRun } from '../graph/canvasNodeData'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import {
  canvasNodePosition, canvasSelectionIds, readCanvasGraph, selectedCanvasGraph, serializeCanvasCopy,
} from '../graph/canvasGraph'
import { canvasAcceptsGlobalInput, isTextInput } from '../graph/nodeInputs'
import { type useStageGraph } from './useStageGraph'
import { type useStagePanels } from './useStagePanels'
import { type usePointerState } from './usePointerState'
import { type useStageDocument } from './useStageDocument'
import { type useStageActions } from './useStageActions'
import { type useStageCatalog } from './useStageCatalog'
import { type useStageDrag } from './useStageDrag'
import { type useStageGestures } from './useStageGestures'

const GRAPH_CLIPBOARD_TYPE = 'application/x-xiaomei-canvas'
let lastCopiedCanvasGraph: string | null = null
let preferInternalGraphPaste = false

interface Inputs {
  graphState: ReturnType<typeof useStageGraph>
  panels: ReturnType<typeof useStagePanels>
  pointerState: ReturnType<typeof usePointerState>
  documentState: ReturnType<typeof useStageDocument>
  actions: ReturnType<typeof useStageActions>
  catalogState: ReturnType<typeof useStageCatalog>
  dragActions: ReturnType<typeof useStageDrag>
  gestures: ReturnType<typeof useStageGestures>
}

export function useStageShortcuts({
  graphState, panels, pointerState, documentState, actions, catalogState, dragActions, gestures,
}: Inputs) {
  const {
    refreshTasks, reactFlow, pushToast, graphRef, stageRef, recordEdit, setNodes, setEdges, undo, redo,
    imageSelection, setImageSelection, controls, beginSpacePan,
  } = graphState
  const {
    returning, picker, setPicker, showShortcuts, showFavorites, showWorkflows, setShowWorkflows,
    showPromptQuick, setShowPromptQuick, setShowShortcuts,
  } = panels
  const { galleryExtractDrag } = pointerState
  const { addCanvasFiles } = documentState
  const { runPaintNode, runChatNode } = actions
  const { insertWorkflow, showNodePicker } = catalogState
  const {
    announceGalleryReorder, closeShortcuts, closeFavorites, toggleFavorites, ungroupImages,
    groupImages,
  } = dragActions
  const { cancelCanvasPointer, toggleImageSelection } = gestures

  function refreshCanvasView() {
    void refreshTasks()
    void reactFlow.fitView({ padding: 0.12, duration: 200, maxZoom: 1 })
    pushToast({ title: '已刷新画布视图', body: '', tone: 'success' })
  }

  function runSelectedNode(warnWhenMissing = true) {
    const selected = graphRef.current.nodes.filter((node) => node.selected)
    if (!selected.length) {
      if (warnWhenMissing) pushToast({ title: '请先选中要运行的节点', body: '', tone: 'success' })
      return false
    }
    if (selected.length > 1) {
      if (warnWhenMissing) pushToast({ title: '请只选中 1 个可执行节点后再运行', body: '', tone: 'success' })
      return false
    }
    const node = selected[0]
    if (node.type === 'paintNode' || node.type === 'generatorNode') {
      void runPaintNode(node.id)
      return true
    }
    if (node.type === 'chatNode') {
      void runChatNode(node.id)
      return true
    }
    const host = stageRef.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(node.id)}"]`)
    const runBtn = host?.querySelector<HTMLButtonElement>(
      '.canvas-operation-run, .canvas-batch-run, .canvas-timeline-export, .canvas-video-run, .canvas-reverse-run, .canvas-comfy-run, button.primary',
    )
    if (runBtn) {
      if (runBtn.disabled) {
        pushToast({ title: '当前节点暂不可运行', body: '请先补全所需输入或等待当前任务完成', tone: 'success' })
        return false
      }
      runBtn.click()
      return true
    }
    if (warnWhenMissing) pushToast({ title: '当前选中节点不支持直接运行', body: '', tone: 'success' })
    return false
  }

  function deleteSelectedElements(warnWhenEmpty = false) {
    const currentNodes = graphRef.current.nodes
    const currentEdges = graphRef.current.edges
    const selectedNodeIds = currentNodes.filter((node) => node.selected).map((node) => node.id)
    const idsToDelete = canvasSelectionIds(currentNodes, selectedNodeIds)
    const selectedEdgeIds = new Set(currentEdges.filter((edge) => edge.selected).map((edge) => edge.id))
    if (!idsToDelete.size && !selectedEdgeIds.size) {
      if (warnWhenEmpty) pushToast({ title: '请先选中要删除的节点或连线', body: '', tone: 'success' })
      return false
    }
    recordEdit()
    if (idsToDelete.size) {
      setNodes((current) => current.filter((node) => !idsToDelete.has(node.id)))
    }
    setEdges((current) => current.filter((edge) =>
      !selectedEdgeIds.has(edge.id) && !idsToDelete.has(edge.source) && !idsToDelete.has(edge.target),
    ))
    if (idsToDelete.size) {
      pushToast({ title: `已删除 ${idsToDelete.size} 个节点`, body: '可按 Ctrl+Z 撤销', tone: 'success' })
    } else {
      pushToast({ title: `已删除 ${selectedEdgeIds.size} 条连线`, body: '可按 Ctrl+Z 撤销', tone: 'success' })
    }
    return true
  }

  function triggerUndo(notifyEmpty = false) {
    if (undo()) {
      pushToast({ title: '已撤销上一步操作', body: '', tone: 'success' })
      return true
    }
    if (notifyEmpty) pushToast({ title: '暂无可撤销的操作', body: '', tone: 'success' })
    return false
  }

  function triggerRedo(notifyEmpty = false) {
    if (redo()) {
      pushToast({ title: '已恢复上一步操作', body: '', tone: 'success' })
      return true
    }
    if (notifyEmpty) pushToast({ title: '暂无可恢复的操作', body: '', tone: 'success' })
    return false
  }

  const pendingPaste = useRef<number | undefined>(undefined)

  function handleWindowKeyDown(event: globalThis.KeyboardEvent) {
    if (returning || event.isComposing || event.defaultPrevented) return
    if (document.querySelector('dialog[open]')) return

    const activeEl = event.target instanceof HTMLElement ? event.target : document.activeElement
    const inText = isTextInput(activeEl)
    const inSideDrawer = activeEl instanceof Element
      && Boolean(activeEl.closest('.canvas-bot-drawer, .canvas-workflow-panel, .canvas-prompt-quick'))

    if (event.key === 'Escape') {
      if (galleryExtractDrag.current?.active) {
        event.preventDefault()
        event.stopPropagation()
        const leadLabel = galleryExtractDrag.current.items[0]?.label ?? ''
        cancelCanvasPointer()
        if (leadLabel) announceGalleryReorder(`已取消移动「${leadLabel}」`)
        return
      }
      if (imageSelection) setImageSelection(undefined)
      else if (picker) setPicker(null)
      else if (showShortcuts) {
        closeShortcuts()
        return
      } else if (showFavorites) {
        closeFavorites()
        return
      } else if (showWorkflows) setShowWorkflows(false)
      else if (showPromptQuick) setShowPromptQuick(false)
      else return
      stageRef.current?.focus({ preventScroll: true })
      return
    }

    if (imageSelection) {
      if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof Element && event.target.matches('.canvas-image-pick-candidate')) {
        event.preventDefault()
        toggleImageSelection(event.target)
      }
      return
    }

    if (event.altKey) return
    const key = event.key.toLowerCase()
    const code = event.code
    const mod = event.ctrlKey || event.metaKey

    if (!mod) {
      if (inText || inSideDrawer || event.repeat || event.shiftKey) return
      if (code === 'Space' && !(activeEl instanceof Element && activeEl.closest('button, a, video'))) {
        event.preventDefault()
        if (controls.spacePan) beginSpacePan()
        else {
          const video = stageRef.current?.querySelector<HTMLVideoElement>('.react-flow__node.selected video')
          if (video?.paused) void video.play().catch(() => {})
          else video?.pause()
        }
        return
      }
      if (code === 'KeyA' || key === 'a') {
        event.preventDefault()
        toggleFavorites()
      } else if (code === 'KeyZ' || key === 'z') {
        event.preventDefault()
        void reactFlow.zoomOut({ duration: 180 })
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        if (deleteSelectedElements(false)) event.preventDefault()
      }
      return
    }

    if (event.key === 'Enter' || code === 'Enter' || code === 'NumpadEnter') {
      if (inSideDrawer) return
      if (runSelectedNode(false)) event.preventDefault()
      return
    }

    if (inText || inSideDrawer) return

    if ((code === 'KeyV' || key === 'v') && !event.shiftKey) {
      // WebView2 may omit paste entirely for a shell file list. A normal paste cancels this check.
      window.clearTimeout(pendingPaste.current)
      pendingPaste.current = window.setTimeout(() => {
        if (!event.defaultPrevented && canvasAcceptsGlobalInput(stageRef.current)) void pasteExplorerFiles()
      }, 0)
    } else if ((code === 'KeyA' || key === 'a') && !event.shiftKey) {
      event.preventDefault()
      window.getSelection()?.removeAllRanges()
      setNodes((current) => current.map((node) => ({
        ...node, selected: !node.hidden && node.selectable !== false,
      })))
    } else if (code === 'KeyG' || key === 'g') {
      event.preventDefault()
      if (event.shiftKey) ungroupImages(true)
      else groupImages(false, true)
    } else if (code === 'KeyZ' || key === 'z' || code === 'KeyY' || key === 'y') {
      event.preventDefault()
      if (code === 'KeyY' || key === 'y' || event.shiftKey) triggerRedo(true)
      else triggerUndo(true)
    } else if (code === 'Digit5' || code === 'Numpad5' || key === '5') {
      event.preventDefault()
      refreshCanvasView()
    } else if ((code === 'KeyS' || key === 's') && !event.shiftKey) {
      event.preventDefault()
      refreshCanvasView()
    } else if ((code === 'KeyC' || key === 'c') && !event.shiftKey) {
      if (window.getSelection()?.toString()) return
      // 让浏览器继续派发原生 copy 事件，由 copySelectedNodes 把最新节点快照写入系统剪贴板；
      // 直接在这里 preventDefault 会跳过写入，粘贴时可能读到旧快照（模型/参数与当前节点不一致）。
      if (!selectedCanvasGraph(graphRef.current.nodes, graphRef.current.edges).nodes.length) {
        event.preventDefault()
        pushToast({ title: '请先选中要复制的节点', body: '', tone: 'success' })
      }
    }
  }

  function copySelectedNodes(event?: globalThis.ClipboardEvent, notifyWhenEmpty = false) {
    if (event) {
      const target = event.target instanceof HTMLElement ? event.target : document.activeElement
      if (isTextInput(target) || window.getSelection()?.toString()) return false
    }
    const picked = selectedCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
    if (!picked.nodes.length) {
      if (notifyWhenEmpty) pushToast({ title: '请先选中要复制的节点', body: '', tone: 'success' })
      return false
    }
    const encoded = serializeCanvasCopy(picked.nodes, picked.edges)
    lastCopiedCanvasGraph = encoded
    preferInternalGraphPaste = true
    if (event) {
      event.preventDefault()
      event.clipboardData?.setData(GRAPH_CLIPBOARD_TYPE, encoded)
    }
    pushToast({ title: `已复制 ${picked.nodes.length} 个节点`, body: '可按 Ctrl+V 粘贴到画布', tone: 'success' })
    return true
  }

  function pasteImageFiles(images: (File | string)[]) {
    if (!images.length) return
    const stage = stageRef.current
    if (!stage) return
    const bounds = stage.getBoundingClientRect()
    const currentNodes = graphRef.current.nodes
    const selectedList = currentNodes.filter((node) => node.selected)
    const selected = selectedList.length === 1 ? selectedList[0] : undefined
    const upload = selected?.type === 'uploadNode' && !selected.data.importedMedia
      && !(selected.data.retouchTask && !selected.data.path)
      && !(selected.data.cloneBatch && (selected.data.cloneBatch as CloneRun).finishedAt === undefined)
      && (!selected.data.path || canvasFileKind(String(selected.data.path)) === 'image') ? selected : undefined
    const center = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }
    const galleryPosition = reactFlow.screenToFlowPosition(center)
    const position = upload ? canvasNodePosition(upload, currentNodes)
      : reactFlow.screenToFlowPosition({ x: center.x - 130, y: center.y - 100 })
    void Promise.allSettled(images.map(async (file) => {
      if (typeof file === 'string') return file
      if (file.size > 50 * 1024 * 1024) throw new Error('图片超过 50 MB')
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result))
        reader.onerror = () => reject(new Error('无法读取剪贴板图片'))
        reader.readAsDataURL(file)
      })
      return api.saveCanvasClipboardImage(data)
    })).then((results) => {
      if (!stage.isConnected || !canvasAcceptsGlobalInput(stage)) return
      const saved = results.flatMap((result, index) => {
        if (result.status !== 'fulfilled') return []
        const source = images[index]
        return [{ path: result.value, label: typeof source === 'string' ? fileName(source) : source.name || fileName(result.value) }]
      })
      const owner = graphRef.current.nodes.find(node => node.id === upload?.id)
      const replaceId = owner && (!owner.data.path || canvasFileKind(String(owner.data.path)) === 'image') ? owner.id : undefined
      const centerGroup = !replaceId && saved.length > 1
      if (saved.length) {
        addCanvasFiles(saved.map(asset => asset.path), centerGroup ? galleryPosition : position, {
          replaceId, labels: saved.map(asset => asset.label), groupUploads: true, center: centerGroup,
        })
        pushToast({ title: `已粘贴 ${saved.length} 张剪贴板图片`, body: '', tone: 'success' })
      }
      const failure = results.find((result) => result.status === 'rejected')
      if (failure) pushToast({ title: '无法粘贴图片', body: String(failure.reason), tone: 'error' })
    })
  }

  function pasteGraphPayload(encodedGraph: string) {
    try {
      const parsed = readCanvasGraph(encodedGraph)
      insertWorkflow(parsed, true)
      pushToast({ title: `已粘贴 ${parsed.nodes.length} 个节点`, body: '', tone: 'success' })
      return true
    } catch (error) {
      pushToast({ title: '无法粘贴节点', body: String(error), tone: 'error' })
      return false
    }
  }

  async function pasteExplorerFiles() {
    try {
      const paths = await api.canvasClipboardFiles()
      if (!paths.length) return false
      if (!canvasAcceptsGlobalInput(stageRef.current)) return true
      const images = paths.filter(path => canvasFileKind(path) === 'image')
      if (images.length) pasteImageFiles(images)
      else pushToast({ title: '没有可粘贴的图片', body: '请选择 PNG、JPEG、WebP 或 GIF 图片', tone: 'error' })
    } catch (error) {
      pushToast({ title: '无法读取剪贴板文件', body: String(error), tone: 'error' })
    }
    return true
  }

  async function handleWindowPaste(event: globalThis.ClipboardEvent) {
    window.clearTimeout(pendingPaste.current)
    if (event.defaultPrevented || returning || document.querySelector('dialog[open]')) return
    const target = event.target instanceof HTMLElement ? event.target : document.activeElement
    if (isTextInput(target)) return
    const encodedGraph = event.clipboardData?.getData(GRAPH_CLIPBOARD_TYPE)
    const plainText = event.clipboardData?.getData('text/plain')?.trim()
    const images = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith('image/'))
    if (images.length || encodedGraph || lastCopiedCanvasGraph || !plainText) event.preventDefault()
    if (!encodedGraph && await pasteExplorerFiles()) return
    if (!canvasAcceptsGlobalInput(stageRef.current)) return
    if (images.length) {
      pasteImageFiles(images)
      return
    }
    // 画布内最近一次复制始终优先；系统剪贴板里的旧节点快照可能来自更早的复制。
    if (preferInternalGraphPaste && lastCopiedCanvasGraph) {
      pasteGraphPayload(lastCopiedCanvasGraph)
      return
    }
    if (encodedGraph) {
      pasteGraphPayload(encodedGraph)
      return
    }
    if (!plainText && lastCopiedCanvasGraph) {
      pasteGraphPayload(lastCopiedCanvasGraph)
    }
  }

  async function pasteFromShortcutTrigger() {
    if (await pasteExplorerFiles()) return
    if (navigator.clipboard && 'read' in navigator.clipboard) {
      try {
        const items = await navigator.clipboard.read()
        const files: File[] = []
        for (const item of items) {
          const imageType = item.types.find((type) => type.startsWith('image/'))
          if (imageType) {
            const blob = await item.getType(imageType)
            const ext = imageType.split('/')[1] || 'png'
            files.push(new File([blob], `clipboard-${Date.now()}.${ext}`, { type: imageType }))
          }
        }
        if (files.length) {
          pasteImageFiles(files)
          return
        }
      } catch {
        // 浏览器或 WebView 无读取系统剪贴板权限时自动回退到画布内复制的节点
      }
    }
    if (lastCopiedCanvasGraph) {
      pasteGraphPayload(lastCopiedCanvasGraph)
      return
    }
    pushToast({ title: '剪贴板暂无可粘贴的节点或图片', body: '请先复制画布节点或截图后再粘贴', tone: 'success' })
  }

  function triggerShortcutAction(shortcut: CanvasShortcutId) {
    switch (shortcut) {
      case 'refresh':
        refreshCanvasView()
        break
      case 'run':
        runSelectedNode(true)
        break
      case 'shift_box':
        pushToast({ title: 'Shift 框选加选', body: '按住 Shift 键，在画布空白处按住左键拖拽框选即可加选节点', tone: 'success' })
        break
      case 'ctrl_box':
        pushToast({ title: 'Ctrl 框选减选', body: '按住 Ctrl 键，在画布空白处按住左键拖拽框选即可减选节点', tone: 'success' })
        break
      case 'erase_edge':
        pushToast({ title: 'Ctrl + 鼠标右键擦除连线', body: '按住 Ctrl 与鼠标右键滑过任意连线，松手即可断开', tone: 'success' })
        break
      case 'group':
        groupImages(false, true)
        break
      case 'ungroup':
        ungroupImages(true)
        break
      case 'undo':
        triggerUndo(true)
        break
      case 'redo':
        triggerRedo(true)
        break
      case 'copy':
        copySelectedNodes(undefined, true)
        break
      case 'paste':
        void pasteFromShortcutTrigger()
        break
      case 'alt_drag':
        pushToast({ title: 'Alt 拖动复制节点', body: '左键拖动保留输入连线，右键拖动不带连线，绘画结果会复制为上传节点。', tone: 'success' })
        break
      case 'library':
        toggleFavorites()
        return
      case 'zoom_out':
        void reactFlow.zoomOut({ duration: 180 })
        break
      case 'picker':
        setShowShortcuts(false)
        showNodePicker()
        return
      case 'pan':
        pushToast({ title: '拖动画布', body: '在画布空白处按住鼠标左键拖动即可平移视野', tone: 'success' })
        break
      case 'wheel':
        pushToast({ title: '滚轮缩放', body: '滚动鼠标滚轮可缩放画布视野或调整图片预览比例', tone: 'success' })
        break
      case 'delete':
        deleteSelectedElements(true)
        break
    }
    stageRef.current?.focus({ preventScroll: true })
  }

  const globalShortcutHandlersRef = useRef({
    onKeyDown: handleWindowKeyDown,
    onCopy: (event: globalThis.ClipboardEvent) => { copySelectedNodes(event, false) },
    onPaste: handleWindowPaste,
  })
  useLayoutEffect(() => {
    globalShortcutHandlersRef.current = {
      onKeyDown: handleWindowKeyDown,
      onCopy: (event: globalThis.ClipboardEvent) => { copySelectedNodes(event, false) },
      onPaste: handleWindowPaste,
    }
  })

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (canvasAcceptsGlobalInput(stageRef.current)) globalShortcutHandlersRef.current.onKeyDown(event)
    }
    const onCopy = (event: globalThis.ClipboardEvent) => {
      if (canvasAcceptsGlobalInput(stageRef.current)) globalShortcutHandlersRef.current.onCopy(event)
    }
    const onPaste = (event: globalThis.ClipboardEvent) => {
      if (canvasAcceptsGlobalInput(stageRef.current)) globalShortcutHandlersRef.current.onPaste(event)
    }
    const onBlur = () => { preferInternalGraphPaste = false }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('copy', onCopy)
    window.addEventListener('paste', onPaste)
    window.addEventListener('blur', onBlur)
    return () => {
      window.clearTimeout(pendingPaste.current)
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('copy', onCopy)
      window.removeEventListener('paste', onPaste)
      window.removeEventListener('blur', onBlur)
    }
  }, [stageRef])

  return { triggerShortcutAction }
}
