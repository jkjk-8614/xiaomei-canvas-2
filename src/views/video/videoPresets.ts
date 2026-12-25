import type { VideoWorkbenchJob } from '../../types'

export const PROMPT_TEMPLATES = [
  {
    id: 'multi-shot',
    label: '多镜头实拍',
    prompt:
      '基于参考图拍摄一段真实自然光影的商品展示短片，包含 4–6 个平滑衔接镜头：先以中景展现商品整体陈列与空间氛围，再缓慢推近至结构与材质表面细节，全程保持商品外形、比例、颜色一致，镜头运动稳重自然。',
  },
  {
    id: 'macro-detail',
    label: '细节特写种草',
    prompt:
      '聚焦参考商品的纹理、边角做工与光泽变化，采用微距慢推与轻柔环绕运镜，凸显实用质感与细节工艺，搭配干净真实的桌面背景与柔光层次，呈现真实开箱体验。',
  },
  {
    id: 'scene-roam',
    label: '空间场景漫游',
    prompt:
      '以第一人称自然移动视角在居家/商业场景中缓慢游走，将参考商品自然置入真实生活环境并作为视觉中心，光影过渡柔和、景深清晰自然，展现沉浸式使用氛围。',
  },
] as const

export const DURATION_QUICK = [5, 10, 15, 30] as const
export const DURATION_OPTIONS = Array.from({ length: 27 }, (_, i) => i + 4)

export const RATIO_OPTIONS = [
  { value: '9:16', label: '9:16 竖屏' },
  { value: '16:9', label: '16:9 横屏' },
  { value: '1:1', label: '1:1 方形' },
  { value: '3:4', label: '3:4 竖图' },
  { value: '4:3', label: '4:3 横图' },
  { value: '21:9', label: '21:9 宽屏' },
] as const

export const RESOLUTION_OPTIONS = ['480P', '720P', '1080P'] as const

export const CATEGORY_OPTIONS = [
  '通用商品',
  '家居百货',
  '服饰鞋包',
  '美妆个护',
  '数码家电',
  '食品饮料',
  '母婴玩具',
  '自定义品类',
] as const

export const STATUS_TEXT: Record<VideoWorkbenchJob['status'], string> = {
  queued: '排队中',
  running: '生成中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
}

export function mergeJobProgress(previous: VideoWorkbenchJob, incoming: VideoWorkbenchJob) {
  if (incoming.attempts > previous.attempts) return incoming
  if (incoming.attempts < previous.attempts) return previous
  if (['cancelled', 'succeeded', 'failed'].includes(previous.status)) return previous
  if (previous.status === 'running' && incoming.status === 'queued') return previous
  return incoming
}
