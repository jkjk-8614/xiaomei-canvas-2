import { createContext } from 'react'
import type { Viewport } from '@xyflow/react'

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

// Keep ordinary graphs stable through navigation. Offscreen image surfaces use
// content-visibility and lazy loading. Very large graphs also need a DOM bound.
export function shouldCullCanvasNodes(nodeCount: number) {
  return nodeCount > 150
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
