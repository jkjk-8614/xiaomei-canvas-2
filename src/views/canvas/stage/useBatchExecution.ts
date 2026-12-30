import { type WorkflowJob } from '../workflow/canvasWorkflowRun'
import { useCallback, useRef, useState } from 'react'
import { api, type CanvasMaskStroke } from '../../../api'
import { useWorkbench } from '../../../store'
import { imageTaskFailureReason } from '../../../imageTaskFailure'
import {
  batchPaintPending, planBatchLoop, resolveBatchLoopImages, type BatchLoopSettings,
  type BatchLoopTask, type RunBatchLoop,
} from '../batch/batchLoopPlan'
import { type ConnectedInputs } from '../graph/CanvasNodeTools'
import { type PaintNodeData } from '../graph/nodeTypes'
import { paintRequest } from '../paint/paintRequest'
import { isBatchLoopTarget } from '../graph/nodeInputs'
import { collectBatchLoopPositionImages } from '../batch/batchOutputs'
import { type StageBindings } from './stageTypes'
import { type useCanvasResults } from './useCanvasResults'
import { type useUpstreamInputs } from './useUpstreamInputs'
import { type useNodeExecution } from './useNodeExecution'

type Options = Pick<StageBindings,
  'graphRef' | 'runningNodes' | 'patchNodeData' | 'imageProviders' | 'setNodes' | 'refreshTasks'
> &
  Pick<ReturnType<typeof useCanvasResults>, 'taskByIdRef'> &
  Pick<ReturnType<typeof useUpstreamInputs>, 'collectUpstreamFrom'> &
  Pick<ReturnType<typeof useNodeExecution>, 'ensureUpstreamExecuted' | 'recordPaintTask'>

