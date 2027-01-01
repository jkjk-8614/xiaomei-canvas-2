import { createContext, useCallback } from 'react'
import { useStoreApi, type Connection, type Node } from '@xyflow/react'
import { canvasPorts, canvasUploadItems } from './canvasNodePorts'
import { canvasNodeMinimumSize } from './canvasGraph'
import { LAYER_OUTPUT_MINIMUM } from './canvasDefaults'

export type PickerConnection = {
  nodeId: string
  handleId: string | null
  type: 'source' | 'target'
}

// A group owns one output even when its children are also selected.
export function selectedImageSources(nodes: Node[], from: PickerConnection): PickerConnection[] {
  if (from.type !== 'source' || from.handleId !== 'image') return []
  const selected = nodes.filter(node => node.selected && !node.hidden && !node.parentId)
  if (selected.length < 2 || !selected.some(node => node.id === from.nodeId)) return []
  const images = selected.filter(node => canvasPorts(node).outputs.includes('image'))
  if (images.length < 2 || !images.some(node => node.id === from.nodeId)) return []
  return images.sort((a, b) => Math.round(a.position.y / 90) - Math.round(b.position.y / 90)
    || a.position.x - b.position.x).map(node => ({ nodeId: node.id, handleId: 'image', type: 'source' }))
}

export type MultiResizePatch = {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export type MultiConnectSource = {
  nodeId: string
  handleId: string
  anchorX: number
  anchorY: number
}

export type MultiConnectTargetMatch = {
  targetId: string
  targetTitle: string
  edges: Connection[]
}

const CARD_SNAP_PX = 64
export const CardTargetContext = createContext<{ snapped: boolean; sources: PickerConnection[] }>({ snapped: false, sources: [] })

// Use screen pixels at every zoom level. A direct hit takes precedence over nearby cards.
export function useConnectionCandidates() {
  const store = useStoreApi()
  return useCallback((clientX: number, clientY: number) => {
    const { domNode, nodeLookup, transform: [tx, ty, zoom] } = store.getState()
    const hit = document.elementFromPoint(clientX, clientY)
    if (!hit || !domNode?.contains(hit)) return []
    const direct = hit.closest<HTMLElement>('.react-flow__node')?.dataset.id
    function candidate(id: string) {
      const exact = hit?.closest<HTMLElement>('.react-flow__handle.target')?.dataset.handleid
      const kind = nodeLookup.get(id)?.data.kind
      if (exact || (kind !== 'batch_gen' && kind !== 'one_click_clone')) return { id, preferred: exact }
      // The image rows can wrap. Use their rendered bounds, including at low zoom.
      const card = domNode?.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
      let preferred: string | undefined
      let distance = 12
      const rows = kind === 'one_click_clone' ? '.canvas-image-slots.is-clone > .canvas-image-slot' : '.canvas-batch-slot-row'
      for (const row of card?.querySelectorAll(rows) ?? []) {
        const rect = row.getBoundingClientRect()
        if (!rect.height || clientX > rect.right + 12) continue
        const gap = Math.max(0, rect.top - clientY, clientY - rect.bottom)
        if (gap >= distance) continue
        preferred = row.querySelector<HTMLElement>('.react-flow__handle.target')?.dataset.handleid
        distance = gap
      }
      return { id, preferred }
    }
    if (direct) return [candidate(direct)]
    if (!hit.closest('.react-flow__pane, .react-flow__edge')) return []
    const rect = domNode.getBoundingClientRect()
    const x = (clientX - rect.left - tx) / zoom
    const y = (clientY - rect.top - ty) / zoom
    const nearby: { id: string; distance: number }[] = []
    for (const node of nodeLookup.values()) {
      const { width, height } = node.measured
      if (node.hidden || !width || !height) continue
      const pos = node.internals.positionAbsolute
      const dx = Math.max(0, pos.x - x, x - pos.x - width)
      const dy = Math.max(0, pos.y - y, y - pos.y - height)
      const distance = dx * dx + dy * dy
      if (distance <= (CARD_SNAP_PX / zoom) ** 2) nearby.push({ id: node.id, distance })
    }
    return nearby.sort((a, b) => a.distance - b.distance).map(node => candidate(node.id))
  }, [store])
}

export function selectionNodeMinSize(node: Node): readonly [number, number] {
  if (node.type === 'uploadNode' || node.type === 'assetNode') {
    return canvasUploadItems(node.data).length > 1 ? [160, 120] : [48, 48]
  }
  if (node.type === 'layerOutputNode') return LAYER_OUTPUT_MINIMUM
  if (node.type === 'paintNode' || node.type === 'generatorNode') return [128, 128]
  const defined = canvasNodeMinimumSize(node.data.kind ?? node.type)
  if (defined) return [Math.max(48, defined[0]), Math.max(90, defined[1])]
  return [120, 90]
}
