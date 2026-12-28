export type RemixFrame = {
  at: number
  original: string
  edited?: string
  useOriginal?: boolean
  prompt?: string
  taskId?: string
}
export type RemixRange = { start: number; end: number }
export type RemixClip = RemixRange & { path: string; frames: RemixFrame[] }
export type RemixPlan = {
  source: string; start: number; end: number; cuts: number[]; marks: number[]; precise: boolean
}
export type RemixExpansion = {
  clips: RemixClip[]; precise: boolean; refs: string[]; request: string; width: number; height: number
  providerId?: string; model?: string
}
export const roundTime = (value: number) => Math.round(value * 1000) / 1000
export function frameWindow(at: number, length: number): [number, number] {
  if (!Number.isFinite(at) || at < 0 || at >= length) throw Error('请在视频范围内选帧')
  return [at, length]
}
export function suggestCuts(start: number, end: number, scenes: number[] = []) {
  const length = roundTime(end - start)
  if (length < 5 || length > 600) throw Error('请将裁切范围设为 5–600 秒')
  const count = Math.ceil(length / 30)
  const cuts: number[] = []
  let last = start
  for (let i = 1; i < count; i++) {
    const ideal = roundTime(start + i * length / count)
    const min = Math.max(last + 5, end - (count - i) * 30)
    const max = Math.min(last + 30, end - (count - i) * 5)
    const nearby = scenes.filter(t => t >= min && t <= max && Math.abs(t - ideal) <= 5)
    last = roundTime(nearby.sort((a,b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0] ?? Math.max(min, Math.min(ideal, max)))
    cuts.push(last)
  }
  // Keep real scene boundaries where both adjacent clips remain usable.
  for (const scene of scenes) {
    if (cuts.length >= 19) break
    const at = roundTime(scene)
    if (at >= start + 5 && at <= end - 5 && cuts.every(t => Math.abs(t - at) >= 5)) cuts.push(at)
  }
  return cuts.sort((a,b) => a-b)
}
export function splitRanges(plan: RemixPlan) {
  const bounds = [plan.start, ...plan.cuts, plan.end]
  return bounds.slice(1).map((end, i) => {
    const start = bounds[i]
    const marks = plan.marks.filter(at => at >= start && at < end).sort((a,b) => a-b)
    const duration = roundTime(end - start)
    return { start, end, duration, marks, issue: !(duration >= 5 && duration <= 30) ? '时长应为 5–30 秒'
      : plan.precise && (marks.length < 1 || marks.length > 6) ? '请选择 1–6 帧' : '' }
  })
}
export function validatePlan(plan: RemixPlan, duration: number) {
  if (!plan.source || !(plan.start >= 0 && plan.end <= duration && plan.end > plan.start)) throw Error('裁切范围超出原片')
  if (plan.cuts.length >= 20) throw Error('最多 20 段')
  const ranges = splitRanges(plan)
  const invalid = ranges.findIndex(r => r.issue)
  if (invalid >= 0) throw Error('第 ' + (invalid + 1) + ' 段：' + ranges[invalid].issue)
  return ranges
}
export function canvasFrames(paths: string[], duration: number): RemixFrame[] {
  if (paths.length > 6) throw Error('最多连接 6 张关键帧')
  if (!(duration > 0)) throw Error('请先提供可读取的原片')
  return paths.map((original, i) => ({ original, at: roundTime(duration * (i + .5) / paths.length) }))
}

export function selectedFrames(frames: RemixFrame[] = []) {
  return frames.map(f => f.edited && !f.useOriginal ? f.edited : f.original)
}
