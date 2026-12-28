import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react'
import type { XYPosition } from '@xyflow/react'
import { IconChevronRight, IconSearch, IconX } from '../../../components/NavIcons'
import {
  filterNodeCatalog,
  groupNodeCatalog,
  renderCatalogIcon,
  renderCategoryIcon,
  type BlueprintKind,
  type NodeCatalogEntry,
  type NodeCategoryId,
} from '../graph/nodeCatalog'

export interface CanvasNodePickerProps {
  catalog: NodeCatalogEntry[]
  isConnectionPicker: boolean
  placement?: CSSProperties
  stageRef: RefObject<HTMLDivElement | null>
  panelRef: (node: HTMLDivElement | null) => void
  onSelect: (entry: NodeCatalogEntry, pointer?: XYPosition) => void
  onClose: () => void
}

interface HighlightBox {
  visible: boolean
  y: number
  height: number
  animate: boolean
}

type SubmenuSide = 'right' | 'left' | 'below'

interface SubmenuPlacement {
  left: number
  top: number
  width: number
  maxHeight: number
  side: SubmenuSide
  ready: boolean
}

const SUPPORTS_NATIVE_FOCUSGROUP =
  typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype

const SUBMENU_DEFAULT_WIDTH = 196
const SUBMENU_MIN_WIDTH = 164
const SUBMENU_GAP = 8
const VIEWPORT_MARGIN = 12

function useSlidingHighlight(
  containerRef: RefObject<HTMLElement | null>,
  activeKey: string | null,
  resetToken?: string,
): HighlightBox {
  const [box, setBox] = useState<HighlightBox>({
    visible: false,
    y: 0,
    height: 0,
    animate: false,
  })
  const hadVisibleRef = useRef(false)
  const prevTokenRef = useRef(resetToken)

  useLayoutEffect(() => {
    if (prevTokenRef.current !== resetToken) {
      prevTokenRef.current = resetToken
      hadVisibleRef.current = false
    }
    const container = containerRef.current
    if (!container || !activeKey) {
      hadVisibleRef.current = false
      setBox((prev) => (prev.visible ? { ...prev, visible: false, animate: false } : prev))
      return
    }
    const selector = `[data-picker-key="${CSS.escape(activeKey)}"]`
    const target = container.querySelector<HTMLElement>(selector)
    if (!target) {
      hadVisibleRef.current = false
      setBox((prev) => (prev.visible ? { ...prev, visible: false, animate: false } : prev))
      return
    }
    const nextY = target.offsetTop
    const nextHeight = target.offsetHeight
    const shouldAnimate = hadVisibleRef.current
    hadVisibleRef.current = true
    setBox((prev) => (
      prev.visible
      && Math.abs(prev.y - nextY) < 0.5
      && Math.abs(prev.height - nextHeight) < 0.5
      && prev.animate === shouldAnimate
        ? prev
        : { visible: true, y: nextY, height: nextHeight, animate: shouldAnimate }
    ))
  }, [containerRef, activeKey, resetToken])

  return box
}

