import type { Node, Edge } from '@xyflow/react'
import { creativeDefaults } from './videoCreative'
import type { RemixExpansion } from './remixPlan'

export function remixGraph(plan: RemixExpansion, origin: { x: number; y: number }) {
  const nodes: Node[] = []
  const edges: Edge[] = []
  const timeline = crypto.randomUUID()
  const connect = (source: string, sourceHandle: string, target: string, targetHandle: string) => {
    edges.push({ id: crypto.randomUUID(), type: 'removable', source, sourceHandle, target, targetHandle })
  }
  const portrait = plan.width < plan.height
  const scale = Math.min(1, 1920 / Math.max(plan.width, plan.height))
  const even = (value: number) => Math.max(2, Math.round(value * scale / 2) * 2)
  for (const [i, clip] of plan.clips.entries()) {
    const input = crypto.randomUUID()
    const video = crypto.randomUUID()
    const duration = Math.round(clip.end - clip.start)
    const y = origin.y + i * (plan.precise ? 1540 : 960)
    const label = '第 ' + (i+1) + ' 段'
    nodes.push({ id: input, type: 'chatNode', position: { x: origin.x, y }, data: {
      title: label + (plan.precise ? ' · 精准复刻' : ' · 自动复刻'),
      creativeKind: plan.precise ? 'precise_remix' : 'video_remix',
      creative: { ...creativeDefaults, source: clip.path, duration,
        ...(plan.precise && { frames: clip.frames, frameSource: clip.path, editRatio: portrait ? '9:16' : '16:9' }) },
      userPrompt: plan.request, systemPrompt: '', outputText: '', downstreamMode: 'text_and_image',
      referencePaths: plan.refs, providerId: plan.providerId ?? '', model: plan.model ?? '',
    } })
    nodes.push({ id: video, type: 'specialistNode', position: { x: origin.x + 540, y }, data: {
      kind: 'video', title: label + ' · 视频', icon: '🎞️', note: '', videoMode: 'auto', videoDuration: duration,
      videoRatio: portrait ? '9:16' : plan.width === plan.height ? '1:1' : '16:9',
    } })
    connect(input, 'mixed', video, 'video-input')
    connect(video, 'video', timeline, 'media')
  }
  nodes.push({ id: timeline, type: 'specialistNode', position: { x: origin.x + 1290, y: origin.y },
    data: { kind: 'video_timeline', title: '长视频合片', icon: '🎞️', note: '', timelineSubtitle: '',
      width: even(plan.width), height: even(plan.height), plannedClips: plan.clips.map(() => ({})) } })
  return { nodes, edges }
}
