import { useMemo } from 'react'
import { useCanvasVideoNodeState } from './useCanvasVideoNodeState'
import { useVideoPrompt } from './useVideoPrompt'
import { useVideoSubmission } from './useVideoSubmission'
import { type VideoNodeData } from './videoModel'
import type { StoryboardItem } from './storyboard/types'
import type { useStoryboard } from './useStoryboard'

type Controller = ReturnType<typeof useStoryboard>
// Reuse the ordinary video node's adapters and polling, without registering a second graph runner.
export function ClipRunner({ id, row, c }: { id: string; row: StoryboardItem; c: Controller }) {
  // Story normalization recreates nested objects when another shot finishes.
  // Keep polling this job on its existing timer across unrelated row changes.
  const { id: taskId, providerId, queued, workbench, signature } = row.clip?.videoTask ?? {}
  const { startedAt, finishedAt, model, providerId: runProvider } = row.clip?.videoRun ?? {}
  const videoTask = useMemo(() => taskId && providerId
    ? { id: taskId, providerId, queued, workbench, signature } : null, [taskId, providerId, queued, workbench, signature])
  const videoRun = useMemo(() => startedAt && model
    ? { startedAt, finishedAt, model, providerId: runProvider } : undefined, [startedAt, finishedAt, model, runProvider])
  const data: VideoNodeData = {
    title: row.title, connected: {}, ...row.clip, videoTask, videoRun,
    onChange: (_, patch) => {
      const current = c.latest.current.modes[c.state.mode].items.find(item => item.id === row.id)
      if (!current) return
      const clip = { ...current.clip, ...patch }
      c.change(row.id, { clip }, false)
    },
  }
  const canvasVideoNodeState = useCanvasVideoNodeState({ id, data, selected: true })
  const videoPrompt = useVideoPrompt({ id, data, canvasVideoNodeState })
  const video = useVideoSubmission({ canvasVideoNodeState, data, videoPrompt })
  return <div className="sw-running">{row.title} · {videoPrompt.running ? videoPrompt.status : '正在提交'}
    {videoPrompt.queryError && <button onClick={video.resumeQuery} title={videoPrompt.queryError}>重新查询</button>}
    <button onClick={() => void video.cancelActiveTask()}>取消</button>
  </div>
}
