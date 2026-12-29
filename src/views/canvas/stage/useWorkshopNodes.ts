import { useCallback, useRef } from 'react'
import type { Edge, Node } from '@xyflow/react'
import type { Task } from '../../../types'
import { canvasNodePosition } from '../graph/geometry'
import { NODE_CATALOG } from '../graph/nodeCatalog'
import { screenInputEdges } from '../graph/screenInputEdges'
import { findNonOverlappingPosition } from '../canvasNavHelpers'
import { buildPaintParamPatch, resolvePaintParams, type PaintRatioKey } from '../paint/canvasPaintParams'
import { buildItemImagePrompt, resolveItemReferences, getActiveItemImagePath, type StoryboardState } from '../video/canvasStoryboardModel'
import type { VideoModeKey } from '../video/canvasVideoOptions'
import type { VideoNodeData } from '../video/videoModel'
import { workshopInput } from '../video/workshopPlan'
import { arrangeWorkshop } from './workshopLayout'
import { waitForWorkflow, type WorkflowJob } from '../workflow/canvasWorkflowRun'
import type { useStageGraph } from './useStageGraph'
import type { useStagePanels } from './useStagePanels'
import type { useStageDocument } from './useStageDocument'
import type { useNodeExecution } from './useNodeExecution'

export type WorkshopBatch = {
  paint: (row: string, concurrentBatch: boolean) => Promise<Task>
  video: (row: string, input: VideoNodeData) => Promise<string>
  release: () => void
}
export type PrepareWorkshop = (id: string, state: StoryboardState, ids: string[], mode: VideoModeKey,
  styles: string[], signal: AbortSignal) => Promise<WorkshopBatch>

