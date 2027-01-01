import { useCallback, useRef, type RefObject, type Dispatch, type SetStateAction } from 'react'
import { type Connection, type Edge, type Node, type XYPosition } from '@xyflow/react'
import { collectDownstreamNodeIds, computeAlignmentGuides, type AlignmentGuideLine } from '../canvasNavHelpers'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import {
  canvasGroupGrid, canvasNodePosition, canvasSelectionIds, canConnectCanvasNodes, createCanvasGroup,
  findDropTargetContainer, isCanvasImageNode, isUploadGalleryNode, mergeNodesIntoUploadGallery,
  normalizeGroupedImageEdges, prepareMemberForImageGroup, restoreMemberFromGroup,
} from '../graph/canvasGraph'
import { EMPTY_GROUP_SIZE } from '../graph/canvasDefaults'
import { reorderGroupImage } from '../graph/groupLayout'
import { type useCanvasResults } from './useCanvasResults'
import { type StageBindings } from './stageTypes'
import { type useCanvasConnections } from './useCanvasConnections'

type Options = Pick<StageBindings,
  'pushToast' | 'recordEdit' | 'graphRef' | 'setNodes' | 'setEdges' | 'stageRef' | 'patchNodeData' | 'reactFlow'
> & Pick<ReturnType<typeof useCanvasConnections>, 'showNodePicker'> & Pick<ReturnType<typeof useCanvasResults>, 'imagePathsByNodeRef'> & {
  groupMembers: Node[]
  selectionImagePaths: string[]
  setAlignmentLines: Dispatch<SetStateAction<AlignmentGuideLine[]>>
  dragFollowRef: RefObject<{ rootId: string; rootOrigin: XYPosition; downstreamOrigins: Map<string, XYPosition>; } | null>
  followDownstream: boolean
  setDraggedNodeIds: Dispatch<SetStateAction<Set<string> | null>>
  alignGuides: boolean
  setDropHoverGroupId: Dispatch<SetStateAction<string | null>>
  setPicker: StageBindings['setPicker']
}

