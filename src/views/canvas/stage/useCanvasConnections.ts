import { useCallback, useRef, useState, type RefObject, type Dispatch, type SetStateAction } from 'react'
import { addEdge, type Connection, type Edge, type OnConnectEnd, type OnConnectStart, type XYPosition } from '@xyflow/react'
import { type CanvasSelectionMedia } from '../graph/CanvasNodeTools'
import { canvasPortMatches, canvasPorts } from '../graph/canvasNodePorts'
import { canConnectCanvasNodes } from '../graph/canvasGraph'
import { selectedImageSources, useConnectionCandidates, type PickerConnection, type MultiResizePatch, type MultiConnectTargetMatch } from '../graph/selectionGeometry'
import { type StagePicker, type StageBindings } from './stageTypes'
import { effectiveOutputPort, linkedOutputImages } from '../batch/batchOutputs'
import { restoreLinkedReferences } from '../paint/canvasReferenceImages'

type Options = Pick<StageBindings,
  'setNodes' | 'graphRef' | 'pushToast' | 'recordEdit' | 'setEdges' | 'reactFlow' | 'stageRef'
> & {
  imagePathsByNodeRef: RefObject<Map<string, string[]>>
  setPicker: StageBindings['setPicker']
  picker: StagePicker | null
  imageSelection: { nodeId: string; paths: string[]; limit: number; apply: (paths: string[]) => void; media: CanvasSelectionMedia; } | undefined
  lastCanvasPointer: RefObject<XYPosition | null>
  setMultiConnectTargetId: Dispatch<SetStateAction<string | null>>
}

