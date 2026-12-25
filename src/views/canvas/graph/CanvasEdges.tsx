import { memo, useContext } from 'react'
import {
  BaseEdge, EdgeLabelRenderer, getBezierPath, getStraightPath, type ConnectionLineComponentProps, type Edge,
  type EdgeProps,
} from '@xyflow/react'
import { CardTargetContext } from './selectionGeometry'

export const RemovableEdge = memo(function RemovableEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  markerEnd,
  data,
}: EdgeProps<Edge<{ onRemove: (edgeId: string) => void; dragging: boolean; offset?: number }>>) {
  const endpoints = { sourceX, sourceY, targetX, targetY }
  const offset = data?.offset ?? 0
  const bend = Math.max(60, (targetX - sourceX) / 2)
  const [edgePath, labelX, labelY] = offset
    ? [`M${sourceX},${sourceY} C${sourceX + bend},${sourceY + offset} ${targetX - bend},${targetY + offset} ${targetX},${targetY}`,
      (sourceX + targetX) / 2, (sourceY + targetY) / 2 + offset * 0.75]
    : data?.dragging
    ? getStraightPath(endpoints)
    : getBezierPath({ ...endpoints, sourcePosition, targetPosition })

  return (
    <>
      <BaseEdge path={edgePath} markerEnd={markerEnd} style={style} />
      <EdgeLabelRenderer>
        <button
          type="button"
          className="edge-remove-btn nodrag nopan"
          data-edge-id={id}
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
          }}
          title="断开连线"
          onClick={(e) => {
            e.stopPropagation()
            data?.onRemove(id)
          }}
        >
          ×
        </button>
      </EdgeLabelRenderer>
    </>
  )
})

export function CanvasConnectionLine({ fromX, fromY, fromPosition, toX, toY, toPosition, connectionStatus }: ConnectionLineComponentProps) {
  const hasCardTarget = useContext(CardTargetContext)
  const [path] = getBezierPath({ sourceX: fromX, sourceY: fromY, sourcePosition: fromPosition,
    targetX: toX, targetY: toY, targetPosition: toPosition })
  const snapped = connectionStatus === 'valid' || hasCardTarget
  return <g className="canvas-connection-preview" aria-hidden="true">
    <path d={path} className={`react-flow__connection-path${snapped ? ' is-snapped' : ''}`} />
    {!snapped && <g transform={`translate(${toX}, ${toY})`}>
      <circle r={6} />
      <path d="M -2.5 0 H 2.5 M 0 -2.5 V 2.5" />
    </g>}
  </g>
}
