import { isSegmentPlanner } from '../video/mediaInputs.ts'
import type { Node } from '@xyflow/react'
import type { CanvasGraph } from '../graph/canvasGraph'
import { isResultLinkEdge } from './canvasUpstreamRun'
import type { Task } from '../../../types'

const kinds = new Set(['batch_loop','batch_gen','one_click_clone','product_retouch','ai_render','reverse_prompt','video_dub','video_breakdown','expert_team',
  'smart_storyboard','video','video_timeline','local_fusion','product_guard','color_restore','comfy_flow'])
export function canRunWorkflowNode(n:Node) {
  if (n.type === 'specialistNode') return kinds.has(String(n.data.kind))
  if (n.type === 'promptNode') return !!String(n.data.request ?? '').trim()
  return n.type === 'chatNode' || (['generatorNode','paintNode'].includes(n.type ?? '') && !n.data.comfyOutcome)
}
export function workflowOrder(graph:CanvasGraph, ids:string[], hasOutput:(n:Node)=>boolean) {
  const byId = new Map(graph.nodes.map(n=>[n.id,n]))
  const requested = new Set(ids)
  if (!ids.length || requested.size !== ids.length) throw Error('请指定不重复的工作流节点')
  const ordered:Node[] = []
  const visiting = new Set<string>()
  const done = new Set<string>()
  function visit(id:string) {
    if (done.has(id)) return
    if (visiting.has(id)) throw Error('工作流存在循环依赖')
    const node = byId.get(id)
    if (!node || (requested.has(id) && !canRunWorkflowNode(node))) throw Error('工作流包含不存在或不支持运行的节点')
    visiting.add(id)
    for (const e of graph.edges) {
      if (e.target !== id || e.sourceHandle === 'archive' || e.targetHandle === 'archive') continue
      if (isSegmentPlanner(node.data.kind) && e.targetHandle !== 'video:result') continue
      const source = byId.get(e.source)
      if (!source || isResultLinkEdge(source,node)) continue
      visit(source.id)
    }
    visiting.delete(id)
    done.add(id)
    // An active loop submits through its connected painter. Include that painter once.
    if (node.data.kind === 'batch_loop') {
      const targets = graph.edges.filter(e=>e.source===id && e.sourceHandle==='image')
        .map(e=>byId.get(e.target)).filter(n=>n && (n.type==='paintNode' || n.type==='generatorNode' || n.data.batchLoopOutput))
      if (targets.length!==1) throw Error('批量执行需要连接一个绘画节点')
      const paint = targets[0]!
      if (paint.type!=='uploadNode') {
        if (requested.has(id) && !visiting.has(paint.id)) {
          requested.add(paint.id)
          visit(paint.id)
        }
        return
      }
    }
    if (canRunWorkflowNode(node) && (requested.has(id) || (node.type === 'specialistNode' && !hasOutput(node)))) ordered.push(node)
  }
  ids.forEach(visit)
  return ordered
}

export function workflowLabel(n:Node) {
  const d=n.data
  const count = d.kind === 'batch_gen' ? (d.generationType === '批量 SKU' || d.generationType === 'SKU'
    ? (d.skuItems as unknown[])?.length : (d.screens as unknown[])?.length) : d.n ?? d.count ?? d.flowCount
  const model = (d.imageModel as {model?:string})?.model ?? (d.textModel as {model?:string})?.model ?? d.model
  if (d.kind==='video') return [d.title || '视频',model,d.videoAspect,d.videoResolution,d.videoDuration && d.videoDuration+' 秒',count && count+' 条'].filter(Boolean).join(' · ')
  if (d.kind==='video_breakdown') return [d.title || '逐帧拉片', model].filter(Boolean).join(' · ')
  if (d.kind==='video_timeline') return ['时间线导出 MP4', d.width && d.height && d.width+' × '+d.height].filter(Boolean).join(' · ')
  return [d.generationType || d.title || d.label || d.kind || n.type, model, count ? count+' 张' : undefined].filter(Boolean).join(' · ')
}
export type Progress = {status:'running'|'completed'|'failed'|'cancelled';message:string;nodeId?:string;completed:string[]}
export type WorkflowJob = {
  startedAt: number
  signal:AbortSignal
  track:(task:Task)=>void
  wait:(probe:()=>boolean, timeout?:number)=>Promise<void>
  read:(id?:string)=>Node
}
export type Runner = (job:WorkflowJob)=>Promise<void>
export type RunWorkflow = (nodes:Node[],signal:AbortSignal,report:(value:Progress)=>void)=>Promise<void>

export async function waitForWorkflow(signal:AbortSignal, probe:()=>boolean, timeout=30*60*1000) {
  const deadline=Date.now()+timeout
  for (;;) {
    signal.throwIfAborted()
    if (probe()) return
    if (Date.now()>=deadline) throw Error('等待节点完成超时，请检查任务状态，未自动重试')
    await new Promise(resolve=>setTimeout(resolve,180))
  }
}

export async function executeWorkflow(nodes:Node[],signal:AbortSignal,report:(value:Progress)=>void,execute:(n:Node)=>Promise<void>) {
  const completed:string[]=[]
  let current:Node|undefined
  try {
    for (const n of nodes) {
      current=n
      signal.throwIfAborted()
      report({status:'running',nodeId:n.id,completed:[...completed],message:(completed.length+1)+'/'+nodes.length+' · '+workflowLabel(n)})
      await execute(n)
      signal.throwIfAborted()
      completed.push(n.id)
    }
    report({status:'completed',completed,message:'工作流已完成，共 '+completed.length+' 个节点'})
  } catch (e) {
    report({status:signal.aborted?'cancelled':'failed',completed,nodeId:current?.id,message:signal.aborted
      ? '已停止工作流，请在历史记录核对已提交的任务'
      : (current ? workflowLabel(current)+' · ' : '') + (e instanceof Error ? e.message : String(e))})
  }
}
