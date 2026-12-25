import { useEffect, useState, type ReactNode } from 'react'
import { Handle, Position } from '@xyflow/react'
import { api } from '../../../api'
import { IconPlus, IconX } from '../../../components/NavIcons'
import { fileName } from '../graph/canvasNodePorts'
import { NodeError, NodeImage, type PickCanvasImages } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { formatChatElapsed } from '../chat/canvasChatUtils'

export function BatchCompactNumber({ label, value, min, max, step = 1, disabled, onChange }: {
  label: string; value: number; min: number; max?: number; step?: number; disabled?: boolean; onChange: (value: number) => void
}) {
  const [draft, setDraft] = useState<string>()
  return (
    <input
      type="number"
      className="canvas-batch-compact-num"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      value={draft ?? value}
      onChange={event => {
        setDraft(event.currentTarget.value)
        const next = event.currentTarget.valueAsNumber
        if (Number.isFinite(next) && event.currentTarget.validity.valid) onChange(next)
      }}
      onBlur={() => setDraft(undefined)}
    />
  )
}

export function BatchImageSlotRow({
  slotKey,
  label,
  linkedPaths,
  localPaths,
  locked,
  canDragImage,
  trailing,
  onPickCanvasImages,
  onChangeLocal,
}: {
  slotKey: string
  label: string
  linkedPaths: string[]
  localPaths: string[]
  locked: boolean
  canDragImage?: boolean
  trailing?: ReactNode
  onPickCanvasImages?: PickCanvasImages
  onChangeLocal: (paths: string[]) => void
}) {
  const action = useNodeAction()
  const isLinked = linkedPaths.length > 0
  const paths = isLinked ? linkedPaths : localPaths

  function handleAdd() {
    if (locked || isLinked) return
    if (onPickCanvasImages) {
      onPickCanvasImages(localPaths, 20, onChangeLocal)
      return
    }
    void action.run(async () => {
      const picked = await api.pickImageFiles(true)
      if (picked.length) onChangeLocal([...new Set([...localPaths, ...picked])])
    })
  }

  return (
    <div className="canvas-batch-slot-row">
      <Handle
        id={slotKey}
        type="target"
        position={Position.Left}
        title={`连接${label}`}
        className="xm-handle canvas-batch-inline-port"
      />
      <div className="canvas-batch-slot-label">
        <strong>{label}</strong>
        <small>{isLinked ? `已连 ${paths.length}` : `${paths.length} 张`}</small>
      </div>
      <div className="canvas-batch-slot-items">
        {paths.map((path, index) => (
          <div className="canvas-batch-slot-thumb" key={`${path}-${index}`} title={fileName(path)}>
            <NodeImage path={path} label={`${label} ${index + 1}`} canDrag={canDragImage} thumbnail />
            {!isLinked && !locked && (
              <button
                type="button"
                className="canvas-batch-slot-thumb-remove"
                aria-label={`移除${label} ${index + 1}`}
                onClick={() => onChangeLocal(localPaths.filter((_, i) => i !== index))}
              >
                <IconX size={9} />
              </button>
            )}
          </div>
        ))}
        {!isLinked && (
          <button
            type="button"
            className="canvas-batch-add-tile"
            aria-label={`添加${label}`}
            title={`添加${label}`}
            disabled={locked || action.busy}
            onClick={handleAdd}
          >
            <IconPlus size={14} />
          </button>
        )}
      </div>
      {trailing && <div className="canvas-batch-slot-trailing">{trailing}</div>}
      <NodeError error={action.error} />
    </div>
  )
}

export function BatchPlanElapsed({ startedAt }: { startedAt: number }) {
  const [seconds, setSeconds] = useState(() => Math.floor((performance.now() - startedAt) / 1000))
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(Math.floor((performance.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])
  return <time dateTime={`PT${seconds}S`}>{formatChatElapsed(seconds)}</time>
}
