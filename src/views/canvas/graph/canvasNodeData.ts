import type { NarrationMode } from './scriptTextRules'
import { useRef, useState } from 'react'
import { useStore, type NodeProps } from '@xyflow/react'
import { api, type CanvasMaskStroke, type CanvasRegion } from '../../../api'
import type { Task, TaskInput } from '../../../types'
import type { ModelConfig } from './CanvasNodeTools'
import { fileName } from './canvasNodePorts'

export function areCanvasNodePropsEqual<T extends NodeProps>(prev: T, next: T): boolean {
  return prev.id === next.id
    && prev.data === next.data
    && prev.selected === next.selected
    && prev.dragging === next.dragging
    && prev.width === next.width
    && prev.height === next.height
    && prev.parentId === next.parentId
    && prev.isConnectable === next.isConnectable
    && prev.zIndex === next.zIndex
    && prev.type === next.type
}

export interface FloatingNodeMetrics {
  zoom: number
  measuredWidth?: number
  measuredHeight?: number
}

export function useFloatingNodeMetrics(id: string, dragging?: boolean): FloatingNodeMetrics {
  return useStore(
    (state) => {
      const node = state.nodeLookup.get(id)
      return {
        zoom: state.transform[2],
        measuredWidth: node?.measured.width,
        measuredHeight: node?.measured.height,
      }
    },
    (prev, next) => Boolean(dragging) || (
      prev.zoom === next.zoom
      && prev.measuredWidth === next.measuredWidth
      && prev.measuredHeight === next.measuredHeight
    ),
  )
}

export const CAMERA_INPUTS = [
  { key: 'pitch', label: '俯仰角', name: 'Pitch', min: -85, max: 85, step: 0.5 },
  { key: 'yaw', label: '偏航角', name: 'Yaw', min: -180, max: 180, step: 0.5 },
  { key: 'distance', label: '距离', name: 'Distance', min: 1.4, max: 18, step: 0.1 },
  { key: 'fov', label: '视野角', name: 'FOV', min: 18, max: 120, step: 0.5 },
  { key: 'roll', label: '翻滚角', name: 'Roll', min: -45, max: 45, step: 0.5 },
] as const

export const DEFAULT_CAMERA = { pitch: 12, yaw: 28, distance: 6.5, fov: 50, roll: 0 }
export const DEFAULT_COMPOSER_INSETS = { top: 60, bottom: 64, right: 124 }
export const VIDEO_TIMELINE_DESCRIPTION = '编排画面、配音、字幕并导出成片'
export { CANVAS_IMAGE_RESOLUTIONS, sizedRatio } from './canvasImageSizing'
export type Camera = typeof DEFAULT_CAMERA & { target?: 'subject' | 'camera' }
export type Table = { columns: string[]; rows: string[][]; scriptSpecs?: { narrationMode?: NarrationMode; voiceoverOnly?: boolean; ratio?: string; style?: string }; shotRows?: boolean; sections?: { start: number; title: string }[] }
export type CanvasFusionAlignment = 'auto' | 'crop' | 'manual'
export type CanvasFusionCrop = { source: string; preview: string; region: CanvasRegion }

export function sameCanvasRegion(first?: CanvasRegion, second?: CanvasRegion) {
  return !!first && !!second && first.x === second.x && first.y === second.y &&
    first.width === second.width && first.height === second.height
}

export type CloneJob = {
  input: TaskInput
  followTemplate: boolean
  resolution?: string
  taskId?: string
  submissionError?: string
}

export type CloneRun = {
  startedAt: number
  finishedAt?: number
  jobs: CloneJob[]
}

export function cloneRunState(run: CloneRun, tasks: Map<string, Task>, submitting: boolean, replacements?: Record<string, string>) {
  const rows = run.jobs.map(job => {
    const task = job.taskId ? tasks.get(job.taskId) : undefined
    const error = job.submissionError || task?.error ||
      (task?.status === 'succeeded' && !task.resultPaths.length ? '任务未返回图片' : undefined) ||
      (!job.taskId && !submitting ? '未能确认任务已提交，请重试' : undefined)
    const status: Task['status'] | 'submitting' = job.taskId && !task ? 'queued' :
      task?.status === 'cancelled' ? 'cancelled' : error ? 'failed' : task?.status ?? 'submitting'
    return {
      path: job.input.referencePaths?.[1],
      label: (job.input.referencePaths ?? []).slice(0, 2).map(fileName).join(' · '),
      status, error, task,
      paths: status === 'succeeded' ? task?.resultPaths.map(path => replacements?.[path] ?? path) ?? [] : [],
    }
  })
  const pending = run.finishedAt === undefined && (submitting || rows.some(row => row.status === 'queued' || row.status === 'running'))
  const completed = run.finishedAt === undefined ? rows.filter(row => row.status === 'succeeded').length : rows.length
  const failed = rows.some(row => row.status === 'failed')
  const state = run.finishedAt !== undefined || completed === rows.length ? 'succeeded'
    : pending ? 'running' : failed ? 'failed' : 'cancelled'
  return {
    startedAt: run.startedAt,
    finishedAt: run.finishedAt ?? Math.max(run.startedAt, ...rows.map(row => row.task?.updatedAt ?? 0)),
    rows, pending, submitting, completed, state, model: run.jobs[0]?.input.model ?? '',
  } as const
}

