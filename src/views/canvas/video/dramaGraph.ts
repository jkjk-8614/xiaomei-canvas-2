import { createContext } from 'react'
import type { Node, Edge } from '@xyflow/react'
import { shotText, type DramaDelivery } from './dramaPlan'
import type { Progress } from '../workflow/canvasWorkflowRun'

export const DramaOutput = createContext<((id: string, delivery: DramaDelivery, signal: AbortSignal,
  report: (progress: Progress) => void) => Promise<void>) | null>(null)

export function dramaGraph(delivery: DramaDelivery, position: {x: number; y: number}) {
  const { plan, clips, video, aspect, resolution, assets } = delivery
  const nodes: Node[] = []
  const edges: Edge[] = []
  const timeline = crypto.randomUUID()
  const [w,h] = aspect.split(':').map(Number)
  const side = (n: number) => Math.round(540*n/Math.min(w,h))*2
  for (const [i, duration] of plan.durations.entries()) {
    const id = crypto.randomUUID()
    const refs = [...assets.map(a => a.path), ...(clips[i] ? [clips[i]] : [])]
    nodes.push({ id, type:'specialistNode', position: { x:position.x, y:position.y + 880*i },
      data: { kind:'video', title: '短剧 · 第 ' + (i+1) + ' 段', icon:'🎬', note:'',
        request: shotText(plan, i, assets), videoDuration:duration, imageModel:video, videoAspect:aspect,
        videoRatio:aspect, videoResolution:resolution, videoReferences:refs, videoMode:refs.length ? 'auto' : 'text' } })
    edges.push({ id:crypto.randomUUID(), source:id, sourceHandle:'video', target:timeline, targetHandle:'media', type:'removable' })
  }
  nodes.push({id:timeline, type:'specialistNode', position:{x:position.x+800, y:position.y},
    data:{ kind:'video_timeline', title:'短剧合片', icon:'🎬', note:'', timelineSubtitle:'',
      width:side(w), height:side(h), plannedClips:plan.shots.map(() => ({})) }})
  return { nodes, edges }
}
