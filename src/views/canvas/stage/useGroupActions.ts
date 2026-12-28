import type { CanvasArrangement } from '../graph/groupLayout'
import { useCallback } from 'react'
import { addEdge, type Node, type XYPosition } from '@xyflow/react'
import { type CanvasGridLayout, type CanvasLayerSource } from '../../../api'
import { useWorkbench } from '../../../store'
import { type CanvasProject } from '../../../types'
import { type CanvasLayerOutputData } from '../images/CanvasImageLayers'
import { pickDefaultImageModel } from '../paint/canvasPaintParams'
import { cloneResultSize } from '../graph/canvasNodeData'
import { canvasPorts, fileName } from '../graph/canvasNodePorts'
import {
  canvasGroupGrid, createCanvasGroupResize, canvasNodeFrameSize, canvasNodePosition,
  canvasResultPositionBeside, canvasSelectionIds, prepareMemberForImageGroup, restoreMemberFromGroup,
  ungroupCanvasEdges, ungroupCanvasMembers,
} from '../graph/canvasGraph'
import { type PaintNodeData } from '../graph/nodeTypes'
import { IMPORTED_IMAGE_EDGE, uploadedImagePreviewSize } from '../media/uploadGeometry'
import { LAYER_OUTPUT_SIZE, LAYER_OUTPUT_GAP } from '../graph/canvasDefaults'
import { type ResizeGroup } from '../graph/GroupNodeCard'
import { type StageBindings } from './stageTypes'
import { type useCanvasResults } from './useCanvasResults'
import { type useStoryboardActions } from './useStoryboardActions'

type Options = Pick<StageBindings,
  'graphRef' | 'recordEdit' | 'setNodes' | 'pushToast' | 'setEdges' |
  'imageProviders' | 'addCanvasFiles' | 'setLayerDialog'
> &
  Pick<ReturnType<typeof useCanvasResults>, 'imagePathsByNodeRef'> &
  Pick<ReturnType<typeof useStoryboardActions>, 'revealCanvasResult'> & {
  canvas: CanvasProject
  removeGroupBackground: (id: string, paths: string[], single?: boolean) => Promise<void>
}

