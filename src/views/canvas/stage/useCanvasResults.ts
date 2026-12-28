import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { type Edge, type Node } from '@xyflow/react'
import { type Task } from '../../../types'
import { type CanvasComfyData } from '../workflow/CanvasComfyNode'
import { type RetouchResultState } from '../graph/CanvasAdvancedNodes'
import { batchGalleryUpdate, type BatchLoopTask } from '../batch/batchLoopPlan'
import { cloneRunState, type CloneRunState } from '../graph/canvasNodeData'
import { canvasFileKind, canvasUploadImages, canvasUploadItems, canvasUploadOutput, fileName } from '../graph/canvasNodePorts'
import { type ImportedMedia } from '../media/CanvasImportedMedia'
import { fitCanvasGroups, normalizeGroupedImageEdges, type CanvasGraph } from '../graph/canvasGraph'
import { type PaintNodeData, type UploadNodeData, type StoryboardNodeData } from '../graph/nodeTypes'
import { isBatchLoopTarget } from '../graph/nodeInputs'
import { useStableNodes, sameContentNode, sameStructuralNode } from '../graph/useStableNodes'
import { retouchSubmissionErrorOf } from '../paint/paintErrors'
import { screenInputEdges } from '../graph/screenInputEdges'
import { type StageBindings } from './stageTypes'

type Options = Pick<StageBindings,
  'graphRef' | 'setNodes' | 'setEdges'
> & {
  nodes: Node[]
  tasks: Task[]
  edges: Edge[]
  initialGraph: CanvasGraph
}

