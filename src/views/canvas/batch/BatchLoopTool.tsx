import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import { type WorkflowJob } from '../workflow/canvasWorkflowRun'
import { useMemo } from 'react'
import { api } from '../../../api'
import { useWorkbench } from '../../../store'
import { type NodePatch } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { CanvasBatchLoop } from './CanvasBatchLoop'
import { appendLoopExtraImages, BATCH_LOOP_MAX_IMAGES, planBatchLoop, resolveBatchLoopImages } from './batchLoopPlan'
import { type AdvancedData } from '../graph/advancedTypes'
import { batchSources } from './batchSources'

export function BatchLoopTool({ id, data, patch, action }: { id: string; data: AdvancedData; patch: NodePatch; action: ReturnType<typeof useNodeAction> }) {
  const tasksById = useWorkbench(state => state.tasksById)
  const { products, references, gifts } = useMemo(() => batchSources(data.connected, data.slotPaths), [data.connected, data.slotPaths])
  const sequential = data.batchOrder === '按顺序生成'
  const loop = data.batchLoop ?? {}
  const loopTasks = data.batchLoopTasks ?? []
  const connectedLoopImages = useMemo(
    () => [...new Set([...products, ...references, ...gifts])],
    [products, references, gifts],
  )
  const loopImages = useMemo(() => resolveBatchLoopImages({
    connectedImages: connectedLoopImages,
    positionImages: data.loopPositionImages,
    extraImages: loop.extraImages,
    sortByPosition: loop.sortByPosition,
    reverseOrder: loop.reverseOrder,
  }), [connectedLoopImages, data.loopPositionImages, loop.extraImages, loop.sortByPosition, loop.reverseOrder])
  const loopJobs = planBatchLoop(loop, loopImages, [data.request, data.upstreamText].filter(Boolean).join('\n').trim())
  const running = Boolean(data.loopRunning) || loopTasks.some(entry => {
    const task = tasksById[entry.taskId]
    return task?.status === 'queued' || task?.status === 'running'
  })
  const locked = action.busy || running
  const stop = () => data.onStopBatchLoop?.(id)
  async function generateLoop(job?: WorkflowJob) {
    if (!data.onTriggerBatchLoop) throw Error('请把批量执行节点连接到下游绘画节点')
    await data.onTriggerBatchLoop(id, undefined, job)
  }
  useWorkflowRunner(async job => {
    if (locked) throw Error('批量任务正在运行')
    job.signal.addEventListener('abort', stop, { once: true })
    try {
      await action.run(() => generateLoop(job), true)
    } finally {
      job.signal.removeEventListener('abort', stop)
    }
  })

  function handleAddLoopLocalImages() {
    if (locked) return
    void action.run(async () => {
      const picked = await api.pickImageFiles(true)
      if (!picked.length) return
      patch({ batchLoop: { ...loop, ...appendLoopExtraImages(loop, connectedLoopImages, picked) } })
    })
  }

  function handlePickLoopCanvasImages() {
    if (locked || !data.pickCanvasImages) return
    const existingExtra = loop.extraImages ?? []
    const maxManual = Math.max(1, BATCH_LOOP_MAX_IMAGES - connectedLoopImages.length)
    data.pickCanvasImages(existingExtra, maxManual, picked => {
      const connectedSet = new Set(connectedLoopImages)
      const nextExtra = [...new Set(picked.filter(path => Boolean(path) && !connectedSet.has(path)))].slice(0, maxManual)
      const addedSet = new Set(nextExtra)
      patch({
        batchLoop: {
          ...loop,
          extraImages: nextExtra,
          selectionMode: 'check',
          excludedImages: (loop.excludedImages ?? []).filter(path => !addedSet.has(path)),
        },
      })
    })
  }

  return (
    <CanvasBatchLoop
      settings={loop}
      imagePaths={loopImages}
      connectedImagePaths={connectedLoopImages}
      jobs={loopJobs}
      tasksById={tasksById}
      runs={loopTasks}
      sequential={sequential}
      locked={locked}
      running={running}
      waitingLabel={data.upstreamWaitingLabel}
      error={action.error}
      hasLoopTarget={data.hasLoopTarget}
      onChange={change => patch({ batchLoop: { ...loop, ...change } })}
      onOrderChange={batchOrder => patch({ batchOrder })}
      onRun={() => void action.run(generateLoop)}
      onStop={stop}
      onEnsureLoopPaint={data.onEnsureLoopPaint ? () => data.onEnsureLoopPaint?.(id) : undefined}
      onAddLocalImages={handleAddLoopLocalImages}
      onPickCanvasImages={data.pickCanvasImages ? handlePickLoopCanvasImages : undefined}
    />
  )
}
