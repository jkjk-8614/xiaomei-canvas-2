import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react'
import { api } from '../../../api'
import { IconImageTool, IconTrash } from '../../../components/NavIcons'
import { useNodeAction, type Table } from './canvasNodeData'
import { NodeDialogFrame, NodeError, type NodePatch } from './CanvasNodeTools'
import {
  classifyTableColumn,
  computeTableColumnWidths,
  normalizeMultiTable,
  parseMultiTableText,
  splitCellParagraphs,
} from './multiTableModel'

type TableViewMode = 'table' | 'segments'
type CellCoord = { row: number; col: number }

function IconPlusStroke({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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
  onUpdateColumn,
  onUpdateCell,
  onRemoveRow,
  onRemoveColumn,
}: Omit<TableSurfaceProps, 'viewMode'>) {
  const [editingCell, setEditingCell] = useState<CellCoord | null>(null)
  const [editingCol, setEditingCol] = useState<number | null>(null)
  const colWidths = useMemo(
    () => computeTableColumnWidths(table.columns, table.rows),
    [table.columns, table.rows],
  )
  const colRoles = useMemo(
    () => table.columns.map((name, i) => classifyTableColumn(name, i, table.columns.length)),
    [table.columns],
  )
  const isWide = table.columns.length >= 3

  return (
    <div
      className={`canvas-table-scroll canvas-mt-scroll nowheel${expanded ? ' is-expanded' : ''}${isWide ? ' is-wide' : ' is-narrow'}`}
      tabIndex={0}
      role="region"
      aria-label="多维表格数据"
    >
      <table className="canvas-mt-table">
        <colgroup>
          {colWidths.map((width, index) => (
            <col key={index} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {table.columns.map((name, colIndex) => {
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
          </tr>
        </thead>
        <tbody>
          {table.rows.length === 0 ? (
            <tr className="canvas-mt-empty-row">
              <td colSpan={table.columns.length}>
                <div className="canvas-mt-empty-state">暂无数据行，点击左下角「＋ 行」添加内容</div>
              </td>
            </tr>
          ) : (
            table.rows.map((cells, rowIndex) => (
              <tr key={rowIndex}>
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
                      {isEditing ? (
                        <AutoGrowCellTextarea
                          value={value}
                          ariaLabel={`第 ${rowIndex + 1} 行，${label}`}
                          disabled={busy}
                          onChange={next => onUpdateCell(rowIndex, colIndex, next)}
                          onCommit={() => setEditingCell(null)}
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
                          <FormattedCellContent value={value} tabular={role === 'index' || role === 'time'} />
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
              </tr>
            ))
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
  onUpdateCell,
  onRemoveRow,
}: Omit<TableSurfaceProps, 'viewMode' | 'onUpdateColumn' | 'onRemoveColumn'>) {
  const [editingCell, setEditingCell] = useState<CellCoord | null>(null)
  const [revealedEmptyRows, setRevealedEmptyRows] = useState<Record<number, boolean>>({})

  const colRoles = useMemo(
    () => table.columns.map((name, i) => classifyTableColumn(name, i, table.columns.length)),
    [table.columns],
  )
  const hasTimeBadge = table.columns.length >= 2 && colRoles[1] === 'time'
  const headerCols = hasTimeBadge ? 2 : 1

  return (
    <div
      className={`canvas-mt-segments nowheel${expanded ? ' is-expanded' : ''}`}
      tabIndex={0}
      role="region"
      aria-label="多维表格分段视图"
    >
      {table.rows.length === 0 ? (
        <div className="canvas-mt-empty-state">暂无数据行，点击左下角「＋ 行」添加内容</div>
      ) : (
        table.rows.map((cells, rowIndex) => {
          const titleVal = (cells[0] ?? '').trim()
          const timeVal = hasTimeBadge ? (cells[1] ?? '').trim() : ''
          const showEmpty = Boolean(revealedEmptyRows[rowIndex])

          const detailIndices = table.columns
            .map((_, colIndex) => colIndex)
            .filter(colIndex => colIndex >= headerCols)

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

          const isEditingTitle = editingCell?.row === rowIndex && editingCell?.col === 0
          const isEditingTime = hasTimeBadge && editingCell?.row === rowIndex && editingCell?.col === 1

          return (
            <section key={rowIndex} className="canvas-mt-segment" aria-label={titleVal || `第 ${rowIndex + 1} 行`}>
              <header className="canvas-mt-seg-head">
                <div className="canvas-mt-seg-head-left">
                  {isEditingTitle ? (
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
          )
        })
      )}
    </div>
  )
}

export function CanvasMultiTableCard({
  title,
  table,
  upstreamText,
  files,
  patch,
  onDelete,
  hasShotPorts,
}: {
  title: string
  table?: Table
  upstreamText: string
  files: string[]
  patch: NodePatch
  onDelete?: () => void
  hasShotPorts: boolean
}) {
  const normalized = useMemo(() => normalizeMultiTable(table), [table])
  const action = useNodeAction()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [viewMode, setViewMode] = useState<TableViewMode>('table')
  const [dialogOpen, setDialogOpen] = useState(false)
  const modeGroupId = useId()

  const source = files.find(path => /\.(txt|csv|tsv|md)$/i.test(path))
  const hasUpstream = Boolean(source || upstreamText.trim())
  const supportsSegments = normalized.columns.length >= 4
  const effectiveMode: TableViewMode = supportsSegments ? viewMode : 'table'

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
      patch({ table: parseMultiTableText(text) })
    })
  }

  const modeSwitch = supportsSegments ? (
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

  const surfaceProps = {
    table: normalized,
    busy: action.busy,
    viewMode: effectiveMode,
    onUpdateColumn: handleUpdateColumn,
    onUpdateCell: handleUpdateCell,
    onRemoveRow: handleRemoveRow,
    onRemoveColumn: handleRemoveColumn,
  }

  return (
    <>
      <div className="nx-node-header canvas-mt-header">
        <div className="canvas-mt-head-main">
          <span className="canvas-mt-head-icon">
            <IconImageTool tool="table" size={14} />
          </span>
          <span className="canvas-mt-title" title={title}>{title}</span>
          <span className="canvas-mt-count">
            {normalized.rows.length} 行 · {normalized.columns.length} 列
          </span>
        </div>

        <div className="canvas-mt-head-actions nodrag nopan">
          {modeSwitch}
          {hasUpstream && (
            <button
              type="button"
              className="canvas-mt-head-btn"
              disabled={action.busy}
              title="从上游文本或文件导入数据"
              onClick={handleImportUpstream}
            >
              <IconImportStroke size={12} />
              <span>{action.busy ? '导入中…' : '导入'}</span>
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
        {effectiveMode === 'segments'
          ? <SegmentListSurface {...surfaceProps} />
          : <TableGridSurface {...surfaceProps} />}
        <NodeError error={action.error} />
      </div>

      <div className="canvas-mt-footer nodrag nopan">
        <div className="canvas-mt-footer-actions">
          <button
            type="button"
            className="canvas-mt-ghost-btn"
            aria-label="添加行"
            disabled={action.busy || normalized.rows.length >= 500}
            onClick={handleAddRow}
          >
            <IconPlusStroke size={11} />
            <span>行</span>
          </button>
          <button
            type="button"
            className="canvas-mt-ghost-btn"
            aria-label="添加列"
            disabled={action.busy || normalized.columns.length >= 30}
            onClick={handleAddColumn}
          >
            <IconPlusStroke size={11} />
            <span>列</span>
          </button>
        </div>
        <span className="canvas-mt-foot-hint">
          {hasShotPorts ? '右侧编号可单独输出对应镜头' : '支持文本、CSV 或分镜连线输入'}
        </span>
      </div>

      <NodeDialogFrame
        dialog={dialogRef}
        title={title}
        className="canvas-mt-dialog"
        closeIcon
        onOpenChange={setDialogOpen}
        heading={
          <span className="canvas-mt-dialog-meta">
            {normalized.rows.length} 行 · {normalized.columns.length} 列
          </span>
        }
        actions={
          <div className="canvas-mt-dialog-actions">
            {modeSwitch}
            <button
              type="button"
              className="canvas-mt-dialog-btn"
              disabled={action.busy || normalized.rows.length >= 500}
              onClick={handleAddRow}
            >
              <IconPlusStroke size={11} />
              <span>添加行</span>
            </button>
            <button
              type="button"
              className="canvas-mt-dialog-btn"
              disabled={action.busy || normalized.columns.length >= 30}
              onClick={handleAddColumn}
            >
              <IconPlusStroke size={11} />
              <span>添加列</span>
            </button>
            {hasUpstream && (
              <button
                type="button"
                className="canvas-mt-dialog-btn"
                disabled={action.busy}
                onClick={handleImportUpstream}
              >
                <IconImportStroke size={12} />
                <span>{action.busy ? '导入中…' : '导入上游'}</span>
              </button>
            )}
          </div>
        }
      >
        {dialogOpen && (
          <div className="canvas-mt-dialog-body">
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