export type CloneRunState = ReturnType<typeof cloneRunState>

export function cloneResultSize(count: number) {
  const single = count === 1
  return { width: single ? 520 : 936, height: single ? 396 : Math.min(2, Math.ceil(count / 2)) * 366 + 12 }
}

export const GUARD_MODES = ['仅换背景', '光影融合', '换拍摄角度']

export function useCanvasMaskControls(initialSize: number) {
  const [size, setSize] = useState(initialSize)
  const [redo, setRedo] = useState<{ after: CanvasMaskStroke[]; next: CanvasMaskStroke[][] }>()
  const [cleared, setCleared] = useState<{ after: CanvasMaskStroke[]; before: CanvasMaskStroke[] }>()
  return { size, setSize, redo, setRedo, cleared, setCleared }
}

export const GUARD_SHAPE_RULES = ['保持长宽比例', '保持外轮廓', '保持边缘直线', '保持左右对称', '保持商品部件位置']
export type GuardSettings = {
  allowChanges?: boolean
  changeScope?: string
  fitCanvasRatio?: boolean
  productEnabled?: boolean
  category?: string
  customCategory?: string
  shape?: string
  shapeEnabled?: boolean
  shapeRules?: string[]
  detailMode?: string
  detailPaths?: string[]
  detailRestoreOriginal?: boolean
  angleEnabled?: boolean
  anglePaths?: string[]
  resultCheckEnabled?: boolean
  ratioDriftAlert?: boolean
  localTuningEnabled?: boolean
  textureThickness?: number
  textureClarity?: number
  edgeTransition?: number
  textureMatchThreshold?: number
}

export { EXPERT_INPUT, EXPERT_OUTPUT, expertGraphPosition, type Expert, type ExpertLink } from './expertExecution.ts'

export function cameraPrompt(camera: Camera = DEFAULT_CAMERA) {
  if (camera.target) {
    const { yaw, pitch, distance, fov, roll } = camera
    const subject = camera.target === 'subject'
    const pose = [
      subject ? '固定视点和背景，围绕主体自身中心调整姿态' : '保持主体姿态不变，围绕主体移动摄像机',
      yaw && '向' + (yaw > 0 ? '右' : '左') + '旋转' + Math.abs(yaw) + '度',
      pitch && (subject ? pitch > 0 ? '向前倾斜' : '向后倾斜' : pitch > 0 ? '从上方俯拍' : '从下方仰拍') + Math.abs(pitch) + '度',
      distance === 6.5 ? '保持原景别' : distance < 6.5 ? '拉近景别' : '拉远景别',
      '距离 ' + distance + '，视野角 ' + fov + '°，翻滚 ' + roll + '°',
    ].filter(Boolean)
    return pose.join('，') + '。按新视角补全遮挡和透视，保留主体身份、外形、材质和原有文字。'
  }
  return `依据参考图重新取景，保持主体识别特征。相机俯仰 ${camera.pitch}°、偏航 ${camera.yaw}°、距离 ${camera.distance}、视野角 ${camera.fov}°、翻滚 ${camera.roll}°。`
}

export async function optimizeCanvasPrompt(kind: '绘画' | '视频', selection: ModelConfig, prompt: string, upstream?: string) {
  const { providerId, model } = selection
  if (!providerId || !model) throw new Error('请在 API 设置中添加对话平台并选择模型')
  const details = kind === '视频' ? '描述画面动作、相机运动和时间顺序' : '补充主体、构图和照明细节'
  const reply = await api.runMultimodalChat({
    providerId, model,
    systemPrompt: `润色${kind}提示词。保留原意，${details}。上游内容仅作参考，避免重复。直接返回提示词正文。`,
    userPrompt: [upstream?.trim() && `上游参考\n${upstream.trim()}`, prompt.trim() && `当前提示词\n${prompt.trim()}`]
      .filter(Boolean).join('\n\n'),
  })
  if (!reply.reply.trim()) throw new Error('模型没有返回优化后的提示词')
  return reply.reply.trim()
}

export function useNodeAction() {
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function run(action: () => Promise<void>, propagate = false) {
    if (pending.current) {
      if (propagate) throw Error('节点正在运行')
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      if (propagate) throw err
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return { busy, error, run }
}