export function useWorkshopNodes(graphState: ReturnType<typeof useStageGraph>, panels: ReturnType<typeof useStagePanels>,
  documentState: ReturnType<typeof useStageDocument>, runPaintNode: ReturnType<typeof useNodeExecution>['runPaintNode']) {
  const { graphRef, imageProviders, setNodes, setEdges, recordEdit, reactFlow } = graphState
  const { imagePathsByNodeRef, patchNodeData } = documentState
  const { setMountWorkflow, workflowRunners, activeCodexRun, runningNodes } = panels
  const batches = useRef(0)
  return useCallback<PrepareWorkshop>(async (owner, story, ids, mode, styles, signal) => {
    signal.throwIfAborted()
    const graph = graphRef.current
    const source = graph.nodes.find(n => n.id === owner)
    if (!source) throw Error('工坊已删除')
    const provider = imageProviders.find(p => p.id === story.imageModel?.providerId)
    const model = story.imageModel?.model
    const direct = story.movie?.direct === true
    const params = direct ? undefined : resolvePaintParams({ paintRatio: story.ratio as PaintRatioKey, paintResolution: story.resolution },
      provider, model)
    const origin = canvasNodePosition(source, graph.nodes)
    const left = origin.x + Math.max(1080, source.measured?.width ?? 0) + 96
    const revision = crypto.randomUUID()
    const pairs = new Map<string, { paint?: string; video: string }>()
    const updates = new Map<string, Node>()
    const links: Edge[] = []
    const occupied = graph.nodes.slice()
    const rows = story.modes.film.items
    const entry = NODE_CATALOG.find(item => item.kind === 'video')!
    const link = (from: string, to: string, role: string, handle: string) => {
      links.push({ id: crypto.randomUUID(), type: 'removable', source: from, target: to,
        sourceHandle: role, targetHandle: handle, data: undefined })
    }
    for (const [index,row] of rows.entries()) {
      if (!ids.includes(row.id)) continue
      const bound = graph.nodes.filter(n => n.data.workshopOwner === owner && n.data.workshopRow === row.id)
      const paint = bound.find(n => n.type === 'paintNode')
      const video = bound.find(n => n.data.kind === 'video')
      if (bound.some(n => (!direct || n.data.kind === 'video') && (n.data.running || runningNodes.current.has(n.id) ||
        (n.data.videoTask && !['FAILED','CANCELED','SUCCEEDED'].includes(String(n.data.videoStatus)))))) {
        throw Error(row.title + ' 正在运行，请等待完成')
      }
      const paintId = direct ? undefined : paint?.id ?? crypto.randomUUID()
      const videoId = video?.id ?? crypto.randomUUID()
      pairs.set(row.id, {paint:paintId, video:videoId})
      const box = {width: 880, height: 400}
      const position = direct ? video?.position ?? { x:left, y:origin.y }
        : paint?.position ?? findNonOverlappingPosition({x:left,y:origin.y + index*440}, box, occupied,
        { rightOnly:true, gap:32 })
      const binding = { workshopOwner: owner, workshopRow: row.id, workshopManaged: true, workshopRevision:revision }
      const refs = resolveItemReferences(story,row,[],styles)
      if (paintId && params) {
        const prompt = buildItemImagePrompt(story,row,index,refs)
        const path = getActiveItemImagePath(row)
        const paintNode: Node = { ...paint, id:paintId, type:'paintNode', position, data:{
          ...paint?.data, ...binding, title:row.title + ' · 生图', providerId:provider?.id, model,
          ...buildPaintParamPatch({},params), quality:story.quality, n:1,
          workshopPrompt:prompt, extraPrompt:'', imageOrder:refs.allPaths, referencePaths:[],
          workshopImage:path, lastTaskId:row.imageHistory[row.activeVersionIndex]?.taskId,
        } }
        updates.set(paintId,paintNode)
        occupied.push({...paintNode,...box})
        link(owner,paintId,'mixed','paint-input')
        if (mode !== 'text') link(paintId,videoId,'image','video-input')
      }
      const { connected: _connected, ...input } = workshopInput(story,row,mode,[],styles)
      const videoNode: Node = { ...video, id:videoId, type:'specialistNode',
        position:direct ? position : !paint && video?.data.workshopDirect ? { x:position.x+460, y:position.y }
          : video?.position ?? { x:position.x+460, y:position.y },
        data:{ ...entry,...video?.data,...binding,...input,title:row.title+' · 视频',
          ...(story.movie?.strictProduct && { videoFramesReversed:false, videoEnhancePrompt:false, videoLockCamera:false }),
          workshopDirect:direct, workshopColumnOffset:video?.data.workshopColumnOffset ?? 460, workshopPrompt:input.request, request:'', videoReferences:[],
          videoReference:null, excludedLinkedPaths:[], imageOrder:input.videoReferences, flowCount:1, videoTask:null, resultPath:row.clip?.resultPath, videoStatus:row.clip?.resultPath ? 'SUCCEEDED' : undefined } }
      updates.set(videoId,videoNode)
      link(owner,videoId,'mixed','video-input')
      for (const target of !paintId ? [videoId] : mode === 'auto' ? [paintId,videoId] : [paintId]) {
        for (const edge of screenInputEdges(graph,imagePathsByNodeRef.current,source,target,refs.allPaths)) {
          links.push({...edge,sourceHandle:edge.source === owner ? 'mixed' : edge.sourceHandle,
            targetHandle:target === paintId ? 'paint-input' : 'video-input'})
        }
      }
    }
    if (!pairs.size) throw Error('没有可创建的镜头')
    const added = [...updates.values()].filter(n => !graph.nodes.some(old => old.id === n.id))
    recordEdit()
    setMountWorkflow(true)
    batches.current++
    const release = () => { if (--batches.current === 0 && !activeCodexRun.current) setMountWorkflow(false) }
    setNodes(current => {
      const next = [...current.map(n => updates.get(n.id) ?? n), ...added]
      return arrangeWorkshop(next, owner, direct, story)
    })
    setEdges(current => [...current.filter(e => !updates.has(e.target) ||
      (!(e as Edge & { workshopOwner?:string }).workshopOwner && e.source !== owner &&
        !updates.has(e.source) && !graph.nodes.some(n => n.id === e.source && n.data.workshopOwner === owner))),
      ...links.map(edge => ({...edge,workshopOwner:owner}))])
    const jobFor = (id: string, track: WorkflowJob['track']): WorkflowJob => ({
      startedAt:Date.now(), signal, track,
      wait:(probe,timeout) => waitForWorkflow(signal,probe,timeout),
      read(key=id) {
        const node = graphRef.current.nodes.find(n => n.id === key)
        if (!node || node.data.workshopOwner !== owner) throw Error('镜头节点已删除或解绑')
        return node
      },
    })
    try {
      await waitForWorkflow(signal, () => [...updates.keys()].every(id =>
        graphRef.current.nodes.some(n => n.id === id && n.data.workshopRevision === revision)) &&
        links.every(link => graphRef.current.edges.some(e => e.id === link.id)),10000)
      const first = pairs.values().next().value!
      void reactFlow.fitView({nodes:[{id:owner},...(first.paint ? [{id:first.paint}] : []),{id:first.video}],padding:0.12,maxZoom:1,duration:200})
      return {
        release,
        async paint(row, concurrentBatch) {
          const id = pairs.get(row)!.paint
          if (!id) throw Error('参考图直出模式无需生图')
          const submitted:Task[] = []
          await runPaintNode(id, jobFor(id, task => submitted.push(task)), concurrentBatch)
          if (!submitted.length) throw Error('生图节点未提交，请检查运行状态')
          return submitted[0]
        },
        async video(row,input) {
          const pair = pairs.get(row)!
          const job = jobFor(pair.video, () => {})
          job.read()
          const path = input.videoMode === 'keyframes' ? input.videoKeyframes?.[0]
            : input.videoMode === 'image' ? input.videoReferences?.[0] : undefined
          if (path && pair.paint) patchNodeData(pair.paint,{workshopImage:path},false)
          patchNodeData(pair.video,{workshopPrompt:input.request,videoKeyframes:input.videoKeyframes,videoReferences:[],imageOrder:input.videoReferences,videoMode:input.videoMode},false)
          await new Promise(resolve => setTimeout(resolve, 80))
          await job.wait(() => workflowRunners.has(pair.video),10000)
          await workflowRunners.get(pair.video)!(job)
          return String(job.read().data.resultPath)
        },
      }
    } catch (e) { release(); throw e }
  },[graphRef,imageProviders,setNodes,setEdges,recordEdit,reactFlow,imagePathsByNodeRef,patchNodeData,setMountWorkflow,
    workflowRunners,activeCodexRun,runningNodes,runPaintNode])
}
