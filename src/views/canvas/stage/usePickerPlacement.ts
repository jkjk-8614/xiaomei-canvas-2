import { useLayoutEffect, useMemo, useState, type RefObject } from 'react'
import type { StagePicker } from './stageTypes'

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
    const gap = 10
    const width = pickerPanelSize.width || Math.min(698, Math.max(240, bounds.width - gap * 2))
    const height = pickerPanelSize.height || Math.min(640, Math.max(240, bounds.height - gap * 2))
    const maxHeight = Math.max(0, bounds.height - gap * 2)
    const anchorX = picker.anchor.x - bounds.left
    const anchorY = picker.anchor.y - bounds.top
    let left = anchorX + gap
    if (left + width > bounds.width - gap) left = anchorX - width - gap
    let top = anchorY + gap
    if (top + Math.min(height, maxHeight) > bounds.height - gap) top = anchorY - Math.min(height, maxHeight) - gap
    left = Math.min(Math.max(gap, left), Math.max(gap, bounds.width - width - gap))
    top = Math.min(Math.max(gap, top), Math.max(gap, bounds.height - Math.min(height, maxHeight) - gap))
    return { position: 'absolute' as const, left, top, maxHeight }
  }, [picker, bounds, pickerPanelSize.height, pickerPanelSize.width])
}
