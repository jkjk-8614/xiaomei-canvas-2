import { type Edge, type Node } from '@xyflow/react'
import { linkedGalleryPaths, portType } from './canvasNodePorts'
import { type CanvasGraph, type ScreenInputEdge } from './canvasGraph'
import { collectOutputImages } from '../batch/batchOutputs'

// One snapshot per image, even when several images came from the same gallery.
export function screenInputEdges(graph: CanvasGraph, paths: Map<string, string[]>, batch: Node, target: string, images: string[], result?: string) {
  const origins = new Map<string, Edge>()
  for (const edge of graph.edges) {
    if (edge.target !== batch.id || edge.sourceHandle === 'archive' || edge.targetHandle === 'archive') continue
    const port = portType(edge.sourceHandle) ?? 'image'
    if (port !== 'image' && port !== 'mixed') continue
    const source = graph.nodes.find(node => node.id === edge.source)
    if (!source) continue
    const outputs = linkedGalleryPaths(source, batch) ?? collectOutputImages(source, graph.nodes, graph.edges, paths)
    for (const path of outputs) if (!origins.has(path)) origins.set(path, edge)
  }
  return [...new Set(images.map(path => path.trim()).filter(Boolean))].map((path): ScreenInputEdge => {
    const origin = path === result ? undefined : origins.get(path)
    return {
      id: crypto.randomUUID(), type: 'removable', screenInputPath: path,
      source: origin?.source ?? batch.id, sourceHandle: origin ? origin.sourceHandle : 'archive',
      target, targetHandle: 'archive',
    }
  })
}
