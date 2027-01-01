import { useState } from 'react'
import { useWorkbench } from '../../../store'
import type { PaintProgressState } from './paintProgressState'

export function PaintProgressPanel({ progress, count = 1, completed = 0 }: { progress: PaintProgressState; count?: number; completed?: number }) {
  const label = completed ? '已生成 ' + completed + '/' + count + ' 张' : count > 1 && progress.taskId ? progress.label + ' · ' + count + ' 张' : progress.label
  const cancelTask = useWorkbench(state => state.cancelTask)
  const [cancellingId, setCancellingId] = useState<string>()
  const cancelling = Boolean(progress.taskId && cancellingId === progress.taskId)

  async function handleCancel() {
    if (!progress.taskId || cancelling) return
    const targetId = progress.taskId
    setCancellingId(targetId)
    try {
      await cancelTask(targetId)
    } finally {
      setCancellingId(current => (current === targetId ? undefined : current))
    }
  }

  return (
    <div className={completed ? "canvas-paint-progress has-results" : "canvas-paint-progress"} data-paint-progress-phase={progress.phase}>
      {!completed && count > 1 && <div className="paint-pending-images" aria-hidden="true"
        style={{ gridTemplateColumns: `repeat(${Math.min(count, 4)}, minmax(0, 1fr))` }}>
        {Array.from({ length: Math.min(count, 16) }, (_, index) => <span key={index}>{index + 1}</span>)}
      </div>}
      {!completed && <div className="canvas-paint-progress-time" role="timer" aria-label="已用时间">
        <time dateTime={`PT${progress.elapsedSec}S`}>{progress.elapsedLabel}</time>
      </div>}
      <div className="canvas-paint-progress-label" role="status" title={label}>
        {label}
      </div>

      {progress.taskId && (
        <button
          type="button"
          className="canvas-paint-progress-cancel nodrag nopan"
          disabled={cancelling}
          onClick={event => {
            event.stopPropagation()
            void handleCancel()
          }}
        >
          {cancelling ? '取消中…' : '取消生图'}
        </button>
      )}
    </div>
  )
}