export function useGroupActions({
  graphRef, imagePathsByNodeRef, recordEdit, setNodes, pushToast, setEdges, imageProviders,
  revealCanvasResult, addCanvasFiles, canvas, setLayerDialog, removeGroupBackground,
}: Options) {

  const startGroupResize = useCallback((id: string): ResizeGroup | undefined => {
    const { nodes } = graphRef.current
    const group = nodes.find(node => node.id === id && node.type === 'group')
    if (!group || group.data.collapsed) return
    const members = nodes.filter(node => node.parentId === id)
    const layout = createCanvasGroupResize(group, members, imagePathsByNodeRef.current)
    let previous = canvasNodeFrameSize(group)
    let recorded = false
    return (dx, dy) => {
      const { size, imageEdge, positions } = layout(dx, dy)
      if (previous.width === size.width && previous.height === size.height) return
      if (!recorded) recordEdit()
      recorded = true
      previous = size
      setNodes(current => current.map(node => {
        if (node.id === id) {
          const style = { ...node.style, ...size }
          return imageEdge === undefined ? { ...node, ...size, style }
            : { ...node, style, data: { ...node.data, groupImageEdge: imageEdge } }
        }
        const position = positions?.get(node.id)
        return position ? { ...node, position } : node
      }))
    }
  }, [imagePathsByNodeRef, graphRef, recordEdit, setNodes])

  const arrangeGroup = useCallback((id: string, mode: CanvasArrangement) => {
    const group = graphRef.current.nodes.find(node => node.id === id)
    const members = graphRef.current.nodes.filter(node => node.parentId === id)
    if (!members.length) return
    recordEdit()
    const ordered = [...members].sort((a, b) => {
      const rowDiff = Math.round(a.position.y / 120) - Math.round(b.position.y / 120)
      return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
    })
    const { positions, size, imageGroup } = canvasGroupGrid(ordered, imagePathsByNodeRef.current, group, mode)
    setNodes(current => current.map(node => {
      if (node.id === id) return { ...node, data: { ...node.data, arrangement: mode }, width: undefined, height: undefined, style: { ...node.style, ...size } }
      const position = positions.get(node.id)
      if (!position) return node
      const normalized = imageGroup ? prepareMemberForImageGroup(node) : node
      return { ...normalized, position }
    }))
    pushToast({ title: '已整理分组', body: '', tone: 'success' })
  }, [imagePathsByNodeRef, graphRef, pushToast, recordEdit, setNodes])

  const deleteGroupById = useCallback((groupId: string) => {
    const ids = canvasSelectionIds(graphRef.current.nodes, [groupId])
    if (!ids.size) return
    recordEdit()
    setNodes(current => current.filter(node => !ids.has(node.id)))
    setEdges(current => current.filter(edge => !ids.has(edge.source) && !ids.has(edge.target)))
  }, [graphRef, recordEdit, setEdges, setNodes])

  const outputCanvasGrid = useCallback((id: string, paths: string[], gridLayout?: CanvasGridLayout, splitGap?: number) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source || !paths.length) return
    if (!gridLayout && source.type !== 'group') {
      const width = 406
      const rows = Math.ceil(paths.length / Math.min(3, Math.ceil(Math.sqrt(paths.length))))
      const height = Math.min(420, rows * 185 + 32)
      const position = canvasResultPositionBeside(source, current, { width, height }, 40)
      const original = source.data as PaintNodeData
      const provider = imageProviders.find(item => item.id === original.providerId) ?? imageProviders[0]
      const data: PaintNodeData = {
        title: '绘画', renderResult: true, resultDisplayWidth: width, gridSlices: paths, gridSliceGap: splitGap, referencePaths: paths,
        providerId: provider?.id, model: pickDefaultImageModel(provider, provider?.id === original.providerId ? original.model : undefined),
        size: '4096x4096', quality: 'auto', n: 1, extraPrompt: '',
      }
      recordEdit()
      setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })),
        { id: crypto.randomUUID(), type: 'paintNode', position, data, selected: true }])
      revealCanvasResult(source, current, position, 0, width + 40, height + 250, 64)
      return
    }
    const position = canvasResultPositionBeside(source, current, { width: IMPORTED_IMAGE_EDGE, height: IMPORTED_IMAGE_EDGE }, 62)
    addCanvasFiles(paths, position, { labels: gridLayout ? [source.type === 'group' ? '分组拼图.png' : '宫格拼图.png']
      : paths.map((_, index) => `宫格裁片 ${index + 1}.png`), groupUploads: !gridLayout })
    if (gridLayout && source.type === 'group') {
      setNodes(nodes => nodes.map(node => node.id === id ? { ...node, data: { ...node.data, gridLayout, gridResult: paths[0] } } : node))
    }
    if (gridLayout && source.type !== 'group') pushToast({ title: '已输出拼接图片', body: '', tone: 'success' })
    revealCanvasResult(source, current, position, 30)
  }, [graphRef, addCanvasFiles, imageProviders, pushToast, recordEdit, revealCanvasResult, setNodes])

  const ungroupByIds = useCallback((groupIds: string[]) => {
    if (!groupIds.length) return
    recordEdit()
    const ids = new Set(groupIds)
    const previewCache = useWorkbench.getState().canvasPreviewCache
    const pathsMap = imagePathsByNodeRef.current
    const getExpandedSize = (node: Node) => {
      const restored = restoreMemberFromGroup(node)
      if (restored.data.cardSized && typeof restored.width === 'number' && typeof restored.height === 'number') {
        return { width: restored.width, height: restored.height }
      }
      if (restored.type === 'uploadNode' || restored.type === 'assetNode') {
        const path = (typeof restored.data.path === 'string' && restored.data.path)
          || pathsMap.get(restored.id)?.[0] || ''
        const meta = path ? previewCache[path] : undefined
        const ratio = meta?.width && meta?.height ? meta.width / meta.height : 4 / 3
        const edge = restored.data.cloneResult ? cloneResultSize(1).width : IMPORTED_IMAGE_EDGE
        return uploadedImagePreviewSize(ratio, edge)
      }
      if (restored.type === 'paintNode') {
        const path = (typeof restored.data.resultPath === 'string' && restored.data.resultPath)
          || pathsMap.get(restored.id)?.[0] || ''
        const meta = path ? previewCache[path] : undefined
        const ratio = meta?.width && meta?.height ? meta.width / meta.height : 1
        const width = typeof restored.data.resultDisplayWidth === 'number'
          ? restored.data.resultDisplayWidth : Math.max(128, Math.min(380, Math.round(354 * ratio)))
        return { width, height: Math.max(128, Math.round(width / ratio)) }
      }
      return canvasNodeFrameSize(restored, pathsMap)
    }
    const currentNodes = graphRef.current.nodes
    setNodes(current => {
      const nextPositions = new Map<string, XYPosition>()
      for (const groupId of ids) {
        const group = current.find(node => node.id === groupId)
        if (!group) continue
        const members = current.filter(node => node.parentId === groupId)
        const layout = ungroupCanvasMembers(group, members, current, getExpandedSize, pathsMap)
        layout.forEach((pos, memberId) => nextPositions.set(memberId, pos))
      }
      return current.filter(node => !ids.has(node.id)).map(node => {
        if (!node.parentId || !ids.has(node.parentId)) return { ...node, selected: false }
        const restored = restoreMemberFromGroup(node)
        return {
          ...restored,
          parentId: undefined,
          extent: undefined,
          hidden: false,
          position: nextPositions.get(node.id) ?? canvasNodePosition(node, current),
          selected: true,
        }
      })
    })
    setEdges(current => ungroupCanvasEdges(ids, currentNodes, current, pathsMap))
    pushToast({ title: '已解散分组', body: '', tone: 'success' })
  }, [imagePathsByNodeRef, graphRef, pushToast, recordEdit, setNodes, setEdges])

  const outputLongSlices = useCallback((id: string, paths: string[], grouped: boolean) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source || !paths.length) return
    const position = canvasResultPositionBeside(source, current, { width: IMPORTED_IMAGE_EDGE, height: IMPORTED_IMAGE_EDGE }, 62)
    if (grouped || paths.length === 1) {
      addCanvasFiles(paths, position, { groupUploads: grouped })
    } else {
      recordEdit()
      setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), ...paths.map((path, index): Node => ({
        id: crypto.randomUUID(), type: 'uploadNode', data: { path, label: fileName(path) }, selected: index === 0,
        position: { x: position.x + index % 3 * 555, y: position.y + Math.floor(index / 3) * 555 },
      }))])
    }
    revealCanvasResult(source, current, position, 30)
    pushToast({ title: `已输出 ${paths.length} 张切片`, body: '', tone: 'success' })
  }, [graphRef, addCanvasFiles, pushToast, recordEdit, revealCanvasResult, setNodes])

  const openLayers = useCallback(
    (sourceNodeId: string, sourcePath: string) => {
      const source: CanvasLayerSource = { canvasId: canvas.id, sourceNodeId, sourcePath }
      const current = graphRef.current.nodes
      const existing = current.find(node => {
        if (node.type !== 'layerOutputNode') return false
        const d = node.data as CanvasLayerOutputData
        return d.layerSource?.sourceNodeId === sourceNodeId && d.layerSource?.sourcePath === sourcePath
      })
      if (existing) {
        setNodes(list => list.map(n => ({ ...n, selected: n.id === existing.id })))
        revealCanvasResult(
          existing,
          current,
          existing.position,
          48,
          existing.measured?.width ?? existing.width ?? LAYER_OUTPUT_SIZE.width,
          existing.measured?.height ?? existing.height ?? LAYER_OUTPUT_SIZE.height,
        )
        return
      }
      const original = current.find(node => node.id === sourceNodeId)
      if (!original) {
        setLayerDialog({ source })
        return
      }
      const position = canvasResultPositionBeside(original, current, LAYER_OUTPUT_SIZE, LAYER_OUTPUT_GAP)
      position.y += ((original.measured?.height ?? original.height ?? LAYER_OUTPUT_SIZE.height) - LAYER_OUTPUT_SIZE.height) / 2
      const id = `layer-decompose-${crypto.randomUUID()}`
      const data: CanvasLayerOutputData = { layerSource: source, layerOrigin: position }
      recordEdit()
      setNodes(list => [
        ...list.map(n => ({ ...n, selected: false })),
        { id, type: 'layerOutputNode', selected: true, position, ...LAYER_OUTPUT_SIZE, data },
      ])
      if (canvasPorts(original).outputs.includes('image')) {
        setEdges(list =>
          addEdge(
            { source: original.id, target: id, type: 'removable', sourceHandle: 'image', targetHandle: 'image' },
            list,
          ),
        )
      }
      revealCanvasResult(original, current, position, 60, LAYER_OUTPUT_SIZE.width, LAYER_OUTPUT_SIZE.height)
    },
    [setLayerDialog, graphRef, canvas.id, recordEdit, revealCanvasResult, setEdges, setNodes],
  )
  const removeSingleImageBackground = useCallback(
    (id: string, path: string) => removeGroupBackground(id, [path], true),
    [removeGroupBackground],
  )

  return {
    arrangeGroup, startGroupResize, outputCanvasGrid, ungroupByIds, deleteGroupById, openLayers,
    removeSingleImageBackground, outputLongSlices,
  }
}
