import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { api } from '../api'
import {
  IconCheck,
  IconChevronDown,
  IconClock,
  IconImageTool,
  IconRefresh,
  IconSearch,
  IconStar,
  IconSun,
  IconX,
} from '../components/NavIcons'
import type { LocalFont } from '../types'
import {
  APPROVED_FONTS_KEY,
  buildFontVirtualRows,
  buildRowSampleText,
  computeVirtualLayout,
  FAVORITE_FONTS_KEY,
  filterFonts,
  findVisibleRange,
  FONT_CATEGORY_BADGE,
  FONT_CATEGORY_OPTIONS,
  fontCssFamily,
  PREVIEW_SIZE_CONFIG,
  pushRecentFont,
  readFontPickerPrefs,
  readStringList,
  RECENT_FONTS_KEY,
  resolveLocalFont,
  SAMPLE_MODE_OPTIONS,
  splitHighlightSegments,
  textHasHan,
  toPersistedLocalFont,
  writeFontPickerPrefs,
  writeStringList,
  type FontCategoryFilter,
  type FontPickerPrefs,
  type FontPreviewSize,
  type FontSampleMode,
  type ResolvedLocalFont,
} from './batchFontCatalog'
import { NodeDialogFrame } from './CanvasNodeTools'
import './BatchFontPicker.css'

type PickerProps = {
  value?: LocalFont
  sample: string
  language?: string
  disabled: boolean
  onChange: (font?: LocalFont) => void
  children?: ReactNode
}

function IconMoon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M20 14.5A8 8 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
    </svg>
  )
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const segments = splitHighlightSegments(text, query)
  return (
    <>
      {segments.map((segment, index) =>
        segment.hit ? (
          <mark key={index} className="batch-font-hit">
            {segment.text}
          </mark>
        ) : (
          <span key={index}>{segment.text}</span>
        ),
      )}
    </>
  )
}

export function BatchFontPicker({ value, sample, language = '中文', disabled, onChange, children }: PickerProps) {
  const [open, setOpen] = useState(false)
  const [approvedSnapshot, setApprovedSnapshot] = useState<string[]>(() => readStringList(APPROVED_FONTS_KEY))
  const isApproved = Boolean(value && approvedSnapshot.includes(value.family))

  const openPicker = () => {
    setApprovedSnapshot(readStringList(APPROVED_FONTS_KEY))
    setOpen(true)
  }

  return (
    <div className={`batch-font-field${value ? ' is-local-active' : ''}${!children && !value ? ' is-standalone' : ''}`}>
      {value ? (
        <>
          <div className="batch-font-trigger-group">
            <span className="batch-font-trigger-label">
              本地排版字体
              {isApproved && (
                <span className="batch-font-trigger-badge" title="已在本地标记确认商用授权">
                  <IconCheck size={10} />
                  已商用
                </span>
              )}
            </span>
            <button
              type="button"
              className="batch-font-ps-trigger"
              disabled={disabled}
              aria-haspopup="dialog"
              aria-label={`当前本地字体：${value.label}，点击更换字体`}
              title={`${value.label}${value.family !== value.label ? ` (${value.family})` : ''} · 点击打开字体选择器`}
              onClick={openPicker}
            >
              <span className="batch-font-ps-glyph" aria-hidden="true">
                <IconImageTool tool="text" size={12} />
              </span>
              <span className="batch-font-ps-name" style={{ fontFamily: fontCssFamily(value) }}>
                {value.label}
              </span>
              <span className="batch-font-ps-caret" aria-hidden="true">
                <IconChevronDown size={13} />
              </span>
            </button>
          </div>
          <button
            type="button"
            className="canvas-batch-ghost-btn batch-font-ai-reset"
            disabled={disabled}
            title="停用本地排版，恢复 AI 字体风格"
            onClick={() => onChange(undefined)}
          >
            用 AI
          </button>
        </>
      ) : children ? (
        <>
          {children}
          <button
            type="button"
            className="canvas-batch-ghost-btn batch-font-local-btn"
            disabled={disabled}
            aria-haspopup="dialog"
            title="选用本机安装的字体直接排版，所见即所得"
            onClick={openPicker}
          >
            <IconImageTool tool="text" size={12} />
            <span>本地字体</span>
          </button>
        </>
      ) : (
        <div className="batch-font-trigger-group">
          <span className="batch-font-trigger-label">排版字体</span>
          <button
            type="button"
            className="batch-font-ps-trigger is-ai-default"
            disabled={disabled}
            aria-haspopup="dialog"
            title="当前由 AI 自动排版，点击改用本机字体直排"
            onClick={openPicker}
          >
            <span className="batch-font-ps-glyph" aria-hidden="true">
              <IconImageTool tool="text" size={12} />
            </span>
            <span className="batch-font-ps-name">AI 自动排版</span>
            <span className="batch-font-ps-hint">选本地字体</span>
            <span className="batch-font-ps-caret" aria-hidden="true">
              <IconChevronDown size={13} />
            </span>
          </button>
        </div>
      )}
      {open &&
        createPortal(
          <FontDialog
            value={value}
            sample={sample}
            language={language}
            disabled={disabled}
            onChange={next => {
              setApprovedSnapshot(readStringList(APPROVED_FONTS_KEY))
              onChange(next)
            }}
            close={() => {
              setApprovedSnapshot(readStringList(APPROVED_FONTS_KEY))
              setOpen(false)
            }}
          />,
          document.body,
        )}
    </div>
  )
}

