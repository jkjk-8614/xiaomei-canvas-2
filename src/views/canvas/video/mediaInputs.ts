import type { Provider } from '../../../types'
import type { VideoNodeData } from './videoModel'
import { resolveVideoSettings, videoChoices } from './videoSettings.ts'
import type { Edge, Node } from '@xyflow/react'
import type { ConnectedInputs } from '../graph/CanvasNodeTools'

export function isSegmentPlanner(kind: unknown) {
  return kind === 'long_remix' || kind === 'drama_sell' || kind === 'drama_remake'
}

// The planner forwards the latest expanded timeline. Previous timelines remain independent.
export function attachTimeline(edges: Edge[], planner: string, expansion: { nodes: Node[]; edges: Edge[] }): Edge[] {
  const timeline = expansion.nodes.find(n => n.data.kind === 'video_timeline')
  if (!timeline) throw Error('未找到合片时间线')
  return [...edges.filter(e => e.target !== planner || e.targetHandle !== 'video:result'), ...expansion.edges,
    { id: crypto.randomUUID(), source: timeline.id, sourceHandle: 'video', target: planner, targetHandle: 'video:result', type: 'removable' }]
}

export function videoSignature(data: VideoNodeData, text: string, settings: ReturnType<typeof resolveVideoSettings>) {
  const { active, model, selectedMode, visibleReferences, frames, keyframeMode, aspect, resolution,
    duration, flow, count, caps } = settings
  const storage = visibleReferences.length && caps.supportsReferenceStorage
    ? [data.videoReferenceSource ?? 'auto', data.videoUploadToMediaStorage ?? ((data.videoReferenceSource ?? 'auto') === 'auto')]
    : null
  return JSON.stringify(['video-v2', active?.id, model, selectedMode, aspect, resolution, duration,
    flow ? count : 1, text.trim(), data.request?.trim() ?? '', !!data.videoLockCamera, !!data.videoEnhancePrompt,
    data.videoEnhancePrompt ? data.textModel : null, keyframeMode ? frames.slots : visibleReferences, storage,
    ...(data.videoProductPath ? [data.videoProductPath] : [])])
}

export function mediaInputSignature(data: Record<string, unknown>, text: string, inputs: ConnectedInputs, providers: Provider[] = []) {
  if (data.kind === 'video') {
    const video = { ...data, connected: inputs } as VideoNodeData
    return videoSignature(video, text, resolveVideoSettings(video, videoChoices(providers)))
  }
  return legacyMediaSignature(data, text, inputs)
}

const legacyVideoFields = ['request', 'imageModel', 'textModel', 'videoMode', 'videoRatio', 'videoAspect', 'videoResolution', 'videoDuration',
      'videoEnhancePrompt', 'videoLockCamera', 'videoWatermark', 'videoTrustedAssets', 'videoReferenceSource',
      'videoUploadToMediaStorage', 'flowCount', 'videoReference', 'videoReferences', 'videoKeyframes', 'videoFramesReversed', 'imageOrder', 'excludedLinkedPaths']

// Compare old jobs using the same active inputs, even if unused links changed.
export function matchesVideoSignature(saved: string, data: Record<string, unknown>, text: string,
  inputs: ConnectedInputs, providers: Provider[] = []) {
  if (!saved.startsWith('[[')) return saved === mediaInputSignature(data, text, inputs, providers)
  if (data.videoProductPath) return false
  if (saved === legacyMediaSignature(data, text, inputs)) return true
  try {
    const [values, prompt, image, video, audio, , first, last, videoRefs, audioRefs] = JSON.parse(saved)
    if (!Array.isArray(values) || values.length !== legacyVideoFields.length) return false
    const previous = Object.fromEntries(legacyVideoFields.map((key, i) => [key, values[i] ?? undefined]))
    const linked = { image, video, audio, 'frame:first': first, 'frame:last': last,
      'video:reference': videoRefs, 'audio:reference': audioRefs,
      'frame:connected': first || last ? inputs['frame:connected'] ?? [] : [] }
    return mediaInputSignature({ ...previous, kind: 'video' }, prompt, linked, providers)
      === mediaInputSignature(data, text, inputs, providers)
  } catch {
    return false
  }
}

// Existing canvases saved raw fields. Do not resubmit a paid job solely because the format changed.
export function legacyMediaSignature(data: Record<string, unknown>, text: string, inputs: ConnectedInputs) {
  const fields = data.kind === 'video_timeline'
    ? ['timelineMedia', 'clips', 'audio', 'audioOrder', 'audioSettings', 'durations', 'clipStarts', 'plannedClips',
      'timelineSubtitle', 'width', 'height']
    : legacyVideoFields
  return JSON.stringify([fields.map(key => data[key]), text, inputs.image, inputs.video, inputs.audio, inputs.visual,
    inputs['frame:first'], inputs['frame:last'], inputs['video:reference'], inputs['audio:reference']])
}

export function creativeFiles(inputs: ConnectedInputs) {
  return [...(inputs.file ?? []), ...(inputs.video ?? []), ...(inputs.audio ?? []),
    ...(inputs['video:depth'] ?? []).map(path => 'depth:' + path),
    ...(inputs['image:frames'] ?? []).map(path => 'frame:' + path)]
}
