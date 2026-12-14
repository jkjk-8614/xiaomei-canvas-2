import { useCallback, useRef, type PointerEvent } from 'react'

export function closeDialogOrPopover(target: HTMLElement) {
  const dialog = target.closest('dialog')
  if (dialog?.open) dialog.close()
  else dialog?.hidePopover?.()
}

function isPointerOutside(
  event: Pick<PointerEvent, 'clientX' | 'clientY'>,
  element: HTMLElement,
): boolean {
  const rect = element.getBoundingClientRect()
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
}

export function dismissOnMouseLeave(anchor: HTMLElement, panel: HTMLDialogElement) {
  const doc = panel.ownerDocument
  let timer: ReturnType<typeof setTimeout> | undefined

  // 浮层缩小时也会触发 pointerleave，只有鼠标实际移动时才判断是否离开。
  function handlePointer(event: globalThis.PointerEvent) {
    if (event.pointerType !== 'mouse') return
    // showModal 的遮罩也把指针事件发给 dialog，不能只按事件目标判断。
    if (event.type === 'pointermove' && (!isPointerOutside(event, panel) || !isPointerOutside(event, anchor))) {
      clearTimeout(timer)
      timer = undefined
    } else if (timer === undefined) {
      // 允许鼠标跨过按钮与浮层之间的间隙。
      timer = setTimeout(() => closeDialogOrPopover(panel), 200)
    }
  }

  doc.addEventListener('pointermove', handlePointer, { capture: true })
  doc.documentElement.addEventListener('pointerleave', handlePointer)
  return () => {
    clearTimeout(timer)
    doc.removeEventListener('pointermove', handlePointer, { capture: true })
    doc.documentElement.removeEventListener('pointerleave', handlePointer)
  }
}

export function useDialogLightDismiss() {
  const pressedOutside = useRef(false)

  const onPointerDown = useCallback((event: PointerEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype) return
    pressedOutside.current = isPointerOutside(event, event.currentTarget)
  }, [])

  const onPointerUp = useCallback((event: PointerEvent<HTMLDialogElement>) => {
    if ('closedBy' in HTMLDialogElement.prototype) return
    if (pressedOutside.current && isPointerOutside(event, event.currentTarget)) {
      event.currentTarget.close()
    }
    pressedOutside.current = false
  }, [])

  return { onPointerDown, onPointerUp }
}
