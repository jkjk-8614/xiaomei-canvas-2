import { type WorkflowJob } from '../workflow/canvasWorkflowRun'
import { useCallback, type RefObject } from 'react'
import { addEdge, getViewportForBounds, type Node } from '@xyflow/react'
import { api } from '../../../api'
import { type Task, type TaskInput } from '../../../types'
import { MIN_CANVAS_ZOOM } from '../canvasViewport'
import { type RetouchSubmission } from '../graph/CanvasAdvancedNodes'
import { pickDefaultImageModel } from '../paint/canvasPaintParams'
import { cloneResultSize, cloneRunState, sizedRatio, type CloneJob, type CloneRun } from '../graph/canvasNodeData'
import { canvasNodePosition, canvasResultPositionBeside } from '../graph/canvasGraph'
import { type UploadNodeData } from '../graph/nodeTypes'
import { canvasResultPosition } from '../graph/resultLayout'
import { type StageBindings } from './stageTypes'
import { type useCanvasResults } from './useCanvasResults'
import { type useStoryboardActions } from './useStoryboardActions'

type Options = Pick<StageBindings,
  'patchNodeData' | 'graphRef' | 'recordEdit' | 'setNodes' | 'setEdges' |
  'stageRef' | 'reactFlow' | 'refreshTasks' | 'runningNodes' | 'imageProviders'
> &
  Pick<ReturnType<typeof useCanvasResults>, 'taskByIdRef'> &
  Pick<ReturnType<typeof useStoryboardActions>, 'revealCanvasResult'> & {
  topToolbar: RefObject<HTMLDivElement | null>
  bottomToolbar: RefObject<HTMLDivElement | null>
}

