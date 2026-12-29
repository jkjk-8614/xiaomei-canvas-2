import type { CanvasProject } from '../../types'

export type CanvasSelection = {
  canvases: CanvasProject[]
  selectedCanvasId: string
  onSelectCanvasId: (id: string) => void
  sendingToCanvas: boolean
}

export function CommerceCanvasSelect({
  label, canvases, selectedCanvasId, onSelectCanvasId, sendingToCanvas,
}: CanvasSelection & { label: string }) {
  return (
    <label className="cxm-canvas-select-wrap">
      <span>{label}</span>
      <select
        aria-label="选择目标画布"
        className="cxm-canvas-select"
        value={selectedCanvasId}
        disabled={canvases.length === 0 || sendingToCanvas}
        onChange={(event) => onSelectCanvasId(event.target.value)}
      >
        {canvases.length === 0 ? (
          <option value="">自动新建商品画布</option>
        ) : (
          canvases.map((c) => (
            <option key={c.id} value={c.id}>{c.title}</option>
          ))
        )}
      </select>
    </label>
  )
}
