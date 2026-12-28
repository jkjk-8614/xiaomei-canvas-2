import { useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import type { StagePicker } from './stageTypes'

const PRIMARY_DEFAULT_WIDTH = 196
const PRIMARY_DEFAULT_HEIGHT = 276
const SUBMENU_RESERVE_WIDTH = 204

export function usePickerPlacement(
  picker: StagePicker | null,
  catalogSize: number,
  stageRef: RefObject<HTMLDivElement | null>,
  pickerPanel: RefObject<HTMLElement | null>,
) {
  const [pickerPanelSize, setPickerPanelSize] = useState({ width: 0, height: 0 })
  const [bounds, setBounds] = useState<DOMRect>()
  useLayoutEffect(() => {
    const panel = pickerPanel.current
    if (!picker || !panel) return
    setBounds(stageRef.current?.getBoundingClientRect())
    const rect = panel.getBoundingClientRect()
    setPickerPanelSize((prev) => Math.abs(prev.width - rect.width) < 0.5 && Math.abs(prev.height - rect.height) < 0.5
      ? prev : { width: rect.width, height: rect.height })
  }, [picker, catalogSize, stageRef, pickerPanel])

  return useMemo(() => {
    if (!picker?.anchor) return undefined
    if (!bounds) return undefined
    const gap = 12
    const width = pickerPanelSize.width || Math.min(PRIMARY_DEFAULT_WIDTH, Math.max(176, bounds.width - gap * 2))
    const height = pickerPanelSize.height || Math.min(PRIMARY_DEFAULT_HEIGHT, Math.max(180, bounds.height - gap * 2))
    const maxHeight = Math.max(0, bounds.height - gap * 2)
    const anchorX = picker.anchor.x - bounds.left
    const anchorY = picker.anchor.y - bounds.top
    // 当画布足够宽时，为一级菜单右侧的二级展开浮层预留空间，避免二级菜单被迫翻转到左侧
    const canReserveRight = bounds.width >= width + SUBMENU_RESERVE_WIDTH + gap * 2
    const maxLeft = canReserveRight
      ? bounds.width - width - SUBMENU_RESERVE_WIDTH - gap
      : bounds.width - width - gap
    let left = anchorX + gap
    if (left > maxLeft) left = Math.min(maxLeft, anchorX - width - gap)
    let top = anchorY + gap
    if (top + Math.min(height, maxHeight) > bounds.height - gap) top = anchorY - Math.min(height, maxHeight) - gap
    left = Math.min(Math.max(gap, left), Math.max(gap, maxLeft))
    top = Math.min(Math.max(gap, top), Math.max(gap, bounds.height - Math.min(height, maxHeight) - gap))
    return { position: 'absolute' as const, left, top, maxHeight }
  }, [picker, bounds, pickerPanelSize.height, pickerPanelSize.width])
}
