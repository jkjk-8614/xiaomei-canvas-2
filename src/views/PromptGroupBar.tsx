import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronDown,
  IconImageTool,
  IconStar,
  IconX,
} from '../components/NavIcons'
import {
  FAVORITES_GROUP_KEY,
  moveItemByStep,
  pinItemToFront,
  reorderVisibleItems,
  resetGroupOrder,
  saveGroupOrder,
} from './promptLibraryPrefs'
import './PromptGroupBar.css'

export interface PromptGroupBarProps {
  /** 按当前顺序排好的分组及数量 */
  groups: readonly (readonly [string, number])[]
  /** 全部模板总数 */
  totalCount: number
  /** 已收藏模板总数 */
  favoriteCount: number
  /** 当前选中的分组：'' 表示全部，FAVORITES_GROUP_KEY 表示收藏，其他为分组名 */
  activeGroup: string
  /** 切换分组 */
  onSelectGroup: (group: string) => void
  /** 当前持久化的自定义分组顺序 */
  groupOrder: readonly string[]
  /** 可编辑/移除的自定义分组集合 */
  customGroupNames: readonly string[]
  /** 是否正在执行异步操作 */
  busy?: boolean
  /** 重命名自定义分组（可选） */
  onRenameGroup?: (from: string, to: string) => Promise<void> | void
  /** 移除自定义分组（可选） */
  onRemoveGroup?: (name: string) => Promise<void> | void
  /** 视觉变体：抽屉或双栏面板 */
  variant?: 'drawer' | 'panel'
}

