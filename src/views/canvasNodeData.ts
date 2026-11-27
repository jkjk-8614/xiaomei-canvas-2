import { useRef, useState } from 'react'
import { useStore, type NodeProps } from '@xyflow/react'
import { api, type CanvasMaskStroke, type CanvasRegion } from '../api'
import type { Task, TaskInput } from '../types'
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
  viewportX: number
  viewportY: number
  zoom: number
  stageWidth: number
  stageHeight: number
  positionAbsoluteX: number
  positionAbsoluteY: number
  measuredWidth?: number
  measuredHeight?: number
}

export function useFloatingNodeMetrics(id: string, dragging?: boolean): FloatingNodeMetrics {
  return useStore(
    (state) => {
      const node = state.nodeLookup.get(id)
      const [viewportX, viewportY, zoom] = state.transform
      return {
        viewportX,
        viewportY,
        zoom,
        stageWidth: state.width,
        stageHeight: state.height,
        positionAbsoluteX: node?.internals.positionAbsolute.x ?? 0,
        positionAbsoluteY: node?.internals.positionAbsolute.y ?? 0,
        measuredWidth: node?.measured.width,
        measuredHeight: node?.measured.height,
      }
    },
    (prev, next) => Boolean(dragging) || (
      prev.viewportX === next.viewportX
      && prev.viewportY === next.viewportY
      && prev.zoom === next.zoom
      && prev.stageWidth === next.stageWidth
      && prev.stageHeight === next.stageHeight
      && prev.positionAbsoluteX === next.positionAbsoluteX
      && prev.positionAbsoluteY === next.positionAbsoluteY
      && prev.measuredWidth === next.measuredWidth
      && prev.measuredHeight === next.measuredHeight
    ),
  )
}

export const DEFAULT_CAMERA = { pitch: 12, yaw: 28, distance: 6.5, fov: 50, roll: 0 }
export const DEFAULT_COMPOSER_INSETS = { top: 60, bottom: 64, right: 124 }
export const VIDEO_TIMELINE_DESCRIPTION = '编排画面、配音、字幕并导出成片'
export const CANVAS_IMAGE_RESOLUTIONS = ['1K', '2K', '4K']

export function sizedRatio(ratio: number, resolution: string) {
  const max = 1024 * (2 ** Math.max(0, CANVAS_IMAGE_RESOLUTIONS.indexOf(resolution)))
  const align = (size: number) => Math.max(64, Math.round(size / 64) * 64)
  return ratio >= 1 ? `${max}x${align(max / ratio)}` : `${align(max * ratio)}x${max}`
}
export type Camera = typeof DEFAULT_CAMERA
export type Table = { columns: string[]; rows: string[][] }
export type CanvasFusionAlignment = 'auto' | 'crop' | 'manual'
export type CanvasFusionCrop = { source: string; preview: string; region: CanvasRegion }

export function sameCanvasRegion(first?: CanvasRegion, second?: CanvasRegion) {
  return !!first && !!second && first.x === second.x && first.y === second.y &&
    first.width === second.width && first.height === second.height
}

export type CloneJob = {
  input: TaskInput
  followTemplate: boolean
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

export type Expert = {
  id: string
  name: string
  instructions: string
  skillId?: string
  role?: string
  deliverable?: string
  model?: ModelConfig
  review?: boolean
}

export type ExpertLink = { source: string; target: string }
export const EXPERT_INPUT = 'input'
export const EXPERT_OUTPUT = 'output'

export function expertGraphPosition(id: string, expertIndex: number) {
  if (id === EXPERT_INPUT) return { x: 50, y: 300 }
  if (id === EXPERT_OUTPUT) return { x: 340 + expertIndex * 300, y: 300 }
  return { x: 330 + expertIndex * 300, y: 275 }
}

export function defaultExpertLinks(experts: Expert[]): ExpertLink[] {
  const ids = [EXPERT_INPUT, ...experts.map(expert => expert.id), EXPERT_OUTPUT]
  return ids.slice(1).map((target, index) => ({ source: ids[index], target }))
}

export function expertOrder(experts: Expert[], links: ExpertLink[]): Expert[] {
  const byId = new Map(experts.map(expert => [expert.id, expert]))
  const result: Expert[] = []
  const next = new Map(links.map(link => [link.source, link.target]))
  const visited = new Set<string>([EXPERT_INPUT])
  let id = next.get(EXPERT_INPUT)
  while (id && id !== EXPERT_OUTPUT) {
    if (visited.has(id)) throw new Error('专家流程存在循环，请重新连接')
    const expert = byId.get(id)
    if (!expert) break
    visited.add(id)
    result.push(expert)
    id = next.get(id)
  }
  if (id !== EXPERT_OUTPUT || result.length !== experts.length) {
    throw new Error('请把输入、所有专家和输出连成一条流程')
  }
  return result
}

export function cameraPrompt(camera: Camera = DEFAULT_CAMERA) {
  return `依据参考图重新取景，保持主体识别特征。相机俯仰 ${camera.pitch}°、偏航 ${camera.yaw}°、距离 ${camera.distance}、视野角 ${camera.fov}°、翻滚 ${camera.roll}°。`
}

export function tableText(table: Table) {
  return table.rows.filter(row => row.some(value => value.trim())).map(row =>
    table.columns.map((column, index) => row[index]?.trim() ? `${column}：${row[index]}` : '').filter(Boolean).join('；'),
  ).join('\n')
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

  async function run(action: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await action()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return { busy, error, run }
}
