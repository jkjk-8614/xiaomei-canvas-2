import { executeWorkflow, waitForWorkflow, type WorkflowJob, type Runner, type RunWorkflow } from '../workflow/canvasWorkflowRun'
import { api } from '../../../api'
import { useWorkbench } from '../../../store'
import { type Task } from '../../../types'
import { type Dispatch, type SetStateAction } from 'react'
import { type StageBindings } from './stageTypes'
import { type useCanvasResults } from './useCanvasResults'
import { type useNodeExecution } from './useNodeExecution'
import { type useBatchExecution } from './useBatchExecution'

type Options = Pick<StageBindings,
  'activeCodexRun' | 'graphRef' | 'runningNodes' | 'runningNodePromises' | 'refreshTasks'
> &
  Pick<ReturnType<typeof useCanvasResults>, 'taskByIdRef' | 'imagePathsByNodeRef'> &
  Pick<ReturnType<typeof useNodeExecution>, 'runPaintNode' | 'ensureUpstreamExecuted' | 'executeChatNodeOnly' | 'executePromptLlmOnly' | 'executeReversePromptOnly' | 'executeVideoBreakdownOnly' | 'executeDubOnly'> &
  Pick<ReturnType<typeof useBatchExecution>, 'triggerCanvasBatchLoop'> & {
  setMountWorkflow: Dispatch<SetStateAction<boolean>>
  workflowRunners: Map<string, Runner>
}

export function useAssistantWorkflow({
  activeCodexRun, setMountWorkflow, graphRef, runningNodes, runningNodePromises,
  triggerCanvasBatchLoop, runPaintNode, ensureUpstreamExecuted, executeChatNodeOnly,
  executePromptLlmOnly, executeReversePromptOnly, executeVideoBreakdownOnly, executeDubOnly, workflowRunners, taskByIdRef, refreshTasks,
  imagePathsByNodeRef,
}: Options) {

  const runCodexWorkflow:RunWorkflow = async (batch,signal,report) => {
    if (activeCodexRun.current) throw Error('已有工作流正在运行')
    const done = new Set<string>()
    activeCodexRun.current = {done,targets:new Set(batch.map(n=>n.id)),signal}
    setMountWorkflow(true)
    const pending = new Set<string>()
    const cancel = () => {
      for (const id of pending) void api.cancelTask(id).catch(()=>undefined)
    }
    signal.addEventListener('abort',cancel,{once:true})
    try {
      await executeWorkflow(batch,signal,report,async approved=>{
        const id = approved.id
        const tracked:Task[]=[]
        const job:WorkflowJob = {
          startedAt: Date.now(),
          signal,
          track(task) {
            tracked.push(task)
            if (task.status==='queued' || task.status==='running') {
              pending.add(task.id)
              if (signal.aborted) void api.cancelTask(task.id).catch(()=>undefined)
            }
          },
          read(key=id) {
            const n = graphRef.current.nodes.find(item=>item.id===key)
            if (!n) throw Error('工作流节点已删除')
            return n
          },
          wait:(probe,timeout)=>waitForWorkflow(signal,probe,timeout),
        }
        const node = job.read()
        if (node.type!==approved.type || node.data.kind!==approved.data.kind) throw Error('节点类型已改变，请重新确认')
        if (runningNodes.current.has(id) || node.data.running || runningNodePromises.current.has(id)) throw Error('节点正在运行')
        const kind = node.data.kind
        const loopSource = graphRef.current.edges.find(e=>e.target===id && e.sourceHandle==='image' &&
          graphRef.current.nodes.find(n=>n.id===e.source)?.data.kind === 'batch_loop')
        if (node.type==='paintNode' || node.type==='generatorNode') {
          if (loopSource) await triggerCanvasBatchLoop(loopSource.source,undefined,job)
          else await runPaintNode(id,job)
          if (!tracked.length) throw Error('未提交新任务，请检查节点状态')
        } else {
          const fresh = await ensureUpstreamExecuted(id)
          signal.throwIfAborted()
          if (node.type==='chatNode' || node.type==='promptNode' || kind==='reverse_prompt' || kind==='video_breakdown' || kind==='video_dub') {
            const execute = node.type==='chatNode' ? executeChatNodeOnly
              : node.type==='promptNode' ? executePromptLlmOnly
              : kind==='video_dub' ? executeDubOnly
              : kind==='video_breakdown' ? executeVideoBreakdownOnly
              : executeReversePromptOnly
            if (!await execute(id,fresh)) throw Error(useWorkbench.getState().bannerError || '分析未完成')
          } else {
            // React Flow commits updated inputs and registers the node's latest action in layout effects.
            await new Promise(resolve=>setTimeout(resolve,60))
            await job.wait(()=>workflowRunners.has(id),10000)
            await workflowRunners.get(id)!(job)
            if (!tracked.length && ['batch_gen','batch_loop','product_retouch','one_click_clone','ai_render'].includes(String(kind)))
              throw Error('未提交新任务，请核对节点输入')
          }
        }
        if (tracked.length) {
          const deadline = Date.now()+30*60*1000
          for (let task of tracked) {
            while (task.status==='queued' || task.status==='running') {
              signal.throwIfAborted()
              if (Date.now()>deadline) throw Error('等待生成超时，请在历史记录中核对，未自动重试')
              await new Promise(resolve=>setTimeout(resolve,650))
              task=await api.getTask(task.id)
            }
            pending.delete(task.id)
            if (task.status!=='succeeded' || !task.resultPaths.length) throw Error(task.error || '任务取消或未返回结果')
            taskByIdRef.current.set(task.id,task)
          }
          await refreshTasks()
          if (graphRef.current.edges.some(e=>e.source===id && batch.some(n=>n.id===e.target)) && kind !== 'batch_loop') {
            const outputs = tracked.flatMap(t=>taskByIdRef.current.get(t.id)?.resultPaths ?? [])
            await job.wait(()=>outputs.some(p=>imagePathsByNodeRef.current.get(id)?.includes(p)),15000)
          }
        }
        await new Promise(resolve=>setTimeout(resolve,60))
        done.add(id)
      })
    } finally {
      signal.removeEventListener('abort',cancel)
      activeCodexRun.current = null
      setMountWorkflow(false)
    }
  }

  return {
    runCodexWorkflow,
  }
}
