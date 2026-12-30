import { useId, useRef } from 'react'
import { closeDialogOrPopover, useDialogLightDismiss } from '../../../components/dialogLightDismiss'
import { IconImageTool } from '../../../components/NavIcons'
import type { CanvasArrangement } from './groupLayout'

const options = [
  ['grid', '宫格排列'],
  ['horizontal', '水平排列'],
  ['vertical', '垂直排列'],
] as const

export function CanvasArrangeMenu({ label, disabled, onArrange }: {
  label: string
  disabled?: boolean
  onArrange: (mode: CanvasArrangement) => void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const nativePopover = typeof HTMLElement.prototype.showPopover === 'function'

  function positionMenu() {
    const menu = panel.current
    if (!menu || !trigger.current || !menu.offsetWidth) return
    const anchor = trigger.current.getBoundingClientRect()
    const above = anchor.top - menu.offsetHeight - 6
    menu.style.left = Math.max(8, Math.min(anchor.left, innerWidth - menu.offsetWidth - 8)) + 'px'
    menu.style.top = (above >= 8 ? above : anchor.bottom + 6) + 'px'
  }

  return <>
    <button ref={trigger} type="button" disabled={disabled} aria-haspopup="dialog"
      popoverTarget={nativePopover ? id : undefined}
      onClick={() => {
        if (nativePopover) return
        panel.current?.showModal()
        positionMenu()
      }}>
      <IconImageTool tool="grid" size={13} />{label}
    </button>
    <dialog ref={panel} id={id} popover={nativePopover ? 'auto' : undefined}
      className="canvas-arrange-menu nodrag nopan nowheel" aria-label="排列方式"
      closedby="any" {...lightDismiss} onToggle={positionMenu}>
      {options.map(([mode, title]) => <button key={mode} type="button" onClick={event => {
        closeDialogOrPopover(event.currentTarget)
        onArrange(mode)
      }}>
        {mode === 'grid' ? <IconImageTool tool="grid" size={14} /> :
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"
            aria-hidden="true" style={{ rotate: mode === 'vertical' ? '90deg' : undefined }}>
            <rect x="1" y="5" width="3" height="6" rx="1" />
            <rect x="6.5" y="2" width="3" height="12" rx="1" />
            <rect x="12" y="5" width="3" height="6" rx="1" />
          </svg>}
        {title}
      </button>)}
    </dialog>
  </>
}
