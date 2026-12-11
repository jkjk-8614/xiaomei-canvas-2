import {
  useEffect,
  useRef,
  type CSSProperties,
  type MouseEventHandler,
  type PointerEvent,
  type PointerEventHandler,
} from 'react'

const MAGNETIC_X_FACTOR = 0.32
const MAGNETIC_Y_FACTOR = 0.35

function prefersReducedMotion() {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export type CanvasMagneticAddButtonProps = {
  ariaLabel: string
  title?: string
  buttonClassName?: string
  zoneClassName?: string
  zoneStyle?: CSSProperties
  dragging?: boolean
  onClick?: MouseEventHandler<HTMLButtonElement>
  onPointerDown?: PointerEventHandler<HTMLButtonElement>
  onPointerMove?: PointerEventHandler<HTMLButtonElement>
  onPointerUp?: PointerEventHandler<HTMLButtonElement>
  onPointerCancel?: PointerEventHandler<HTMLButtonElement>
}

export function CanvasMagneticAddButton({
  ariaLabel,
  title,
  buttonClassName = 'canvas-output-add',
  zoneClassName,
  zoneStyle,
  dragging = false,
  onClick,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: CanvasMagneticAddButtonProps) {
  const zoneRef = useRef<HTMLSpanElement>(null)
  const reducedMotionRef = useRef(prefersReducedMotion())

  function resetOffset() {
    const zone = zoneRef.current
    if (!zone) return
    zone.style.setProperty('--magnetic-x', '0px')
    zone.style.setProperty('--magnetic-y', '0px')
    delete zone.dataset.magneticActive
  }

  useEffect(() => {
    if (dragging) resetOffset()
  }, [dragging])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => {
      reducedMotionRef.current = media.matches
      if (media.matches) resetOffset()
    }
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  function handlePointerDown(event: PointerEvent<HTMLSpanElement>) {
    if (event.pointerType === 'touch') resetOffset()
  }

  function handlePointerMove(event: PointerEvent<HTMLSpanElement>) {
    if (dragging || event.pointerType === 'touch' || reducedMotionRef.current) return
    const zone = zoneRef.current
    if (!zone) return
    const rect = zone.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const scaleX = zone.offsetWidth > 0 ? rect.width / zone.offsetWidth : 1
    const scaleY = zone.offsetHeight > 0 ? rect.height / zone.offsetHeight : 1
    const offsetX = (event.clientX - (rect.left + rect.width / 2)) / scaleX
    const offsetY = (event.clientY - (rect.top + rect.height / 2)) / scaleY
    zone.style.setProperty('--magnetic-x', `${(offsetX * MAGNETIC_X_FACTOR).toFixed(2)}px`)
    zone.style.setProperty('--magnetic-y', `${(offsetY * MAGNETIC_Y_FACTOR).toFixed(2)}px`)
    zone.dataset.magneticActive = 'true'
  }

  return (
    <span
      ref={zoneRef}
      className={`canvas-magnetic-zone nodrag nopan${zoneClassName ? ` ${zoneClassName}` : ''}`}
      style={zoneStyle}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerLeave={resetOffset}
      onPointerCancel={resetOffset}
    >
      <span className="canvas-magnetic-inner">
        <button
          type="button"
          className={`${buttonClassName} nodrag nopan`}
          aria-label={ariaLabel}
          title={title ?? '拖出连线，或单击添加下游节点'}
          onClick={onClick}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
        >
          +
        </button>
      </span>
    </span>
  )
}
