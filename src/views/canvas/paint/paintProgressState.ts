import { useEffect, useState } from 'react'
import type { Task, TaskStatus } from '../../../types'

export type PaintProgressPhase = 'upstream' | 'submitting' | 'queued' | 'running'

export function isPaintBusy(submitting: boolean | undefined, status?: TaskStatus): boolean {
  return Boolean(submitting || status === 'queued' || status === 'running')
}

export interface PaintProgressInput {
  busy: boolean
  task?: Pick<Task, 'id' | 'status' | 'updatedAt' | 'startedAt'>
  upstreamWaitingLabel?: string
}

export interface PaintProgressState {
  phase: PaintProgressPhase
  elapsedSec: number
  elapsedLabel: string
  label: string
  taskId?: string
}

export function formatElapsedLabel(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor(seconds / 60) % 60
  const parts = hours > 0 ? [hours, minutes, seconds % 60] : [minutes, seconds % 60]
  return parts.map(part => String(part).padStart(2, '0')).join(':')
}

export function computePaintProgress(
  input: PaintProgressInput,
  clock: { key: string; startedAtMs: number; nowMs: number },
  activeKey: string,
): PaintProgressState {
  if (!input.busy) {
    return {
      phase: 'submitting',
      elapsedSec: 0,
      elapsedLabel: '0s',
      label: '',
    }
  }

  let phase: PaintProgressPhase = 'submitting'
  let label = '提交中'
  let taskStartSec: number | null | undefined
  let taskId: string | undefined
  if (input.upstreamWaitingLabel) {
    phase = 'upstream'
    label = input.upstreamWaitingLabel
  } else if (input.task?.status === 'queued') {
    phase = 'queued'
    label = '排队中'
    taskStartSec = input.task.updatedAt
    taskId = input.task.id
  } else if (input.task?.status === 'running') {
    phase = 'running'
    label = '生成中 · 等待结果'
    taskStartSec = input.task.startedAt
    taskId = input.task.id
  }

  const localStartMs = clock.key === activeKey ? clock.startedAtMs : clock.nowMs
  const anchorMs = taskStartSec == null ? localStartMs : taskStartSec * 1000
  const elapsedSec = Math.max(0, Math.floor((clock.nowMs - anchorMs) / 1000))
  const elapsedLabel = formatElapsedLabel(elapsedSec)
  return {
    phase,
    elapsedSec,
    elapsedLabel,
    label,
    taskId,
  }
}

export function usePaintProgress(input: PaintProgressInput): PaintProgressState {
  const activeKey = !input.busy
    ? ''
    : input.upstreamWaitingLabel
      ? `up:${input.upstreamWaitingLabel}`
      : input.task && (input.task.status === 'queued' || input.task.status === 'running')
        ? `task:${input.task.id}:${input.task.status}:${input.task.startedAt ?? ''}`
        : 'submitting'

  const [clock, setClock] = useState<{ key: string; startedAtMs: number; nowMs: number }>(() => {
    const now = Date.now()
    return { key: activeKey, startedAtMs: now, nowMs: now }
  })

  useEffect(() => {
    const startedAtMs = Date.now()
    const tick = () => {
      setClock({ key: activeKey, startedAtMs, nowMs: Date.now() })
    }
    const immediate = window.setTimeout(tick, 0)
    const timer = activeKey ? window.setInterval(tick, 1000) : undefined
    return () => {
      window.clearTimeout(immediate)
      window.clearInterval(timer)
    }
  }, [activeKey])

  return computePaintProgress(input, clock, activeKey)
}
