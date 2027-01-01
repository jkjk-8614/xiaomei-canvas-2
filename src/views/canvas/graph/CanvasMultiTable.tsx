import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react'
import type { AdvancedData } from './advancedTypes'
import { isActTitle, wholeSeconds } from './scriptTiming'
import { TableStoryDialog } from './TableStoryDialog'
import { useScriptDirector } from './useScriptDirector'
import { api } from '../../../api'
import { IconImageTool, IconTrash } from '../../../components/NavIcons'
import { useNodeAction, type Table } from './canvasNodeData'
import { NodeDialogFrame, NodeError, type NodePatch } from './CanvasNodeTools'
import { shotHandle } from '../video/videoBreakdownModel'
import {
  changeScriptRows,
  createScriptTable,
  EMPTY_MULTI_TABLE,
  durationMs,
  scriptTiming,
  classifyTableColumn,
  computeMultiTableCardSize,
  computeTableColumnPixels,
  computeTableColumnWidths,
  normalizeMultiTable,
  parseMultiTableText,
  splitCellParagraphs,
} from './multiTableModel'

type TableViewMode = 'table' | 'segments'
type CellCoord = { row: number; col: number }

function IconPlusStroke({ size = 12, strokeWidth = 1.8 }: { size?: number; strokeWidth?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function IconCloseStroke({ size = 11 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

function IconImportStroke({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12m-4-4 4 4 4-4M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
    </svg>
  )
}

function isImeConfirm(event: KeyboardEvent<HTMLElement>): boolean {
  return event.nativeEvent.isComposing || event.keyCode === 229
}

function AutoGrowCellTextarea({
  value,
  ariaLabel,
  placeholder,
  disabled,
  onChange,
  onCommit,
}: {
  value: string
  ariaLabel: string
  placeholder?: string
  disabled?: boolean
  onChange: (next: string) => void
  onCommit: () => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    const end = el.value.length
    el.setSelectionRange(end, end)
  }, [])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content')) {
      return
    }
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 320)}px`
  }, [value])

  return (
    <textarea
      ref={ref}
      className="canvas-mt-cell-textarea"
      rows={1}
      aria-label={ariaLabel}
      placeholder={placeholder}
      value={value}
      readOnly={disabled}
      onChange={event => onChange(event.target.value)}
      onBlur={onCommit}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          onCommit()
          return
        }
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          if (isImeConfirm(event)) return
          onCommit()
        }
      }}
    />
  )
}

function ColumnHeaderInput({
  value,
  ariaLabel,
  disabled,
  onChange,
  onCommit,
}: {
  value: string
  ariaLabel: string
  disabled?: boolean
  onChange: (next: string) => void
  onCommit: () => void
}) {
  const ref = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.select()
  }, [])

  return (
    <input
      ref={ref}
      type="text"
      className="canvas-mt-col-input"
      aria-label={ariaLabel}
      value={value}
      readOnly={disabled}
      onChange={event => onChange(event.target.value)}
      onBlur={onCommit}
      onKeyDown={event => {
        event.stopPropagation()
        if (event.key === 'Escape') {
          event.preventDefault()
          onCommit()
          return
        }
        if (event.key === 'Enter') {
          event.preventDefault()
          if (isImeConfirm(event)) return
          onCommit()
        }
      }}
    />
  )
}

function FormattedCellContent({
  value,
  emptyHint,
  tabular,
}: {
  value: string
  emptyHint?: string
  tabular?: boolean
}) {
  const blocks = useMemo(() => splitCellParagraphs(value), [value])
  if (!blocks.length) {
    return <span className="canvas-mt-empty">{emptyHint ?? '—'}</span>
  }
  return (
    <span className={`canvas-mt-paragraphs${tabular ? ' is-tabular' : ''}`}>
      {blocks.map((block, index) => (
        <span
          key={index}
          className={`canvas-mt-para${block.spacer ? ' is-spaced' : ''}`}
        >
          {block.text}
        </span>
      ))}
    </span>
  )
}

interface TableSurfaceProps {
  table: Table
  busy: boolean
  expanded?: boolean
  timing: ReturnType<typeof scriptTiming> | null
  canOutputShot: boolean
  scrollRef?: RefObject<HTMLDivElement | null>
  hoveredRow?: number | null
  onHoverRow?: (rowIndex: number | null) => void
  onSectionTitle: (index: number, title: string) => void
  onOutputShot: (index: number) => void
  onInsertShot: (index: number) => void
  viewMode: TableViewMode
  onUpdateColumn: (colIndex: number, value: string) => void
  onUpdateCell: (rowIndex: number, colIndex: number, value: string) => void
  onRemoveRow: (rowIndex: number) => void
  onRemoveColumn: (colIndex: number) => void
}

function TableGridSurface({
  table,
  busy,
  expanded,
  timing,
  canOutputShot,
  scrollRef,
  hoveredRow,
  onHoverRow,
  onSectionTitle,
  onOutputShot,
  onInsertShot,
  onUpdateColumn,
  onUpdateCell,
  onRemoveRow,
  onRemoveColumn,
}: Omit<TableSurfaceProps, 'viewMode'>) {
  const [editingCell, setEditingCell] = useState<CellCoord | null>(null)
  const [editingCol, setEditingCol] = useState<number | null>(null)
  const colPixels = useMemo(() => {
    if (table.columns.length < 3) return null
    if (timing && table.columns.length === 6) return [60, 95, 105, 300, 215, 85]
    return computeTableColumnPixels(table.columns, table.rows)
  }, [table.columns, table.rows, timing])
  const colWidths = useMemo(() => {
    if (!colPixels) return computeTableColumnWidths(table.columns, table.rows)
    const total = colPixels.reduce((sum, px) => sum + px, 0) || 1
    return colPixels.map(px => `${((px / total) * 100).toFixed(3)}%`)
  }, [colPixels, table.columns, table.rows])
  const totalMinWidth = useMemo(() => {
    if (!colPixels) return undefined
    if (timing && table.columns.length === 6) return 720
    return colPixels.reduce((sum, px) => sum + px, 0)
  }, [colPixels, table.columns.length, timing])
  const colRoles = useMemo(
    () => table.columns.map((name, i) => classifyTableColumn(name, i, table.columns.length)),
    [table.columns],
  )
  const headers = new Map(timing?.groups.map((group, i) => [group.start, { ...group, i }]))
  const isWide = table.columns.length >= 3
  const isDenseStoryboard = table.columns.length >= 8
  // 画布节点视图中单镜输出 `+` 已移至卡片外侧轨道；仅在全屏弹窗内保留独立尾列便于出图。
  const showInlineActionCol = Boolean(expanded && canOutputShot)
  const totalColSpan = table.columns.length + (showInlineActionCol ? 1 : 0)

  return (
    <div
      ref={scrollRef}
      className={`canvas-table-scroll canvas-mt-scroll nowheel${expanded ? ' is-expanded' : ''}${isWide ? ' is-wide' : ' is-narrow'}`}
      tabIndex={0}
      role="region"
      aria-label="多维表格数据"
    >
      <table
        className={`canvas-mt-table${timing ? ' is-script' : ''}${isDenseStoryboard ? ' is-dense-storyboard' : ''}`}
        style={totalMinWidth ? { minWidth: totalMinWidth + (showInlineActionCol ? 44 : 0) } : undefined}
      >
        <colgroup>
          {colWidths.map((width, index) => (
            <col key={index} style={{ width }} />
          ))}
          {showInlineActionCol && <col style={{ width: '44px' }} />}
        </colgroup>
        <thead>
          <tr>
            {table.columns.map((name, colIndex) => {
              if (timing && colIndex < 6) return <th key={colIndex} scope="col" className="mt-script-heading">{name}</th>
              const isEditing = editingCol === colIndex
              const label = name.trim() || `列 ${colIndex + 1}`
              return (
                <th
                  key={colIndex}
                  scope="col"
                  className={isEditing ? 'is-editing' : undefined}
                >
                  <div className="canvas-mt-th-inner">
                    {isEditing ? (
                      <ColumnHeaderInput
                        value={name}
                        ariaLabel={`第 ${colIndex + 1} 列名称`}
                        disabled={busy}
                        onChange={next => onUpdateColumn(colIndex, next)}
                        onCommit={() => setEditingCol(null)}
                      />
                    ) : (
                      <button
                        type="button"
                        className="canvas-mt-col-trigger"
                        disabled={busy}
                        aria-label={`编辑列名：${label}`}
                        title={`${label}（点击重命名）`}
                        onClick={() => {
                          setEditingCell(null)
                          setEditingCol(colIndex)
                        }}
                      >
                        <span>{label}</span>
                      </button>
                    )}
                    {table.columns.length > 1 && !isEditing && (
                      <button
                        type="button"
                        className="canvas-mt-col-remove"
                        disabled={busy}
                        aria-label={`删除「${label}」列`}
                        title={`删除「${label}」列`}
                        onClick={event => {
                          event.stopPropagation()
                          setEditingCell(null)
                          setEditingCol(null)
                          onRemoveColumn(colIndex)
                        }}
                      >
                        <IconCloseStroke size={10} />
                      </button>
                    )}
                  </div>
                </th>
              )
            })}
            {showInlineActionCol && (
              <th scope="col" className="canvas-mt-action-th" aria-label="单镜出图">
                出图
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {table.rows.length === 0 ? (
            <tr className="canvas-mt-empty-row">
              <td colSpan={totalColSpan}>
                <div className="canvas-mt-empty-state">暂无数据行，点击左下角「＋ 行」添加内容</div>
              </td>
            </tr>
          ) : (
            table.rows.map((cells, rowIndex) => {
              const group = headers.get(rowIndex)
              return <Fragment key={rowIndex}>
                {group && <tr className="mt-script-section-row">
                  <th colSpan={totalColSpan} className="mt-script-section">
                    <div>
                      <strong>{isActTitle(group.title) ? group.end - group.start + ' 镜' : '切片 ' + (group.i + 1)}</strong>
                      <input value={group.title} placeholder="填写片段名称" disabled={busy}
                        aria-label={`切片 ${group.i + 1} 名称`}
                        onKeyDown={event => {
                          event.stopPropagation()
                          if (event.key === 'Enter' && !isImeConfirm(event)) event.currentTarget.blur()
                        }}
                        onChange={event => onSectionTitle(group.i, event.target.value)} />
                      <span>{group.range || '待补时长'}</span>
                      <button type="button" className="canvas-mt-head-btn" disabled={busy || table.rows.length >= 500}
                        onClick={() => onInsertShot(group.end)}><IconPlusStroke />镜头</button>
                    </div>
                  </th>
                </tr>}
                <tr
                  data-shot-row={rowIndex}
                  className={hoveredRow === rowIndex ? 'is-rail-hovered' : undefined}
                  onMouseEnter={onHoverRow ? () => onHoverRow(rowIndex) : undefined}
                  onMouseLeave={onHoverRow ? () => onHoverRow(null) : undefined}
                >
                  {table.columns.map((colName, colIndex) => {
                    const isFirstCol = colIndex === 0
                    const isEditing = editingCell?.row === rowIndex && editingCell?.col === colIndex
                    const value = cells[colIndex] ?? ''
                    const role = colRoles[colIndex]
                    const label = colName.trim() || `第 ${colIndex + 1} 列`
                    const cellClass = [
                      'canvas-mt-cell',
                      isFirstCol ? 'is-row-head' : '',
                      role === 'index' ? 'is-index-col' : '',
                      role === 'time' ? 'is-time-col' : '',
                      isEditing ? 'is-editing' : '',
                    ].filter(Boolean).join(' ')

                    const content = (
                      <div className="canvas-mt-cell-frame">
                        {timing && isFirstCol ? <span className="mt-script-number">{value}</span> : isEditing ? (
                          <AutoGrowCellTextarea
                            value={value}
                            ariaLabel={`第 ${rowIndex + 1} 行，${label}`}
                            disabled={busy}
                            onChange={next => onUpdateCell(rowIndex, colIndex, next)}
                            onCommit={() => {
                              const ms = timing && colIndex === 5 ? durationMs(value) : 0
                              if (ms % 1000) onUpdateCell(rowIndex, colIndex, String(Math.max(1, Math.round(ms / 1000))))
                              setEditingCell(null)
                            }}
                          />
                        ) : (
                          <button
                            type="button"
                            className={`canvas-mt-cell-btn${!value.trim() ? ' is-blank' : ''}`}
                            disabled={busy}
                            aria-label={`编辑第 ${rowIndex + 1} 行，${label}`}
                            onClick={() => {
                              setEditingCol(null)
                              setEditingCell({ row: rowIndex, col: colIndex })
                            }}
                          >
                            {timing && colIndex === 5
                              ? <span className={value && !timing.durations[rowIndex] ? 'mt-invalid-duration' : ''}
                                  title="输入整数秒，例如 3、3s 或 3秒">
                                  {timing.durations[rowIndex] ? timing.durations[rowIndex] / 1000 + 's' : value || '秒'}
                                </span>
                              : <FormattedCellContent value={value} tabular={role === 'index' || role === 'time'} />}
                          </button>
                        )}
                        {isFirstCol && table.rows.length > 1 && !isEditing && (
                          <button
                            type="button"
                            className="canvas-mt-row-remove"
                            disabled={busy}
                            aria-label={`删除第 ${rowIndex + 1} 行`}
                            title={`删除第 ${rowIndex + 1} 行`}
                            onClick={event => {
                              event.stopPropagation()
                              setEditingCell(null)
                              onRemoveRow(rowIndex)
                            }}
                          >
                            <IconCloseStroke size={10} />
                          </button>
                        )}
                      </div>
                    )

                    if (isFirstCol) {
                      return (
                        <th key={colIndex} scope="row" className={cellClass}>
                          {content}
                        </th>
                      )
                    }
                    return (
                      <td key={colIndex} className={cellClass}>
                        {content}
                      </td>
                    )
                  })}
                  {showInlineActionCol && (
                    <td className="canvas-mt-cell canvas-mt-action-td">
                      <button
                        type="button"
                        className="canvas-mt-inline-shot-btn"
                        disabled={busy}
                        title={`输出第 ${rowIndex + 1} 镜到绘画节点`}
                        aria-label={`输出第 ${rowIndex + 1} 镜到绘画节点`}
                        onClick={() => onOutputShot(rowIndex)}
                      >
                        <IconPlusStroke size={12} />
                      </button>
                    </td>
                  )}
                </tr>
              </Fragment>
            })
          )}
        </tbody>
      </table>
    </div>
  )
}

function SegmentListSurface({
  table,
  busy,
  expanded,
  timing,
  canOutputShot,
  scrollRef,
  hoveredRow,
  onHoverRow,
  onSectionTitle,
  onOutputShot,
  onInsertShot,
  onUpdateCell,
  onRemoveRow,
}: Omit<TableSurfaceProps, 'viewMode' | 'onUpdateColumn' | 'onRemoveColumn'>) {
  const [editingCell, setEditingCell] = useState<CellCoord | null>(null)
  const [revealedEmptyRows, setRevealedEmptyRows] = useState<Record<number, boolean>>({})

  const colRoles = useMemo(
    () => table.columns.map((name, i) => classifyTableColumn(name, i, table.columns.length)),
    [table.columns],
  )
  const headers = new Map(timing?.groups.map((group, i) => [group.start, { ...group, i }]))
  const hasTimeBadge = !timing && table.columns.length >= 2 && colRoles[1] === 'time'
  const headerCols = hasTimeBadge ? 2 : 1

  return (
    <div
      ref={scrollRef}
      className={`canvas-mt-segments nowheel${expanded ? ' is-expanded' : ''}`}
      tabIndex={0}
      role="region"
      aria-label="多维表格分段视图"
    >
      {table.rows.length === 0 ? (
        <div className="canvas-mt-empty-state">暂无数据行，点击左下角「＋ 行」添加内容</div>
      ) : (
        table.rows.map((cells, rowIndex) => {
          const group = headers.get(rowIndex)
          const rawFirst = (cells[0] ?? '').trim()
          const titleVal = timing ? (rawFirst ? (/^\d+$/.test(rawFirst) ? `镜头 ${rawFirst}` : rawFirst) : `镜头 ${rowIndex + 1}`) : rawFirst
          const scriptDurationText = timing
            ? (timing.durations[rowIndex] ? `${timing.durations[rowIndex] / 1000}s` : (cells[5] ?? '').trim() || '待补秒数')
            : ''
          const timeVal = hasTimeBadge ? (cells[1] ?? '').trim() : ''
          const showEmpty = Boolean(revealedEmptyRows[rowIndex])

          const detailIndices = table.columns
            .map((_, colIndex) => colIndex)
            .filter(colIndex => colIndex >= headerCols && !(timing && colIndex === 5))

          const filledIndices = detailIndices.filter(colIndex =>
            Boolean((cells[colIndex] ?? '').trim())
            || (editingCell?.row === rowIndex && editingCell?.col === colIndex),
          )
          const emptyIndices = detailIndices.filter(colIndex => !filledIndices.includes(colIndex))
          const visibleIndices = showEmpty ? detailIndices : (filledIndices.length ? filledIndices : detailIndices.slice(0, 2))

          const primaryFields = visibleIndices.filter(colIndex => colRoles[colIndex] === 'primary')
          const secondaryFields = visibleIndices.filter(colIndex => colRoles[colIndex] !== 'primary')

          const renderField = (colIndex: number, wide: boolean) => {
            const colName = table.columns[colIndex]?.trim() || `列 ${colIndex + 1}`
            const value = cells[colIndex] ?? ''
            const isEditing = editingCell?.row === rowIndex && editingCell?.col === colIndex
            const role = colRoles[colIndex]

            return (
              <div
                key={colIndex}
                className={`canvas-mt-seg-field${wide ? ' is-wide' : ''}${isEditing ? ' is-editing' : ''}`}
              >
                <span className="canvas-mt-seg-label">{colName}</span>
                {isEditing ? (
                  <AutoGrowCellTextarea
                    value={value}
                    ariaLabel={`第 ${rowIndex + 1} 行，${colName}`}
                    placeholder={`填写${colName}`}
                    disabled={busy}
                    onChange={next => onUpdateCell(rowIndex, colIndex, next)}
                    onCommit={() => setEditingCell(null)}
                  />
                ) : (
                  <button
                    type="button"
                    className={`canvas-mt-seg-value${!value.trim() ? ' is-blank' : ''}`}
                    disabled={busy}
                    aria-label={`编辑第 ${rowIndex + 1} 行，${colName}`}
                    onClick={() => setEditingCell({ row: rowIndex, col: colIndex })}
                  >
                    <FormattedCellContent
                      value={value}
                      emptyHint="点击填写"
                      tabular={role === 'time' || role === 'index'}
                    />
                  </button>
                )}
              </div>
            )
          }

          const isEditingTitle = !timing && editingCell?.row === rowIndex && editingCell?.col === 0
          const isEditingTime = hasTimeBadge && editingCell?.row === rowIndex && editingCell?.col === 1
          const isEditingScriptDur = Boolean(timing && editingCell?.row === rowIndex && editingCell?.col === 5)

          return (
            <Fragment key={rowIndex}>
              {group && (
                <div className="mt-script-section is-segment-section">
                  <div>
                    <strong>{isActTitle(group.title) ? group.end - group.start + ' 镜' : '切片 ' + (group.i + 1)}</strong>
                    <input value={group.title} placeholder="填写片段名称" disabled={busy}
                      aria-label={`切片 ${group.i + 1} 名称`}
                      onKeyDown={event => {
                        event.stopPropagation()
                        if (event.key === 'Enter' && !isImeConfirm(event)) event.currentTarget.blur()
                      }}
                      onChange={event => onSectionTitle(group.i, event.target.value)} />
                    <span>{group.range || '待补时长'}</span>
                    <button type="button" className="canvas-mt-head-btn" disabled={busy || table.rows.length >= 500}
                      onClick={() => onInsertShot(group.end)}><IconPlusStroke />镜头</button>
                  </div>
                </div>
              )}
              <section
                data-shot-row={rowIndex}
                className={`canvas-mt-segment${hoveredRow === rowIndex ? ' is-rail-hovered' : ''}`}
                aria-label={titleVal || `第 ${rowIndex + 1} 行`}
                onMouseEnter={onHoverRow ? () => onHoverRow(rowIndex) : undefined}
                onMouseLeave={onHoverRow ? () => onHoverRow(null) : undefined}
              >
                <header className="canvas-mt-seg-head">
                  <div className="canvas-mt-seg-head-left">
                    {timing ? (
                      <span className="canvas-mt-seg-title is-static">{titleVal}</span>
                    ) : isEditingTitle ? (
                      <ColumnHeaderInput
                        value={cells[0] ?? ''}
                        ariaLabel={`第 ${rowIndex + 1} 行，${table.columns[0] || '标题'}`}
                        disabled={busy}
                        onChange={next => onUpdateCell(rowIndex, 0, next)}
                        onCommit={() => setEditingCell(null)}
                      />
                    ) : (
                      <button
                        type="button"
                        className="canvas-mt-seg-title"
                        disabled={busy}
                        onClick={() => setEditingCell({ row: rowIndex, col: 0 })}
                      >
                        {titleVal || `条目 ${rowIndex + 1}`}
                      </button>
                    )}
                    {timing && (
                      isEditingScriptDur ? (
                        <ColumnHeaderInput
                          value={cells[5] ?? ''}
                          ariaLabel={`第 ${rowIndex + 1} 镜时长`}
                          disabled={busy}
                          onChange={next => onUpdateCell(rowIndex, 5, next)}
                          onCommit={() => {
                            const ms = durationMs(cells[5] ?? '')
                            if (ms % 1000) onUpdateCell(rowIndex, 5, String(Math.max(1, Math.round(ms / 1000))))
                            setEditingCell(null)
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className={`canvas-mt-seg-time${(cells[5] ?? '').trim() && !timing.durations[rowIndex] ? ' mt-invalid-duration' : ''}`}
                          disabled={busy}
                          title="点击修改时长（整数秒）"
                          onClick={() => setEditingCell({ row: rowIndex, col: 5 })}
                        >
                          {scriptDurationText}
                        </button>
                      )
                    )}
                    {hasTimeBadge && (
                      isEditingTime ? (
                        <ColumnHeaderInput
                          value={cells[1] ?? ''}
                          ariaLabel={`第 ${rowIndex + 1} 行，${table.columns[1]}`}
                          disabled={busy}
                          onChange={next => onUpdateCell(rowIndex, 1, next)}
                          onCommit={() => setEditingCell(null)}
                        />
                      ) : (
                        <button
                          type="button"
                          className="canvas-mt-seg-time"
                          disabled={busy}
                          onClick={() => setEditingCell({ row: rowIndex, col: 1 })}
                        >
                          {timeVal || '添加时间'}
                        </button>
                      )
                    )}
                  </div>
                  <div className="canvas-mt-seg-head-right">
                    {expanded && canOutputShot && (
                      <button
                        type="button"
                        className="canvas-mt-inline-shot-btn"
                        disabled={busy}
                        title={`输出第 ${rowIndex + 1} 镜到绘画节点`}
                        aria-label={`输出第 ${rowIndex + 1} 镜到绘画节点`}
                        onClick={() => onOutputShot(rowIndex)}
                      >
                        <IconPlusStroke size={12} />
                      </button>
                    )}
                    {table.rows.length > 1 && (
                      <button
                        type="button"
                        className="canvas-mt-seg-remove"
                        disabled={busy}
                        aria-label={`删除第 ${rowIndex + 1} 行`}
                        title={`删除第 ${rowIndex + 1} 行`}
                        onClick={() => {
                          setEditingCell(null)
                          onRemoveRow(rowIndex)
                        }}
                      >
                        <IconCloseStroke size={11} />
                      </button>
                    )}
                  </div>
                </header>

                {!!primaryFields.length && (
                  <div className="canvas-mt-seg-primary">
                    {primaryFields.map(colIndex => renderField(colIndex, true))}
                  </div>
                )}

                {!!secondaryFields.length && (
                  <div className="canvas-mt-seg-grid">
                    {secondaryFields.map(colIndex => renderField(colIndex, false))}
                  </div>
                )}

                {emptyIndices.length > 0 && (
                  <button
                    type="button"
                    className="canvas-mt-seg-toggle-empty"
                    onClick={() => setRevealedEmptyRows(prev => ({ ...prev, [rowIndex]: !prev[rowIndex] }))}
                  >
                    {showEmpty ? '收起空字段' : `显示其余 ${emptyIndices.length} 项空字段`}
                  </button>
                )}
              </section>
            </Fragment>
          )
        })
      )}
    </div>
  )
}

type ShotRailItem = { y: number; visible: boolean }
type ShotRailMetrics = { headerY: number; items: ShotRailItem[] }

function sameRailMetrics(a: ShotRailMetrics | null, b: ShotRailMetrics): boolean {
  if (!a || Math.abs(a.headerY - b.headerY) >= 0.5 || a.items.length !== b.items.length) return false
  for (let i = 0; i < a.items.length; i++) {
    if (a.items[i].visible !== b.items[i].visible || Math.abs(a.items[i].y - b.items[i].y) >= 0.5) return false
  }
  return true
}

function TableShotRail({
  nodeId,
  cardRef,
  scrollRef,
  rows,
  hasShotPorts,
  canOutputShot,
  busy,
  hoveredRow,
  onHoverRow,
  onOutputShot,
  measureKey,
}: {
  nodeId: string
  cardRef: RefObject<HTMLDivElement | null>
  scrollRef: RefObject<HTMLDivElement | null>
  rows: string[][]
  hasShotPorts: boolean
  canOutputShot: boolean
  busy: boolean
  hoveredRow: number | null
  onHoverRow: (rowIndex: number | null) => void
  onOutputShot: (index: number) => void
  measureKey: string
}) {
  const updateNodeInternals = useUpdateNodeInternals()
  const railRef = useRef<HTMLDivElement>(null)
  const [metrics, setMetrics] = useState<ShotRailMetrics | null>(null)
  const rowCount = rows.length

  const resolveElements = useCallback(() => {
    const cardEl = railRef.current?.parentElement ?? cardRef.current
    const scrollEl = scrollRef.current
      ?? cardEl?.querySelector<HTMLElement>('.canvas-mt-scroll, .canvas-mt-segments')
      ?? null
    return { cardEl, scrollEl }
  }, [cardRef, scrollRef])

  const measure = useCallback(() => {
    const { cardEl, scrollEl } = resolveElements()
    if (!cardEl || !scrollEl) return
    const cardRect = cardEl.getBoundingClientRect()
    if (!cardRect.height || !cardEl.offsetHeight) return
    const scale = cardRect.height / cardEl.offsetHeight
    const scrollRect = scrollEl.getBoundingClientRect()
    const scrollTopY = (scrollRect.top - cardRect.top) / scale
    const scrollBottomY = (scrollRect.bottom - cardRect.top) / scale
    // 吸顶的是 th，thead 本身会随内容滚出可视区。
    const headerRect = scrollEl.querySelector('thead th')?.getBoundingClientRect()
    const headerY = headerRect && headerRect.height > 0
      ? (headerRect.top + headerRect.height / 2 - cardRect.top) / scale
      : scrollTopY + 18
    const bodyTop = headerRect && headerRect.height > 0
      ? (headerRect.bottom - cardRect.top) / scale
      : scrollTopY
    const bodyBottom = scrollBottomY

    const rowMap = new Map<number, HTMLElement>()
    scrollEl.querySelectorAll<HTMLElement>('[data-shot-row]').forEach(el => {
      const idx = Number(el.dataset.shotRow)
      if (Number.isInteger(idx)) rowMap.set(idx, el)
    })

    const rawItems: ShotRailItem[] = []
    for (let i = 0; i < rowCount; i++) {
      const rowEl = rowMap.get(i)
      if (!rowEl) {
        rawItems.push({ y: Math.min(bodyBottom - 16, bodyTop + 24 + i * 32), visible: false })
        continue
      }
      const rect = rowEl.getBoundingClientRect()
      const rowTop = (rect.top - cardRect.top) / scale
      const rowBottom = (rect.bottom - cardRect.top) / scale
      const center = (rowTop + rowBottom) / 2
      const visible = rowBottom > bodyTop + 14 && rowTop < bodyBottom - 14
      if (visible) {
        const clampedCenter = Math.max(bodyTop + 15, Math.min(bodyBottom - 15, center))
        rawItems.push({ y: clampedCenter, visible: true })
      } else {
        rawItems.push({ y: center < bodyTop ? bodyTop + 4 : bodyBottom - 4, visible: false })
      }
    }

    // 防止紧邻两行高度过小时外部胶囊发生重叠
    const minGap = 30
    let prevY = bodyTop + 14 - minGap
    for (let i = 0; i < rawItems.length; i++) {
      if (!rawItems[i].visible) continue
      const nextY = Math.max(rawItems[i].y, prevY + minGap)
      rawItems[i].y = Math.min(bodyBottom - 14, nextY)
      prevY = rawItems[i].y
    }

    const next: ShotRailMetrics = { headerY, items: rawItems }
    setMetrics(current => (sameRailMetrics(current, next) ? current : next))
  }, [resolveElements, rowCount])

  useLayoutEffect(() => {
    const { cardEl, scrollEl } = resolveElements()
    if (!cardEl || !scrollEl) return
    let raf = 0
    const schedule = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    }
    // 首帧渲染与 React Flow 初始视口变换应用后补测一次，确保首次挂载及撤销恢复立即精准对齐
    schedule()
    scrollEl.addEventListener('scroll', schedule, { passive: true })
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(schedule)
      observer.observe(cardEl)
      observer.observe(scrollEl)
      const contentEl = scrollEl.firstElementChild
      if (contentEl) observer.observe(contentEl)
    }
    return () => {
      cancelAnimationFrame(raf)
      scrollEl.removeEventListener('scroll', schedule)
      observer?.disconnect()
    }
  }, [measure, resolveElements, measureKey])

  useEffect(() => {
    updateNodeInternals(nodeId)
  }, [nodeId, metrics, hasShotPorts, rowCount, updateNodeInternals])

  const headerY = metrics?.headerY ?? 58

  return (
    <div ref={railRef} className="canvas-mt-shot-rail" aria-label="分镜输出控制轨">
      <Handle
        type="source"
        position={Position.Right}
        id="prompt"
        title="拖出连线，输出全部内容"
        aria-label="输出全部内容"
        className="canvas-mt-rail-all"
        style={{ top: headerY }}
      >
        全部
      </Handle>

      {rows.map((row, index) => {
        const item = metrics?.items[index] ?? { y: headerY + 34 + index * 32, visible: true }
        const rowTitle = row.slice(0, 2).filter(Boolean).join(' · ')
        const hovered = hoveredRow === index
        const showNumberPort = hasShotPorts

        return (
          <div
            key={index}
            className={`canvas-mt-rail-slot nodrag nopan${item.visible ? '' : ' is-clipped'}${hovered ? ' is-hovered' : ''}${showNumberPort ? ' has-port' : ' is-solo'}`}
            style={{ top: item.y }}
            onMouseEnter={() => onHoverRow(index)}
            onMouseLeave={() => onHoverRow(null)}
          >
            {showNumberPort ? (
              <div className="canvas-mt-rail-pill">
                {canOutputShot && (
                  <button
                    type="button"
                    className="canvas-mt-rail-add nodrag nopan"
                    disabled={busy}
                    tabIndex={item.visible ? 0 : -1}
                    title={`输出第 ${index + 1} 镜到绘画节点`}
                    aria-label={`输出第 ${index + 1} 镜到绘画节点`}
                    onClick={event => {
                      event.stopPropagation()
                      onOutputShot(index)
                    }}
                  >
                    <IconPlusStroke size={12} strokeWidth={2.1} />
                  </button>
                )}
                <Handle
                  type="source"
                  position={Position.Right}
                  id={shotHandle(index)}
                  title={`拖出连线，仅输出第 ${index + 1} 镜${rowTitle ? ` · ${rowTitle}` : ''}`}
                  aria-label={`仅输出第 ${index + 1} 镜${rowTitle ? ` · ${rowTitle}` : ''}`}
                  className="canvas-mt-rail-port"
                >
                  {index + 1}
                </Handle>
              </div>
            ) : canOutputShot ? (
              <button
                type="button"
                className="canvas-mt-rail-solo-add nodrag nopan"
                disabled={busy}
                tabIndex={item.visible ? 0 : -1}
                title={`输出第 ${index + 1} 镜到绘画节点`}
                aria-label={`输出第 ${index + 1} 镜到绘画节点`}
                onClick={event => {
                  event.stopPropagation()
                  onOutputShot(index)
                }}
              >
                <IconPlusStroke size={12} strokeWidth={2.1} />
              </button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

export function CanvasMultiTableCard({
  nodeId,
  cardRef,
  data,
  title,
  table,
  upstreamText,
  files,
  patch,
  onDelete,
  hasShotPorts,
  onPreviewTable,
}: {
  nodeId: string
  cardRef: RefObject<HTMLDivElement | null>
  data: AdvancedData
  title: string
  table?: Table
  upstreamText: string
  files: string[]
  patch: NodePatch
  onDelete?: () => void
  hasShotPorts: boolean
  onPreviewTable?: (table?: Table) => void
}) {
  const original = useMemo(() => normalizeMultiTable(table), [table])
  const emptyTemplate = original.rows.length <= 4
    && JSON.stringify(original) === JSON.stringify(original.sections ? createScriptTable() : EMPTY_MULTI_TABLE)
  const action = useNodeAction()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [hoveredRow, setHoveredRow] = useState<number | null>(null)

  const { cardSized, onSizeChange } = data
  const adaptCardSizeForTable = useCallback((nextTable: Table) => {
    if (!cardSized || !onSizeChange) return
    const ideal = computeMultiTableCardSize(nextTable)
    const cardEl = cardRef.current
    const currentWidth = cardEl?.offsetWidth ?? 0
    const currentHeight = cardEl?.offsetHeight ?? 0
    const nextWidth = Math.max(currentWidth, ideal.width)
    const nextHeight = Math.max(currentHeight, ideal.height)
    if (nextWidth > currentWidth + 24 || nextHeight > currentHeight + 24) {
      onSizeChange(nodeId, nextWidth, nextHeight)
    }
  }, [cardRef, cardSized, nodeId, onSizeChange])

  const patchWithAutoFit: NodePatch = useCallback((change, undoable) => {
    patch(change, undoable)
    if (change.table && typeof change.table === 'object') {
      adaptCardSizeForTable(change.table as Table)
    }
  }, [adaptCardSizeForTable, patch])

  const director = useScriptDirector(data, patchWithAutoFit, action, emptyTemplate)
  useEffect(() => {
    onPreviewTable?.(director.preview)
    return () => onPreviewTable?.(undefined)
  }, [director.preview, onPreviewTable])

  const normalized = director.preview ?? original
  const locked = action.busy || Boolean(director.preview)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [viewMode, setViewMode] = useState<TableViewMode>('table')
  const [dialogOpen, setDialogOpen] = useState(false)
  const modeGroupId = useId()

  const source = files.find(path => /\.(txt|csv|tsv|md)$/i.test(path))
  const hasUpstream = Boolean(source || upstreamText.trim())
  const script = normalized.sections
  const timing = useMemo(() => script ? scriptTiming(normalized) : null, [normalized, script])
  const summary = script
    ? `${script.length} ${script.every(s => isActTitle(s.title)) ? '幕' : '段'} · ${normalized.rows.length} 镜${timing?.total ? ' · ' + timing.total : ''}`
    : `${normalized.rows.length} 行 · ${normalized.columns.length} 列`
  const supportsSegments = normalized.columns.length >= 4
  const effectiveMode: TableViewMode = supportsSegments ? viewMode : 'table'
  const effectiveShotPorts = Boolean(hasShotPorts || normalized.shotRows)
  const canOutputShot = Boolean(timing || effectiveShotPorts)
  const showShotRail = Boolean(effectiveShotPorts || timing)

  function handleUpdateColumn(colIndex: number, value: string) {
    patch({
      table: {
        ...normalized,
        columns: normalized.columns.map((current, index) => (index === colIndex ? value : current)),
      },
    })
  }

  function handleUpdateCell(rowIndex: number, colIndex: number, value: string) {
    patch({
      table: {
        ...normalized,
        rows: normalized.rows.map((current, index) => (
          index === rowIndex
            ? normalized.columns.map((_, i) => (i === colIndex ? value : current[i] ?? ''))
            : current
        )),
      },
    })
  }

  function handleAddRow() {
    if (script) return patch({ table: changeScriptRows(normalized, normalized.rows.length, 'appendSection') })
    if (normalized.rows.length >= 500) return
    patch({
      table: {
        ...normalized,
        rows: [...normalized.rows, normalized.columns.map(() => '')],
      },
    })
  }

  function handleAddColumn() {
    if (normalized.columns.length >= 30) return
    const nextName = `字段 ${normalized.columns.length + 1}`
    patch({
      table: {
        ...normalized,
        columns: [...normalized.columns, nextName],
        rows: normalized.rows.map(cells => [...cells, '']),
      },
    })
  }

  function handleRemoveRow(rowIndex: number) {
    if (script) return patch({ table: changeScriptRows(normalized, rowIndex, 'remove') })
    if (normalized.rows.length <= 1) return
    patch({
      table: {
        ...normalized,
        rows: normalized.rows.filter((_, index) => index !== rowIndex),
      },
    })
  }

  function handleRemoveColumn(colIndex: number) {
    if (normalized.columns.length <= 1) return
    patch({
      table: {
        ...normalized,
        columns: normalized.columns.filter((_, index) => index !== colIndex),
        rows: normalized.rows.map(cells => cells.filter((_, index) => index !== colIndex)),
      },
    })
  }

  function handleImportUpstream() {
    void action.run(async () => {
      const text = source ? await api.readCanvasTableFile(source) : upstreamText
      if (!text.trim()) throw new Error('上游没有可导入的文字或表格内容')
      patchWithAutoFit({ table: parseMultiTableText(text) })
    })
  }

  const modeSwitch = emptyTemplate ? (
    <button type="button" className="canvas-mt-head-btn" disabled={locked}
      onClick={() => patchWithAutoFit({ table: script ? EMPTY_MULTI_TABLE : createScriptTable() })}>
      {script ? '普通表格' : '视频脚本'}
    </button>
  ) : supportsSegments ? (
    <div className="canvas-mt-mode-switch" role="group" aria-labelledby={modeGroupId}>
      <span id={modeGroupId} className="sr-only">表格展示模式</span>
      <button
        type="button"
        aria-pressed={effectiveMode === 'table'}
        onClick={() => setViewMode('table')}
      >
        表格
      </button>
      <button
        type="button"
        aria-pressed={effectiveMode === 'segments'}
        onClick={() => setViewMode('segments')}
      >
        分段
      </button>
    </div>
  ) : null

  const shotDialog = useRef<(index: number) => void>(null)
  const expandedShotDialog = useRef<(index: number) => void>(null)
  const handleOutputShot = useCallback(
    (index: number) => (dialogOpen ? expandedShotDialog : shotDialog).current?.(index),
    [dialogOpen],
  )
  const surfaceProps = {
    onOutputShot: handleOutputShot,
    table: normalized,
    timing,
    canOutputShot,
    onSectionTitle: (index: number, title: string) => patch({
      table: { ...normalized, sections: script?.map((section, i) => i === index ? { ...section, title } : section) },
    }),
    onInsertShot: (index: number) => patch({ table: changeScriptRows(normalized, index, 'insert') }),
    busy: locked,
    viewMode: effectiveMode,
    onUpdateColumn: handleUpdateColumn,
    onUpdateCell: handleUpdateCell,
    onRemoveRow: handleRemoveRow,
    onRemoveColumn: handleRemoveColumn,
  }
  const railMeasureKey = `${effectiveMode}:${normalized.rows.length}:${normalized.columns.length}:${Boolean(director.panel)}:${Boolean(director.preview)}:${summary}`

  return (
    <>
      <div className="nx-node-header canvas-mt-header">
        <div className="canvas-mt-head-main">
          <span className="canvas-mt-head-icon">
            <IconImageTool tool="table" size={14} />
          </span>
          <span className="canvas-mt-title" title={title}>{title}</span>
          <span className="canvas-mt-count">
            {summary}
          </span>
        </div>

        <div className="canvas-mt-head-actions nodrag nopan">
          {modeSwitch}
          <TableStoryDialog table={normalized} data={data} patch={patchWithAutoFit} disabled={locked} ref={shotDialog} />
          {director.trigger}
          {hasUpstream && (
            <button
              type="button"
              className="canvas-mt-head-btn"
              disabled={locked}
              title="从上游文本或文件导入数据"
              onClick={handleImportUpstream}
            >
              <IconImportStroke size={12} />
              <span>{action.busy && !director.running ? '导入中…' : '导入'}</span>
            </button>
          )}
          <button
            type="button"
            className="canvas-mt-head-icon-btn"
            aria-label="放大查看与编辑表格"
            title="全屏查看与编辑"
            onClick={() => {
              dialogRef.current?.showModal()
              setDialogOpen(true)
            }}
          >
            <IconImageTool tool="expand" size={13} />
          </button>
          {onDelete && (
            <button
              type="button"
              aria-label={`删除${title}节点`}
              title={`删除${title}节点`}
              className="node-close nodrag"
              onClick={onDelete}
            >
              <IconTrash size={12} />
            </button>
          )}
        </div>
      </div>

      <div className="canvas-node-tools canvas-mt-body nodrag nopan nowheel">
        {!dialogOpen && director.panel}
        {effectiveMode === 'segments'
          ? <SegmentListSurface {...surfaceProps} scrollRef={scrollRef} hoveredRow={hoveredRow} onHoverRow={showShotRail ? setHoveredRow : undefined} />
          : <TableGridSurface key={director.preview ? 'preview' : 'table'} {...surfaceProps} scrollRef={scrollRef} hoveredRow={hoveredRow} onHoverRow={showShotRail ? setHoveredRow : undefined} />}
        <NodeError error={action.error} />
      </div>

      <div className="canvas-mt-footer nodrag nopan">
        <div className="canvas-mt-footer-actions">
          {timing?.total && timing.durations.some(ms => ms % 1000) && (
            <button type="button" className="canvas-mt-ghost-btn" disabled={locked}
              title="保留总时长，将各镜时长分配为整数秒" onClick={() => {
                const seconds = wholeSeconds(timing.durations.map(ms => ms / 1000))
                patch({ table: { ...normalized, rows: normalized.rows.map((row, i) => row.with(5, String(seconds[i]))) } })
              }}>转整数秒</button>
          )}
          <button
            type="button"
            className="canvas-mt-ghost-btn"
            aria-label={script ? '添加切片' : '添加行'}
            disabled={locked || normalized.rows.length >= 500}
            onClick={handleAddRow}
          >
            <IconPlusStroke size={11} />
            <span>{script ? '切片' : '行'}</span>
          </button>
          <button
            type="button"
            className="canvas-mt-ghost-btn"
            aria-label="添加列"
            disabled={locked || normalized.columns.length >= 30}
            onClick={handleAddColumn}
          >
            <IconPlusStroke size={11} />
            <span>列</span>
          </button>
        </div>
        <span className="canvas-mt-foot-hint">
          {effectiveShotPorts
            ? '右侧外侧 ＋ 生成单镜画面，编号拖线输出单镜脚本'
            : script
              ? '右侧外侧 ＋ 生成单镜画面 · 时长填整数秒'
              : '支持文本、CSV 或分镜连线输入'}
        </span>
      </div>

      {showShotRail && (
        <TableShotRail
          nodeId={nodeId}
          cardRef={cardRef}
          scrollRef={scrollRef}
          rows={normalized.rows}
          hasShotPorts={effectiveShotPorts}
          canOutputShot={canOutputShot}
          busy={locked}
          hoveredRow={hoveredRow}
          onHoverRow={setHoveredRow}
          onOutputShot={handleOutputShot}
          measureKey={railMeasureKey}
        />
      )}

      <NodeDialogFrame
        dialog={dialogRef}
        title={title}
        className="canvas-mt-dialog"
        closeIcon
        onOpenChange={setDialogOpen}
        heading={
          <span className="canvas-mt-dialog-meta">
            {summary}
          </span>
        }
        actions={
          <div className="canvas-mt-dialog-actions">
            {modeSwitch}
            <TableStoryDialog table={normalized} data={data} patch={patchWithAutoFit} disabled={locked} ref={expandedShotDialog} onDone={() => dialogRef.current?.close()} />
            {director.trigger}
            <button
              type="button"
              className="canvas-mt-dialog-btn"
              disabled={locked || normalized.rows.length >= 500}
              onClick={handleAddRow}
            >
              <IconPlusStroke size={11} />
              <span>{script ? '添加切片' : '添加行'}</span>
            </button>
            <button
              type="button"
              className="canvas-mt-dialog-btn"
              disabled={locked || normalized.columns.length >= 30}
              onClick={handleAddColumn}
            >
              <IconPlusStroke size={11} />
              <span>添加列</span>
            </button>
            {hasUpstream && (
              <button
                type="button"
                className="canvas-mt-dialog-btn"
                disabled={locked}
                onClick={handleImportUpstream}
              >
                <IconImportStroke size={12} />
                <span>{action.busy && !director.running ? '导入中…' : '导入上游'}</span>
              </button>
            )}
          </div>
        }
      >
        {dialogOpen && (
          <div className="canvas-mt-dialog-body">
            {director.panel}
            {effectiveMode === 'segments'
              ? <SegmentListSurface {...surfaceProps} expanded />
              : <TableGridSurface {...surfaceProps} expanded />}
            <NodeError error={action.error} />
          </div>
        )}
      </NodeDialogFrame>
    </>
  )
}
