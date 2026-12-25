import { useCallback } from 'react'
import { addEdge } from '@xyflow/react'
import { findNonOverlappingPosition } from '../canvasNavHelpers'
import { type BatchPaintDraft } from '../graph/CanvasAdvancedNodes'
import { newCanvasPaintDefaults, pickDefaultImageModel } from '../paint/canvasPaintParams'
import {
  planVideoFrameInputs, canvasNodePosition, canvasResultPositionBeside, readCanvasGraph,
  serializeCanvasCopy,
} from '../graph/canvasGraph'
import { isBatchLoopTarget } from '../graph/nodeInputs'
import { selectionNodeMinSize } from '../graph/selectionGeometry'
import { screenInputEdges } from '../graph/screenInputEdges'
import { uploadedImagePreviewSize } from '../media/uploadGeometry'
import { canvasResultPosition } from '../graph/resultLayout'
import { type Table } from '../graph/canvasNodeData'
import { formatStoryboardScriptMarkdown } from '../video/canvasStoryboardModel'
import { type StoryboardState } from '../video/storyboard/types'
import { NODE_CATALOG } from '../graph/nodeCatalog'
import { type useCanvasResults } from './useCanvasResults'
import { type useStoryboardActions } from './useStoryboardActions'
import { type StageBindings } from './stageTypes'

type Options = Pick<StageBindings,
  'stageRef' | 'reactFlow' | 'recordEdit' | 'setNodes' | 'graphRef' | 'setEdges' | 'imageProviders' | 'pushToast'
> & Pick<ReturnType<typeof useCanvasResults>, 'imagePathsByNodeRef'> & Pick<ReturnType<typeof useStoryboardActions>, 'revealCanvasResult'>

