import { normalizeStoryboardState } from '../video/canvasStoryboardModel'
import type { CanvasArrangement } from '../graph/groupLayout'
import { usePickerPlacement } from './usePickerPlacement'
import { useMemo } from 'react'
import { addEdge, type Connection, type Node, type XYPosition } from '@xyflow/react'
import { canvasChatOptions } from '../../../providerCapabilities'
import { assetPaintDefaults } from '../paint/assetPresets'
import { canvasPortMatches, canvasPorts, canvasUploadImages } from '../graph/canvasNodePorts'
import {
  canvasGroupColumns, canvasNodeFrameSize, createCanvasGroup, isCanvasImageNode,
  normalizeGroupedImageEdges, selectedCanvasGraph, bindCanvasCopy, serializeCanvasGraph,
  type CanvasGraph,
} from '../graph/canvasGraph'
import { EMPTY_GROUP_SIZE } from '../graph/canvasDefaults'
import { isCreative, creativeDefaults } from '../video/videoCreative'
import { NODE_CATALOG, type NodeCatalogEntry } from '../graph/nodeCatalog'
import { useCanvasConnections } from './useCanvasConnections'
import { type CanvasStageProps } from './stageTypes'
import { type useStageGraph } from './useStageGraph'
import { type useStagePanels } from './useStagePanels'
import { type useStageDocument } from './useStageDocument'

interface Inputs {
  props: CanvasStageProps
  graphState: ReturnType<typeof useStageGraph>
  panels: ReturnType<typeof useStagePanels>
  documentState: ReturnType<typeof useStageDocument>
}

