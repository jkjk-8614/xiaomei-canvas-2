import { useCallback, useRef } from 'react'
import { NodeResizeControl, useReactFlow } from '@xyflow/react'

export interface CanvasNodeResizeData {
  onFirstResize?: () => void
  onSizeChange?: (id: string, width: number, height: number) => void
  cardSized?: boolean
}

export function CanvasNodeResize({ id, minimum, onFirstChange, onSizeChange, horizontal }: {
  id: string
  minimum: readonly [number, number]
  onFirstChange: () => void
  onSizeChange: (id: string, width: number, height: number) => void
  horizontal?: boolean
}) {
  const flow = useReactFlow()
  const started = useRef(false)
  const start = useCallback(() => { started.current = false }, [])
  const resize = useCallback(() => {
    if (started.current) return
    started.current = true
    onFirstChange()
  }, [onFirstChange])
  const [minWidth, minHeight] = minimum

  return <NodeResizeControl position="bottom-right" autoScale={false}
    className="canvas-node-resize-control nodrag nopan" minWidth={minWidth} minHeight={minHeight}
    resizeDirection={horizontal ? 'horizontal' : undefined}
    onResizeStart={start} onResize={resize}>
    <button type="button" className="canvas-node-size-grip" aria-label="调整节点大小"
      title={horizontal ? '拖动右下角，也可用左右方向键调整宽度' : '拖动右下角，也可用方向键调整大小'}
      onKeyDown={event => {
        const offsets: Record<string, readonly [number, number]> = {
          ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16],
        }
        const offset = offsets[event.key]
        if (!offset) return
        event.preventDefault()
        event.stopPropagation()
        const measured = flow.getNode(id)?.measured
        if (!measured?.width || !measured.height) return
        const width = Math.max(minWidth, Math.round(measured.width + offset[0]))
        const height = horizontal ? measured.height : Math.max(minHeight, Math.round(measured.height + offset[1]))
        if (width !== measured.width || height !== measured.height) onSizeChange(id, width, height)
      }}>
      <span aria-hidden="true" />
    </button>
  </NodeResizeControl>
}
