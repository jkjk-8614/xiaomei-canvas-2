import { type Task } from '../../../types'
import { type PaintNodeData } from '../graph/nodeTypes'

export function retouchSubmissionErrorOf(data: Pick<PaintNodeData, 'running' | 'retouchRunId' | 'retouchSubmissionError' | 'lastTaskId'>) {
  if (data.running || !data.retouchRunId) return
  return data.retouchSubmissionError || (!data.lastTaskId ? '未能确认精修任务已提交，请重试' : undefined)
}

export function paintSubmissionError(data: PaintNodeData) {
  if (data.running) return
  if (data.canvasExpansion) return data.expansionSubmissionError || (!data.lastTaskId ? '未能确认扩图任务已提交，请重试' : undefined)
  return data.paintSubmissionError || retouchSubmissionErrorOf(data)
}

export function paintFailureStatus(task?: Task) {
  const label = task?.status === 'cancelled' ? '已取消' : '运行失败'
  if (task?.startedAt == null) return label
  const elapsed = Math.max(0, task.updatedAt - task.startedAt)
  const minutes = elapsed >= 60 ? `${Math.floor(elapsed / 60)}分` : ''
  return `${label} · ${minutes}${elapsed % 60}秒`
}
