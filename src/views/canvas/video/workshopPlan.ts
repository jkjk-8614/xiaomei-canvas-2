import type { StoryboardState, StoryboardItem } from './storyboard/types'
import { productConstraints, workshopLabels, workshopVideoPrompt } from './workshopMentions.ts'
import { getActiveItemImagePath, getActiveItemVersion } from './storyboard/outputs.ts'
import { resolveItemReferences } from './storyboard/references.ts'
import type { VideoNodeData } from './videoModel'
import type { VideoModeKey } from './canvasVideoOptions'

export function workshopVisionIssue(scans: number, selection: { providerId?: string; model?: string }) {
  return scans > 0 && (!selection.providerId || !selection.model?.trim())
    ? '请返回「更多设置」选择支持识图的对话模型，再识别商品图'
    : ''
}

export function workshopVisionError(step: string, target: string, error: unknown) {
  const detail = error instanceof Error ? error.message : String(error)
  const hint = /\b404\b/.test(detail)
    ? '请在「更多设置」切换支持识图的对话模型，或在 API 设置中核对该平台的对话接口地址。'
    : ''
  return `${step}失败（${target}）。${hint}${detail}`
}

export function productFrameKey(state: StoryboardState, row: StoryboardItem) {
  const version = getActiveItemVersion(row)
  if (!version?.path) return ''
  const refs = resolveItemReferences(state, row, [], [])
  return JSON.stringify([version.path, refs.matchedSubjects.map(s => [s.name, s.imagePaths])])
}

export function approvedFrame(state: StoryboardState, row: StoryboardItem) {
  const version = getActiveItemVersion(row)
  return version?.approvedProductFrame && version.approvedProductFrame === productFrameKey(state, row)
    ? version.path : ''
}

export function workshopInput(state: StoryboardState, row: StoryboardItem, mode: VideoModeKey,
  subjects: string[], styles: string[]): VideoNodeData {
  const rows = state.modes[state.mode].items
  const index = rows.findIndex(item => item.id === row.id)
  const strict = !!state.movie?.strictProduct
  const path = strict ? approvedFrame(state, row) : getActiveItemImagePath(row)
  const next = getActiveItemImagePath(rows[index + 1])
  const resolved = resolveItemReferences(state, row, subjects, styles)
  const refs = resolved.allPaths
  const paths = strict ? (path ? [path] : []) : state.movie?.direct ? refs : mode === 'text' ? [] : mode === 'auto'
    ? [...new Set([...(path ? [path] : []), ...refs])] : path ? [path] : []
  const assets = workshopLabels(resolved, state.productProfiles)
  const raw = strict ? productConstraints(assets, [], true) : row.videoPrompt?.trim() || row.prompt
  const labels = strict ? [] : state.movie?.direct || mode === 'auto' ? assets : assets.filter(l => l.role === '商品')
  return {
    title: row.title, connected: {}, request: workshopVideoPrompt(raw, labels, paths),
    workshopApprovedFrame: strict ? path : undefined,
    workshopRawPrompt:raw, workshopLabels:labels,
    imageModel: state.movie, videoMode: mode, videoAspect: state.movie?.aspect || state.ratio,
    videoResolution: state.movie?.resolution, videoDuration: row.duration,
    videoReferences: paths, videoKeyframes: mode === 'keyframes' ? [path || '', strict ? '' : next || ''] : [],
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

export function addWorkshopReferences(row: StoryboardItem, ids: string[]) {
  if (row.locked) return row
  const subjectIds = [...new Set([...row.subjectIds, ...ids])]
  return subjectIds.length === row.subjectIds.length ? row : { ...row, subjectIds }
}