export function useCanvasResults({
  nodes, tasks, edges, graphRef, setNodes, setEdges, initialGraph,
}: Options) {
  const contentNodes = useStableNodes(nodes, sameContentNode)
  const structuralNodes = useStableNodes(nodes, sameStructuralNode)
  const isAnyNodeInteracting = nodes.some(node => node.dragging || node.resizing)
  const taskById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks])
  const taskByIdRef = useRef(taskById)
  useLayoutEffect(() => { taskByIdRef.current = taskById }, [taskById])
  const cloneRuns = useMemo(() => {
    const batches = new Map<string, CloneRunState>()
    for (const node of contentNodes) {
      const data = node.data as UploadNodeData
      if (node.type === 'uploadNode' && data.cloneBatch?.jobs?.length) {
        batches.set(node.id, cloneRunState(data.cloneBatch, taskById, Boolean(data.running), data.resultReplacements))
      }
    }
    const sources = new Map<string, { id: string; run: CloneRunState }>()
    for (const edge of edges) {
      const run = batches.get(edge.target)
      if (run && edge.sourceHandle === 'image' && edge.targetHandle === 'image' &&
        run.startedAt >= (sources.get(edge.source)?.run.startedAt ?? 0)) sources.set(edge.source, { id: edge.target, run })
    }
    return { batches, sources }
  }, [contentNodes, edges, taskById])
  useEffect(() => {
    const completed = [...cloneRuns.batches].filter(([, run]) => run.state === 'succeeded' && !run.pending)
    const finished = completed.filter(([id]) => (graphRef.current.nodes.find(node => node.id === id)?.data as UploadNodeData)?.cloneBatch?.finishedAt === undefined)
    if (!finished.length) return
    const byId = new Map(finished)
    setNodes(nodes => nodes.map(node => {
      const run = byId.get(node.id)
      const { cloneBatch: batch, resultReplacements } = node.data as UploadNodeData
      if (!run || !batch || batch.finishedAt !== undefined) return node
      const paths = [...new Set(run.rows.flatMap(row => row.task?.resultPaths.map(path => resultReplacements?.[path] ?? path) ?? []))]
      if (!paths.length) return node
      const items = paths.map(path => ({ path, label: fileName(path) }))
      return { ...node, data: {
        ...node.data, ...items[0], uploadImages: items.length > 1 ? items : undefined,
        cloneBatch: { ...batch, finishedAt: run.finishedAt },
      } }
    }))
  }, [graphRef, cloneRuns, setNodes])
  const comfyResults = useMemo(() => {
    const byId = new Map(contentNodes.map(node => [node.id, node]))
    const latest = new Map<string, Node<PaintNodeData>>()
    const finished = new Map<string, Node<PaintNodeData>>()
    const origins = new Map<string, string>()
    const waiting = new Set<string>()
    for (const edge of edges) {
      if (edge.sourceHandle !== 'image' || edge.targetHandle !== 'image' || byId.get(edge.source)?.data.kind !== 'comfy_flow') continue
      const node = byId.get(edge.target) as Node<PaintNodeData> | undefined
      const outcome = node?.data.comfyOutcome
      if (!node || !outcome) continue
      origins.set(node.id, edge.source)
      if (outcome.phase === 'waiting') waiting.add(node.id)
      if ((latest.get(edge.source)?.data.comfyOutcome?.startedAt ?? 0) <= outcome.startedAt) latest.set(edge.source, node)
      if (outcome.phase === 'finished' && outcome.paths.length &&
        (finished.get(edge.source)?.data.comfyOutcome?.startedAt ?? 0) <= outcome.startedAt) finished.set(edge.source, node)
    }
    return { latest, finished, origins, waiting }
  }, [contentNodes, edges])
  const retouchRuns = useMemo(() => {
    const byId = new Map(contentNodes.map(node => [node.id, node]))
    const runs = new Map<string, RetouchResultState[]>()
    for (const node of contentNodes) {
      if (node.data.kind === 'product_retouch' && node.data.retouchRunId) runs.set(node.id, [])
    }
    for (const edge of edges) {
      const run = runs.get(edge.source)
      if (!run || edge.sourceHandle !== 'image' || (edge.targetHandle !== 'image' && edge.targetHandle !== 'paint-input')) continue
      const target = byId.get(edge.target)
      if (!target || (target.type !== 'uploadNode' && target.type !== 'paintNode')) continue
      const data = target.data as UploadNodeData & Partial<PaintNodeData>
      if (data.retouchRunId !== byId.get(edge.source)?.data.retouchRunId) continue
      const task = taskById.get(data.lastTaskId ?? '')
      const uploadedPath = target.type === 'uploadNode' ? canvasUploadOutput(target.data, 'image') : undefined
      const paths = uploadedPath ? [uploadedPath] : (task?.resultPaths.map(path => data.resultReplacements?.[path] ?? path) ?? [])
      const error = retouchSubmissionErrorOf(data) || task?.error || (task?.status === 'succeeded' && !paths.length ? '任务未返回图片' : undefined)
      const status = data.running ? 'submitting' : uploadedPath ? 'succeeded' : error ? 'failed' : task?.status ?? 'queued'
      run.push({ paths, error, status })
    }
    return runs
  }, [contentNodes, edges, taskById])
  useEffect(() => {
    const ready = contentNodes.flatMap(node => {
      if (node.type !== 'uploadNode') return []
      const data = node.data as UploadNodeData
      if (!data.retouchTask || data.path || !data.lastTaskId) return []
      const task = taskById.get(data.lastTaskId)
      const path = task?.status === 'succeeded' ? task.resultPaths[0] : undefined
      return path ? [{ id: node.id, path, finishedAt: task?.updatedAt || Math.floor(Date.now() / 1000) }] : []
    })
    if (!ready.length) return
    const byId = new Map(ready.map(item => [item.id, item]))
    setNodes(nodes => nodes.map(node => {
      const item = byId.get(node.id)
      const data = node.data as UploadNodeData
      if (!item || data.path || !data.retouchTask) return node
      const ext = fileName(item.path).match(/\.[^.]+$/)?.[0] ?? ''
      return {
        ...node,
        data: {
          ...data,
          path: item.path,
          label: `产品精修${ext}`,
          running: false,
          retouchSubmissionError: undefined,
          retouchTask: { ...data.retouchTask, finishedAt: item.finishedAt },
        },
      }
    }))
  }, [contentNodes, setNodes, taskById])
  useEffect(() => {
    const updates = new Map<string, { data: Node['data']; update: NonNullable<ReturnType<typeof batchGalleryUpdate>> }>()
    for (const node of contentNodes) {
      if (!isBatchLoopTarget(node)) continue
      const { activeTaskIds: ids, resultReplacements } = node.data as PaintNodeData
      if (!ids?.length) continue
      const displayed = node.type === 'uploadNode' ? canvasUploadItems(node.data).map(item => item.path) : []
      const update = batchGalleryUpdate(ids, taskById, Boolean(node.data.running), displayed, resultReplacements)
      if (update) updates.set(node.id, { data: node.data, update })
    }
    if (!updates.size) return
    setNodes(current => current.map(node => {
      const output = updates.get(node.id)
      if (!output || node.data !== output.data) return node
      const { paths, unchanged, activeTaskIds } = output.update
      if (unchanged) return { ...node, data: { ...node.data, activeTaskIds, resultReplacements: undefined } }
      const items = paths.map(path => ({ path, label: fileName(path) }))
      return {
        ...node, type: 'uploadNode', width: undefined, height: undefined, measured: undefined,
        data: {
          ...node.data, ...items[0], batchLoopOutput: true, activeTaskIds,
          uploadImages: items.length > 1 ? items : undefined, uploadSelection: [], uploadFolded: false,
          resultReplacements: activeTaskIds ? node.data.resultReplacements : undefined,
        },
      }
    }))
    setEdges(current => current.map(edge => updates.has(edge.target) && edge.targetHandle === 'paint-input'
      ? { ...edge, targetHandle: 'image' } : edge))
  }, [contentNodes, taskById, setNodes, setEdges])
  const imagePathsByNode = useMemo(() => new Map(contentNodes.map((node) => {
    if (node.data.kind === 'smart_storyboard') return [node.id, (node.data.storyImages as string[] | undefined) ?? []]
    const cloneBatch = cloneRuns.batches.get(node.id)
    if (cloneBatch && (node.data as UploadNodeData).cloneBatch?.finishedAt === undefined) {
      const paths = cloneBatch.rows.flatMap(row => row.paths)
      const selected = (node.data as UploadNodeData).uploadSelection?.find(path => paths.includes(path))
      return [node.id, selected ? [selected] : paths.slice(0, 1)]
    }
    if (node.type === 'uploadNode' || node.type === 'assetNode') {
      const path = canvasUploadOutput(node.data, 'image')
      if (path) return [node.id, [path]]
      const retouchData = node.data as UploadNodeData
      if (retouchData.retouchTask && retouchData.lastTaskId) {
        const retouchPath = taskById.get(retouchData.lastTaskId)?.resultPaths[0]
        if (retouchPath) return [node.id, [retouchPath]]
      }
      return [node.id, []]
    }
    if (node.data.kind === 'sketch_board') {
      const path = (node.data as UploadNodeData).path
      return [node.id, path && canvasFileKind(path) === 'image' ? [path] : []]
    }
    const comfy = node.data.kind === 'comfy_flow' ? comfyResults.finished.get(node.id)?.data : node.data as PaintNodeData
    if (comfy?.comfyOutcome?.phase === 'finished') {
      return [node.id, comfy.comfyOutcome.paths.map(path => comfy.resultReplacements?.[path] ?? path)]
    }
    if (node.data.kind === 'comfy_flow') return [node.id, (node.data as CanvasComfyData).resultPaths ?? []]
    const retouchRun = retouchRuns.get(node.id)
    if (retouchRun) return [node.id, retouchRun.flatMap(result => result.paths)]
    const clone = node.data.kind === 'one_click_clone' && cloneRuns.sources.get(node.id)
    if (clone) {
      const paths = clone.run.rows.flatMap(row => row.paths)
      const output = contentNodes.find(item => item.id === clone.id)
      return [node.id, paths.length || !output ? paths : canvasUploadImages(output.data).map(item => item.path)]
    }
    if (node.data.kind === 'batch_loop') {
      const runs = (node.data.batchLoopTasks as BatchLoopTask[] | undefined) ?? []
      return [node.id, [...new Set(runs.flatMap(entry => taskById.get(entry.taskId)?.resultPaths ?? []))]]
    }
    if (node.data.kind === 'batch_gen' || node.type === 'storyboardNode') {
      const screens = (node.data as StoryboardNodeData).screens ?? []
      const skuItems = (node.data.skuItems as { taskId?: string }[] | undefined) ?? []
      return [node.id, [...new Set([...screens, ...skuItems].flatMap(entry => taskById.get(entry.taskId ?? '')?.resultPaths ?? []))]]
    }
    if (node.data.kind === 'character_views') return [node.id, (node.data.characterPaths as string[] | undefined) ?? []]
    const aiFusion = node.data.kind === 'local_fusion' && node.data.fusionMode === '双图细节修复'
    const localFusion = node.data.kind === 'local_fusion' && !aiFusion
    if (Array.isArray(node.data.activeTaskIds)) {
      const generated = node.data.activeTaskIds.flatMap(id => taskById.get(String(id))?.resultPaths ?? [])
      if (generated.length && !localFusion) return [node.id, generated]
    }
    const task = taskById.get(String(node.data.lastTaskId ?? ''))
    if (task?.resultPaths.length && !localFusion) {
      const data = node.data as PaintNodeData
      const replacements = data.resultReplacements
      const paths = typeof data.resultTaskIndex === 'number'
        ? (task.resultPaths[data.resultTaskIndex] ? [task.resultPaths[data.resultTaskIndex]] : [])
        : task.resultPaths
      return [node.id, paths.map(path => replacements?.[path] ?? path)]
    }
    const replacements = (node.data as PaintNodeData).resultReplacements
    const slices = (node.data as PaintNodeData).gridSlices
    if (slices?.length) return [node.id, slices.map(path => replacements?.[path] ?? path)]
    if (!aiFusion && typeof node.data.resultPath === 'string' && canvasFileKind(node.data.resultPath) === 'image') {
      return [node.id, [replacements?.[node.data.resultPath] ?? node.data.resultPath]]
    }
    const imported = (node.data.importedMedia as ImportedMedia[] | undefined) ?? []
    return [node.id, imported.flatMap((media) =>
      media.path && media.previewPath ? [replacements?.[media.path] ?? media.path] : [],
    )]
  })), [contentNodes, taskById, retouchRuns, comfyResults, cloneRuns])
  const imagePathsByNodeRef = useRef(imagePathsByNode)
  useLayoutEffect(() => { imagePathsByNodeRef.current = imagePathsByNode }, [imagePathsByNode])
  // Upgrade only the old batch-to-paint provenance wire, never unrelated imported links.
  useEffect(() => {
    const replacements = new Map<string, Edge[]>()
    const upgraded = new Set<string>()
    for (const edge of initialGraph.edges) {
      if (edge.sourceHandle !== 'archive' || edge.targetHandle !== 'paint-input') continue
      const batch = initialGraph.nodes.find(node => node.id === edge.source)
      const paint = initialGraph.nodes.find(node => node.id === edge.target)
      if (batch?.data.kind !== 'batch_gen' || paint?.type !== 'paintNode') continue
      const data = paint.data as PaintNodeData
      if (!data.referencePaths?.length) continue
      replacements.set(edge.id, screenInputEdges(initialGraph, imagePathsByNodeRef.current, batch,
        paint.id, data.referencePaths, data.resultPath))
      upgraded.add(paint.id)
    }
    if (!upgraded.size) return
    setNodes(current => current.map(node => upgraded.has(node.id) ? {
      ...node, data: { ...node.data, hasArchivedInput: true, referencePaths: [],
        imageOrder: node.data.imageOrder ?? node.data.referencePaths },
    } : node))
    setEdges(current => current.flatMap(edge => replacements.get(edge.id) ?? [edge]))
  }, [initialGraph, setEdges, setNodes])
  useEffect(() => {
    if (nodes.some(node => node.dragging || node.resizing)) return
    const fitted = fitCanvasGroups(nodes, imagePathsByNode)
    if (fitted !== nodes) setNodes(fitted)
    setEdges(current => normalizeGroupedImageEdges(fitted, current, imagePathsByNode))
  }, [nodes, imagePathsByNode, setNodes, setEdges])
  const canvasImages = useMemo(() => Array.from(new Set(
    Array.from(imagePathsByNode.values()).flat(),
  )).map((path) => ({ path, label: path.split(/[\\/]/).pop() ?? path })), [imagePathsByNode])
  const canvasTasks = useMemo(() => {
    const ids = new Set<string>()
    for (const node of contentNodes) {
      if (typeof node.data.lastTaskId === 'string') ids.add(node.data.lastTaskId)
      if (Array.isArray(node.data.taskIds)) {
        for (const id of node.data.taskIds) if (typeof id === 'string') ids.add(id)
      }
      for (const job of (node.data as UploadNodeData).cloneBatch?.jobs ?? []) {
        if (job.taskId) ids.add(job.taskId)
      }
      if (node.type === 'storyboardNode' || node.data.kind === 'batch_gen') {
        for (const screen of (node.data as StoryboardNodeData).screens ?? []) {
          if (screen.taskId) ids.add(screen.taskId)
        }
        for (const sku of (node.data.skuItems as { taskId?: string }[] | undefined) ?? []) {
          if (sku.taskId) ids.add(sku.taskId)
        }
      }
    }
    return tasks.filter((task) => ids.has(task.id) && !task.canvasLogHidden)
  }, [contentNodes, tasks])

  return {
    imagePathsByNodeRef, isAnyNodeInteracting, taskByIdRef, structuralNodes, imagePathsByNode, taskById,
    comfyResults, cloneRuns, canvasImages, retouchRuns, contentNodes, canvasTasks,
  }
}
