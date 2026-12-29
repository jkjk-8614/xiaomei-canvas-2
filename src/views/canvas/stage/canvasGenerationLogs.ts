import type { StoryboardNodeData, UploadNodeData } from '../graph/nodeTypes'
import type { Node } from '@xyflow/react'
import type { Task, TaskStatus, VideoWorkbenchJob } from '../../../types'
import type { StoryboardState } from '../video/storyboard/types'
import type { VideoNodeData } from '../video/videoModel'

export type CanvasLogTask = Task & { workbenchId?: string }

export function resolveVideoLog(entry: CanvasLogTask, job?: VideoWorkbenchJob): CanvasLogTask {
  if (!job) return entry
  const details = { ...entry, prompt: job.prompt, model: job.model, createdAt: job.createdAt }
  // A node can finish polling after the dialog has loaded its snapshot.
  if (entry.startedAt && (entry.status !== 'running' && entry.status !== 'queued'
    || job.status === 'queued' || job.status === 'running')) return details
  return {
    ...details, status: job.status, startedAt: job.createdAt, updatedAt: job.updatedAt,
    error: job.error, resultPaths: job.status === 'succeeded' && job.resultPath ? [job.resultPath] : [],
  }
}

const statuses: Record<string, TaskStatus> = {
  SUCCEEDED: 'succeeded', FAILED: 'failed', CANCELED: 'cancelled', CANCELLED: 'cancelled', QUEUED: 'queued',
}

export function canvasGenerationLogs(nodes: Node[], tasks: Task[]): CanvasLogTask[] {
  const ids = new Set<string>()
  const videos = new Map<string, CanvasLogTask>()
  function collect(key: string, data: Partial<VideoNodeData>, prompt?: string) {
    const { videoTask: remote, videoRun: run, videoStatus, resultPath } = data
    if (remote?.queued) ids.add(remote.id)
    if ((!run?.startedAt || !videoStatus) && !remote?.workbench) return
    const id = remote?.queued ? remote.id : remote
      ? JSON.stringify([remote.workbench ? 'job' : 'remote', remote.providerId, remote.id])
      : JSON.stringify([key, run?.startedAt])
    const status = statuses[videoStatus ?? ''] ?? 'running'
    const startedAt = Math.floor((run?.startedAt ?? 0) / 1000)
    // A failed retry can leave the previous successful file on the node.
    const paths = status === 'succeeded' && resultPath ? [...new Set([resultPath, ...(data.flowVideos ?? [])])] : []
    videos.set(id, {
      id, kind: 'video', status, workbenchId: remote?.workbench ? remote.id : undefined,
      providerId: run?.providerId || remote?.providerId || '', model: run?.model ?? '',
      prompt: prompt ?? '', params: {}, referencePaths: [], resultPaths: paths,
      error: data.videoError ?? null, attempts: 1, createdAt: startedAt, startedAt,
      updatedAt: Math.floor((run?.finishedAt ?? run?.startedAt ?? 0) / 1000),
    })
  }
  for (const node of nodes) {
    if (typeof node.data.lastTaskId === 'string') ids.add(node.data.lastTaskId)
    if (Array.isArray(node.data.taskIds)) {
      for (const id of node.data.taskIds) if (typeof id === 'string') ids.add(id)
    }
    for (const job of (node.data as UploadNodeData).cloneBatch?.jobs ?? []) {
      if (job.taskId) ids.add(job.taskId)
    }
    if (node.type === 'storyboardNode' || node.data.kind === 'batch_gen') {
      for (const screen of (node.data as StoryboardNodeData).screens ?? []) {
        if (screen.taskId) ids.add(screen.taskId)
      }
      for (const sku of (node.data.skuItems as { taskId?: string }[] | undefined) ?? []) {
        if (sku.taskId) ids.add(sku.taskId)
      }
    }
    const data = node.data as Partial<VideoNodeData>
    if (data.videoTask || data.videoRun) collect(node.id, data, data.request)
    const story = node.data.story as StoryboardState | undefined
    for (const mode of Object.values(story?.modes ?? {})) {
      for (const item of mode.items ?? []) {
        if (item.clip) collect(node.id + '/' + item.id, item.clip, item.videoPrompt)
      }
    }
  }
  const logs: CanvasLogTask[] = []
  for (const task of tasks) {
    if (!ids.has(task.id)) continue
    videos.delete(task.id)
    if (!task.canvasLogHidden) logs.push(task)
  }
  return logs.concat([...videos.values()])
}
