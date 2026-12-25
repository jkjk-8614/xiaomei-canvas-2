import { memo } from 'react'
import { IconCanvas } from '../../../components/NavIcons'
import type { CanvasProject } from '../../../types'
import { canvasNodePosition, formatCanvasDate, readCanvasGraph, type CanvasGraph } from '../graph/canvasGraph'

function previewGraph(json: string) {
  try {
    return readCanvasGraph(json)
  } catch {
    return undefined
  }
}

function nodeSize(value: unknown, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback
}

function CanvasThumbnail({ graph }: { graph?: CanvasGraph }) {
  const empty = <span className="workspace-thumbnail workspace-thumbnail-empty" aria-hidden="true"><IconCanvas size={20} /></span>
  if (!graph?.nodes.length) return empty

  const nodes = graph.nodes.slice(0, 64).map((node) => {
    const position = canvasNodePosition(node, graph.nodes)
    const width = nodeSize(node.width ?? node.style?.width, 220)
    const height = nodeSize(node.height ?? node.style?.height, 116)
    return { ...position, id: node.id, type: node.type, width, height }
  }).filter((node) => Number.isFinite(node.x + node.width) && Number.isFinite(node.y + node.height))

  if (!nodes.length) return empty

  const byId = new Map(nodes.map((node) => [node.id, node]))
  const edges = graph.edges.filter((edge) => byId.has(edge.source) && byId.has(edge.target)).slice(0, 96)
  const left = Math.min(...nodes.map((node) => node.x))
  const top = Math.min(...nodes.map((node) => node.y))
  const width = Math.max(...nodes.map((node) => node.x + node.width)) - left
  const height = Math.max(...nodes.map((node) => node.y + node.height)) - top
  const padding = Math.max(width, height, 200) * 0.16
  const viewBox = [left - padding, top - padding, width + padding * 2, height + padding * 2]
  if (viewBox.some((value) => !Number.isFinite(value))) return empty

  return (
    <span className="workspace-thumbnail" aria-hidden="true">
      <svg viewBox={viewBox.join(' ')}>
        {nodes.filter((node) => node.type === 'group').map((node) => (
          <rect key={node.id} className="workspace-mini-group" x={node.x} y={node.y} width={node.width} height={node.height} rx={12} />
        ))}
        {edges.map((edge) => {
          const source = byId.get(edge.source)!
          const target = byId.get(edge.target)!
          const x = source.x + source.width
          const y = source.y + source.height / 2
          const targetY = target.y + target.height / 2
          const bend = Math.max(24, Math.abs(target.x - x) / 2)
          return <path key={edge.id} className="workspace-mini-edge" d={`M${x} ${y} C${x + bend} ${y} ${target.x - bend} ${targetY} ${target.x} ${targetY}`} />
        })}
        {nodes.filter((node) => node.type !== 'group').map((node) => (
          <g key={node.id} transform={`translate(${node.x} ${node.y})`}>
            <rect className="workspace-mini-node" width={node.width} height={node.height} rx={8} />
            <rect className="workspace-mini-header" x={node.width * .08} y={node.height * .14} width={node.width * .35} height={node.height * .08} rx={3} />
            <rect className="workspace-mini-body" x={node.width * .08} y={node.height * .33} width={node.width * .84} height={node.height * .52} rx={4} />
          </g>
        ))}
      </svg>
    </span>
  )
}

export const CanvasCardContent = memo(function CanvasCardContent({ canvas, project, timestamp = canvas.updatedAt }: {
  canvas: CanvasProject
  project?: string
  timestamp?: number
}) {
  const graph = previewGraph(canvas.graphJson)
  return <>
    <CanvasThumbnail graph={graph} />
    <strong className="workspace-tile-title">{canvas.title}</strong>
    <small className="workspace-tile-meta">
      {project ? <span title={project}>{project}</span> : `${graph?.nodes.length ?? 0} 节点`} · {formatCanvasDate(timestamp)}
    </small>
  </>
})

export const CanvasProjectCover = memo(function CanvasProjectCover({ graphJson, stacked }: {
  graphJson?: string
  stacked: boolean
}) {
  return (
    <span className="workspace-project-cover" aria-hidden="true">
      <span className="workspace-project-back" />
      {stacked && <span className="workspace-project-sheet" />}
      {graphJson !== undefined && <CanvasThumbnail graph={previewGraph(graphJson)} />}
      <span className="workspace-project-front" />
    </span>
  )
})