export function useNodeDrag({
  groupMembers, pushToast, recordEdit, imagePathsByNodeRef, graphRef, setNodes, setEdges,
  selectionImagePaths, stageRef, reactFlow, setAlignmentLines, dragFollowRef, followDownstream,
  setDraggedNodeIds, alignGuides, setDropHoverGroupId, patchNodeData, setPicker, showNodePicker,
}: Options) {

  function groupImages(collapsed = false, warnWhenInsufficient = false) {
    if (groupMembers.length < 2) {
      if (warnWhenInsufficient) pushToast({ title: '请先选中至少 2 个未分组节点', body: '', tone: 'success' })
      return
    }
    recordEdit()
    const pathsMap = imagePathsByNodeRef.current
    const group = createCanvasGroup(groupMembers, collapsed, pathsMap)
    const members = new Set(groupMembers.map(node => node.id))
    const nextNodes = [
      ...graphRef.current.nodes.filter(node => !members.has(node.id)).map(node => ({ ...node, selected: false })),
      ...group,
    ]
    setNodes(nextNodes)
    setEdges(current => normalizeGroupedImageEdges(nextNodes, current, pathsMap))
    pushToast({
      title: collapsed ? `已折叠 ${selectionImagePaths.length || groupMembers.length} 张图片` : '已合并为分组',
      body: '',
      tone: 'success',
    })
  }

  const findHoveredContainer = useCallback((draggedNodes: Node[], current: Node[]) => {
    return findDropTargetContainer(draggedNodes, current, imagePathsByNodeRef.current, EMPTY_GROUP_SIZE)
  }, [imagePathsByNodeRef])

  const dropIntoContainer = useCallback((node: Node, draggedNodes: Node[], event: MouseEvent | TouchEvent) => {
    const activeDragged = draggedNodes.length > 0 ? draggedNodes : [node]
    if (activeDragged.some(item => item.type === 'group')) return
    const current = graphRef.current.nodes
    const pathsMap = imagePathsByNodeRef.current
    const target = findHoveredContainer(activeDragged, current)

    // 1. 拖入多图合集节点（CanvasUploadGallery）：自动追加图片并合并连线
    if (target && isUploadGalleryNode(target)) {
      const draggedIds = new Set(activeDragged.map(item => item.id))
      const merged = mergeNodesIntoUploadGallery(target.id, draggedIds, current, graphRef.current.edges, pathsMap)
      if (merged.addedCount > 0) {
        setNodes(merged.nodes)
        setEdges(merged.edges)
        pushToast({
          title: `已收入多图合集（共 ${merged.totalCount} 张）`,
          body: merged.skippedCount > 0 ? `已跳过 ${merged.skippedCount} 张重复图片` : '',
          tone: 'success',
        })
      } else if (merged.skippedCount > 0) {
        pushToast({ title: '该图片已在多图合集中', body: '', tone: 'success' })
      }
      return
    }

    // 2. 单节点从分组内拖出到空白处，或单/多节点拖入普通 group 分组
    if (!target) {
      if (activeDragged.length > 1) return
      const original = current.find(item => item.id === node.id)
      if (!original || !original.parentId) return
      const position = canvasNodePosition(node, current)
      const member = {
        ...restoreMemberFromGroup(original),
        parentId: undefined,
        extent: undefined,
        dragging: false,
        selected: true,
        position,
      }
      const rest = current.filter(item => item.id !== member.id)
      setNodes([...rest, member])
      return
    }

    // 命中普通 group 分组
    if (activeDragged.length === 1 && node.parentId === target.id) {
      const point = 'changedTouches' in event ? event.changedTouches[0] : event
      if (!point) return
      const drop = reactFlow.screenToFlowPosition({ x: point.clientX, y: point.clientY })
      const origin = canvasNodePosition(target, current)
      setNodes(nodes => reorderGroupImage(nodes, target, node.id, {
        x: drop.x - origin.x, y: drop.y - origin.y,
      }, pathsMap))
      return
    }
    const moving = activeDragged
      .map(item => current.find(existing => existing.id === item.id))
      .filter((item): item is Node => Boolean(item && item.parentId !== target.id))
    if (!moving.length) return
    const movingIds = new Set(moving.map(item => item.id))
    const rest = current.filter(item => !movingIds.has(item.id))
    const incomingMembers = moving.map(original => {
      const dragged = activeDragged.find(item => item.id === original.id) ?? original
      const position = canvasNodePosition(dragged, current)
      return {
        ...original,
        parentId: target.id,
        extent: undefined,
        dragging: false,
        selected: false,
        position: { x: position.x - target.position.x, y: position.y - target.position.y },
      }
    })
    const nextMembers = [...rest.filter(item => item.parentId === target.id), ...incomingMembers]
    const { positions, size, imageGroup } = canvasGroupGrid(nextMembers, pathsMap, target)
    const nextNodes = [
      ...rest.map(item => {
        if (item.id === target.id) return { ...item, selected: true, width: undefined, height: undefined, style: { ...item.style, ...size } }
        const nextPos = positions.get(item.id)
        if (!nextPos) return item
        const normalized = imageGroup ? prepareMemberForImageGroup(item) : item
        return { ...normalized, position: nextPos }
      }),
      ...incomingMembers.map(member => {
        const normalized = imageGroup ? prepareMemberForImageGroup(member) : member
        return { ...normalized, position: positions.get(member.id) ?? member.position }
      }),
    ]
    setNodes(nextNodes)
    setEdges(currentEdges => normalizeGroupedImageEdges(nextNodes, currentEdges, pathsMap))
    pushToast({ title: incomingMembers.length > 1 ? `已收入 ${incomingMembers.length} 项至分组` : '已收入分组', body: '', tone: 'success' })
  }, [graphRef, imagePathsByNodeRef, findHoveredContainer, pushToast, setEdges, setNodes, reactFlow])

  const frameDrag = useRef<{ id: string; path: string; origin: XYPosition } | null>(null)
  const frameAtPointer = useCallback((event: MouseEvent | TouchEvent, sourceId?: string) => {
    const point = 'changedTouches' in event ? event.changedTouches[0] : event
    if (!point) return
    // The moving node can cover the entire slot, so look through it to the node underneath.
    for (const el of document.elementsFromPoint(point.clientX, point.clientY)) {
      if (el.classList.contains('canvas-favorites')) return
      if (!(el instanceof HTMLElement) || !el.classList.contains('react-flow__node')) continue
      if (el.dataset.id === sourceId) continue
      if (el.classList.contains('canvas-frame-input-node') && stageRef.current?.contains(el)) return el.dataset.id
      if (!el.classList.contains('react-flow__node-group')) return
    }
  }, [stageRef])

  const handleNodeDragStart = useCallback((event: MouseEvent | TouchEvent, node: Node, draggedNodes: Node[]) => {
    frameDrag.current = null
    if (!node) return
    if (draggedNodes.length <= 1 && isCanvasImageNode(node, imagePathsByNodeRef.current)) {
      const result = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-paint-result]') : null
      const path = result?.dataset.paintResult ?? imagePathsByNodeRef.current.get(node.id)?.[0]
      if (path && canvasFileKind(path) === 'image') frameDrag.current = { id: node.id, path, origin: { ...node.position } }
    }
    recordEdit()
    setAlignmentLines([])
    const movingIds = draggedNodes.length ? draggedNodes.map(item => item.id) : [node.id]
    dragFollowRef.current = null
    if (followDownstream && draggedNodes.length <= 1 && !node.parentId) {
      const downstreamIds = collectDownstreamNodeIds(node.id, graphRef.current.edges)
      if (downstreamIds.size > 0) {
        const downstreamOrigins = new Map<string, XYPosition>()
        for (const item of graphRef.current.nodes) {
          if (downstreamIds.has(item.id) && !item.parentId) {
            downstreamOrigins.set(item.id, { x: item.position.x, y: item.position.y })
            movingIds.push(item.id)
          }
        }
        dragFollowRef.current = {
          rootId: node.id,
          rootOrigin: { x: node.position.x, y: node.position.y },
          downstreamOrigins,
        }
      }
    }
    setDraggedNodeIds(canvasSelectionIds(graphRef.current.nodes, movingIds))
  }, [setDraggedNodeIds, graphRef, setAlignmentLines, dragFollowRef, imagePathsByNodeRef, followDownstream, recordEdit])

  const handleNodeDrag = useCallback((event: MouseEvent | TouchEvent, node: Node, draggedNodes: Node[]) => {
    const isSingleTopLevel = draggedNodes.length <= 1 && !node.parentId
    const followSession = dragFollowRef.current && dragFollowRef.current.rootId === node.id ? dragFollowRef.current : null

    let effectiveX = node.position.x
    let effectiveY = node.position.y
    let snapped = false

    if (alignGuides && isSingleTopLevel) {
      const ignoreIds = new Set<string>(followSession ? followSession.downstreamOrigins.keys() : [])
      const alignment = computeAlignmentGuides(node, graphRef.current.nodes, ignoreIds, 8)
      setAlignmentLines(alignment.lines)
      if (alignment.snapX !== null) {
        effectiveX = alignment.snapX
        snapped = true
      }
      if (alignment.snapY !== null) {
        effectiveY = alignment.snapY
        snapped = true
      }
    } else {
      setAlignmentLines((prev) => (prev.length ? [] : prev))
    }

    if (followSession || snapped) {
      const dx = followSession ? effectiveX - followSession.rootOrigin.x : 0
      const dy = followSession ? effectiveY - followSession.rootOrigin.y : 0
      setNodes((curr) =>
        curr.map((item) => {
          if (snapped && item.id === node.id) {
            return { ...item, position: { x: effectiveX, y: effectiveY } }
          }
          if (followSession) {
            const orig = followSession.downstreamOrigins.get(item.id)
            if (orig) {
              return { ...item, position: { x: orig.x + dx, y: orig.y + dy } }
            }
          }
          return item
        }),
      )
    }

    const activeDragged = draggedNodes.length > 0 ? draggedNodes : [node]
    if (activeDragged.some(item => item.type === 'group')) {
      setDropHoverGroupId(prev => (prev ? null : prev))
      return
    }
    const slot = frameDrag.current && frameAtPointer(event, node.id)
    if (slot) {
      setDropHoverGroupId(slot)
      return
    }
    const hovered = findHoveredContainer(activeDragged, graphRef.current.nodes)
    const nextId = hovered && !activeDragged.every(item => item.parentId === hovered.id) ? hovered.id : null
    setDropHoverGroupId(prev => (prev === nextId ? prev : nextId))
  }, [dragFollowRef, setDropHoverGroupId, graphRef, setAlignmentLines, alignGuides, findHoveredContainer, frameAtPointer, setNodes])

  const isValidCanvasConnection = useCallback(
    (connection: Connection | Edge) => canConnectCanvasNodes(connection, graphRef.current.edges),
    [graphRef],
  )
  const handleBeforeDelete = useCallback(async () => { recordEdit(); return true }, [recordEdit])

  const handleNodeDragStop = useCallback((event: MouseEvent | TouchEvent, node: Node, draggedNodes: Node[]) => {
    const drag = frameDrag.current
    const follow = dragFollowRef.current
    frameDrag.current = null
    dragFollowRef.current = null
    setDraggedNodeIds(null)
    setAlignmentLines([])
    setDropHoverGroupId(null)
    const slot = drag && drag.id === node.id && frameAtPointer(event, node.id)
    if (drag && slot) {
      const graph = graphRef.current
      const source = graph.nodes.find(item => item.id === drag.id)
      // Only consume standalone images. Keep generators, frame slots and other workflows intact.
      const moveImage = (source?.type === 'uploadNode' || source?.type === 'assetNode') &&
        source.data.path === drag.path && !source.data.videoFrameSlot && !source.data.workflowImageOutput &&
        !source.data.retouchTask && !source.data.cloneBatch &&
        !graph.edges.some(edge => edge.source === drag.id || edge.target === drag.id)
      patchNodeData(slot, { path: drag.path, label: fileName(drag.path), importedMedia: undefined }, false)
      if (moveImage) {
        setNodes(current => current.filter(item => item.id !== drag.id))
        return
      }
      setNodes(current => current.map(item => {
        const position = item.id === drag.id ? drag.origin : follow?.downstreamOrigins.get(item.id)
        return position ? { ...item, position } : item
      }))
      return
    }
    dropIntoContainer(node, draggedNodes, event)
  }, [setDraggedNodeIds, graphRef, setDropHoverGroupId, setAlignmentLines, dragFollowRef, dropIntoContainer, frameAtPointer, patchNodeData, setNodes])
  const handleSelectionDragStart = useCallback(() => { recordEdit() }, [recordEdit])
  const handlePaneClick = useCallback(() => {
    setPicker(null)
    stageRef.current?.focus({ preventScroll: true })
  }, [setPicker, stageRef])
  const handlePaneContextMenu = useCallback((event: MouseEvent | React.MouseEvent) => {
    event.preventDefault()
    if (!event.ctrlKey) showNodePicker({ x: event.clientX, y: event.clientY })
  }, [showNodePicker])

  return {
    groupImages, isValidCanvasConnection, handleBeforeDelete, handleNodeDragStart, handleNodeDrag,
    handleNodeDragStop, handleSelectionDragStart, handlePaneClick, handlePaneContextMenu,
  }
}