export function useFrameActions({
  stageRef, reactFlow, recordEdit, setNodes, graphRef, setEdges, revealCanvasResult, imageProviders,
  imagePathsByNodeRef, pushToast,
}: Options) {

  const batchOverviewExtraWidth = useCallback((nodeId: string) => {
    const node = stageRef.current?.querySelector(`.react-flow__node[data-id="${CSS.escape(nodeId)}"]`)
    const overview = node?.querySelector('.canvas-batch-overview')
    if (!node || !overview) return 0
    return Math.max(0, (overview.getBoundingClientRect().right - node.getBoundingClientRect().right) / reactFlow.getZoom())
  }, [stageRef, reactFlow])

  const outputStoryImages = useCallback((id: string, mode: string, ratio: string, images: import('../video/canvasStoryboardModel').StoryboardOutput[]) => {
    const [w, h] = ratio.split(':').map(Number)
    const size = uploadedImagePreviewSize(w > 0 && h > 0 ? w / h : 1, 400)
    const results = images.map(image => ({ ...image, nodeId: crypto.randomUUID() }))
    recordEdit()
    setNodes(current => {
      const source = current.find(node => node.id === id)
      if (!source) return current
      const origin = canvasNodePosition(source, current)
      const left = origin.x + (source.measured?.width ?? source.width ?? 440) + 48
      const nodes = [...current]
      for (const image of results) {
        const key = JSON.stringify([id, mode, image.itemId])
        const existing = nodes.findIndex(node => node.type === 'uploadNode' && node.data.storyOutputKey === key
          && node.data.storyOutputPath === node.data.path && !node.data.uploadImages)
        if (existing >= 0) {
          const node = nodes[existing]
          if (node.data.path !== image.path) {
            nodes[existing] = { ...node, data: { ...node.data, path: image.path, storyOutputPath: image.path } }
          }
          continue
        }
        const desired = {
          x: left + (image.index % 3) * (size.width + 32),
          y: origin.y + Math.floor(image.index / 3) * (size.height + 32),
        }
        const position = findNonOverlappingPosition(desired, size, nodes, { rightOnly: true, gap: 24 })
        nodes.push({ id: image.nodeId, type: 'uploadNode', position, ...size,
          data: { path: image.path, label: image.title || '分镜 ' + (image.index + 1), storyOutputKey: key, storyOutputPath: image.path } })
      }
      return nodes
    })
  }, [recordEdit, setNodes])

  const prepareVideoFrames = useCallback((id: string, both: boolean, patch: Record<string, unknown>) => {
    const graph = graphRef.current
    const target = graph.nodes.find(node => node.id === id && node.data.kind === 'video')
    if (!target) return
    const { added, links, inputs } = planVideoFrameInputs(target, graph.nodes, graph.edges, both)
    recordEdit()
    setNodes(nodes => [...nodes.map(node => node.id === id
      ? { ...node, selected: true, data: { ...node.data, ...patch } }
      : node.selected ? { ...node, selected: false } : node), ...added])
    if (links.length) setEdges(edges => [...edges, ...links])
    const focus = [target, ...inputs, ...added].map(node => ({ id: node.id }))
    requestAnimationFrame(() => void reactFlow.fitView({ nodes: focus, padding: 0.22, maxZoom: 1, duration: 180 }))
  }, [graphRef, recordEdit, reactFlow, setNodes, setEdges])

  const spawnFrameVideo = useCallback((id: string, frames: string[], request: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source || frames.length !== 2) return
    const target = crypto.randomUUID()
    const position = canvasResultPositionBeside(source, current, { width: 360, height: 420 }, 72)
    const entry = NODE_CATALOG.find(item => item.kind === 'video')!
    recordEdit()
    setNodes(nodes => [...nodes, { id: target, type: 'specialistNode', position,
      data: { ...entry, videoMode: 'keyframes', videoKeyframes: frames, frameSource: id, request } }])
    setEdges(edges => addEdge({ source: id, target, type: 'removable', sourceHandle: 'image', targetHandle: 'video-input' }, edges))
    revealCanvasResult(source, current, position, 80, 360, 420)
  }, [graphRef, recordEdit, revealCanvasResult, setEdges, setNodes])

  const spawnBatchPaint = useCallback(
    (
      nodeId: string,
      payload: BatchPaintDraft,
    ) => {
      const current = graphRef.current.nodes
      const target = current.find(node => node.id === nodeId)
      if (!target) return
      recordEdit()
      const newId = crypto.randomUUID()
      const position = canvasResultPosition(target, current, 420, 86 + batchOverviewExtraWidth(nodeId))
      const targetProvider = imageProviders.find(p => p.id === payload.model?.providerId) ?? imageProviders[0]
      const providerId = targetProvider?.id || ''
      const model = pickDefaultImageModel(targetProvider, payload.model?.model)
      setNodes(curr => [
        ...curr,
        {
          id: newId,
          type: 'paintNode',
          position,
          data: {
            title: payload.title,
            providerId,
            model,
            size: payload.size,
            quality: payload.quality,
            n: 1,
            extraPrompt: payload.prompt,
            localTypography: payload.localTypography,
            hasArchivedInput: true,
            imageOrder: payload.referencePaths,
            resultPath: payload.resultPath,
          },
        },
      ])
      const inputs = screenInputEdges(graphRef.current, imagePathsByNodeRef.current, target, newId, payload.referencePaths, payload.resultPath)
      setEdges(edges => [...edges, ...inputs])
      revealCanvasResult(target, current, position, 120)
    },
    [graphRef, imagePathsByNodeRef, batchOverviewExtraWidth, imageProviders, recordEdit, revealCanvasResult, setEdges, setNodes],
  )

  const ensureBatchLoopPaint = useCallback(
    (batchId: string) => {
      const current = graphRef.current.nodes
      const currentEdges = graphRef.current.edges
      const source = current.find(node => node.id === batchId)
      if (!source) return
      const existing = currentEdges
        .filter(edge => edge.source === batchId && edge.sourceHandle === 'image')
        .map(edge => current.find(node => node.id === edge.target))
        .find(isBatchLoopTarget)
      if (existing) return
      const id = crypto.randomUUID()
      const position = canvasResultPosition(source, current, 560)
      const defaults = newCanvasPaintDefaults(imageProviders[0])
      recordEdit()
      setNodes(nodes => [
        ...nodes,
        {
          id,
          type: 'paintNode',
          position,
          data: {
            title: '绘画',
            ...defaults,
            n: 1,
            extraPrompt: '',
          },
        },
      ])
      setEdges(edges => addEdge({ source: batchId, target: id, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable' }, edges))
      revealCanvasResult(source, current, position, 120)
    },
    [graphRef, imageProviders, recordEdit, revealCanvasResult, setEdges, setNodes],
  )

  const duplicateStoryboardGroup = useCallback(
    (nodeId: string) => {
      const graph = graphRef.current
      const target = graph.nodes.find((n) => n.id === nodeId)
      if (!target) return
      recordEdit()
      const cloneId = crypto.randomUUID()
      const batch = target.data.kind === 'batch_gen'
      const data = readCanvasGraph(serializeCanvasCopy([target], [])).nodes[0].data
      let position = { x: target.position.x + 60, y: target.position.y + 60 }
      if (batch) {
        const [minWidth, minHeight] = selectionNodeMinSize(target)
        const extra = batchOverviewExtraWidth(nodeId)
        const beside = canvasResultPositionBeside(target, graph.nodes, {
          width: (target.measured?.width ?? target.width ?? minWidth) + extra,
          height: target.measured?.height ?? target.height ?? minHeight,
        }, 60 + extra)
        const origin = canvasNodePosition(target, graph.nodes)
        position = { x: target.position.x + beside.x - origin.x, y: target.position.y + beside.y - origin.y }
        const inputs = graph.edges.filter(edge => edge.target === nodeId && edge.targetHandle !== 'archive' && edge.sourceHandle !== 'archive')
        setEdges(current => [...current, ...inputs.map(edge => ({
          ...edge, id: crypto.randomUUID(), target: cloneId, selected: false,
        }))])
      }
      setNodes((curr) => [
        ...curr,
        {
          ...target,
          id: cloneId,
          position,
          ...(batch && { selected: false }),
          data,
        },
      ])
    },
    [graphRef, batchOverviewExtraWidth, recordEdit, setEdges, setNodes],
  )

  const spawnStoryboardFromBreakdown = useCallback(
    (id: string, story: StoryboardState, shotCount: number) => {
      const current = graphRef.current.nodes
      const source = current.find((node) => node.id === id)
      if (!source) return
      const targetId = crypto.randomUUID()
      const position = canvasResultPositionBeside(source, current, { width: 460, height: 520 }, 72)
      const entry = NODE_CATALOG.find((item) => item.kind === 'smart_storyboard')!
      const scriptText = story.modes.film.items.length ? formatStoryboardScriptMarkdown(story) : story.rawDraft
      recordEdit()
      setNodes((nodes) => [
        ...nodes.map((node) => (node.selected ? { ...node, selected: false } : node)),
        {
          id: targetId,
          type: 'specialistNode',
          position,
          selected: true,
          data: {
            kind: entry.kind,
            title: entry.title,
            subtitle: entry.subtitle,
            icon: entry.icon,
            note: '',
            story,
            outputText: scriptText,
          },
        },
      ])
      setEdges((edges) =>
        addEdge(
          {
            source: id,
            target: targetId,
            sourceHandle: 'prompt',
            targetHandle: 'prompt',
            type: 'removable',
          },
          edges,
        ),
      )
      revealCanvasResult(source, current, position, 80, 460, 520)
      pushToast({
        title: '已发送到智能分镜',
        body: shotCount > 0 ? `已导入 ${shotCount} 个影视分镜，可直接生图或转视频` : '已将拉片脚本写入智能分镜草稿',
        tone: 'success',
      })
    },
    [graphRef, pushToast, recordEdit, revealCanvasResult, setEdges, setNodes],
  )

  const spawnBreakdownMedia = useCallback((id: string, path: string, label: string, video: boolean) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source) return
    const size = video ? { width: 624, height: 520 } : { width: 360, height: 360 }
    const position = canvasResultPositionBeside(source, current, size, 72)
    recordEdit()
    setNodes(nodes => [
      ...nodes.map(node => node.selected ? { ...node, selected: false } : node),
      { id: crypto.randomUUID(), type: 'uploadNode', position, selected: true, data: { path, label } },
    ])
    revealCanvasResult(source, current, position, 80, size.width, size.height)
  }, [graphRef, recordEdit, revealCanvasResult, setNodes])

  const spawnTableFromBreakdown = useCallback(
    (id: string, table: Table, rowCount: number) => {
      const current = graphRef.current.nodes
      const source = current.find((node) => node.id === id)
      if (!source) return
      const targetId = crypto.randomUUID()
      const size = table.shotRows
        ? { width: 860, height: Math.max(480, Math.min(620, (rowCount + 1) * 32 + 56)) }
        : { width: 520, height: 340 }
      const position = canvasResultPositionBeside(source, current, size, 96)
      const entry = NODE_CATALOG.find((item) => item.kind === 'multi_table')!
      recordEdit()
      setNodes((nodes) => [
        ...nodes.map((node) => (node.selected ? { ...node, selected: false } : node)),
        {
          id: targetId,
          type: 'specialistNode',
          position,
          selected: true,
          data: {
            kind: entry.kind,
            title: '分镜拉片表',
            subtitle: entry.subtitle,
            icon: entry.icon,
            note: '',
            table,
          },
        },
      ])
      setEdges((edges) =>
        addEdge(
          {
            source: id,
            target: targetId,
            sourceHandle: 'prompt',
            targetHandle: 'table',
            type: 'removable',
          },
          edges,
        ),
      )
      revealCanvasResult(source, current, position, 80, size.width, size.height)
      pushToast({
        title: '已生成分镜多维表格',
        body: `共导入 ${rowCount} 行分镜数据，支持二次编辑或连线输出`,
        tone: 'success',
      })
    },
    [graphRef, pushToast, recordEdit, revealCanvasResult, setEdges, setNodes],
  )

  return {
    batchOverviewExtraWidth, outputStoryImages, spawnFrameVideo, prepareVideoFrames, spawnBatchPaint,
    ensureBatchLoopPaint, duplicateStoryboardGroup, spawnStoryboardFromBreakdown, spawnTableFromBreakdown, spawnBreakdownMedia,
  }
}
