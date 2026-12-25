import type { Edge, Node } from '@xyflow/react'

export type ScreenInputEdge = Edge & { screenInputPath?: string; commerceInput?: boolean }

export interface CanvasGraph {
  nodes: Node[]
  edges: Edge[]
}