export function useCanvasConnections({
  setNodes, graphRef, pushToast, recordEdit, setEdges, setPicker, reactFlow, picker, imageSelection,
  stageRef, lastCanvasPointer, setMultiConnectTargetId, imagePathsByNodeRef,
}: Options) {

  const resizeSelectionNodes = useCallback((patches: MultiResizePatch[]) => {
    if (!patches.length) return
    const patchMap = new Map(patches.map((patch) => [patch.id, patch]))
    setNodes((current) => current.map((node) => {
      const patch = patchMap.get(node.id)
      if (!patch) return node
      const nextPosition = { x: patch.x, y: patch.y }
      if (node.type === 'paintNode' || node.type === 'generatorNode') {
        const clampedWidth = Math.max(128, Math.min(900, patch.width))
        return {
          ...node,
          position: nextPosition,
          data: { ...node.data, resultDisplayWidth: clampedWidth },
        }
      }
      if (node.data.kind === 'sketch_board') {
        return {
          ...node,
          position: nextPosition,
          width: patch.width,
          style: { ...node.style, width: patch.width },
        }
      }
      return {
        ...node,
        position: nextPosition,
        width: patch.width,
        height: patch.height,
        style: { ...node.style, width: patch.width, height: patch.height },
      }
    }))
  }, [setNodes])

  const resolveMultiConnectTarget = useCallback((
    sources: PickerConnection[],
    targetNodeId: string,
    preferredHandleId?: string | null,
  ): MultiConnectTargetMatch | null => {
    const currentGraph = graphRef.current
    if (sources.some((src) => src.nodeId === targetNodeId)) return null
    const targetNode = currentGraph.nodes.find((node) => node.id === targetNodeId && !node.hidden)
    if (!targetNode) return null
    const targetPorts = canvasPorts(targetNode).inputs
    if (!targetPorts.length) return null

    const plannedEdges: Connection[] = []
    let virtualEdges = currentGraph.edges
    for (const src of sources) {
      if (!src.handleId) continue
      const candidateHandles = preferredHandleId && targetPorts.includes(preferredHandleId)
        ? [preferredHandleId, ...targetPorts.filter((h) => h !== preferredHandleId)]
        : targetPorts
      const matchingHandle = candidateHandles.find((handle) => canvasPortMatches(src.handleId, handle))
      if (!matchingHandle) continue
      const conn: Connection = {
        source: src.nodeId,
        target: targetNodeId,
        sourceHandle: src.handleId,
        targetHandle: matchingHandle,
      }
      if (!canConnectCanvasNodes(conn, virtualEdges)) continue
      plannedEdges.push(conn)
      virtualEdges = addEdge({ ...conn, type: 'removable' }, virtualEdges)
    }
    if (!plannedEdges.length) return null
    const title = typeof targetNode.data.title === 'string' && targetNode.data.title.trim()
      ? targetNode.data.title.trim()
      : targetNode.type === 'paintNode' ? '绘画'
        : targetNode.type === 'chatNode' ? '对话'
          : targetNode.type === 'promptNode' ? '提示词'
            : '目标节点'
    return { targetId: targetNodeId, targetTitle: title, edges: plannedEdges }
  }, [graphRef])

  const restoreReferences = useCallback((added: Edge[]) => {
    const { nodes, edges } = graphRef.current
    const paths = imagePathsByNodeRef.current
    setNodes(current => restoreLinkedReferences(current, added, (edge, target) => {
      const source = nodes.find(node => node.id === edge.source)
      if (!source || edge.targetHandle === 'archive') return []
      const port = effectiveOutputPort(source, edge)
      return port === 'image' || port === 'mixed' ? linkedOutputImages(source, target, nodes, edges, paths, edge.sourceHandle) : []
    }))
  }, [graphRef, imagePathsByNodeRef, setNodes])

  const commitMultiConnect = useCallback((plannedEdges: Connection[], targetTitle: string) => {
    if (!plannedEdges.length) return
    const beforeCount = graphRef.current.edges.length
    const merged = plannedEdges.reduce(
      (acc, edge) => addEdge({ ...edge, type: 'removable' }, acc),
      graphRef.current.edges,
    )
    const addedCount = merged.length - beforeCount
    if (addedCount <= 0) {
      pushToast({ title: `这些节点已连接至「${targetTitle}」`, body: '', tone: 'success' })
      return
    }
    recordEdit()
    restoreReferences(merged.slice(beforeCount))
    setEdges((current) => plannedEdges.reduce(
      (acc, edge) => addEdge({ ...edge, type: 'removable' }, acc),
      current,
    ))
    pushToast({ title: `已批量连接 ${addedCount} 条连线至「${targetTitle}」`, body: '', tone: 'success' })
  }, [graphRef, pushToast, recordEdit, restoreReferences, setEdges])

  const openMultiSelectionPicker = useCallback((left: number, top: number, sources: PickerConnection[]) => {
    setPicker({
      position: reactFlow.screenToFlowPosition({ x: left, y: top }),
      anchor: { x: left, y: top },
      anchored: true,
      connection: sources[0],
      connections: sources,
    })
  }, [setPicker, reactFlow])

  const [dragSources, setDragSources] = useState<PickerConnection[]>([])
  const dragPort = useRef<(PickerConnection & { sources: PickerConnection[] }) | null>(null)
  const onConnect = useCallback(
    (connection: Connection) => {
      const sources = dragPort.current?.sources
      if (sources?.length) {
        const match = resolveMultiConnectTarget(sources, connection.target, connection.targetHandle)
        if (match) commitMultiConnect(match.edges, match.targetTitle)
        return
      }
      const current = graphRef.current.edges
      const next = addEdge({ ...connection, type: 'removable' }, current)
      if (next === current || next.length === current.length) return
      recordEdit()
      restoreReferences(next.slice(current.length))
      setEdges((edges) => addEdge({ ...connection, type: 'removable' }, edges))
    },
    [graphRef, recordEdit, restoreReferences, setEdges, resolveMultiConnectTarget, commitMultiConnect],
  )

  const showNodePicker = useCallback((point?: XYPosition, connection?: NonNullable<typeof picker>['connection']) => {
    if (imageSelection) return
    const bounds = stageRef.current?.getBoundingClientRect()
    if (!bounds) return
    const last = lastCanvasPointer.current
    const anchor = point ?? (last && last.x >= bounds.left && last.x <= bounds.right &&
      last.y >= bounds.top && last.y <= bounds.bottom ? last : undefined)
    setPicker({
      position: reactFlow.screenToFlowPosition(anchor ?? {
        x: bounds.left + bounds.width / 2 - 100,
        y: bounds.top + bounds.height / 2 - 100,
      }),
      anchor: point ? { x: point.x, y: point.y } : undefined,
      anchored: Boolean(point || connection),
      connection,
    })
  }, [setPicker, lastCanvasPointer, stageRef, imageSelection, reactFlow])

  const connectionDragged = useRef(false)
  function resetConnectionDrag() { connectionDragged.current = false }
  const connectionCandidates = useConnectionCandidates()
  const resolveCardConnection = useCallback((from: PickerConnection, nodeId: string, preferred?: string) => {
    if (from.nodeId === nodeId || !from.handleId) return
    if (from.type === 'source') return resolveMultiConnectTarget([from], nodeId, preferred)?.edges[0]

    const { nodes, edges } = graphRef.current
    const upstream = nodes.find(node => node.id === nodeId && !node.hidden)
    if (!upstream) return
    const output = canvasPorts(upstream).outputs.find(handle => canvasPortMatches(handle, from.handleId))
    if (!output) return
    const connection = { source: nodeId, sourceHandle: output, target: from.nodeId, targetHandle: from.handleId }
    if (canConnectCanvasNodes(connection, edges)) return connection
  }, [graphRef, resolveMultiConnectTarget])

  const findCardConnection = useCallback((from: PickerConnection & { sources?: PickerConnection[] }, x: number, y: number) => {
    for (const { id, preferred } of connectionCandidates(x, y)) {
      if (from.sources?.length) {
        const match = resolveMultiConnectTarget(from.sources, id, preferred)
        if (match) return { id, batch: match }
        continue
      }
      const connection = resolveCardConnection(from, id, preferred)
      if (connection) return { id, connection }
    }
  }, [connectionCandidates, resolveCardConnection, resolveMultiConnectTarget])

  const onConnectStart: OnConnectStart = useCallback((_, { nodeId, handleId, handleType }) => {
    const from = nodeId && handleType ? { nodeId, handleId, type: handleType } : null
    const sources = from ? selectedImageSources(graphRef.current.nodes, from) : []
    dragPort.current = from ? { ...from, sources } : null
    if (sources.length) setDragSources(sources)
    connectionDragged.current = true
    stageRef.current?.setAttribute('data-connecting', 'true')
  }, [stageRef, graphRef])

  const onConnectEnd: OnConnectEnd = useCallback((event, state) => {
    const sources = dragPort.current?.sources
    if (sources?.length) setDragSources([])
    dragPort.current = null
    setMultiConnectTargetId(null)
    stageRef.current?.removeAttribute('data-connecting')
    if (state.isValid || state.toHandle || !state.fromNode || !state.fromHandle) return
    const pointer = 'changedTouches' in event ? event.changedTouches[0] : event
    if (!pointer) return
    const target = document.elementFromPoint(pointer.clientX, pointer.clientY)
    if (!target || !stageRef.current?.contains(target)) return
    const from = { nodeId: state.fromNode.id, handleId: state.fromHandle.id ?? null, type: state.fromHandle.type, sources }
    const match = findCardConnection(from, pointer.clientX, pointer.clientY)
    if (match?.batch) {
      commitMultiConnect(match.batch.edges, match.batch.targetTitle)
    } else if (match) {
      onConnect(match.connection)
    } else if (target.classList.contains('react-flow__pane')) {
      if (sources?.length) openMultiSelectionPicker(pointer.clientX, pointer.clientY, sources)
      else showNodePicker({ x: pointer.clientX, y: pointer.clientY }, from)
    }
  }, [setMultiConnectTargetId, stageRef, onConnect, findCardConnection, showNodePicker, commitMultiConnect, openMultiSelectionPicker])

  return {
    showNodePicker, resetConnectionDrag, connectionDragged, dragPort, dragSources, findCardConnection, onConnect, onConnectStart,
    onConnectEnd, resizeSelectionNodes, resolveMultiConnectTarget, commitMultiConnect,
    openMultiSelectionPicker,
  }
}
