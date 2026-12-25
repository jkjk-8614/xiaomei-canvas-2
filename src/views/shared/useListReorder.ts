import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'

export interface VerticalReorderOptions {
  /** 当前可见项的有序键列表 */
  keys: readonly string[]
  /** 某项被移动到目标索引时回调 */
  onMove: (fromIndex: number, toIndex: number) => void
  /** 获取可读名称用于屏幕阅读器播报 */
  getLabel: (key: string) => string
  /** 可选：禁用拖拽（例如正在提交请求时） */
  disabled?: boolean
}

interface DragSession {
  key: string
  fromIndex: number
  pointerId: number
  startX: number
  startY: number
  lastClientX: number
  lastClientY: number
  active: boolean
  captureEl: HTMLElement | null
}

const DRAG_THRESHOLD_PX = 6
const MAX_AUTO_SCROLL_PX_PER_SEC = 480

/**
 * 单轴纵向列表指针 + 键盘拖拽重排 Hook。
 * - 使用 DOM 布局几何中点与 `data-drop` fixed 插入线，不在拖拽途中重排 DOM（零抖动）
 * - 拖拽激活时屏蔽同次 click 事件，支持边缘自动滚屏、Escape 取消与 Alt+方向键移动
 */
export function useVerticalListReorder({
  keys,
  onMove,
  getLabel,
  disabled = false,
}: VerticalReorderOptions) {
  const listRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragSession | null>(null)
  const suppressClickRef = useRef(false)
  const dropIndexRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)
  const lastFrameRef = useRef(0)
  const restoreFocusKeyRef = useRef<string | null>(null)
  const keysRef = useRef(keys)
  const onMoveRef = useRef(onMove)
  const getLabelRef = useRef(getLabel)

  const [draggingKey, setDraggingKey] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')

  useEffect(() => {
    keysRef.current = keys
    onMoveRef.current = onMove
    getLabelRef.current = getLabel
  })

  const setListEl = useCallback((el: HTMLDivElement | null) => {
    listRef.current = el
  }, [])

  function clearDropMarker() {
    dropIndexRef.current = null
    const container = listRef.current
    if (!container) return
    container.removeAttribute('data-drop')
    container.style.removeProperty('--drop-x')
    container.style.removeProperty('--drop-y')
    container.style.removeProperty('--drop-w')
    container.style.removeProperty('--drop-h')
  }

  function stopAutoScroll() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
    lastFrameRef.current = 0
  }

  function endDragVisuals() {
    stopAutoScroll()
    clearDropMarker()
    document.documentElement.classList.remove('pgb-dragging-cursor')
    setDraggingKey(null)
  }

  function updateDropTarget(clientY: number) {
    const container = listRef.current
    const drag = dragRef.current
    if (!container || !drag || !drag.active) return

    const items = Array.from(container.querySelectorAll<HTMLElement>('[data-reorder-key]'))
    if (items.length < 2) {
      clearDropMarker()
      return
    }

    const containerRect = container.getBoundingClientRect()
    const clampedY = Math.max(containerRect.top, Math.min(containerRect.bottom, clientY))

    let insertBefore = items.length
    for (let i = 0; i < items.length; i += 1) {
      const rect = items[i].getBoundingClientRect()
      if (clampedY < rect.top + rect.height / 2) {
        insertBefore = i
        break
      }
    }

    // 落回原位属于无变化操作，不显示插入指示线
    if (insertBefore === drag.fromIndex || insertBefore === drag.fromIndex + 1) {
      clearDropMarker()
      return
    }

    dropIndexRef.current = insertBefore

    let lineY: number
    if (insertBefore === 0) {
      lineY = items[0].getBoundingClientRect().top - 2
    } else if (insertBefore >= items.length) {
      lineY = items[items.length - 1].getBoundingClientRect().bottom + 2
    } else {
      const prevRect = items[insertBefore - 1].getBoundingClientRect()
      const nextRect = items[insertBefore].getBoundingClientRect()
      lineY = (prevRect.bottom + nextRect.top) / 2
    }

    const clampedLineY = Math.max(containerRect.top + 1, Math.min(containerRect.bottom - 1, lineY))
    const lineLeft = containerRect.left + 8
    const lineWidth = Math.max(24, containerRect.width - 16)

    container.setAttribute('data-drop', 'vertical')
    container.style.setProperty('--drop-x', `${Math.round(lineLeft)}px`)
    container.style.setProperty('--drop-y', `${Math.round(clampedLineY)}px`)
    container.style.setProperty('--drop-w', `${Math.round(lineWidth)}px`)
    container.style.setProperty('--drop-h', '2px')
  }

  function startAutoScrollLoop() {
    if (rafRef.current !== null) return
    const tick = (now: number) => {
      const drag = dragRef.current
      const container = listRef.current
      if (!drag || !drag.active || !container) {
        stopAutoScroll()
        return
      }
      const dt = lastFrameRef.current ? Math.min(0.05, (now - lastFrameRef.current) / 1000) : 0.016
      lastFrameRef.current = now

      const rect = container.getBoundingClientRect()
      const edgeZone = Math.min(48, rect.height / 3)
      let velocity = 0

      if (drag.lastClientY < rect.top + edgeZone) {
        const depth = Math.min(1.5, (rect.top + edgeZone - drag.lastClientY) / Math.max(1, edgeZone))
        velocity = -MAX_AUTO_SCROLL_PX_PER_SEC * depth
      } else if (drag.lastClientY > rect.bottom - edgeZone) {
        const depth = Math.min(1.5, (drag.lastClientY - (rect.bottom - edgeZone)) / Math.max(1, edgeZone))
        velocity = MAX_AUTO_SCROLL_PX_PER_SEC * depth
      }

      if (velocity !== 0 && container.scrollHeight > container.clientHeight) {
        const before = container.scrollTop
        container.scrollTop += velocity * dt
        if (container.scrollTop !== before) {
          updateDropTarget(drag.lastClientY)
        }
      }
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }

  function cancelDrag(announce = true) {
    const drag = dragRef.current
    if (!drag) return
    if (drag.captureEl && drag.captureEl.hasPointerCapture?.(drag.pointerId)) {
      try {
        drag.captureEl.releasePointerCapture(drag.pointerId)
      } catch {
        // 忽略已释放的指针捕获
      }
    }
    const wasActive = drag.active
    const label = getLabelRef.current(drag.key)
    dragRef.current = null
    endDragVisuals()
    if (wasActive && announce) {
      setAnnouncement('')
      requestAnimationFrame(() => setAnnouncement(`已取消移动「${label}」`))
    }
  }

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !dragRef.current?.active) return
      event.preventDefault()
      event.stopPropagation()
      cancelDrag(true)
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('keydown', onKeyDown, true)
      stopAutoScroll()
      document.documentElement.classList.remove('pgb-dragging-cursor')
    }
  }, [])

  useEffect(() => {
    const key = restoreFocusKeyRef.current
    if (!key) return
    restoreFocusKeyRef.current = null
    const container = listRef.current
    if (!container) return
    const target = Array.from(container.querySelectorAll<HTMLElement>('[data-reorder-key]')).find(
      (el) => el.dataset.reorderKey === key,
    )
    if (!target) return
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const focusable = target.querySelector<HTMLElement>('[data-reorder-focus]') ?? target
    focusable.focus({ preventScroll: true })
  }, [keys])

  function onItemPointerDown(event: ReactPointerEvent<HTMLElement>, key: string) {
    if (disabled || !event.isPrimary || event.button !== 0) return
    const targetEl = event.target as HTMLElement | null
    // 忽略卡片内部次级操作按钮（如星标收藏、复选框）
    if (targetEl?.closest('[data-no-drag]')) return
    suppressClickRef.current = false
    if (keysRef.current.length < 2 || dragRef.current) return

    const fromIndex = keysRef.current.indexOf(key)
    if (fromIndex < 0) return

    // 浏览器会把 click 派发给捕获指针的元素，保留内层主按钮的点击目标。
    const captureEl = targetEl?.closest<HTMLElement>('[data-reorder-focus]') ?? event.currentTarget
    dragRef.current = {
      key,
      fromIndex,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      active: false,
      captureEl,
    }
    try {
      captureEl.setPointerCapture(event.pointerId)
    } catch {
      // 忽略不支持指针捕获的虚拟事件
    }
  }

  function onItemPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    drag.lastClientX = event.clientX
    drag.lastClientY = event.clientY

    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD_PX) {
        return
      }
      drag.active = true
      suppressClickRef.current = true
      document.documentElement.classList.add('pgb-dragging-cursor')
      setDraggingKey(drag.key)
      startAutoScrollLoop()
    }

    updateDropTarget(event.clientY)
  }

  function finishDrag(event: ReactPointerEvent<HTMLElement>, commit: boolean) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const wasActive = drag.active
    const dropIndex = dropIndexRef.current
    const fromIndex = drag.fromIndex
    const movedKey = drag.key

    if (drag.captureEl && drag.captureEl.hasPointerCapture?.(drag.pointerId)) {
      try {
        drag.captureEl.releasePointerCapture(drag.pointerId)
      } catch {
        // ignore
      }
    }

    dragRef.current = null
    endDragVisuals()

    if (!wasActive || !commit || dropIndex === null) return
    const targetIndex = dropIndex > fromIndex ? dropIndex - 1 : dropIndex
    if (targetIndex === fromIndex || targetIndex < 0 || targetIndex >= keysRef.current.length) return

    onMoveRef.current(fromIndex, targetIndex)
    const label = getLabelRef.current(movedKey)
    setAnnouncement('')
    requestAnimationFrame(() => setAnnouncement(`已将「${label}」移至第 ${targetIndex + 1} 位`))
  }

  function onItemKeyDown(event: ReactKeyboardEvent<HTMLElement>, key: string) {
    if (disabled || !event.altKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const idx = keysRef.current.indexOf(key)
    if (idx < 0) return
    const to = idx + (event.key === 'ArrowUp' ? -1 : 1)
    if (to < 0 || to >= keysRef.current.length) return
    event.preventDefault()
    event.stopPropagation()
    restoreFocusKeyRef.current = key
    onMoveRef.current(idx, to)
    const label = getLabelRef.current(key)
    setAnnouncement('')
    requestAnimationFrame(() => setAnnouncement(`已将「${label}」移至第 ${to + 1} 位`))
  }

  function shouldSuppressClick(detail: number): boolean {
    if (!suppressClickRef.current) return false
    if (detail === 0) return false
    suppressClickRef.current = false
    return true
  }

  return {
    setListEl,
    draggingKey,
    announcement,
    shouldSuppressClick,
    bindItem: (key: string) => ({
      'data-reorder-key': key,
      onPointerDown: (event: ReactPointerEvent<HTMLElement>) => onItemPointerDown(event, key),
      onPointerMove: onItemPointerMove,
      onPointerUp: (event: ReactPointerEvent<HTMLElement>) => finishDrag(event, true),
      onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => finishDrag(event, false),
      onLostPointerCapture: (event: ReactPointerEvent<HTMLElement>) => finishDrag(event, false),
      onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => onItemKeyDown(event, key),
    }),
  }
}