type CheckState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'ok' }
  | { status: 'missing'; message: string }

function FontDialog({
  value,
  sample,
  language = '中文',
  onChange,
  close,
  disabled,
}: PickerProps & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listViewportRef = useRef<HTMLDivElement>(null)
  const initialScrollDoneRef = useRef(false)
  const listboxId = useId()
  const previewInputId = useId()

  const initialSample = sample.replaceAll('|', ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || '春日好礼 Aa 123'
  const preferZhByContext = language === '中文' || textHasHan(initialSample)

  const [fonts, setFonts] = useState<ResolvedLocalFont[]>()
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState(initialSample)
  const [category, setCategory] = useState<FontCategoryFilter>('all')
  const [zhOnly, setZhOnly] = useState(() => {
    if (value) {
      return resolveLocalFont(value).supportsZh && preferZhByContext
    }
    return preferZhByContext
  })
  const [onlyFavorites, setOnlyFavorites] = useState(false)
  const [onlyApproved, setOnlyApproved] = useState(false)
  const [approved, setApproved] = useState<string[]>(() => readStringList(APPROVED_FONTS_KEY))
  const [favorites, setFavorites] = useState<string[]>(() => readStringList(FAVORITE_FONTS_KEY))
  const [recents, setRecents] = useState<string[]>(() => readStringList(RECENT_FONTS_KEY))
  const [prefs, setPrefs] = useState<FontPickerPrefs>(readFontPickerPrefs)
  const [choice, setChoice] = useState<string | undefined>(value?.family)
  const [hoveredFamily, setHoveredFamily] = useState<string | undefined>(undefined)
  const [checkCache, setCheckCache] = useState<Record<string, string>>({})
  const [version, setVersion] = useState(0)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(320)

  const approvedSet = useMemo(() => new Set(approved), [approved])
  const favoritesSet = useMemo(() => new Set(favorites), [favorites])

  const updatePrefs = useCallback((patch: Partial<FontPickerPrefs>) => {
    setPrefs(prev => {
      const next = { ...prev, ...patch }
      writeFontPickerPrefs(next)
      return next
    })
  }, [])

  // 打开原生模态框并支持点击外部轻关闭（遵循 dialog closedby 渐进增强规范）
  useEffect(() => {
    const el = dialog.current
    if (!el) return
    el.setAttribute('closedby', 'any')
    if (!el.open) el.showModal()
    searchRef.current?.focus()

    if ('closedBy' in HTMLDialogElement.prototype) return
    const isOutside = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect()
      return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom
    }
    let pressedOutside = false
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e)
    }
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) el.close()
      pressedOutside = false
    }
    el.addEventListener('pointerdown', onPointerDown)
    el.addEventListener('pointerup', onPointerUp)
    return () => {
      el.removeEventListener('pointerdown', onPointerDown)
      el.removeEventListener('pointerup', onPointerUp)
    }
  }, [])

  // 拉取 Windows 本地字体列表
  useEffect(() => {
    let active = true
    api
      .listCanvasFonts()
      .then(rows => {
        if (!active) return
        const resolved = rows
          .map(resolveLocalFont)
          .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))
        setFonts(resolved)
        if (value) {
          const matched = resolved.find(item => item.family === value.family)
          if (matched && !matched.supportsZh) setZhOnly(false)
        } else if (!resolved.some(item => item.supportsZh)) {
          setZhOnly(false)
        }
      })
      .catch(reason => {
        if (active) setError(String(reason))
      })
    return () => {
      active = false
    }
  }, [version, value])

  // 监测列表视口高度以计算虚拟滚动窗口
  useEffect(() => {
    const node = listViewportRef.current
    if (!node) return
    const measure = () => {
      if (node.clientHeight > 0) setViewportHeight(node.clientHeight)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [fonts])

  const zhCount = useMemo(() => (fonts ? fonts.filter(item => item.supportsZh).length : 0), [fonts])
  const favoriteCount = useMemo(
    () => (fonts ? fonts.filter(item => favoritesSet.has(item.family)).length : 0),
    [fonts, favoritesSet],
  )
  const approvedCount = useMemo(
    () => (fonts ? fonts.filter(item => approvedSet.has(item.family)).length : 0),
    [fonts, approvedSet],
  )

  const filtered = useMemo(() => {
    if (!fonts) return []
    return filterFonts(fonts, {
      query,
      zhOnly,
      category,
      onlyFavorites,
      onlyApproved,
      favorites: favoritesSet,
      approved: approvedSet,
    })
  }, [fonts, query, zhOnly, category, onlyFavorites, onlyApproved, favoritesSet, approvedSet])

  // 当「仅中文」下搜不到时，计算在「全部字体」中可命中的数量，给出零摩擦一键放开提示
  const relaxedAllCount = useMemo(() => {
    if (!fonts || !zhOnly || filtered.length > 0 || !query.trim()) return 0
    return filterFonts(fonts, {
      query,
      zhOnly: false,
      category,
      onlyFavorites,
      onlyApproved,
      favorites: favoritesSet,
      approved: approvedSet,
    }).length
  }, [fonts, zhOnly, filtered.length, query, category, onlyFavorites, onlyApproved, favoritesSet, approvedSet])

  const showRecentGroup = !query.trim() && category === 'all' && !onlyFavorites && !onlyApproved
  const hasActiveFilters = !showRecentGroup || zhOnly
  const { rows, optionIndices } = useMemo(
    () => buildFontVirtualRows(filtered, recents, showRecentGroup),
    [filtered, recents, showRecentGroup],
  )

  const sizeConfig = PREVIEW_SIZE_CONFIG[prefs.size]
  const layout = useMemo(() => computeVirtualLayout(rows, sizeConfig.rowHeight), [rows, sizeConfig.rowHeight])
  const visibleRange = useMemo(
    () => findVisibleRange(layout, scrollTop, viewportHeight, 6),
    [layout, scrollTop, viewportHeight],
  )

  const selected = useMemo(
    () => filtered.find(item => item.family === choice) ?? filtered[0],
    [filtered, choice],
  )
  const hovered = useMemo(
    () => (hoveredFamily ? filtered.find(item => item.family === hoveredFamily) : undefined),
    [filtered, hoveredFamily],
  )
  const previewFont = hovered ?? selected
  const isHoverPreviewing = Boolean(hovered && selected && hovered.family !== selected.family)
  const missingSavedFont = Boolean(value && fonts && !fonts.some(font => font.family === value.family))

  const selectedConfirmed = Boolean(selected && approvedSet.has(selected.family))
  const selectedRowIndex = useMemo(() => {
    if (!selected) return -1
    const inAll = rows.findIndex(row => row.kind === 'font' && row.group === 'all' && row.font.family === selected.family)
    if (inAll !== -1) return inAll
    return rows.findIndex(row => row.kind === 'font' && row.font.family === selected.family)
  }, [rows, selected])

  const scrollRowIntoView = useCallback(
    (rowIndex: number, align: 'nearest' | 'center' = 'nearest') => {
      const el = listViewportRef.current
      if (!el || rowIndex < 0 || rowIndex >= layout.offsets.length) return
      const top = layout.offsets[rowIndex]
      const height = layout.heights[rowIndex]
      const bottom = top + height
      const viewTop = el.scrollTop
      const viewBottom = viewTop + el.clientHeight
      if (align === 'center') {
        el.scrollTop = Math.max(0, top - Math.max(0, (el.clientHeight - height) / 2))
        return
      }
      if (top < viewTop) {
        el.scrollTop = top
      } else if (bottom > viewBottom) {
        el.scrollTop = Math.max(0, bottom - el.clientHeight)
      }
    },
    [layout],
  )

  // 首次加载完成时自动滚动到当前已选字体
  useEffect(() => {
    if (!fonts || initialScrollDoneRef.current) return
    initialScrollDoneRef.current = true
    if (value && selectedRowIndex >= 0) {
      requestAnimationFrame(() => scrollRowIntoView(selectedRowIndex, 'center'))
    }
  }, [fonts, value, selectedRowIndex, scrollRowIntoView])

  // 筛选条件改变导致总高度变小时，防止滚动位置越界
  useEffect(() => {
    const el = listViewportRef.current
    if (!el) return
    const maxScroll = Math.max(0, layout.totalHeight - el.clientHeight)
    if (el.scrollTop > maxScroll) {
      el.scrollTop = maxScroll
      setScrollTop(maxScroll)
    }
  }, [layout.totalHeight])

  // 防抖 + 缓存检查当前预览字体的缺字情况（完全由 state 派生，满足 React Compiler 纯渲染要求）
  const activeCheckKey = previewFont?.family && preview.trim() ? `${previewFont.family}\0${preview.trim()}` : ''
  const hasCachedCheck = activeCheckKey ? Object.hasOwn(checkCache, activeCheckKey) : false
  const cachedCheckMessage = hasCachedCheck ? checkCache[activeCheckKey] : undefined
  const checkState: CheckState = !activeCheckKey
    ? { status: 'idle' }
    : !hasCachedCheck
      ? { status: 'checking' }
      : cachedCheckMessage === ''
        ? { status: 'ok' }
        : { status: 'missing', message: cachedCheckMessage ?? '' }

  useEffect(() => {
    const targetFamily = previewFont?.family
    const trimmed = preview.trim()
    if (!targetFamily || !trimmed) return
    const cacheKey = `${targetFamily}\0${trimmed}`
    if (Object.hasOwn(checkCache, cacheKey)) return
    let active = true
    const timer = window.setTimeout(() => {
      api
        .checkCanvasFonts([{ family: targetFamily, title: trimmed, body: '', area: [0, 0, 1, 1], align: 'center' }])
        .then(() => {
          if (active) setCheckCache(prev => (Object.hasOwn(prev, cacheKey) ? prev : { ...prev, [cacheKey]: '' }))
        })
        .catch(reason => {
          const msg = String(reason)
          if (active) setCheckCache(prev => (Object.hasOwn(prev, cacheKey) ? prev : { ...prev, [cacheKey]: msg }))
        })
    }, 140)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [previewFont?.family, preview, checkCache])

  const toggleFavorite = useCallback((family: string) => {
    setFavorites(prev => {
      const exists = prev.includes(family)
      const next = exists ? prev.filter(item => item !== family) : [family, ...prev]
      if (!writeStringList(FAVORITE_FONTS_KEY, next)) {
        setError('本机无法保存收藏标记')
        return prev
      }
      return next
    })
  }, [])

  const toggleApproved = useCallback((family: string) => {
    setApproved(prev => {
      const exists = prev.includes(family)
      const next = exists ? prev.filter(item => item !== family) : [...prev, family]
      if (!writeStringList(APPROVED_FONTS_KEY, next)) {
        setError('本机无法保存商用授权标记')
        return prev
      }
      return next
    })
  }, [])

  const applyFont = useCallback(
    (font: ResolvedLocalFont | undefined) => {
      if (!font || disabled) return
      const nextRecents = pushRecentFont(recents, font.family)
      writeStringList(RECENT_FONTS_KEY, nextRecents)
      setRecents(nextRecents)
      onChange(toPersistedLocalFont(font))
      dialog.current?.close()
    },
    [disabled, onChange, recents],
  )

  const stepSelection = useCallback(
    (delta: number) => {
      if (!filtered.length) return
      const currentIdx = selected ? filtered.findIndex(item => item.family === selected.family) : -1
      const nextIdx =
        currentIdx === -1
          ? delta > 0
            ? 0
            : filtered.length - 1
          : Math.max(0, Math.min(filtered.length - 1, currentIdx + delta))
      const nextFont = filtered[nextIdx]
      if (!nextFont) return
      setHoveredFamily(undefined)
      setChoice(nextFont.family)
      const rowIdx = rows.findIndex(row => row.kind === 'font' && row.group === 'all' && row.font.family === nextFont.family)
      scrollRowIntoView(rowIdx >= 0 ? rowIdx : rows.findIndex(row => row.kind === 'font' && row.font.family === nextFont.family))
    },
    [filtered, selected, rows, scrollRowIntoView],
  )

  const handleNavigationKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>, fromSearch = false) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        stepSelection(1)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        stepSelection(-1)
      } else if (event.key === 'PageDown') {
        event.preventDefault()
        stepSelection(Math.max(1, Math.floor(viewportHeight / sizeConfig.rowHeight) - 1))
      } else if (event.key === 'PageUp') {
        event.preventDefault()
        stepSelection(-Math.max(1, Math.floor(viewportHeight / sizeConfig.rowHeight) - 1))
      } else if (!fromSearch && event.key === 'Home' && filtered.length) {
        event.preventDefault()
        setHoveredFamily(undefined)
        setChoice(filtered[0].family)
        scrollRowIntoView(optionIndices[0] ?? 0)
      } else if (!fromSearch && event.key === 'End' && filtered.length) {
        event.preventDefault()
        const last = filtered[filtered.length - 1]
        setHoveredFamily(undefined)
        setChoice(last.family)
        scrollRowIntoView(optionIndices[optionIndices.length - 1] ?? rows.length - 1)
      } else if (event.key === 'Enter' && selected && !disabled) {
        event.preventDefault()
        applyFont(selected)
      }
    },
    [stepSelection, viewportHeight, sizeConfig.rowHeight, filtered, scrollRowIntoView, optionIndices, rows.length, selected, disabled, applyFont],
  )

  const resetFilters = () => {
    setQuery('')
    setCategory('all')
    setZhOnly(false)
    setOnlyFavorites(false)
    setOnlyApproved(false)
    searchRef.current?.focus()
  }

  const refreshFonts = () => {
    setCheckCache({})
    initialScrollDoneRef.current = false
    setFonts(undefined)
    setError('')
    setVersion(n => n + 1)
  }

  const activeDescendantId =
    selectedRowIndex >= 0 ? `${listboxId}-opt-${selectedRowIndex}` : undefined

  const totalFontCount = fonts?.length ?? 0

  return (
    <NodeDialogFrame
      dialog={dialog}
      title="选择本地字体"
      className="batch-font-dialog"
      onOpenChange={shown => {
        if (!shown) close()
      }}
      closeIcon
      heading={
        <div className="batch-font-heading-meta">
          {fonts && (
            <span className="batch-font-total-pill" aria-label={`本机共安装 ${totalFontCount} 款字体`}>
              {totalFontCount} 款
            </span>
          )}
          <p className="batch-font-subtitle">AI 生成留白底图，本地用所选字体直排文案 · 请自行确认商用授权</p>
        </div>
      }
    >
      <div className="batch-font-workbench">
        {/* PS 风格顶部检索与分类栏 */}
        <div className="batch-font-toolbar">
          <div className="batch-font-search-row">
            <div className="batch-font-search-box">
              <span className="batch-font-search-icon" aria-hidden="true">
                <IconSearch size={14} />
              </span>
              <input
                type="search"
                ref={searchRef}
                placeholder="搜索中英文名称（支持多词，↑↓ 选择，Enter 应用）"
                aria-label="搜索本地字体"
                aria-controls={listboxId}
                aria-activedescendant={activeDescendantId}
                value={query}
                onChange={event => setQuery(event.target.value)}
                onKeyDown={event => handleNavigationKeyDown(event, true)}
              />
              {query && (
                <button
                  type="button"
                  className="batch-font-clear-btn"
                  aria-label="清空搜索词"
                  onClick={() => {
                    setQuery('')
                    searchRef.current?.focus()
                  }}
                >
                  <IconX size={12} />
                </button>
              )}
            </div>
            <label className="batch-font-category-select">
              <span className="batch-font-sr-only">字体风格分类</span>
              <select
                aria-label="按字体风格筛选"
                value={category}
                onChange={event => setCategory(event.target.value as FontCategoryFilter)}
              >
                {FONT_CATEGORY_OPTIONS.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="batch-font-icon-btn"
              aria-label="刷新系统字体列表"
              title="重新读取 Windows 系统字体"
              disabled={!fonts && !error}
              onClick={refreshFonts}
            >
              <IconRefresh size={14} />
            </button>
          </div>

          <div className="batch-font-filter-row">
            <div className="batch-font-filter-group" role="group" aria-label="字体筛选条件">
              <div className="batch-font-segmented" role="group" aria-label="语言覆盖范围">
                <button
                  type="button"
                  aria-pressed={zhOnly}
                  disabled={!fonts || zhCount === 0}
                  onClick={() => setZhOnly(true)}
                  title="仅显示支持中文的字体"
                >
                  中文
                  {fonts ? <span className="batch-font-chip-count">{zhCount}</span> : null}
                </button>
                <button
                  type="button"
                  aria-pressed={!zhOnly}
                  disabled={!fonts}
                  onClick={() => setZhOnly(false)}
                  title="显示全部系统字体"
                >
                  全部
                  {fonts ? <span className="batch-font-chip-count">{totalFontCount}</span> : null}
                </button>
              </div>

              <button
                type="button"
                className="batch-font-filter-chip"
                aria-pressed={onlyFavorites}
                disabled={!fonts}
                onClick={() => setOnlyFavorites(prev => !prev)}
                title="只看星标收藏的字体"
              >
                <IconStar size={13} filled={onlyFavorites} />
                <span>收藏</span>
                {favoriteCount > 0 && <span className="batch-font-chip-count">{favoriteCount}</span>}
              </button>

              <button
                type="button"
                className="batch-font-filter-chip"
                aria-pressed={onlyApproved}
                disabled={!fonts}
                onClick={() => setOnlyApproved(prev => !prev)}
                title="只看已确认商用授权的字体"
              >
                <IconImageTool tool="shield" size={13} />
                <span>已商用</span>
                {approvedCount > 0 && <span className="batch-font-chip-count">{approvedCount}</span>}
              </button>
            </div>

            <div className="batch-font-display-group" role="group" aria-label="列表样例显示设置">
              <label className="batch-font-sample-mode">
                <span className="batch-font-sr-only">列表样例内容</span>
                <select
                  aria-label="列表样例显示内容"
                  value={prefs.sampleMode}
                  onChange={event => updatePrefs({ sampleMode: event.target.value as FontSampleMode })}
                >
                  {SAMPLE_MODE_OPTIONS.map(opt => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <div className="batch-font-segmented is-size" role="group" aria-label="样例预览字号">
                {(['sm', 'md', 'lg'] as FontPreviewSize[]).map(sizeKey => (
                  <button
                    key={sizeKey}
                    type="button"
                    aria-pressed={prefs.size === sizeKey}
                    aria-label={`预览字号：${PREVIEW_SIZE_CONFIG[sizeKey].label}`}
                    title={`列表样例字号：${PREVIEW_SIZE_CONFIG[sizeKey].label}`}
                    onClick={() => updatePrefs({ size: sizeKey })}
                  >
                    {PREVIEW_SIZE_CONFIG[sizeKey].label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 中部：PS 风格左名右样虚拟滚动列表 */}
        <div className="batch-font-list-shell">
          <div className="batch-font-list-head" aria-hidden="true">
            <span>
              字体名称
              {fonts && (
                <strong className="batch-font-match-count">
                  {filtered.length === totalFontCount ? `${totalFontCount} 款` : `匹配 ${filtered.length} 款`}
                </strong>
              )}
            </span>
            <span>实时字形样例 · 双击快速应用</span>
          </div>

          {error ? (
            <div className="batch-font-empty" role="alert">
              <p>{error}</p>
              <button type="button" onClick={refreshFonts}>
                重新读取字体
              </button>
            </div>
          ) : !fonts ? (
            <div className="batch-font-loading" aria-busy="true">
              {Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="batch-font-skeleton-row">
                  <span className="batch-font-skeleton-name" />
                  <span className="batch-font-skeleton-sample" />
                </div>
              ))}
              <p className="batch-font-loading-note">正在读取 Windows 系统字体…</p>
            </div>
          ) : filtered.length === 0 ? (
            <div className="batch-font-empty" role="status">
              <p>
                {relaxedAllCount > 0
                  ? `当前「仅中文」下无匹配，但在全部字体中找到 ${relaxedAllCount} 款相关字体。`
                  : onlyFavorites
                    ? '暂无符合条件的收藏字体，可点行首星标收藏常用字体。'
                    : onlyApproved
                      ? '暂无符合条件的已确认商用字体，可在下方勾选确认授权。'
                      : '没有找到匹配的字体，试试简化搜索词或放宽筛选条件。'}
              </p>
              <div className="batch-font-empty-actions">
                {relaxedAllCount > 0 && (
                  <button type="button" className="is-primary" onClick={() => setZhOnly(false)}>
                    查看全部中的 {relaxedAllCount} 款
                  </button>
                )}
                {hasActiveFilters && (
                  <button type="button" onClick={resetFilters}>
                    重置全部筛选
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div
              ref={listViewportRef}
              id={listboxId}
              role="listbox"
              tabIndex={0}
              aria-label="本地字体列表"
              aria-activedescendant={activeDescendantId}
              className="batch-font-viewport"
              onScroll={event => setScrollTop(event.currentTarget.scrollTop)}
              onMouseLeave={() => setHoveredFamily(undefined)}
              onKeyDown={event => handleNavigationKeyDown(event, false)}
            >
              <div className="batch-font-canvas" style={{ height: `${layout.totalHeight}px` }}>
                {rows.slice(visibleRange.start, visibleRange.end).map((row, sliceIdx) => {
                  const rowIndex = visibleRange.start + sliceIdx
                  const top = layout.offsets[rowIndex]
                  const height = layout.heights[rowIndex]

                  if (row.kind === 'section') {
                    return (
                      <div
                        key={row.key}
                        className="batch-font-section-row"
                        style={{ transform: `translateY(${top}px)`, height: `${height}px` }}
                      >
                        <span className="batch-font-section-title">
                          {row.key === 'section-recent' && <IconClock size={12} />}
                          {row.title}
                        </span>
                        <span className="batch-font-section-count">{row.count}</span>
                      </div>
                    )
                  }

                  const { font } = row
                  const isSelected = selected?.family === font.family
                  const isFav = favoritesSet.has(font.family)
                  const isConfirmed = approvedSet.has(font.family)
                  const rowSample = buildRowSampleText(font, prefs.sampleMode, preview)
                  const showSubFamily = font.family !== font.label

                  return (
                    <div
                      key={row.key}
                      id={`${listboxId}-opt-${rowIndex}`}
                      role="option"
                      aria-selected={isSelected}
                      aria-setsize={optionIndices.length}
                      aria-posinset={row.optionIndex + 1}
                      className={`batch-font-option${isSelected ? ' is-selected' : ''}${hoveredFamily === font.family ? ' is-hovered' : ''}`}
                      style={{ transform: `translateY(${top}px)`, height: `${height}px` }}
                      onMouseEnter={() => setHoveredFamily(font.family)}
                      onClick={() => setChoice(font.family)}
                      onDoubleClick={() => applyFont(font)}
                    >
                      <button
                        type="button"
                        tabIndex={-1}
                        className={`batch-font-star-btn${isFav ? ' is-active' : ''}`}
                        aria-label={isFav ? `取消收藏 ${font.label}` : `收藏 ${font.label}`}
                        title={isFav ? '取消星标收藏' : '星标收藏字体'}
                        onClick={event => {
                          event.stopPropagation()
                          toggleFavorite(font.family)
                        }}
                      >
                        <IconStar size={13} filled={isFav} />
                      </button>

                      <div className="batch-font-name-col">
                        <div className="batch-font-primary-line">
                          <span className="batch-font-label-text" title={font.label}>
                            <HighlightText text={font.label} query={query} />
                          </span>
                          {isConfirmed && (
                            <span className="batch-font-pill is-approved" title="已在本机标记确认商用授权">
                              <IconCheck size={10} />
                              商用
                            </span>
                          )}
                          {!font.supportsZh && <span className="batch-font-pill is-latin">西文</span>}
                        </div>
                        {(showSubFamily || font.faceCount > 1) && (
                          <div className="batch-font-meta-line">
                            {showSubFamily && (
                              <span className="batch-font-family-sub" title={font.family}>
                                <HighlightText text={font.family} query={query} />
                              </span>
                            )}
                            {font.faceCount > 1 && (
                              <span className="batch-font-face-count">{font.faceCount} 样式</span>
                            )}
                          </div>
                        )}
                      </div>

                      <div
                        className="batch-font-sample-col"
                        style={{
                          fontFamily: fontCssFamily(font),
                          fontSize: `${sizeConfig.samplePx}px`,
                        }}
                      >
                        {rowSample}
                      </div>

                      <span className="batch-font-selected-mark" aria-hidden="true">
                        {isSelected ? <IconCheck size={14} /> : null}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        {missingSavedFont && value && (
          <p className="batch-font-missing-banner" role="alert">
            本机未找到原保存的「{value.label}」，请从上方列表中另选本地字体。
          </p>
        )}

        {/* 底部实时试写预览台 */}
        <section className={`batch-font-stage is-tone-${prefs.tone}`} aria-label="实时试写预览">
          <div className="batch-font-stage-bar">
            <div className="batch-font-stage-info">
              {previewFont ? (
                <>
                  <strong>{previewFont.label}</strong>
                  <span className="batch-font-stage-cat">{FONT_CATEGORY_BADGE[previewFont.category]}</span>
                  {previewFont.family !== previewFont.label && (
                    <span className="batch-font-stage-sub">{previewFont.family}</span>
                  )}
                  {isHoverPreviewing && <span className="batch-font-stage-hover-tag">悬停预览</span>}
                </>
              ) : (
                <span className="batch-font-stage-sub">选择一款字体即可实时试写效果</span>
              )}
            </div>

            <div className="batch-font-stage-tools">
              <div className="batch-font-tone-switch" role="group" aria-label="预览画板底色">
                <button
                  type="button"
                  aria-pressed={prefs.tone === 'light'}
                  aria-label="浅色背景预览"
                  title="模拟浅色底图（深色文字）"
                  onClick={() => updatePrefs({ tone: 'light' })}
                >
                  <IconSun size={13} />
                </button>
                <button
                  type="button"
                  aria-pressed={prefs.tone === 'dark'}
                  aria-label="深色背景预览"
                  title="模拟深色底图（白色文字）"
                  onClick={() => updatePrefs({ tone: 'dark' })}
                >
                  <IconMoon size={13} />
                </button>
              </div>
            </div>
          </div>

          <div className="batch-font-stage-canvas">
            <label htmlFor={previewInputId} className="batch-font-sr-only">
              输入实时试写预览文字
            </label>
            <input
              id={previewInputId}
              className="batch-font-preview-input"
              value={preview}
              maxLength={120}
              placeholder="输入商品标题或卖点实时试写…"
              style={{
                fontFamily: previewFont ? fontCssFamily(previewFont) : undefined,
                fontSize: `${sizeConfig.stagePx}px`,
              }}
              onChange={event => setPreview(event.target.value)}
            />
          </div>

          <div className="batch-font-stage-status">
            <div className={`batch-font-glyph-check is-${checkState.status}`} role="status">
              {!previewFont || !preview.trim() ? (
                <span>输入文字即可实时校验字形完整性</span>
              ) : checkState.status === 'checking' ? (
                <span>正在校验当前文案字形支持…</span>
              ) : checkState.status === 'ok' ? (
                <>
                  <IconCheck size={13} />
                  <span>当前文案全部字符完整支持</span>
                </>
              ) : checkState.status === 'missing' ? (
                <span>{checkState.message}</span>
              ) : null}
            </div>

            {selected && (
              <label className="batch-font-approve-toggle">
                <input
                  type="checkbox"
                  checked={selectedConfirmed}
                  onChange={() => toggleApproved(selected.family)}
                />
                <span>我已确认「{selected.label}」商用授权</span>
              </label>
            )}
          </div>
        </section>

        {/* 底部操作确认栏 */}
        <footer className="batch-font-footer">
          <small>收藏与授权标记仅保存在本机 · 批量生成前自动检查缺字</small>
          <div className="batch-font-footer-actions">
            <button type="button" className="batch-font-cancel" onClick={() => dialog.current?.close()}>
              取消
            </button>
            <button
              type="button"
              className="batch-font-apply"
              disabled={!selected || disabled}
              onClick={() => applyFont(selected)}
            >
              应用到整批
            </button>
          </div>
        </footer>
      </div>
    </NodeDialogFrame>
  )
}