export function CanvasNodePicker({
  catalog,
  isConnectionPicker,
  placement,
  stageRef,
  panelRef,
  onSelect,
  onClose,
}: CanvasNodePickerProps) {
  const headingId = useId()
  const submenuId = useId()

  const innerPanelRef = useRef<HTMLDivElement | null>(null)
  const primaryListRef = useRef<HTMLDivElement | null>(null)
  const submenuRef = useRef<HTMLDivElement | null>(null)
  const submenuListRef = useRef<HTMLDivElement | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const bridgeCleanupRef = useRef<(() => void) | null>(null)

  const [query, setQuery] = useState('')
  const trimmedQuery = query.trim()
  const hasSearch = trimmedQuery.length > 0

  const { directItems, groups } = useMemo(() => groupNodeCatalog(catalog), [catalog])
  const searchMatches = useMemo(
    () => (hasSearch ? filterNodeCatalog(catalog, trimmedQuery) : []),
    [catalog, hasSearch, trimmedQuery],
  )

  const onlyCategoryId = !hasSearch && directItems.length === 0 && groups.length === 1
    ? groups[0].category.id
    : null

  const [openCategoryId, setOpenCategoryId] = useState<NodeCategoryId | null>(() => onlyCategoryId)
  const [activePrimaryKey, setActivePrimaryKey] = useState<string | null>(() => (
    onlyCategoryId ? `cat:${onlyCategoryId}` : null
  ))
  const [activeSubKind, setActiveSubKind] = useState<BlueprintKind | null>(null)
  const [submenuPlacement, setSubmenuPlacement] = useState<SubmenuPlacement>({
    left: 0,
    top: 0,
    width: SUBMENU_DEFAULT_WIDTH,
    maxHeight: 420,
    side: 'right',
    ready: false,
  })

  const resolvedOpenCategoryId = useMemo<NodeCategoryId | null>(() => {
    if (hasSearch) return null
    if (openCategoryId && groups.some((group) => group.category.id === openCategoryId)) {
      return openCategoryId
    }
    return onlyCategoryId
  }, [hasSearch, openCategoryId, groups, onlyCategoryId])

  const activeGroup = useMemo(
    () => (resolvedOpenCategoryId
      ? groups.find((group) => group.category.id === resolvedOpenCategoryId) ?? null
      : null),
    [groups, resolvedOpenCategoryId],
  )

  const clearBridge = useCallback(() => {
    bridgeCleanupRef.current?.()
    bridgeCleanupRef.current = null
  }, [])

  useEffect(() => clearBridge, [clearBridge])

  const updateSearchQuery = useCallback((nextQuery: string) => {
    setQuery(nextQuery)
    if (nextQuery.trim().length > 0) {
      clearBridge()
      setOpenCategoryId(null)
      setActiveSubKind(null)
      setActivePrimaryKey(null)
    } else {
      setActivePrimaryKey(onlyCategoryId ? `cat:${onlyCategoryId}` : null)
    }
  }, [clearBridge, onlyCategoryId])

  const setCombinedPanelRef = useCallback((node: HTMLDivElement | null) => {
    innerPanelRef.current = node
    panelRef(node)
  }, [panelRef])

  const effectivePrimaryKey = useMemo(() => {
    if (hasSearch) {
      if (activePrimaryKey && searchMatches.some((item) => `search:${item.kind}` === activePrimaryKey)) {
        return activePrimaryKey
      }
      return searchMatches[0] ? `search:${searchMatches[0].kind}` : null
    }
    if (activePrimaryKey && !activePrimaryKey.startsWith('search:')) return activePrimaryKey
    if (activeGroup) return `cat:${activeGroup.category.id}`
    return null
  }, [hasSearch, activePrimaryKey, searchMatches, activeGroup])

  const primaryHighlight = useSlidingHighlight(
    primaryListRef,
    effectivePrimaryKey,
    hasSearch ? 'search' : 'categories',
  )
  const submenuHighlight = useSlidingHighlight(
    submenuListRef,
    activeSubKind ? `sub:${activeSubKind}` : null,
    activeGroup?.category.id ?? 'none',
  )

  const updateSubmenuPlacement = useCallback(() => {
    if (!activeGroup) return
    const stageEl = stageRef.current
    const panelEl = innerPanelRef.current
    const listEl = primaryListRef.current
    if (!stageEl || !panelEl || !listEl) return

    const triggerEl = listEl.querySelector<HTMLElement>(
      `[data-picker-key="cat:${CSS.escape(activeGroup.category.id)}"]`,
    )
    if (!triggerEl) return

    const stageRect = stageEl.getBoundingClientRect()
    const panelRect = panelEl.getBoundingClientRect()
    const triggerRect = triggerEl.getBoundingClientRect()
    const submenuEl = submenuRef.current

    const panelLeft = panelRect.left - stageRect.left
    const panelRight = panelRect.right - stageRect.left
    const triggerTop = triggerRect.top - stageRect.top
    const triggerBottom = triggerRect.bottom - stageRect.top

    const spaceRight = stageRect.width - panelRight - SUBMENU_GAP - VIEWPORT_MARGIN
    const spaceLeft = panelLeft - SUBMENU_GAP - VIEWPORT_MARGIN
    const maxHeight = Math.max(160, stageRect.height - VIEWPORT_MARGIN * 2)

    let side: SubmenuSide = 'right'
    let width = SUBMENU_DEFAULT_WIDTH
    let left = panelRight + SUBMENU_GAP
    let top = triggerTop - 8

    if (spaceRight >= SUBMENU_DEFAULT_WIDTH) {
      side = 'right'
      left = panelRight + SUBMENU_GAP
    } else if (spaceRight >= SUBMENU_MIN_WIDTH) {
      side = 'right'
      width = Math.floor(spaceRight)
      left = panelRight + SUBMENU_GAP
    } else if (spaceLeft >= SUBMENU_DEFAULT_WIDTH) {
      side = 'left'
      left = panelLeft - SUBMENU_GAP - width
    } else if (spaceLeft >= SUBMENU_MIN_WIDTH) {
      side = 'left'
      width = Math.floor(spaceLeft)
      left = panelLeft - SUBMENU_GAP - width
    } else {
      side = 'below'
      width = Math.min(SUBMENU_DEFAULT_WIDTH, Math.max(176, stageRect.width - VIEWPORT_MARGIN * 2 - 12))
      left = Math.min(
        Math.max(VIEWPORT_MARGIN, panelLeft + 14),
        Math.max(VIEWPORT_MARGIN, stageRect.width - VIEWPORT_MARGIN - width),
      )
      top = triggerBottom + 4
    }

    const headerEl = submenuEl?.querySelector<HTMLElement>('.node-picker-submenu-header')
    const footEl = submenuEl?.querySelector<HTMLElement>('.node-picker-footnote')
    const headerH = headerEl ? headerEl.offsetHeight + 4 : 34
    const listH = submenuListRef.current?.scrollHeight ?? activeGroup.items.length * 36 + 8
    const footH = footEl ? footEl.offsetHeight + 6 : 30
    const chromePadding = 16
    const naturalHeight = headerH + listH + footH + chromePadding
    const estimatedHeight = Math.min(naturalHeight, maxHeight)

    if (side === 'below') {
      const availableBelow = stageRect.height - VIEWPORT_MARGIN - top
      if (availableBelow < Math.min(180, estimatedHeight)) {
        top = Math.max(VIEWPORT_MARGIN, stageRect.height - VIEWPORT_MARGIN - estimatedHeight)
      }
    } else {
      top = Math.min(
        Math.max(VIEWPORT_MARGIN, top),
        Math.max(VIEWPORT_MARGIN, stageRect.height - VIEWPORT_MARGIN - estimatedHeight),
      )
    }

    const constrainedMaxHeight = Math.max(140, stageRect.height - top - VIEWPORT_MARGIN)

    setSubmenuPlacement((prev) => (
      prev.ready
      && prev.side === side
      && Math.abs(prev.left - left) < 0.5
      && Math.abs(prev.top - top) < 0.5
      && Math.abs(prev.width - width) < 0.5
      && Math.abs(prev.maxHeight - constrainedMaxHeight) < 0.5
        ? prev
        : { left, top, width, maxHeight: constrainedMaxHeight, side, ready: true }
    ))
  }, [activeGroup, stageRef])

  useLayoutEffect(() => {
    if (!activeGroup) return
    updateSubmenuPlacement()
  }, [activeGroup, placement, updateSubmenuPlacement])

  useEffect(() => {
    if (!activeGroup) return
    const handleResize = () => updateSubmenuPlacement()
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [activeGroup, updateSubmenuPlacement])

  const startSafeTriangleBridge = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    clearBridge()
    if (!window.matchMedia('(hover: hover)').matches) return
    if (submenuPlacement.side === 'below') return
    const submenuEl = submenuRef.current
    if (!submenuEl) return
    const rect = submenuEl.getBoundingClientRect()
    const fromLeft = event.clientX < rect.left
    const fromRight = event.clientX > rect.right
    if (!fromLeft && !fromRight) return

    submenuEl.style.setProperty('--pointer-x', `${event.clientX - rect.left}px`)
    submenuEl.style.setProperty('--pointer-y', `${event.clientY - rect.top}px`)
    submenuEl.dataset.bridge = ''

    let lastX = event.clientX
    let timer = 0

    const stop = () => {
      window.clearTimeout(timer)
      submenuEl.removeEventListener('pointermove', extend)
      submenuEl.removeAttribute('data-bridge')
      if (bridgeCleanupRef.current === stop) bridgeCleanupRef.current = null
    }

    const extend = (moveEvent: globalThis.PointerEvent) => {
      if (
        moveEvent.target !== submenuEl
        || (fromLeft ? moveEvent.clientX < lastX - 2 : moveEvent.clientX > lastX + 2)
      ) {
        stop()
        return
      }
      lastX = moveEvent.clientX
      window.clearTimeout(timer)
      timer = window.setTimeout(stop, 300)
    }

    timer = window.setTimeout(stop, 300)
    submenuEl.addEventListener('pointermove', extend)
    bridgeCleanupRef.current = stop
  }, [clearBridge, submenuPlacement.side])

  const focusPrimaryButton = useCallback((key: string) => {
    const btn = primaryListRef.current?.querySelector<HTMLButtonElement>(
      `[data-picker-key="${CSS.escape(key)}"]`,
    )
    btn?.focus({ preventScroll: true })
  }, [])

  const openAndFocusSubmenu = useCallback((categoryId: NodeCategoryId) => {
    clearBridge()
    setOpenCategoryId(categoryId)
    setActivePrimaryKey(`cat:${categoryId}`)
    const group = groups.find((item) => item.category.id === categoryId)
    const firstKind = group?.items[0]?.kind ?? null
    setActiveSubKind(firstKind)
    requestAnimationFrame(() => {
      const firstBtn = submenuListRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')
      firstBtn?.focus({ preventScroll: true })
    })
  }, [clearBridge, groups])

  const closeSubmenuToTrigger = useCallback((categoryId: NodeCategoryId) => {
    clearBridge()
    setOpenCategoryId(null)
    setActiveSubKind(null)
    setActivePrimaryKey(`cat:${categoryId}`)
    focusPrimaryButton(`cat:${categoryId}`)
  }, [clearBridge, focusPrimaryButton])

  const handleMenuArrowKeys = (
    event: KeyboardEvent<HTMLElement>,
    container: HTMLElement | null,
  ): boolean => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !container) return false
    const items = Array.from(container.querySelectorAll<HTMLButtonElement>('button.node-picker-item:not(:disabled)'))
    if (!items.length) return false
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement)
    let nextIndex = 0
    if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = items.length - 1
    else if (currentIndex < 0) nextIndex = event.key === 'ArrowUp' ? items.length - 1 : 0
    else nextIndex = (currentIndex + (event.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length

    event.preventDefault()
    event.stopPropagation()
    items[nextIndex].focus({ preventScroll: true })
    return true
  }

  const handlePrimaryKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      onClose()
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (!SUPPORTS_NATIVE_FOCUSGROUP && handleMenuArrowKeys(event, primaryListRef.current)) return
    if (event.key === '/' && document.activeElement !== searchInputRef.current) {
      event.preventDefault()
      searchInputRef.current?.focus({ preventScroll: true })
      return
    }
    const activeBtn = document.activeElement as HTMLElement | null
    const categoryId = activeBtn?.dataset.categoryId as NodeCategoryId | undefined
    if (!categoryId) return

    const openKey = submenuPlacement.side === 'left' ? 'ArrowLeft' : 'ArrowRight'
    if (event.key === openKey || event.key === 'ArrowRight') {
      event.preventDefault()
      event.stopPropagation()
      openAndFocusSubmenu(categoryId)
    }
  }

  const handleSubmenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      onClose()
      return
    }
    const closeKey = submenuPlacement.side === 'left' ? 'ArrowRight' : 'ArrowLeft'
    if (event.key === 'Escape' || event.key === closeKey || event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      if (activeGroup) closeSubmenuToTrigger(activeGroup.category.id)
      return
    }
    if (!SUPPORTS_NATIVE_FOCUSGROUP) {
      handleMenuArrowKeys(event, submenuListRef.current)
    }
  }

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      if (query) updateSearchQuery('')
      else onClose()
      return
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const firstBtn = primaryListRef.current?.querySelector<HTMLButtonElement>('button.node-picker-item:not(:disabled)')
      firstBtn?.focus({ preventScroll: true })
      return
    }
    if (event.key === 'Enter' && hasSearch && searchMatches.length > 0) {
      event.preventDefault()
      const picked = (effectivePrimaryKey?.startsWith('search:')
        ? searchMatches.find((item) => `search:${item.kind}` === effectivePrimaryKey)
        : undefined) ?? searchMatches[0]
      onSelect(picked)
    }
  }

  const isTargetInsideCurrentButton = (event: PointerEvent<HTMLButtonElement>) => {
    const hit = document.elementFromPoint(event.clientX, event.clientY)
    return !hit || event.currentTarget.contains(hit)
  }

  const activeSubEntry = useMemo(
    () => (activeGroup && activeSubKind
      ? activeGroup.items.find((item) => item.kind === activeSubKind) ?? null
      : null),
    [activeGroup, activeSubKind],
  )

  const activeSearchEntry = useMemo(
    () => (hasSearch && effectivePrimaryKey?.startsWith('search:')
      ? searchMatches.find((item) => `search:${item.kind}` === effectivePrimaryKey) ?? null
      : null),
    [hasSearch, effectivePrimaryKey, searchMatches],
  )

  const focusgroupAttrs = { focusgroup: 'menu nomemory' } as Record<string, string>
  const menuRole = SUPPORTS_NATIVE_FOCUSGROUP ? undefined : 'menu'
  const menuItemRole = SUPPORTS_NATIVE_FOCUSGROUP ? undefined : 'menuitem'

  return (
    <div
      className="canvas-picker-layer"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className={`node-picker-panel nowheel${isConnectionPicker ? ' node-picker-panel--connection' : ''}`}
        role="dialog"
        aria-labelledby={headingId}
        tabIndex={-1}
        style={placement}
        ref={setCombinedPanelRef}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
            handleMenuArrowKeys(event, primaryListRef.current)
          } else if (event.key === '/') {
            event.preventDefault()
            searchInputRef.current?.focus({ preventScroll: true })
          } else if (event.key === 'Escape') {
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
        }}
      >
        <div className="node-picker-header">
          <span id={headingId} className="node-picker-heading">
            {isConnectionPicker ? '连接下游节点' : '添加节点'}
          </span>
        </div>

        <div className="node-picker-search">
          <span className="node-picker-search-icon" aria-hidden="true">
            <IconSearch size={14} />
          </span>
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            aria-label="搜索节点"
            placeholder="搜索节点..."
            onChange={(event) => updateSearchQuery(event.target.value)}
            onKeyDown={handleSearchKeyDown}
          />
          {query && (
            <button
              type="button"
              className="node-picker-search-clear"
              aria-label="清空搜索"
              onClick={() => {
                updateSearchQuery('')
                searchInputRef.current?.focus({ preventScroll: true })
              }}
            >
              <IconX size={12} />
            </button>
          )}
        </div>

        <div
          ref={primaryListRef}
          className="node-picker-menu-list"
          role={menuRole}
          aria-labelledby={headingId}
          onKeyDown={handlePrimaryKeyDown}
          onPointerLeave={() => {
            if (!activeGroup) setActivePrimaryKey(null)
          }}
          {...focusgroupAttrs}
        >
          <div
            className={`node-picker-highlight${primaryHighlight.visible ? ' is-visible' : ''}${primaryHighlight.animate ? ' is-animated' : ''}`}
            aria-hidden="true"
            style={{
              transform: `translate3d(0, ${primaryHighlight.y}px, 0)`,
              height: `${primaryHighlight.height}px`,
            }}
          />

          {hasSearch ? (
            searchMatches.length > 0 ? (
              searchMatches.map((item) => {
                const key = `search:${item.kind}`
                const isActive = effectivePrimaryKey === key
                return (
                  <button
                    key={item.kind}
                    type="button"
                    role={menuItemRole}
                    data-picker-key={key}
                    data-node-kind={item.kind}
                    className={`node-picker-item catalog-card${isActive ? ' is-active' : ''}`}
                    title={item.subtitle}
                    onPointerMove={(event) => {
                      if (!isTargetInsideCurrentButton(event)) return
                      setActivePrimaryKey(key)
                    }}
                    onFocus={() => setActivePrimaryKey(key)}
                    onClick={(event) => onSelect(item, { x: event.clientX, y: event.clientY })}
                  >
                    <span
                      className="node-picker-item-icon catalog-icon"
                      style={item.accent ? ({ '--node-icon-color': item.accent } as CSSProperties) : undefined}
                    >
                      {renderCatalogIcon(item.kind)}
                    </span>
                    <strong className="node-picker-item-label">{item.title}</strong>
                  </button>
                )
              })
            ) : (
              <p className="node-picker-empty" role="status">未找到匹配节点</p>
            )
          ) : (
            <>
              {directItems.map((item) => {
                const key = `direct:${item.kind}`
                const isActive = effectivePrimaryKey === key
                return (
                  <button
                    key={item.kind}
                    type="button"
                    role={menuItemRole}
                    data-picker-key={key}
                    data-node-kind={item.kind}
                    className={`node-picker-item catalog-card${isActive ? ' is-active' : ''}`}
                    title={item.subtitle}
                    onPointerMove={(event) => {
                      if (!isTargetInsideCurrentButton(event)) return
                      clearBridge()
                      setActivePrimaryKey(key)
                      if (openCategoryId) {
                        setOpenCategoryId(null)
                        setActiveSubKind(null)
                      }
                    }}
                    onFocus={() => {
                      setActivePrimaryKey(key)
                      if (openCategoryId) {
                        setOpenCategoryId(null)
                        setActiveSubKind(null)
                      }
                    }}
                    onClick={(event) => onSelect(item, { x: event.clientX, y: event.clientY })}
                  >
                    <span
                      className="node-picker-item-icon catalog-icon"
                      style={item.accent ? ({ '--node-icon-color': item.accent } as CSSProperties) : undefined}
                    >
                      {renderCatalogIcon(item.kind)}
                    </span>
                    <strong className="node-picker-item-label">{item.title}</strong>
                  </button>
                )
              })}

              {directItems.length > 0 && groups.length > 0 && (
                <hr className="node-picker-divider" aria-hidden="true" />
              )}

              {groups.map(({ category, items }) => {
                const key = `cat:${category.id}`
                const isExpanded = activeGroup?.category.id === category.id
                const isActive = effectivePrimaryKey === key || isExpanded
                return (
                  <button
                    key={category.id}
                    type="button"
                    role={menuItemRole}
                    data-picker-key={key}
                    data-category-id={category.id}
                    className={`node-picker-item node-picker-category${isActive ? ' is-active' : ''}${isExpanded ? ' is-expanded' : ''}`}
                    aria-haspopup="menu"
                    aria-expanded={isExpanded}
                    aria-controls={isExpanded ? submenuId : undefined}
                    onPointerMove={(event) => {
                      if (!isTargetInsideCurrentButton(event)) return
                      if (openCategoryId !== category.id) {
                        clearBridge()
                        setOpenCategoryId(category.id)
                        setActiveSubKind(null)
                      }
                      setActivePrimaryKey(key)
                    }}
                    onPointerLeave={(event) => {
                      if (openCategoryId === category.id) {
                        startSafeTriangleBridge(event)
                      }
                    }}
                    onFocus={() => {
                      setActivePrimaryKey(key)
                      if (openCategoryId !== category.id) {
                        setOpenCategoryId(category.id)
                        setActiveSubKind(null)
                      }
                    }}
                    onClick={(event) => {
                      clearBridge()
                      if (event.detail === 0) {
                        openAndFocusSubmenu(category.id)
                        return
                      }
                      if (openCategoryId !== category.id) {
                        setOpenCategoryId(category.id)
                        setActiveSubKind(null)
                      }
                      setActivePrimaryKey(key)
                    }}
                  >
                    <span
                      className="node-picker-item-icon"
                      style={category.accent ? ({ '--node-icon-color': category.accent } as CSSProperties) : undefined}
                    >
                      {renderCategoryIcon(category.id)}
                    </span>
                    <strong className="node-picker-item-label">{category.title}</strong>
                    <span className="node-picker-count" aria-hidden="true">{items.length}</span>
                    <span className="node-picker-chevron" aria-hidden="true">
                      <IconChevronRight size={14} />
                    </span>
                  </button>
                )
              })}
            </>
          )}
        </div>

        {hasSearch && searchMatches.length > 0 && (
          <div className="node-picker-footnote" title={activeSearchEntry?.subtitle ?? ''}>
            {activeSearchEntry?.subtitle ?? `共找到 ${searchMatches.length} 个节点`}
          </div>
        )}
      </div>

      {activeGroup && (
        <div
          id={submenuId}
          ref={submenuRef}
          className={`node-picker-submenu nowheel is-side-${submenuPlacement.side}${submenuPlacement.ready ? ' is-ready' : ''}`}
          style={{
            left: submenuPlacement.left,
            top: submenuPlacement.top,
            width: submenuPlacement.width,
            maxHeight: submenuPlacement.maxHeight,
          }}
          onPointerEnter={clearBridge}
        >
          <div className="node-picker-submenu-header">
            <span className="node-picker-submenu-title">{activeGroup.category.title}</span>
            <span className="node-picker-submenu-badge">{activeGroup.items.length}</span>
          </div>

          <div
            key={`list:${activeGroup.category.id}`}
            ref={submenuListRef}
            className="node-picker-menu-list node-picker-submenu-list"
            role={menuRole}
            aria-label={activeGroup.category.title}
            onKeyDown={handleSubmenuKeyDown}
            onPointerLeave={() => setActiveSubKind(null)}
            {...focusgroupAttrs}
          >
            <div
              className={`node-picker-highlight${submenuHighlight.visible ? ' is-visible' : ''}${submenuHighlight.animate ? ' is-animated' : ''}`}
              aria-hidden="true"
              style={{
                transform: `translate3d(0, ${submenuHighlight.y}px, 0)`,
                height: `${submenuHighlight.height}px`,
              }}
            />

            {activeGroup.items.map((item, index) => {
              const key = `sub:${item.kind}`
              const isActive = activeSubKind === item.kind
              return (
                <button
                  key={item.kind}
                  type="button"
                  role={menuItemRole}
                  data-picker-key={key}
                  data-node-kind={item.kind}
                  className={`node-picker-item node-picker-subitem catalog-card${isActive ? ' is-active' : ''}`}
                  style={{ '--item-index': Math.min(index, 9) } as CSSProperties}
                  title={item.subtitle}
                  onPointerMove={() => {
                    if (activeSubKind !== item.kind) setActiveSubKind(item.kind)
                  }}
                  onFocus={() => setActiveSubKind(item.kind)}
                  onClick={(event) => onSelect(item, { x: event.clientX, y: event.clientY })}
                >
                  <span className="node-picker-item-icon catalog-icon" style={{ color: item.accent }}>
                    {renderCatalogIcon(item.kind)}
                  </span>
                  <strong className="node-picker-item-label">{item.title}</strong>
                </button>
              )
            })}
          </div>

          <div
            key={`foot:${activeSubEntry?.kind ?? activeGroup.category.id}`}
            className="node-picker-footnote"
            title={activeSubEntry?.subtitle ?? activeGroup.category.description}
          >
            {activeSubEntry?.subtitle ?? activeGroup.category.description}
          </div>
        </div>
      )}
    </div>
  )
}
