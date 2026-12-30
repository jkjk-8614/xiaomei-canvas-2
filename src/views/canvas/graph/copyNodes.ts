import { stripStoryboardTransientForCopy } from '../video/canvasStoryboardModel.ts'
import type { Edge, Node, XYPosition } from '@xyflow/react'
import type { CanvasLayerSource } from '../../../api'
import { canvasFileKind, fileName } from './canvasNodePorts'
import { serializeCanvasGraph, readCanvasGraph } from './serialization.ts'
import { canvasNodePosition } from './geometry.ts'

const chatRunFields = ['chatRun', 'chatStartedAt', 'activeRunId', 'thinkingActive', 'reasoningText']
const videoRunFields = ['videoTask', 'videoRun', 'videoStatus', 'videoError', 'resultPath', 'flowVideos']
const paintRunFields = [
  'savedGeneration',
  'lastTaskId', 'taskIds', 'activeTaskIds', 'paintSubmissionError', 'expansionSubmissionError', 'resultPath', 'resultReplacements', 'resultDisplayWidth',
  'resultSplitTaskId', 'resultSplitNodeIds', 'resultTaskIndex', 'resultSplitFrom',
  'importedMedia', 'gridSlices', 'gridSlicesFolded', 'gridSliceGap',
]

// 分层按画布、来源 ID 和路径轮询历史。同一份剪贴板每次落到画布上都需要独立的来源 ID。
export function bindCanvasCopy(node: Node, id: string, canvasId: string): Node {
  if (node.type !== 'layerOutputNode') return { ...node, id }
  const data = { ...node.data }
  for (const field of layerRunFields) delete data[field]
  data.layerSource = { ...(data.layerSource as CanvasLayerSource), canvasId, sourceNodeId: id }
  return { ...node, id, data }
}

const layerRunFields = ['layerJobId', 'layerPaths', 'layerUids', 'resultPath', 'resultReplacements']
const specialistRunFields = ['lastTaskId', 'taskIds', 'activeTaskIds', 'renderResultTaskId', 'retouchRunId',
  'retouchRun', 'cloneRun', 'batchLoopTasks', 'comfyRun', 'latestComfyResult']

// 复制可编辑的流程时保留输入和对话正文，生成任务和结果只属于原节点。
export function serializeCanvasCopy(nodes: Node[], edges: Edge[]) {
  const copies = nodes.map(node => {
    const editablePaint = (node.type === 'paintNode' || node.type === 'generatorNode')
      && !node.data.renderResult && !node.data.comfyOutcome && !node.data.retouchRunId
    let fields: string[]
    if (node.data.kind === 'smart_storyboard') {
      return { ...node, data: { ...node.data, story: stripStoryboardTransientForCopy(node.data.story), storyImages: [], taskIds: [] } }
    }
    if (editablePaint) fields = paintRunFields
    else if (node.type === 'chatNode') fields = chatRunFields
    else if (node.type === 'layerOutputNode') fields = layerRunFields
    else if (node.type === 'specialistNode' || node.type === 'storyboardNode') {
      fields = specialistRunFields
      if (node.data.kind === 'video' || node.data.kind === 'video_timeline') fields = [...fields, ...videoRunFields, 'mediaSignature']
      if (node.data.kind === 'comfy_flow') fields = [...fields, 'resultPaths']
      if (node.data.kind === 'batch_gen') fields = [...fields, 'resultPath']
    }
    else return node
    const data = { ...node.data }
    for (const field of fields) delete data[field]
    if (data.kind === 'batch_gen' || node.type === 'storyboardNode') {
      const other = data.otherPlan as { screens?: Record<string, unknown>[] } | undefined
      if (Array.isArray(other?.screens)) {
        data.otherPlan = { ...other, screens: other.screens.map(({ taskId: _taskId, ...entry }) => entry) }
      }
      for (const key of ['screens', 'skuItems']) {
        if (Array.isArray(data[key])) data[key] = data[key].map(({ taskId: _taskId, ...entry }) => entry)
      }
    }
    return { ...node, data }
  })
  return serializeCanvasGraph(copies, edges)
}

type AltDragImage = { path: string; position?: XYPosition; width?: number; height?: number }

export function prepareAltDragNodes(nodes: Node[], ids: ReadonlySet<string>, getPaintResult?: (node: Node) => AltDragImage | undefined) {
  const copies = nodes.filter(node => ids.has(node.id)).map(node => {
    let copy = node
    if (getPaintResult && (node.type === 'paintNode' || node.type === 'generatorNode')) {
      const result = getPaintResult(node)
      if (result && canvasFileKind(result.path) === 'image') {
        const { path, ...bounds } = result
        copy = { ...node, ...bounds, type: 'uploadNode', data: { path, label: fileName(path) } }
      }
    } else if (node.type === 'uploadNode' && node.data.path && node.data.retouchTask) {
      const { retouchRunId: _runId, retouchTask: _task, retouchSubmissionError: _err, lastTaskId: _taskId, ...data } = node.data
      copy = { ...node, data }
    }
    if (!copy.parentId || ids.has(copy.parentId)) return copy
    return { ...copy, parentId: undefined, extent: undefined, position: canvasNodePosition(copy, nodes) }
  })
  return readCanvasGraph(serializeCanvasCopy(copies, [])).nodes
}
