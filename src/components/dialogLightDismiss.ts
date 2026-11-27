import { useCallback, useRef, type PointerEvent } from 'react'

export function closeDialogOrPopover(target: HTMLElement) {
  const dialog = target.closest('dialog')
  if (dialog?.open) dialog.close()
  else dialog?.hidePopover?.()
}

function isPointerOutsideDialog(
  event: PointerEvent<HTMLDialogElement>,
  dialog: HTMLDialogElement,
): boolean {
  const rect = dialog.getBoundingClientRect()
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
}

export function useDialogLightDismiss() {
  const pressedOutside = useRef(false)

  const onPointerDown = useCallback((event: PointerEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype) return
    pressedOutside.current = isPointerOutsideDialog(event, event.currentTarget)
  }, [])

  const onPointerUp = useCallback((event: PointerEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype) return
    if (pressedOutside.current && isPointerOutsideDialog(event, event.currentTarget)) {
      event.currentTarget.close()
    }
    pressedOutside.current = false
  }, [])

  return { onPointerDown, onPointerUp }
}