export function useBatchExecution({
  graphRef, runningNodes, taskByIdRef, patchNodeData, ensureUpstreamExecuted, collectUpstreamFrom,
  imageProviders, recordPaintTask, setNodes, refreshTasks,
}: Options) {

  const batchLoopControls = useRef(new Map<string, { stop: boolean; submittedIds: string[] }>())
  const [runningBatchLoopIds, setRunningBatchLoopIds] = useState<string[]>([])

  const runCanvasBatchLoop = useCallback(async (batchId: string, run: Parameters<RunBatchLoop>[0]) => {
    const graph = graphRef.current
    const paint = graph.edges.filter(edge => edge.source === batchId && edge.sourceHandle === 'image')
      .map(edge => graph.nodes.find(node => node.id === edge.target))
      .find(isBatchLoopTarget)
    if (!paint) throw new Error('请把批量执行节点连接到下游绘画节点')
    const { id } = paint
    const data = paint.data as PaintNodeData
    const previous = data.lastTaskId ? useWorkbench.getState().tasksById[data.lastTaskId] : undefined
    if (runningNodes.current.has(id) || previous?.status === 'queued' || previous?.status === 'running' || batchPaintPending(data.activeTaskIds, taskByIdRef.current)) {
      throw new Error('下游绘画节点正在生成，请稍后再试')
    }
    runningNodes.current.add(id)
    patchNodeData(id, { running: true, paintSubmissionError: undefined }, false)
    try {
      // Walk both the batch and the paint node's other inputs once before planning any jobs.
      const paths = await ensureUpstreamExecuted(id, batchId)
      const { nodes, edges } = graphRef.current
      const inputs = collectUpstreamFrom(batchId, nodes, edges, paths, taskByIdRef.current)
      const positionImages = collectBatchLoopPositionImages(batchId, nodes, edges, paths)
      const { promptParts, imagePaths } = collectUpstreamFrom(
        id, nodes, edges, paths, taskByIdRef.current, undefined, undefined, batchId,
      )
      const submitted: string[] = []
      const checkConnection = () => {
        const current = graphRef.current
        if (!current.nodes.some(node => node.id === id) ||
          !current.edges.some(edge => edge.source === batchId && edge.sourceHandle === 'image' && edge.target === id)) {
          throw new Error('下游绘画节点的连线已断开')
        }
      }
      await run(async (job, concurrentBatch) => {
        checkConnection()
        const input = await paintRequest(data, imageProviders, [...promptParts, job.prompt], [...job.paths, ...imagePaths])
        checkConnection()
        const created = await api.createTask(concurrentBatch
          ? { ...input, params: { ...input.params, concurrentBatch } }
          : input)
        useWorkbench.getState().trackSubmittedTask(created)
        submitted.push(created.id)
        recordPaintTask(id, created.id, [...submitted])
        return created
      }, { ...inputs, positionImages })
    } finally {
      runningNodes.current.delete(id)
      patchNodeData(id, { running: false }, false)
    }
  }, [graphRef, runningNodes, taskByIdRef, collectUpstreamFrom, ensureUpstreamExecuted, imageProviders, patchNodeData, recordPaintTask])

  const stopCanvasBatchLoop = useCallback((batchId: string) => {
    const control = batchLoopControls.current.get(batchId)
    if (control) control.stop = true
    const batchNode = graphRef.current.nodes.find(node => node.id === batchId)
    const loopTasks = (batchNode?.data.batchLoopTasks as BatchLoopTask[] | undefined) ?? []
    const currentTasksById = useWorkbench.getState().tasksById
    const activeIds = [...new Set([
      ...(control?.submittedIds ?? []),
      ...loopTasks.map(entry => entry.taskId),
    ])].filter(taskId => {
      const task = currentTasksById[taskId]
      return !task || task.status === 'queued' || task.status === 'running'
    })
    const cancel = useWorkbench.getState().cancelTask
    void Promise.all(activeIds.map(cancel))
  }, [graphRef])

  const triggerCanvasBatchLoop = useCallback(async (batchId: string, fromPaintId?: string, workflow?:WorkflowJob) => {
    if (batchLoopControls.current.has(batchId)) return
    const control = { stop: false, submittedIds: [] as string[] }
    batchLoopControls.current.set(batchId, control)
    setRunningBatchLoopIds(prev => (prev.includes(batchId) ? prev : [...prev, batchId]))
    try {
      await runCanvasBatchLoop(batchId, async (submit, { connected, promptParts, positionImages }) => {
        const batchNode = graphRef.current.nodes.find(node => node.id === batchId)
        if (!batchNode) throw new Error('批量执行节点已删除')
        const bData = batchNode.data as {
          batchLoop?: BatchLoopSettings
          batchOrder?: '同时生成' | '按顺序生成'
          slotPaths?: ConnectedInputs
          request?: string
          taskIds?: string[]
          guardMask?: { source?: string; strokes?: CanvasMaskStroke[] }
        }
        const loop = bData.batchLoop ?? {}
        const sequential = bData.batchOrder === '按顺序生成'
        const slot = (port: string) => connected[port]?.length ? connected[port] : bData.slotPaths?.[port] ?? []
        const products = slot('image')
        const references = slot('image:reference')
        const gifts = slot('image:gift')
        const connectedImages = [...new Set([...products, ...references, ...gifts])]
        const images = resolveBatchLoopImages({
          connectedImages,
          positionImages,
          extraImages: loop.extraImages,
          sortByPosition: loop.sortByPosition,
          reverseOrder: loop.reverseOrder,
        })
        const upstreamText = [...new Set(promptParts)].join('\n')
        const jobs = planBatchLoop(loop, images, [bData.request, upstreamText].filter(Boolean).join('\n').trim())
        if (!jobs.length) {
          throw new Error(loop.swapImages ?? true ? '请先在批量执行节点中勾选至少 1 张图片' : '请选择每轮需要切换的内容')
        }
        const product = products[0]
        const strokes = bData.guardMask?.source === product ? bData.guardMask?.strokes ?? [] : []
        const protection = product && jobs.some(job => job.paths.includes(product)) && strokes.some(stroke => !stroke.erase)
          ? await api.editCanvasImage({ operation: 'protect', source: product, strokes })
          : undefined
        const ids = [...(bData.taskIds ?? [])]
        const updated: BatchLoopTask[] = []
        if (fromPaintId) {
          setNodes(current => current.map(node => node.id === fromPaintId && node.selected
            ? { ...node, selected: false } : node))
        }
        for (const job of jobs) {
          if (control.stop) break
          const prepared = protection && job.paths.includes(product)
            ? { paths: [...job.paths, protection], prompt: `${job.prompt}\n最后一张图是商品保护参考，保留标记区域的结构和细节。` }
            : job
          workflow?.signal.throwIfAborted()
          const task = await submit(prepared, !sequential && jobs.length > 1)
          workflow?.track(task)
          control.submittedIds.push(task.id)
          ids.push(task.id)
          updated.push({
            title: job.title,
            taskId: task.id,
            paths: job.paths,
            runIndex: job.runIndex,
          })
          patchNodeData(batchId, { batchLoopTasks: [...updated], taskIds: [...ids] }, false)
          if (control.stop && (task.status === 'queued' || task.status === 'running')) {
            await useWorkbench.getState().cancelTask(task.id)
            break
          }
          if (sequential) {
            let status = task.status
            while (!control.stop && (status === 'queued' || status === 'running')) {
              await refreshTasks()
              const current = useWorkbench.getState().tasksById[task.id]
              if (!current) throw new Error('无法读取当前任务状态，请在历史记录中查看结果。')
              status = current.status
              if (status === 'queued' || status === 'running') {
                await new Promise(resolve => window.setTimeout(resolve, 700))
              }
            }
            if (workflow && status !== 'succeeded') throw Error('循环任务未完成')
            if (status === 'cancelled') control.stop = true
          }
        }
      })
    } catch (err) {
      if (fromPaintId) {
        const message = err instanceof Error ? err.message : String(err)
        patchNodeData(fromPaintId, { paintSubmissionError: imageTaskFailureReason(message) }, false)
        return
      }
      throw err
    } finally {
      await refreshTasks()
      batchLoopControls.current.delete(batchId)
      setRunningBatchLoopIds(prev => prev.filter(item => item !== batchId))
    }
  }, [graphRef, patchNodeData, refreshTasks, runCanvasBatchLoop, setNodes])

  return {
    runningBatchLoopIds, triggerCanvasBatchLoop, stopCanvasBatchLoop,
  }
}
