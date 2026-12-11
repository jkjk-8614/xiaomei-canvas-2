import { useState } from 'react'
import { useWorkbench } from '../store'
import type { PaintProgressState } from './paintProgressState'

export function PaintProgressPanel({
  progress,
  variant = 'stage',
}: {
  progress: PaintProgressState
  variant?: 'stage' | 'result' | 'render-card'
}) {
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
    <div
      className={`canvas-paint-progress is-${variant}`}
      data-paint-progress-phase={progress.phase}
    >
      {variant === 'result' && <span className="canvas-activity-border" aria-hidden="true" />}
      <div className="canvas-paint-progress-info">
        <div className="canvas-paint-progress-time" role="timer" aria-label="已用时间">
          <time dateTime={`PT${progress.elapsedSec}S`}>{progress.elapsedLabel}</time>
        </div>
        <div className="canvas-paint-progress-label" role="status" title={progress.label}>
          {progress.label}
        </div>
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
