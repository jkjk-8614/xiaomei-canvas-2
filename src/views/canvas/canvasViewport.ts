import { createContext } from 'react'
import type { Node, Viewport } from '@xyflow/react'

export interface CanvasInitialViewportHint {
  zoom: number
  transform?: readonly [number, number, number]
  readyRef: { current: boolean }
}

// 首帧子节点挂载早于 React Flow 将 defaultViewport/fitView 同步到内部 store，
// 通过该上下文提供初始视口提示，避免首帧误按 zoom=1 批量拉取高清预览图。
export const CanvasInitialViewportContext = createContext<CanvasInitialViewportHint | null>(null)

export const MIN_CANVAS_ZOOM = 0.01
export const MAX_CANVAS_ZOOM = 4

export function shouldCullCanvasNodes(nodes: readonly Pick<Node, 'data' | 'hidden'>[]) {
  // React Flow measures only the main card. A movable batch overview can
  // fill the viewport even when its owning card is entirely offscreen.
  return nodes.length > 150 && !nodes.some(({ hidden, data }) =>
    !hidden && data.kind === 'batch_gen' && data.batchOverviewOpen !== false)
}

const key = (id: string) => `xiaomei-canvas-viewport:${id}`

export function readCanvasViewport(id: string): Viewport | undefined {
  try {
    const { x, y, zoom } = JSON.parse(localStorage.getItem(key(id)) ?? '{}')
    if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(zoom)
      && zoom >= MIN_CANVAS_ZOOM && zoom <= MAX_CANVAS_ZOOM) {
      return { x, y, zoom }
    }
  } catch {
    // Fall back to fitting the graph if storage is unavailable or corrupt.
  }
}

export function rememberCanvasViewport(id: string, viewport: Viewport) {
  try {
    localStorage.setItem(key(id), JSON.stringify(viewport))
  } catch {
    // Storage failures should never interrupt navigation.
  }
}
