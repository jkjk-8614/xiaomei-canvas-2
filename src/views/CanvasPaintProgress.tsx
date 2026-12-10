import { useState } from 'react'
import { useWorkbench } from '../store'
import type { PaintProgressState } from './paintProgressState'

export function PaintRunButtonSpinner({ label }: { label?: string }) {
  return <span className="paint-btn-spinner" aria-hidden="true" title={label} />
}

export function PaintProgressPanel({
  progress,
  variant = 'stage',
}: {
  progress: PaintProgressState
  variant?: 'stage' | 'overlay' | 'render-card'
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
      <div className="canvas-paint-progress-time" role="timer" aria-label="已用时间">
        <time dateTime={`PT${progress.elapsedSec}S`}>{progress.elapsedLabel}</time>
      </div>

      <span className="canvas-paint-progress-label" role="status">
        {progress.label}
      </span>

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
          {cancelling ? '取消中…' : '取消'}
        </button>
      )}
    </div>
  )
}