interface ChipDragSession {
  group: string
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
 * 提示词分组标签栏 + 分组拖拽排序 + 固定收藏入口 + 展开全部 + 管理分组面板。
 * - 支持直接拖拽分组标签移动顺序（单行横向与展开多行均可拖）
 * - 支持单行鼠标滚轮横向滚动、边缘渐隐提示与自动滚动
 * - 支持 Alt+ArrowLeft / Alt+ArrowRight 键盘移动与「管理分组」一键置顶/上下移/重命名/移除
 */
export function PromptGroupBar({
  groups,
  totalCount,
  favoriteCount,
  activeGroup,
  onSelectGroup,
  groupOrder,
  customGroupNames,
  busy = false,
  onRenameGroup,
  onRemoveGroup,
  variant = 'drawer',
}: PromptGroupBarProps) {
  const [expanded, setExpanded] = useState(false)
  const [managerOpen, setManagerOpen] = useState(false)
  const [isOverflowing, setIsOverflowing] = useState(false)
  const [draggingGroup, setDraggingGroup] = useState<string | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const [renamingGroup, setRenamingGroup] = useState<{ from: string; to: string } | null>(null)
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<ChipDragSession | null>(null)
  const suppressClickRef = useRef(false)
  const dropIndexRef = useRef<number | null>(null)
  const rafRef = useRef<number | null>(null)
  const lastFrameRef = useRef(0)
  const restoreFocusGroupRef = useRef<string | null>(null)

  const groupNames = groups.map(([name]) => name)
  const groupNamesRef = useRef(groupNames)
  const groupOrderRef = useRef(groupOrder)
  const expandedRef = useRef(expanded)

  useEffect(() => {
    groupNamesRef.current = groupNames
    groupOrderRef.current = groupOrder
    expandedRef.current = expanded
  })

  const customGroupSet = new Set(customGroupNames)
  const hasCustomOrder = groupOrder.length > 0

  // 检测单行横向是否溢出，以便自动显露「展开」按钮并在无 scroll-driven animations 时回退边缘渐隐
  useEffect(() => {
    const el = scrollRef.current
    if (!el || expanded) return

    const checkOverflow = () => {
      setIsOverflowing(el.scrollWidth > el.clientWidth + 4)
    }
    checkOverflow()

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(checkOverflow) : null
    resizeObserver?.observe(el)

    let intersectionObserver: IntersectionObserver | null = null
    const supportsScrollTimeline =
      typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
        ? CSS.supports('animation-timeline', 'scroll()')
        : false

    if (!supportsScrollTimeline && typeof IntersectionObserver !== 'undefined') {
      const first = el.firstElementChild
      const last = el.lastElementChild
      if (first && last) {
        intersectionObserver = new IntersectionObserver(
          (entries) => {
            for (const { target, intersectionRatio } of entries) {
              if (target === first) el.classList.toggle('more-start', intersectionRatio < 1)
              if (target === last) el.classList.toggle('more-end', intersectionRatio < 1)
            }
          },
          { root: el, threshold: 1, rootMargin: '1px' },
        )
        intersectionObserver.observe(first)
        if (last !== first) intersectionObserver.observe(last)
      }
    }

    return () => {
      resizeObserver?.disconnect()
      intersectionObserver?.disconnect()
      el.classList.remove('more-start', 'more-end')
    }
  }, [groups, expanded])

  // 单行模式下把纵向鼠标滚轮平滑转为横向滚动（non-passive 以防止带动弹窗滚动）
  useEffect(() => {
    const el = scrollRef.current
    if (!el || expanded) return
    const onWheel = (event: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      event.preventDefault()
      el.scrollLeft += event.deltaY
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [expanded, groups.length])

  // 选中靠后的分组时自动滚入可见视野
  useEffect(() => {
    const el = scrollRef.current
    if (!el || !activeGroup || activeGroup === FAVORITES_GROUP_KEY) return
    const activeChip = Array.from(el.querySelectorAll<HTMLElement>('[data-group-chip]')).find(
      (node) => node.dataset.groupChip === activeGroup,
    )
    activeChip?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeGroup])

  // 键盘移动分组后恢复焦点并滚动到可见位置
  useEffect(() => {
    const key = restoreFocusGroupRef.current
    if (!key) return
    restoreFocusGroupRef.current = null
    const el = scrollRef.current
    if (!el) return
    const chip = Array.from(el.querySelectorAll<HTMLElement>('[data-group-chip]')).find(
      (node) => node.dataset.groupChip === key,
    )
    if (!chip) return
    chip.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    chip.focus({ preventScroll: true })
  }, [groups])

  function clearDropMarker() {
    dropIndexRef.current = null
    const container = scrollRef.current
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
    setDraggingGroup(null)
  }

  function updateDropTarget(clientX: number, clientY: number) {
    const container = scrollRef.current
    const drag = dragRef.current
    if (!container || !drag || !drag.active) return

    const chips = Array.from(container.querySelectorAll<HTMLElement>('[data-group-chip]'))
    if (chips.length < 2) {
      clearDropMarker()
      return
    }

    const containerRect = container.getBoundingClientRect()
    const rects = chips.map((chip) => chip.getBoundingClientRect())

    let insertBefore = chips.length
    let markerX = rects[rects.length - 1].right + 3
    let markerY = rects[rects.length - 1].top + 2
    let markerH = Math.max(18, rects[rects.length - 1].height - 4)

    if (!expandedRef.current) {
      // 单行横向模式：基于布局中点定位
      const clampedX = Math.max(containerRect.left, Math.min(containerRect.right, clientX))
      insertBefore = chips.length
      for (let i = 0; i < rects.length; i += 1) {
        if (clampedX < rects[i].left + rects[i].width / 2) {
          insertBefore = i
          break
        }
      }
      if (insertBefore === 0) {
        markerX = rects[0].left - 3
        markerY = rects[0].top + 2
        markerH = Math.max(18, rects[0].height - 4)
      } else if (insertBefore >= rects.length) {
        const last = rects[rects.length - 1]
        markerX = last.right + 3
        markerY = last.top + 2
        markerH = Math.max(18, last.height - 4)
      } else {
        const prev = rects[insertBefore - 1]
        const next = rects[insertBefore]
        markerX = (prev.right + next.left) / 2
        markerY = Math.min(prev.top, next.top) + 2
        markerH = Math.max(18, Math.max(prev.height, next.height) - 4)
      }
      markerX = Math.max(containerRect.left + 2, Math.min(containerRect.right - 2, markerX))
    } else {
      // 展开多行流式模式：先按行分桶，找垂直最近行，再在该行按水平中点定位
      const rows: { top: number; bottom: number; indices: number[] }[] = []
      rects.forEach((rect, index) => {
        const existing = rows.find((row) => Math.abs(row.top - rect.top) <= 8)
        if (existing) {
          existing.indices.push(index)
          existing.top = Math.min(existing.top, rect.top)
          existing.bottom = Math.max(existing.bottom, rect.bottom)
        } else {
          rows.push({ top: rect.top, bottom: rect.bottom, indices: [index] })
        }
      })

      let targetRow = rows[0]
      let bestDist = Infinity
      for (const row of rows) {
        const centerY = (row.top + row.bottom) / 2
        const dist = Math.abs(clientY - centerY)
        if (dist < bestDist) {
          bestDist = dist
          targetRow = row
        }
      }

      const rowIndices = targetRow.indices
      const lastInRow = rowIndices[rowIndices.length - 1]
      insertBefore = lastInRow + 1
      let posInRow = rowIndices.length

      for (let i = 0; i < rowIndices.length; i += 1) {
        const idx = rowIndices[i]
        const rect = rects[idx]
        if (clientX < rect.left + rect.width / 2) {
          insertBefore = idx
          posInRow = i
          break
        }
      }

      if (posInRow === 0) {
        const firstRect = rects[rowIndices[0]]
        markerX = firstRect.left - 3
        markerY = firstRect.top + 2
        markerH = Math.max(18, firstRect.height - 4)
      } else if (posInRow >= rowIndices.length) {
        const lastRect = rects[lastInRow]
        markerX = lastRect.right + 3
        markerY = lastRect.top + 2
        markerH = Math.max(18, lastRect.height - 4)
      } else {
        const prev = rects[rowIndices[posInRow - 1]]
        const next = rects[rowIndices[posInRow]]
        markerX = (prev.right + next.left) / 2
        markerY = Math.min(prev.top, next.top) + 2
        markerH = Math.max(18, Math.max(prev.height, next.height) - 4)
      }
    }

    if (insertBefore === drag.fromIndex || insertBefore === drag.fromIndex + 1) {
      clearDropMarker()
      return
    }

    dropIndexRef.current = insertBefore
    container.setAttribute('data-drop', 'horizontal')
    container.style.setProperty('--drop-x', `${Math.round(markerX)}px`)
    container.style.setProperty('--drop-y', `${Math.round(markerY)}px`)
    container.style.setProperty('--drop-w', '2px')
    container.style.setProperty('--drop-h', `${Math.round(markerH)}px`)
  }

  function startAutoScrollLoop() {
    if (rafRef.current !== null) return
    const tick = (now: number) => {
      const drag = dragRef.current
      const container = scrollRef.current
      if (!drag || !drag.active || !container) {
        stopAutoScroll()
        return
      }
      const dt = lastFrameRef.current ? Math.min(0.05, (now - lastFrameRef.current) / 1000) : 0.016
      lastFrameRef.current = now

      const rect = container.getBoundingClientRect()
      if (!expandedRef.current) {
        const edgeZone = Math.min(44, rect.width / 3)
        let vx = 0
        if (drag.lastClientX < rect.left + edgeZone) {
          const depth = Math.min(1.5, (rect.left + edgeZone - drag.lastClientX) / Math.max(1, edgeZone))
          vx = -MAX_AUTO_SCROLL_PX_PER_SEC * depth
        } else if (drag.lastClientX > rect.right - edgeZone) {
          const depth = Math.min(1.5, (drag.lastClientX - (rect.right - edgeZone)) / Math.max(1, edgeZone))
          vx = MAX_AUTO_SCROLL_PX_PER_SEC * depth
        }
        if (vx !== 0 && container.scrollWidth > container.clientWidth) {
          const before = container.scrollLeft
          container.scrollLeft += vx * dt
          if (container.scrollLeft !== before) {
            updateDropTarget(drag.lastClientX, drag.lastClientY)
          }
        }
      } else {
        const edgeZone = Math.min(36, rect.height / 3)
        let vy = 0
        if (drag.lastClientY < rect.top + edgeZone) {
          const depth = Math.min(1.5, (rect.top + edgeZone - drag.lastClientY) / Math.max(1, edgeZone))
          vy = -MAX_AUTO_SCROLL_PX_PER_SEC * depth
        } else if (drag.lastClientY > rect.bottom - edgeZone) {
          const depth = Math.min(1.5, (drag.lastClientY - (rect.bottom - edgeZone)) / Math.max(1, edgeZone))
          vy = MAX_AUTO_SCROLL_PX_PER_SEC * depth
        }
        if (vy !== 0 && container.scrollHeight > container.clientHeight) {
          const before = container.scrollTop
          container.scrollTop += vy * dt
          if (container.scrollTop !== before) {
            updateDropTarget(drag.lastClientX, drag.lastClientY)
          }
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
        // ignore
      }
    }
    const wasActive = drag.active
    const name = drag.group
    dragRef.current = null
    endDragVisuals()
    if (wasActive && announce) {
      setAnnouncement('')
      requestAnimationFrame(() => setAnnouncement(`已取消移动分组「${name}」`))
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

  function announceMove(text: string) {
    setAnnouncement('')
    requestAnimationFrame(() => setAnnouncement(text))
  }

  function commitGroupMove(fromIndex: number, toIndex: number) {
    const names = groupNamesRef.current
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0 || toIndex >= names.length) return
    const moved = names[fromIndex]
    const nextOrder = reorderVisibleItems(groupOrderRef.current, names, fromIndex, toIndex)
    saveGroupOrder(nextOrder)
    announceMove(`已将分组「${moved}」移至第 ${toIndex + 1} 位`)
  }

  function handleChipPointerDown(event: ReactPointerEvent<HTMLButtonElement>, name: string) {
    if (busy || !event.isPrimary || event.button !== 0) return
    suppressClickRef.current = false
    if (groupNamesRef.current.length < 2 || dragRef.current) return
    const fromIndex = groupNamesRef.current.indexOf(name)
    if (fromIndex < 0) return

    dragRef.current = {
      group: name,
      fromIndex,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      active: false,
      captureEl: event.currentTarget,
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // ignore
    }
  }

  function handleChipPointerMove(event: ReactPointerEvent<HTMLButtonElement>) {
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
      setDraggingGroup(drag.group)
      startAutoScrollLoop()
    }

    updateDropTarget(event.clientX, event.clientY)
  }

  function finishChipDrag(event: ReactPointerEvent<HTMLButtonElement>, commit: boolean) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const wasActive = drag.active
    const dropIndex = dropIndexRef.current
    const fromIndex = drag.fromIndex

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
    commitGroupMove(fromIndex, targetIndex)
  }

  function handleChipKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, name: string) {
    if (busy || !event.altKey) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    const idx = groupNamesRef.current.indexOf(name)
    if (idx < 0) return
    const to = idx + (event.key === 'ArrowLeft' ? -1 : 1)
    if (to < 0 || to >= groupNamesRef.current.length) return
    event.preventDefault()
    event.stopPropagation()
    restoreFocusGroupRef.current = name
    commitGroupMove(idx, to)
  }

  function handleChipClick(event: React.MouseEvent<HTMLButtonElement>, name: string) {
    if (suppressClickRef.current && event.detail !== 0) {
      suppressClickRef.current = false
      return
    }
    onSelectGroup(name)
  }

  function handlePinGroup(name: string) {
    const nextOrder = pinItemToFront(groupOrder, groupNames, name)
    saveGroupOrder(nextOrder)
    announceMove(`已将分组「${name}」置顶`)
  }

  function handleStepGroup(name: string, delta: -1 | 1) {
    const idx = groupNames.indexOf(name)
    const nextOrder = moveItemByStep(groupOrder, groupNames, name, delta)
    saveGroupOrder(nextOrder)
    const nextIdx = idx + delta
    if (nextIdx >= 0 && nextIdx < groupNames.length) {
      announceMove(`已将分组「${name}」移至第 ${nextIdx + 1} 位`)
    }
  }

  const showExpandToggle = expanded || isOverflowing || groups.length >= 5

  return (
    <div className={`pgb-root pgb-variant-${variant}`}>
      <div className={`pgb-bar${expanded ? ' is-expanded' : ''}`}>
        <div className="pgb-pinned" role="group" aria-label="快捷筛选">
          <button
            type="button"
            className={`pgb-chip pgb-chip-fixed${activeGroup === '' ? ' is-active' : ''}`}
            aria-pressed={activeGroup === ''}
            onClick={() => onSelectGroup('')}
          >
            <span>全部</span>
            <small>{totalCount}</small>
          </button>
          <button
            type="button"
            className={`pgb-chip pgb-chip-fixed pgb-chip-fav${activeGroup === FAVORITES_GROUP_KEY ? ' is-active' : ''}${favoriteCount > 0 ? ' has-favs' : ''}`}
            aria-pressed={activeGroup === FAVORITES_GROUP_KEY}
            title="只看我收藏的提示词模板"
            onClick={() => onSelectGroup(FAVORITES_GROUP_KEY)}
          >
            <IconStar size={12} filled={favoriteCount > 0 || activeGroup === FAVORITES_GROUP_KEY} />
            <span>收藏</span>
            <small>{favoriteCount}</small>
          </button>
        </div>

        <div
          ref={scrollRef}
          className={`pgb-chips${expanded ? ' is-expanded' : ''}`}
          role="group"
          aria-label="模板分组（可拖动或 Alt+方向键调整顺序）"
        >
          {groups.map(([tag, count]) => {
            const isActive = activeGroup === tag
            const isDragging = draggingGroup === tag
            return (
              <button
                key={tag}
                type="button"
                data-group-chip={tag}
                className={`pgb-chip pgb-chip-sortable${isActive ? ' is-active' : ''}${isDragging ? ' is-drag-source' : ''}`}
                aria-pressed={isActive}
                aria-keyshortcuts={groups.length > 1 ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
                title={groups.length > 1 ? `点击筛选「${tag}」，按住拖动或 Alt+方向键调整顺序` : tag}
                onPointerDown={(event) => handleChipPointerDown(event, tag)}
                onPointerMove={handleChipPointerMove}
                onPointerUp={(event) => finishChipDrag(event, true)}
                onPointerCancel={(event) => finishChipDrag(event, false)}
                onLostPointerCapture={(event) => finishChipDrag(event, false)}
                onKeyDown={(event) => handleChipKeyDown(event, tag)}
                onClick={(event) => handleChipClick(event, tag)}
              >
                <span className="pgb-chip-label">{tag}</span>
                <small>{count}</small>
              </button>
            )
          })}
        </div>

        <div className="pgb-actions">
          {showExpandToggle && (
            <button
              type="button"
              className={`pgb-tool-btn pgb-expand-btn${expanded ? ' is-open' : ''}`}
              aria-expanded={expanded}
              title={expanded ? '收起分组栏' : `展开查看全部 ${groups.length} 个分组`}
              onClick={() => setExpanded((curr) => !curr)}
            >
              <IconChevronDown size={13} />
              <span>{expanded ? '收起' : '展开'}</span>
            </button>
          )}
          <button
            type="button"
            className={`pgb-tool-btn${managerOpen ? ' is-open' : ''}`}
            aria-expanded={managerOpen}
            disabled={!groups.length}
            onClick={() => {
              setManagerOpen((open) => !open)
              setRenamingGroup(null)
              setConfirmRemove(null)
            }}
          >
            <IconImageTool tool="settings" size={13} />
            <span>管理分组</span>
          </button>
        </div>
      </div>

      {managerOpen && (
        <section className="pgb-manager" aria-label="管理与排序分组">
          <header className="pgb-manager-head">
            <div>
              <strong>分组排序与管理</strong>
              <small>按住上方分组标签可拖动，或直接在此置顶 / 调整顺序</small>
            </div>
            <div className="pgb-manager-head-ops">
              {hasCustomOrder && (
                <button
                  type="button"
                  className="pgb-mini-btn"
                  disabled={busy}
                  onClick={() => {
                    resetGroupOrder()
                    announceMove('已恢复默认分组顺序')
                  }}
                >
                  恢复默认
                </button>
              )}
              <button
                type="button"
                className="pgb-mini-btn pgb-mini-icon"
                aria-label="收起管理分组"
                onClick={() => {
                  setManagerOpen(false)
                  setRenamingGroup(null)
                  setConfirmRemove(null)
                }}
              >
                <IconX size={12} />
              </button>
            </div>
          </header>

          <ul className="pgb-manager-list">
            {groups.map(([name, count], idx) => {
              const isCustom = customGroupSet.has(name)
              const isRenaming = renamingGroup?.from === name
              const isConfirmingRemove = confirmRemove === name
              return (
                <li key={name} className="pgb-manager-item">
                  {isRenaming ? (
                    <form
                      className="pgb-manager-rename"
                      onSubmit={(event) => {
                        event.preventDefault()
                        const target = renamingGroup.to.trim()
                        if (!target || target === name || !onRenameGroup) return
                        void Promise.resolve(onRenameGroup(name, target)).then(() => {
                          setRenamingGroup(null)
                        })
                      }}
                    >
                      <input
                        aria-label={`重命名分组 ${name}`}
                        value={renamingGroup.to}
                        autoFocus
                        onChange={(event) => setRenamingGroup({ from: name, to: event.target.value })}
                      />
                      <button
                        type="submit"
                        className="pgb-mini-btn is-primary"
                        disabled={busy || !renamingGroup.to.trim() || renamingGroup.to.trim() === name}
                      >
                        确定
                      </button>
                      <button
                        type="button"
                        className="pgb-mini-btn"
                        onClick={() => setRenamingGroup(null)}
                      >
                        取消
                      </button>
                    </form>
                  ) : isConfirmingRemove ? (
                    <div className="pgb-manager-confirm">
                      <span>移除自定义分组「{name}」？（模板不会删除）</span>
                      <div className="pgb-manager-ops">
                        <button
                          type="button"
                          className="pgb-mini-btn"
                          onClick={() => setConfirmRemove(null)}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          className="pgb-mini-btn is-danger"
                          disabled={busy}
                          onClick={() => {
                            if (!onRemoveGroup) return
                            void Promise.resolve(onRemoveGroup(name)).then(() => {
                              setConfirmRemove(null)
                            })
                          }}
                        >
                          确认移除
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={`pgb-manager-name${activeGroup === name ? ' is-active' : ''}`}
                        onClick={() => onSelectGroup(name)}
                      >
                        <span>{name}</span>
                        <small>{count}</small>
                        <em className={isCustom ? 'is-custom' : 'is-builtin'}>
                          {isCustom ? '自建' : '内置'}
                        </em>
                      </button>
                      <div className="pgb-manager-ops">
                        <button
                          type="button"
                          className="pgb-mini-btn"
                          disabled={busy || idx === 0}
                          title="移到第一位"
                          onClick={() => handlePinGroup(name)}
                        >
                          置顶
                        </button>
                        <button
                          type="button"
                          className="pgb-mini-btn pgb-mini-icon"
                          disabled={busy || idx === 0}
                          aria-label={`前移分组 ${name}`}
                          title="前移一位"
                          onClick={() => handleStepGroup(name, -1)}
                        >
                          <IconArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="pgb-mini-btn pgb-mini-icon"
                          disabled={busy || idx === groups.length - 1}
                          aria-label={`后移分组 ${name}`}
                          title="后移一位"
                          onClick={() => handleStepGroup(name, 1)}
                        >
                          <IconArrowDown size={12} />
                        </button>
                        {isCustom && onRenameGroup && (
                          <button
                            type="button"
                            className="pgb-mini-btn"
                            disabled={busy}
                            onClick={() => {
                              setConfirmRemove(null)
                              setRenamingGroup({ from: name, to: name })
                            }}
                          >
                            重命名
                          </button>
                        )}
                        {isCustom && onRemoveGroup && (
                          <button
                            type="button"
                            className="pgb-mini-btn is-danger"
                            disabled={busy}
                            onClick={() => {
                              setRenamingGroup(null)
                              setConfirmRemove(name)
                            }}
                          >
                            移除
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <span className="pgb-sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
    </div>
  )
}