export function useStageCatalog({ props, graphState, panels, documentState }: Inputs) {
  const { canvas } = props
  const {
    setNodes, graphRef, pushToast, recordEdit, setEdges, reactFlow, imageSelection, stageRef,
    lastCanvasPointer, resolveAutoAvoid, nodePlacement, providers, imageProviders, nodes, edges,
  } = graphState
  const {
    setPicker, picker, setMultiConnectTargetId, showWorkflows, pickerPanel,
  } = panels
  const { imagePathsByNode, imagePathsByNodeRef } = documentState

  const {
    showNodePicker, resetConnectionDrag, connectionDragged, dragPort, dragSources, findCardConnection, onConnect, onConnectStart,
    onConnectEnd, resizeSelectionNodes, resolveMultiConnectTarget, commitMultiConnect,
    openMultiSelectionPicker,
  } = useCanvasConnections({
    setNodes, graphRef, pushToast, recordEdit, setEdges, setPicker, reactFlow, picker, imageSelection,
    stageRef, lastCanvasPointer, setMultiConnectTargetId, imagePathsByNodeRef,
  })

  function spawnFromCatalog(entry: NodeCatalogEntry, pointer?: XYPosition) {
    if (!picker) return
    const id = crypto.randomUUID()
    const bounds = stageRef.current?.getBoundingClientRect()
    const onCanvas = Boolean(pointer && bounds && pointer.x >= bounds.left && pointer.x <= bounds.right &&
      pointer.y >= bounds.top && pointer.y <= bounds.bottom)
    const rawPosition = picker.anchored || !onCanvas
      ? picker.position
      : reactFlow.screenToFlowPosition(pointer!)
    const { connection, connections } = picker
    const pendingConnections = connections?.length ? connections : connection ? [connection] : []
    const estSize = entry.engineType === 'group' ? EMPTY_GROUP_SIZE : { width: 320, height: 260 }
    const position = resolveAutoAvoid(rawPosition, estSize, graphRef.current.nodes)
    if (!pendingConnections.length) nodePlacement.current.set(id, rawPosition)
    let node: Node
    if (entry.engineType === 'uploadNode') {
      node = {
        id,
        type: 'uploadNode',
        position,
        data: { path: '', label: '' },
      }
    } else if (entry.engineType === 'promptNode') {
      node = {
        id,
        type: 'promptNode',
        position,
        data: { text: '' },
      }
    } else if (entry.engineType === 'chatNode') {
      const { providerId, model } = canvasChatOptions(providers).selection
      node = {
        id,
        type: 'chatNode',
        position,
        data: {
          title: entry.title,
          systemPrompt: '',
          userPrompt: '',
          outputText: '',
          downstreamMode: entry.kind === 'video_inference' ? 'text_only' : 'text_and_image',
          ...(isCreative(entry.kind) && { creativeKind: entry.kind, creative: { ...creativeDefaults } }),
          providerId: providerId ?? '',
          model,
        },
      }
    } else if (entry.engineType === 'group') {
      node = { id, type: 'group', position, data: { title: '分组' }, style: EMPTY_GROUP_SIZE }
    } else if (entry.engineType === 'paintNode') {
      node = {
        id,
        type: 'paintNode',
        position,
        data: {
          title: entry.title,
          subtitle: entry.subtitle,
          ...assetPaintDefaults(entry.kind, imageProviders[0]),
          n: 1,
          ...(entry.kind === 'prop_asset' ? {
            propAsset: true,
            extraPrompt: '提取参考图中的主要道具，在一张纯白背景图上从左到右依次展示正面、侧面、背面。三个视图等比例、底部对齐、完整留白。保持原有造型、材质、配色和纹理，合理补全不可见部分。去除人物、手部和场景，不添加文字标注。',
          } : {}),
        },
      }
    } else {
      node = {
        id,
        type: 'specialistNode',
        position,
        data: {
          kind: entry.kind,
          title: entry.title,
          subtitle: entry.subtitle,
          icon: entry.icon,
          note: '',
          ...(entry.kind === 'one_click_clone' ? { pairing: '一款多版' } : {}),
          ...(entry.kind === 'batch_loop' ? { batchLoop: { selectionMode: 'check' } } : {}),
          ...(entry.kind === 'smart_storyboard' ? { story: normalizeStoryboardState({ mode: 'film', ratio: '16:9', executionMode: 'fast' }) } : {}),
          ...(entry.kind === 'video_timeline' ? { timelineSubtitle: '' } : {}),
          ...(entry.kind === 'video_breakdown'
            ? { breakdownDimensions: ['storyboard', 'motion', 'music'], breakdownProtocol: 'auto', breakdownPreset: 'default' }
            : {}),
          ...(entry.kind === 'local_fusion' ? { fusionOverlap: 'reject' } : {}),
        },
      }
    }
    recordEdit()
    setNodes((current) => [...current.map((item) => ({ ...item, selected: false })), { ...node, selected: true }])
    if (pendingConnections.length) {
      const ports = canvasPorts(node)
      const existingIds = new Set(graphRef.current.nodes.map((item) => item.id))
      const newEdges: Connection[] = []
      for (const conn of pendingConnections) {
        if (!conn.handleId || !existingIds.has(conn.nodeId)) continue
        const input = conn.type === 'source'
        const matching = (input ? ports.inputs : ports.outputs).find(handle =>
          input ? canvasPortMatches(conn.handleId, handle) : canvasPortMatches(handle, conn.handleId))
        if (!matching) continue
        newEdges.push(input
          ? { source: conn.nodeId, target: id, sourceHandle: conn.handleId, targetHandle: matching }
          : { source: id, target: conn.nodeId, sourceHandle: matching, targetHandle: conn.handleId })
      }
      if (newEdges.length) {
        setEdges((current) => newEdges.reduce(
          (acc, edge) => addEdge({ ...edge, type: 'removable' }, acc),
          current,
        ))
      }
    }
    setPicker(null)
    stageRef.current?.focus({ preventScroll: true })
  }

  function tidyNodes(mode: CanvasArrangement = 'grid') {
    const targets = (nodes.some((node) => node.selected) ? nodes.filter((node) => node.selected) : nodes)
      .filter((node) => !node.parentId)
    if (targets.length < 2) return
    recordEdit()
    const ordered = [...targets].sort((a, b) => {
      const rowDiff = Math.round(a.position.y / 140) - Math.round(b.position.y / 140)
      return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
    })
    const allImages = ordered.every(node => isCanvasImageNode(node, imagePathsByNode))
    const columns = canvasGroupColumns(ordered.length, allImages, mode)
    const gap = 28
    const left = Math.round(Math.min(...ordered.map((node) => node.position.x)))
    const top = Math.round(Math.min(...ordered.map((node) => node.position.y)))
    const sizes = ordered.map(node => canvasNodeFrameSize(node, imagePathsByNode))
    const colWidths = Array.from({ length: columns }, () => 0)
    ordered.forEach((_, idx) => {
      const col = idx % columns
      colWidths[col] = Math.max(colWidths[col], sizes[idx].width)
    })
    const nextPositions = new Map<string, XYPosition>()
    let y = top
    for (let start = 0; start < ordered.length; start += columns) {
      const row = ordered.slice(start, start + columns)
      const rowHeight = Math.max(...sizes.slice(start, start + columns).map(size => size.height))
      let x = left
      row.forEach((node, col) => {
        nextPositions.set(node.id, { x, y })
        x += colWidths[col] + gap
      })
      y += rowHeight + gap
    }
    setNodes((curr) => curr.map((node) => {
      const pos = nextPositions.get(node.id)
      return pos ? { ...node, position: pos } : node
    }))
    pushToast({ title: '已整理选中节点', body: '', tone: 'success' })
  }

  function addSelectionRetouch() {
    if (!selectionImagePaths.length) return
    const entry = NODE_CATALOG.find(item => item.kind === 'product_retouch')!
    const right = Math.max(...groupMembers.map(node => node.position.x + canvasNodeFrameSize(node).width))
    const top = Math.min(...groupMembers.map(node => node.position.y))
    const target = crypto.randomUUID()
    recordEdit()
    setNodes(curr => [...curr.map(node => ({ ...node, selected: false })), {
      id: target,
      type: 'specialistNode',
      selected: true,
      position: { x: Math.round(right + 62), y: Math.round(top) },
      data: {
        kind: entry.kind,
        title: entry.title,
        subtitle: entry.subtitle,
        icon: entry.icon,
        slotPaths: { image: selectionImagePaths },
      },
    }])
    pushToast({ title: `已创建产品精修（${selectionImagePaths.length} 张图）`, body: '', tone: 'success' })
  }

  const workflowSelection = useMemo(() => {
    if (!showWorkflows) return null
    const picked = selectedCanvasGraph(nodes, edges)
    return { graphJson: serializeCanvasGraph(picked.nodes, picked.edges), count: picked.nodes.length }
  }, [showWorkflows, nodes, edges])
  const directlySelected = nodes.filter((node) => node.selected)
  const groupMembers = directlySelected.filter((node) =>
    !node.parentId && node.type !== 'group',
  )
  const selectionImagePaths = [...new Set(groupMembers.flatMap(node => (
    node.type === 'uploadNode' || node.type === 'assetNode'
      ? canvasUploadImages(node.data).map(item => item.path)
      : imagePathsByNode.get(node.id) ?? []
  )))]
  const isConnectionPicker = Boolean(picker?.connection)
  const catalog = NODE_CATALOG.filter((entry) => {
    const connections = picker?.connections?.length
      ? picker.connections
      : picker?.connection
        ? [picker.connection]
        : []
    const active = connections.filter((conn) => Boolean(conn.handleId))
    if (!active.length) return true
    const ports = canvasPorts({ type: entry.engineType, data: { kind: entry.kind } })
    return active.some((connection) => (connection.type === 'source' ? ports.inputs : ports.outputs)
      .some(handle => connection.type === 'source'
        ? canvasPortMatches(connection.handleId, handle) : canvasPortMatches(handle, connection.handleId)))
  })

  const pickerPlacement = usePickerPlacement(picker, catalog.length, stageRef, pickerPanel)

  function insertWorkflow(graph: CanvasGraph, paste = false) {
    if (!graph.nodes.length) return
    recordEdit()
    const bounds = stageRef.current?.getBoundingClientRect()
    const origin = reactFlow.screenToFlowPosition({
      x: (bounds?.left ?? 0) + (paste ? (bounds?.width ?? 0) / 2 - 100 : 56),
      y: (bounds?.top ?? 0) + (paste ? (bounds?.height ?? 0) / 2 - 100 : 84),
    })
    const ids = new Map(graph.nodes.map((node) => [node.id, crypto.randomUUID()]))
    let left = Infinity
    let top = Infinity
    for (const node of graph.nodes) {
      if (node.parentId && ids.has(node.parentId)) continue
      left = Math.min(left, node.position.x)
      top = Math.min(top, node.position.y)
    }
    const copies = graph.nodes.map((node) => {
      const parentId = node.parentId ? ids.get(node.parentId) : undefined
      return {
        ...bindCanvasCopy(node, ids.get(node.id)!, canvas.id), parentId, selected: !paste || !parentId,
        position: parentId ? node.position : {
          x: origin.x + node.position.x - left,
          y: origin.y + node.position.y - top,
        },
      }
    })
    const additions = paste && copies.length > 1 && copies.every(node => !node.parentId && isCanvasImageNode(node, imagePathsByNodeRef.current))
      ? createCanvasGroup(copies, false, imagePathsByNodeRef.current) : copies
    const pastedEdges = graph.edges.map((edge) => ({
      ...edge, id: crypto.randomUUID(), source: ids.get(edge.source)!, target: ids.get(edge.target)!,
    }))
    const nextNodes = [
      ...graphRef.current.nodes.map((node) => ({ ...node, selected: false })),
      ...additions,
    ]
    setNodes(nextNodes)
    setEdges((current) => normalizeGroupedImageEdges(nextNodes, [...current, ...pastedEdges], imagePathsByNodeRef.current))
  }

  return {
    groupMembers, selectionImagePaths, showNodePicker, insertWorkflow, directlySelected,
    workflowSelection, resetConnectionDrag, dragPort, dragSources, findCardConnection, connectionDragged, onConnect,
    onConnectStart, onConnectEnd, tidyNodes, addSelectionRetouch, resizeSelectionNodes,
    resolveMultiConnectTarget, commitMultiConnect, openMultiSelectionPicker, isConnectionPicker,
    pickerPlacement, catalog, spawnFromCatalog,
  }
}
