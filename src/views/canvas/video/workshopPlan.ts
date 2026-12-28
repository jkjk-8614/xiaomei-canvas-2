import type { StoryboardState, StoryboardItem } from './storyboard/types'
import { workshopLabels, workshopVideoPrompt } from './workshopMentions.ts'
import { getActiveItemImagePath } from './storyboard/outputs.ts'
import { resolveItemReferences } from './storyboard/references.ts'
import type { VideoNodeData } from './videoModel'
import type { VideoModeKey } from './canvasVideoOptions'

export function workshopInput(state: StoryboardState, row: StoryboardItem, mode: VideoModeKey,
  subjects: string[], styles: string[]): VideoNodeData {
  const rows = state.modes[state.mode].items
  const index = rows.findIndex(item => item.id === row.id)
  const path = getActiveItemImagePath(row)
  const next = getActiveItemImagePath(rows[index + 1])
  const resolved = resolveItemReferences(state, row, subjects, styles)
  const refs = resolved.allPaths
  const paths = state.movie?.direct ? refs : mode === 'text' ? [] : mode === 'auto'
    ? [...new Set([...(path ? [path] : []), ...refs])] : path ? [path] : []
  const raw = row.videoPrompt?.trim() || row.prompt
  const labels = state.movie?.direct || mode === 'auto' ? workshopLabels(resolved) : []
  return {
    title: row.title, connected: {}, request: workshopVideoPrompt(raw, labels, paths),
    workshopRawPrompt:raw, workshopLabels:labels,
    imageModel: state.movie, videoMode: mode, videoAspect: state.movie?.aspect || state.ratio,
    videoResolution: state.movie?.resolution, videoDuration: row.duration,
    videoReferences: paths, videoKeyframes: mode === 'keyframes' ? [path || '', next || ''] : [],
  }
}

export function clipSource(input: VideoNodeData) {
  return JSON.stringify([input.request, input.videoDuration, input.videoMode, input.videoReferences, input.videoKeyframes])
}

export function clipPending(row: StoryboardItem) {
  return !!row.clip?.videoTask && !['SUCCEEDED','FAILED','CANCELED'].includes(row.clip.videoStatus ?? '')
}

export function workshopTargets(rows: StoryboardItem[], skip: boolean, video: boolean) {
  const selected = rows.some(row => row.selected)
  return rows.filter(row => (!selected || row.selected) && !row.locked && !clipPending(row)
    && row.status !== 'running' && (!skip || !(video ? row.clip?.resultPath : getActiveItemImagePath(row))))
}