export function useCloneActions({
  taskByIdRef, patchNodeData, graphRef, recordEdit, setNodes, setEdges, stageRef, topToolbar,
  bottomToolbar, reactFlow, refreshTasks, revealCanvasResult, runningNodes, imageProviders,
}: Options) {

  const submitCloneJob = useCallback(async (id: string, index: number, job: CloneJob, workflow?:WorkflowJob) => {
    let update: Partial<CloneJob>
    try {
      const previous = job.taskId ? taskByIdRef.current.get(job.taskId) : undefined
      if (previous?.status === 'queued' || previous?.status === 'running' || previous?.resultPaths.length) return
      let task: Task
      if (previous?.status === 'failed' || previous?.status === 'cancelled') {
        task = await api.retryTask(previous.id)
      } else {
        const template = job.input.referencePaths?.[1]
        let input = job.input
        if (template && job.followTemplate) {
          const [width, height] = await api.canvasImageSize(template)
          // Older saved batches used 1K for template-based jobs.
          input = { ...input, params: { ...input.params, size: sizedRatio(width / height, job.resolution ?? '1K') } }
        }
        workflow?.signal.throwIfAborted()
        task = await api.createTask(input)
      }
      workflow?.track(task)
      update = { taskId: task.id, submissionError: undefined }
    } catch (error) {
      update = { submissionError: error instanceof Error ? error.message : String(error) }
    }
    patchNodeData(id, data => {
      const batch = (data as UploadNodeData).cloneBatch
      return batch ? { cloneBatch: { ...batch, jobs: batch.jobs.map((item, row) => row === index ? { ...item, ...update } : item) } } : {}
    }, false)
    return update.submissionError
  }, [taskByIdRef, patchNodeData])

  const runCloneBatch = useCallback(async (sourceId: string, jobs: CloneJob[], workflow?:WorkflowJob) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId)
    if (!source || !jobs.length) return
    const id = crypto.randomUUID()
    const size = cloneResultSize(jobs.length)
    const position = canvasResultPositionBeside(source, current, size, 80)
    const cloneBatch: CloneRun = { startedAt: Math.floor(Date.now() / 1000), jobs }
    recordEdit()
    setNodes(nodes => [...nodes, {
      id, type: 'uploadNode', position, data: { cloneBatch, running: true, path: '', label: '复刻结果' },
    }])
    setEdges(edges => addEdge({ source: sourceId, target: id, sourceHandle: 'image', targetHandle: 'image', type: 'removable',
      style: { stroke: 'var(--desktop-accent)' } }, edges))
    const stage = stageRef.current
    const viewport = stage?.querySelector('.react-flow')?.getBoundingClientRect()
    if (viewport) {
      const top = Math.max(viewport.top, topToolbar.current?.getBoundingClientRect().bottom ?? viewport.top) + 8
      const bottom = Math.min(viewport.bottom, bottomToolbar.current?.getBoundingClientRect().top ?? viewport.bottom,
        stage?.querySelector('.canvas-editor-minimap')?.getBoundingClientRect().top ?? viewport.bottom) - 8
      const origin = canvasNodePosition(source, current)
      const bounds = {
        x: origin.x, y: origin.y - 36, width: position.x + size.width - origin.x,
        height: Math.max((source.measured?.height ?? 554) + 204, position.y + size.height - origin.y) + 36,
      }
      const start = reactFlow.flowToScreenPosition(bounds)
      const end = reactFlow.flowToScreenPosition({ x: bounds.x + bounds.width, y: bounds.y + bounds.height })
      if (bottom > top && (start.x < viewport.left + 12 || start.y < top || end.x > viewport.right - 12 || end.y > bottom)) {
        const view = getViewportForBounds(bounds, viewport.width, bottom - top, MIN_CANVAS_ZOOM, 1, 0.08)
        void reactFlow.setViewport({ ...view, y: view.y + top - viewport.top })
      }
    }
    try {
      let failure:string|undefined
      for (const [index, job] of jobs.entries()) {
        const error = await submitCloneJob(id, index, job,workflow)
        if (error) failure=error
      }
      if (workflow && failure) throw Error(failure)
      await refreshTasks()
    } finally {
      patchNodeData(id, { running: false }, false)
    }
  }, [graphRef, stageRef, bottomToolbar, topToolbar, patchNodeData, reactFlow, recordEdit, refreshTasks, setEdges, setNodes, submitCloneJob])

  const retryCloneJob = useCallback(async (id: string, index: number) => {
    const result = graphRef.current.nodes.find(node => node.id === id)
    const batch = (result?.data as UploadNodeData | undefined)?.cloneBatch
    const job = batch?.jobs[index]
    if (!batch || !job || batch.finishedAt !== undefined || result?.data.running) return
    const state = cloneRunState(batch, taskByIdRef.current, false)
    if (state.pending || !['failed', 'cancelled'].includes(state.rows[index].status)) return
    patchNodeData(id, { cloneBatch: { ...batch, startedAt: Math.floor(Date.now() / 1000) }, running: true }, false)
    try {
      await submitCloneJob(id, index, job)
      await refreshTasks()
    } finally {
      patchNodeData(id, { running: false }, false)
    }
  }, [taskByIdRef, graphRef, patchNodeData, refreshTasks, submitCloneJob])

  const cancelCloneBatch = useCallback(async (id: string) => {
    const node = graphRef.current.nodes.find(item => item.id === id)
    const batch = (node?.data as UploadNodeData | undefined)?.cloneBatch
    if (!batch || node?.data.running) return
    const pending = batch.jobs.flatMap(job => {
      const task = job.taskId && taskByIdRef.current.get(job.taskId)
      return task && (task.status === 'queued' || task.status === 'running') ? [task.id] : []
    })
    const result = await Promise.allSettled(pending.map(api.cancelTask))
    await refreshTasks()
    const failures = result.flatMap(entry => entry.status === 'rejected' ? [String(entry.reason)] : [])
    if (failures.length) throw new Error(failures.join('\n'))
  }, [graphRef, taskByIdRef, refreshTasks])

  const attachRetouchResults = useCallback((sourceId: string, inputs: TaskInput[]) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId)
    if (!source) return
    const retouchRunId = crypto.randomUUID()
    const startedAt = Math.floor(Date.now() / 1000)
    const results: Node<UploadNodeData>[] = []
    for (const input of inputs) {
      results.push({
        id: crypto.randomUUID(),
        type: 'uploadNode',
        position: canvasResultPosition(source, [...current, ...results], 520, 78),
        data: {
          path: '',
          label: '产品精修',
          running: true,
          retouchRunId,
          retouchTask: {
            input,
            startedAt,
            originalPath: input.referencePaths?.[0],
          },
        },
      })
    }
    recordEdit()
    setNodes(nodes => [
      ...nodes.map(node => node.id === sourceId ? { ...node, data: { ...node.data, retouchRunId } } : node),
      ...results,
    ])
    setEdges(edges => results.reduce((next, result) => addEdge({
      source: sourceId, target: result.id, sourceHandle: 'image', targetHandle: 'image', type: 'removable',
    }, next), edges))
    if (results[0]) revealCanvasResult(source, current, results[0].position, 24)
    return (index: number, submission: RetouchSubmission) => {
      patchNodeData(results[index].id, { ...submission, running: false }, false)
    }
  }, [graphRef, patchNodeData, recordEdit, revealCanvasResult, setNodes, setEdges])

  const retryRetouchUpload = useCallback(async (nodeId: string) => {
    const target = graphRef.current.nodes.find(node => node.id === nodeId && node.type === 'uploadNode')
    const data = target?.data as UploadNodeData | undefined
    const retouchTask = data?.retouchTask
    if (!data || !retouchTask || data.path || runningNodes.current.has(nodeId)) return
    const previous = data.lastTaskId ? taskByIdRef.current.get(data.lastTaskId) : undefined
    if (previous?.status === 'queued' || previous?.status === 'running') return
    runningNodes.current.add(nodeId)
    patchNodeData(nodeId, {
      running: true,
      retouchSubmissionError: undefined,
      retouchTask: { ...retouchTask, startedAt: Math.floor(Date.now() / 1000), finishedAt: undefined },
    }, false)
    try {
      const created = previous && (previous.status === 'failed' || previous.status === 'cancelled')
        ? await api.retryTask(previous.id)
        : await api.createTask(retouchTask.input)
      patchNodeData(nodeId, { lastTaskId: created.id, retouchSubmissionError: undefined }, false)
      await refreshTasks()
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err)
      patchNodeData(nodeId, { retouchSubmissionError: error }, false)
    } finally {
      runningNodes.current.delete(nodeId)
      patchNodeData(nodeId, { running: false }, false)
    }
  }, [runningNodes, graphRef, taskByIdRef, patchNodeData, refreshTasks])

  const attachFusionResult = useCallback((sourceId: string, resultPath: string, sourcePath: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId)
    if (!source) return
    const id = crypto.randomUUID()
    const provider = imageProviders[0]
    const position = canvasResultPosition(source, current, 420)
    recordEdit()
    setNodes(nodes => [
      ...nodes.map(node => ({ ...node, selected: false, ...(node.id === sourceId ? {
        data: { ...node.data, resultPath, resultSource: sourcePath, fusionResultNodeId: id },
      } : {}) })),
      {
        id, type: 'paintNode', position, selected: true,
        data: { renderResult: true, title: '融合结果', resultPath, referencePaths: [resultPath],
          providerId: provider?.id ?? '', model: pickDefaultImageModel(provider), extraPrompt: '', size: '1024x1024', n: 1 },
      },
    ])
    setEdges(edges => addEdge({ source: sourceId, target: id, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable' }, edges))
    revealCanvasResult(source, current, position, 320)
  }, [graphRef, imageProviders, recordEdit, revealCanvasResult, setNodes, setEdges])

  return {
    runCloneBatch, retryCloneJob, cancelCloneBatch, attachFusionResult, attachRetouchResults,
    retryRetouchUpload,
  }
}
