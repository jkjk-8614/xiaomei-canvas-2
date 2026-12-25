import { useEffect, useRef, useState, type ComponentProps, type CSSProperties } from 'react'
import { flushSync } from 'react-dom'
import { EdgeLabelRenderer, getBezierPath, Position, useReactFlow, useStore, useUpdateNodeInternals, type Rect, type XYPosition } from '@xyflow/react'
import { ArchivedConnectionPorts } from '../media/CanvasImportedMedia'
import { api } from '../../../api'
import { IconCheck, IconImage, IconImageTool, IconTrash } from '../../../components/NavIcons'
import { imageTaskFailureReason } from '../../../imageTaskFailure'
import type { Task } from '../../../types'
import { CanvasNodeImageEditor } from '../images/CanvasImageCrop'
import { NodeError, NodeImage } from '../graph/CanvasNodeTools'
import { DetailReferenceFields } from '../../ecommerce/DetailReferenceFields'
import { referenceLabel, type ReferenceStudy } from '../../ecommerce/detailReferences'
import { layouts, type DetailScreen } from '../../ecommerce/detailPlanner'
import { copyEnabled, textPosition, textPositions } from './batchTypography'
import { formatChatElapsed } from '../chat/canvasChatUtils'

export type BatchScreenItem = {
  textPosition?: string
  body?: string
  specs?: string
  detail?: DetailScreen
  focus?: string
  headline: string
  prompt: string
  taskId?: string
  skuImagePath?: string
}

type OverviewSize = { width?: number; height?: number }

const MIN_OVERVIEW_SIZE = { width: 540, height: 280 }
const OVERVIEW_GAP = 46

// Keep the wire outside the selected node's stacking context.
function OverviewWire({ nodeId, x, y }: XYPosition & { nodeId: string }) {
  const position = useStore(state => state.nodeLookup.get(nodeId)?.internals.positionAbsolute)
  const size = useStore(state => state.nodeLookup.get(nodeId)?.measured)
  if (!position || !size?.width || !size.height) return null
  const right = position.x + size.width
  const [wire] = getBezierPath({
    sourceX: right, sourceY: position.y + size.height / 2, sourcePosition: Position.Right,
    targetX: right + OVERVIEW_GAP + x - 1, targetY: position.y + y + 126, targetPosition: Position.Left,
  })
  return (
    <EdgeLabelRenderer>
      <svg className="canvas-batch-overview-wire" aria-hidden="true">
        <path d={wire} />
      </svg>
    </EdgeLabelRenderer>
  )
}

type BatchOverviewProps = {
  nodeId: string
  nodeData: ComponentProps<typeof CanvasNodeImageEditor>['data']
  mode: 'screens' | 'sku'
  localCopyMode?: string
  studies?: ReferenceStudy[]
  referencePaths?: string[]
  items: BatchScreenItem[]
  tasks: Task[]
  locked: boolean
  outputSize: string
  canDragImage?: boolean
  size: OverviewSize
  offset?: XYPosition
  onMove: (offset: XYPosition) => void
  onSizeChange: (size: OverviewSize) => void
  onAddItem: () => void
  onEditCustom?: (index: number) => void
  onUpdateItem: (index: number, patch: Partial<BatchScreenItem>) => void
  onRemoveItem: (index: number) => void
  onClearAll: () => void
  onGenerateItem: (index: number) => void
  onDuplicateGroup?: () => void
  onSpawnPaint?: (index: number, resultPath?: string) => void
  onStitched?: (path: string, placement?: Rect) => void
  onSwitchToVerticalRatio?: () => void
}

export function CanvasBatchOverview({
  nodeId,
  nodeData,
  mode,
  localCopyMode,
  items,
  studies = [],
  referencePaths = [],
  tasks,
  locked,
  outputSize,
  canDragImage,
  size,
  offset = { x: 0, y: 0 },
  onMove,
  onSizeChange,
  onAddItem,
  onEditCustom,
  onUpdateItem,
  onRemoveItem,
  onClearAll,
  onGenerateItem,
  onDuplicateGroup,
  onSpawnPaint,
  onStitched,
  onSwitchToVerticalRatio,
}: BatchOverviewProps) {
  const flow = useReactFlow()
  const panel = useRef<HTMLElement>(null)
  const move = useRef<{ pointerId: number; start: XYPosition; next?: XYPosition } | null>(null)
  const [dragOffset, setDragOffset] = useState<XYPosition>()
  const { x, y } = dragOffset ?? offset
  const updateNodeInternals = useUpdateNodeInternals()
  useEffect(() => {
    const refresh = () => updateNodeInternals(nodeId)
    const observer = new ResizeObserver(refresh)
    if (panel.current) observer.observe(panel.current)
    return () => {
      observer.disconnect()
      refresh()
    }
  }, [nodeId, updateNodeInternals])
  useEffect(() => {
    updateNodeInternals(nodeId)
  }, [nodeId, updateNodeInternals, x, y])

  function finishMove(pointerId: number, commit: boolean) {
    const gesture = move.current
    if (gesture?.pointerId !== pointerId) return
    move.current = null
    if (commit && gesture.next) onMove(gesture.next)
    setDragOffset(undefined)
  }
  const resize = useRef<{
    pointerId: number
    x: number
    y: number
    startWidth: number
    startHeight: number
    next?: OverviewSize
  } | null>(null)
  const [dragSize, setDragSize] = useState<OverviewSize>()
  const [previewPath, setPreviewPath] = useState<string>()
  const [editingIndex, setEditingIndex] = useState<number | null>(null)
  const [busyAction, setBusyAction] = useState<'download' | 'stitch' | null>(null)
  const [actionError, setActionError] = useState('')
  const [actionNotice, setActionNotice] = useState('')
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))

  const isSku = mode === 'sku'
  const localText = !!localCopyMode && copyEnabled(localCopyMode)
  const itemUnit = isSku ? '款' : '屏'

  const entries = items.map((item, index) => {
    const task = item.taskId ? tasks.find(candidate => candidate.id === item.taskId) : undefined
    const status = task?.status
    const resultPath = task?.status === 'succeeded' ? task.resultPaths[0] : undefined
    const isWorking = status === 'queued' || status === 'running'
    return { item, index, task, resultPath, status, isWorking }
  })

  const hasActivePreviews = entries.some(entry => entry.isWorking && !entry.resultPath)
  useEffect(() => {
    if (!hasActivePreviews) return
    const tick = () => setNowSec(Math.floor(Date.now() / 1000))
    tick()
    const timer = window.setInterval(tick, 1000)
    return () => window.clearInterval(timer)
  }, [hasActivePreviews])

  const completedPaths = entries.flatMap(entry => entry.resultPath ? [entry.resultPath] : [])
  const unfinished = entries.flatMap(({ index, resultPath }) => resultPath ? [] : [index + 1])
  const doneCount = completedPaths.length
  const totalCount = items.length
  const [previewWidth, previewHeight] = outputSize.toLowerCase().split('x').map(Number)
  const previewRatio = previewWidth > 0 && previewHeight > 0 && Number.isFinite(previewWidth / previewHeight)
    ? `${previewWidth} / ${previewHeight}`
    : '1 / 1'
  const canDownload = doneCount > 0 && !busyAction
  const canStitch = Boolean(onStitched) && !isSku && totalCount >= 2 && unfinished.length === 0 && !locked && !busyAction
  const stitchHint = totalCount < 2
    ? '至少需要两屏才能拼接长图'
    : unfinished.length ? `第 ${unfinished.join('、')} 屏尚未完成，请先生成或重试` : '可将全部分屏按顺序拼接为长图'
  const panelSize = dragSize ?? size
  const canScroll = panelSize.width !== undefined || panelSize.height !== undefined

  function finishResize(pointerId: number, commit: boolean) {
    const gesture = resize.current
    if (gesture?.pointerId !== pointerId) return
    resize.current = null
    const next = gesture.next
    if (commit && next && (next.width !== size.width || next.height !== size.height)) onSizeChange(next)
    setDragSize(undefined)
  }

  function resetSize() {
    if (size.width !== undefined || size.height !== undefined) onSizeChange({})
  }

  async function handleDownloadAll() {
    if (!completedPaths.length) return
    setBusyAction('download')
    setActionError('')
    setActionNotice('')
    try {
      const saved = await api.saveCanvasFiles(completedPaths)
      if (saved > 0) setActionNotice(`已保存 ${saved} 张结果图`)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyAction(null)
    }
  }

  async function handleStitch() {
    if (!onStitched || !canStitch) return
    setBusyAction('stitch')
    setActionError('')
    setActionNotice('')
    try {
      const path = await api.editCanvasImage({ operation: 'stitch_vertical', sources: completedPaths })
      const dimensions = await api.canvasImageSize(path).catch(() => null)
      // 完成提示会撑高自动布局的总览，等面板恢复最终布局再量取右上角和高度。
      flushSync(() => {
        setBusyAction(null)
        setActionNotice('已生成详情长图并投放到画布右侧')
      })
      const bounds = panel.current?.getBoundingClientRect()
      if (!bounds?.height || !dimensions || dimensions[0] <= 0 || dimensions[1] <= 0) {
        onStitched(path)
        return
      }
      const anchor = flow.screenToFlowPosition({ x: bounds.right, y: bounds.top }, { snapToGrid: false })
      const height = bounds.height / flow.getZoom()
      onStitched(path, { ...anchor, height, width: height * dimensions[0] / dimensions[1] })
    } catch (error) {
      setActionNotice('')
      setActionError(error instanceof Error ? error.message : String(error))
      setBusyAction(null)
    }
  }

  return (
    <aside
      ref={panel}
      className="canvas-batch-overview nodrag nopan"
      aria-label="结果总览"
      style={{
        '--batch-overview-columns': Math.max(1, Math.min(totalCount, 4)),
        '--batch-overview-gap': `${OVERVIEW_GAP}px`,
        translate: `${x}px ${y}px`,
        inlineSize: panelSize.width,
        minInlineSize: MIN_OVERVIEW_SIZE.width,
        blockSize: panelSize.height,
      } as CSSProperties}
    >
      <ArchivedConnectionPorts data={{ hasArchivedOutput: true }} />
      <OverviewWire nodeId={nodeId} x={x} y={y} />

      <header
        className="canvas-batch-overview-head"
        onPointerDown={event => {
          if (event.button !== 0 || move.current || resize.current || (event.target as Element).closest('button')) return
          event.preventDefault()
          event.stopPropagation()
          const start = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false })
          move.current = { pointerId: event.pointerId, start }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={event => {
          const gesture = move.current
          if (gesture?.pointerId !== event.pointerId) return
          const point = flow.screenToFlowPosition({ x: event.clientX, y: event.clientY }, { snapToGrid: false })
          gesture.next = { x: offset.x + point.x - gesture.start.x, y: offset.y + point.y - gesture.start.y }
          setDragOffset(gesture.next)
        }}
        onPointerUp={event => finishMove(event.pointerId, true)}
        onPointerCancel={event => finishMove(event.pointerId, false)}
        onLostPointerCapture={event => finishMove(event.pointerId, false)}
      >
        <div className="canvas-batch-overview-title">
          <strong>结果总览</strong>
          <span className="canvas-batch-overview-dot" aria-hidden="true">·</span>
          <span className="canvas-batch-overview-count">{doneCount} / {totalCount} 完成</span>
        </div>
        <div className="canvas-batch-overview-actions">
          {onDuplicateGroup && (
            <button type="button" onClick={onDuplicateGroup} disabled={locked} title="复制当前批量生图整组节点">
              <IconImageTool tool="copy" size={12} />
              <span>复制整组</span>
            </button>
          )}
          <button type="button" onClick={onAddItem} disabled={locked || totalCount >= 20} title={isSku ? '新增一款 SKU' : '新增一屏'}>
            <span>+ {isSku ? '添加 SKU' : '添加屏'}</span>
          </button>
          <button type="button" onClick={() => void handleDownloadAll()} disabled={!canDownload} title="批量下载已完成结果图">
            <IconImageTool tool="download" size={12} />
            <span>{busyAction === 'download' ? '下载中' : '下载'}</span>
          </button>
          {!isSku && (
            <button type="button" onClick={() => void handleStitch()} disabled={!canStitch} title={stitchHint}>
              <IconImageTool tool="grid" size={12} />
              <span>{busyAction === 'stitch' ? '拼接中' : '拼接'}</span>
            </button>
          )}
          <button
            type="button"
            className="is-danger"
            onClick={() => { setEditingIndex(null); onClearAll() }}
            disabled={locked || totalCount === 0}
            title={isSku ? '清空全部 SKU 列表' : '清空全部分屏'}
          >
            <IconTrash size={12} />
            <span>删除</span>
          </button>
        </div>
      </header>

      <div className={`canvas-batch-overview-stage${canScroll ? ' nowheel' : ''}`}>
        {totalCount === 0 ? (
          <div className="canvas-batch-overview-empty">
            <IconImage size={26} />
            <span>{isSku ? '添加产品图或点击「+ 添加 SKU」开始编排' : '点击左侧「生成分屏提示词」或顶部「+ 添加屏」开始编排'}</span>
          </div>
        ) : (
          entries.map(({ item, index, task, resultPath, status, isWorking }) => {
            const label = isSku ? `SKU ${index + 1}` : `第 ${index + 1} 屏`
            const isFailed = status === 'failed' || status === 'cancelled'
            const phaseStartedAt = status === 'running' ? task?.startedAt ?? task?.updatedAt : task?.updatedAt
            const elapsedSec = Math.max(0, nowSec - (phaseStartedAt ?? nowSec))
            return (
              <article key={index} className={`canvas-batch-overview-card${resultPath ? ' has-result' : ''}${isWorking ? ' is-working' : ''}`}>
                <div className="canvas-batch-overview-preview" style={{ aspectRatio: item.detail?.pageRatio?.replace(':', '/') || previewRatio }}>
                  <span className="canvas-batch-overview-badge">{label}</span>
                  <div className="canvas-batch-overview-card-top-actions">
                    <button
                      type="button"
                      className="canvas-batch-overview-pill"
                      onClick={() => item.detail?.scene && onEditCustom ? onEditCustom(index) : setEditingIndex(editingIndex === index ? null : index)}
                      aria-expanded={editingIndex === index}
                      disabled={locked}
                    >
                      <IconImageTool tool="edit" size={11} />
                      <span>编辑提示词</span>
                    </button>
                    {(isSku || totalCount > 1) && (
                      <button
                        type="button"
                        className="canvas-batch-overview-pill is-icon"
                        aria-label={`删除${label}`}
                        title={`移除${label}`}
                        disabled={locked}
                        onClick={() => {
                          setEditingIndex(current => {
                            if (current === null || current === index) return null
                            return index < current ? current - 1 : current
                          })
                          onRemoveItem(index)
                        }}
                      >
                        ×
                      </button>
                    )}
                  </div>

                  {resultPath ? (
                    <button type="button" className="canvas-batch-result-preview"
                      title="双击放大预览" aria-label={`放大预览${label}成图`} aria-haspopup="dialog"
                      onClick={event => {
                        if (event.detail === 0) setPreviewPath(resultPath)
                      }}
                      onDoubleClick={event => {
                        event.stopPropagation()
                        setPreviewPath(resultPath)
                      }}>
                      <NodeImage path={resultPath} label={`${label}成图`} canDrag={canDragImage} thumbnail />
                    </button>
                  ) : isWorking ? (
                    <div className="canvas-batch-overview-placeholder is-working">
                      <span className="canvas-batch-spinner" aria-hidden="true" />
                      <span>
                        {status === 'running' ? '正在生成' : '排队中'} ·{' '}
                        <time className="canvas-batch-overview-elapsed" dateTime={`PT${elapsedSec}S`}>
                          {formatChatElapsed(elapsedSec)}
                        </time>
                      </span>
                    </div>
                  ) : (
                    <div className="canvas-batch-overview-placeholder">
                      {item.skuImagePath ? (
                        <div className="canvas-batch-overview-sku-ref">
                          <NodeImage path={item.skuImagePath} label={`${label}产品原图`} thumbnail />
                          <small>等待生成成图</small>
                        </div>
                      ) : (
                        <>
                          <IconImage size={22} />
                          <span>{isFailed ? (status === 'cancelled' ? '已取消' : '生成失败') : item.detail?.scene ?? '等待生成'}</span>
                          {item.detail?.scene && !isFailed && <small>{item.headline || '待补充主标题'}</small>}
                        </>
                      )}
                    </div>
                  )}

                  <span className="canvas-batch-overview-seq">{index + 1}</span>
                </div>

                <div className="canvas-batch-overview-meta">
                  <input
                    className="canvas-batch-overview-headline"
                    value={item.headline}
                    disabled={locked || (!localText && item.detail?.manual)}
                    aria-label={`${label}名称`}
                    placeholder={isSku ? `SKU ${index + 1} 规格名称` : `第 ${index + 1} 屏标题`}
                    onChange={event => onUpdateItem(index, { headline: event.target.value })}
                  />
                  {item.detail?.reference !== undefined && <small>{referenceLabel(item.detail, referencePaths)}</small>}
                  {item.prompt.trim() && (
                    <p className="canvas-batch-overview-prompt-snippet" title={item.prompt}>{item.prompt}</p>
                  )}
                  {task?.error && <NodeError error={imageTaskFailureReason(task.error)} />}
                  <div className="canvas-batch-overview-card-foot">
                    <button
                      type="button"
                      disabled={locked || !item.prompt.trim()}
                      onClick={() => onGenerateItem(index)}
                    >
                      <IconImageTool tool="play" size={11} />
                      <span>{resultPath ? '重绘' : '生成'}</span>
                    </button>
                    {onSpawnPaint && (
                      <button
                        type="button"
                        disabled={locked || (!!item.detail?.reference && !referencePaths.includes(item.detail.reference))}
                        onClick={() => onSpawnPaint(index, resultPath)}
                        title="在画布中拆出独立绘画节点精修此屏"
                      >
                        <IconImageTool tool="generate" size={11} />
                        <span>在画布中编辑</span>
                      </button>
                    )}
                  </div>
                </div>
                {editingIndex === index && (
                  <div className="canvas-batch-overview-editor">
                    <div className="canvas-batch-overview-editor-head">
                      <strong>{isSku ? `编辑 SKU ${index + 1} 文案与提示词` : `编辑第 ${index + 1} 屏提示词`}</strong>
                      <button type="button" onClick={() => setEditingIndex(null)}>完成</button>
                    </div>
                    <label>
                      <span>{isSku ? 'SKU 名称 / 卖点标签' : '分屏标题'}</span>
                      <input
                        value={item.headline}
                        disabled={locked || (!localText && item.detail?.manual)}
                        onChange={event => onUpdateItem(index, { headline: event.target.value })}
                      />
                    </label>
                    {localText && <>
                      <label>本地排版位置
                        <select disabled={locked} value={textPosition(item.detail?.textPosition ?? item.textPosition)}
                          onChange={event => {
                            const textPosition = event.target.value
                            onUpdateItem(index, item.detail ? { detail: { ...item.detail, textPosition } } : { textPosition })
                          }}>
                          {textPositions.map(name => <option key={name}>{name}</option>)}
                        </select>
                      </label>
                      {!item.detail && localCopyMode !== '每屏可加短标题' && (localCopyMode === '每屏只标参数'
                        ? <label>参数<input disabled={locked} value={item.specs ?? ''} onChange={e => onUpdateItem(index, { specs: e.target.value })} /></label>
                        : <label>副标题与卖点<textarea rows={2} disabled={locked} value={item.body ?? ''} onChange={e => onUpdateItem(index, { body: e.target.value })} /></label>)}
                    </>}
                    {item.detail && <ScreenFields studies={studies} paths={referencePaths} screen={item.detail} locked={locked} localText={localText}
                      onChange={detail => onUpdateItem(index, { detail })} />}
                    <label>
                      <span>{localCopyMode ? '底图提示词（不含文案）' : isSku ? 'SKU 生图提示词' : '分屏生图提示词'}</span>
                      <textarea
                        className="nowheel"
                        rows={4}
                        value={item.prompt}
                        disabled={locked}
                        placeholder={isSku ? '描述该款 SKU 的卖点标签、版式与画面要求' : '描述这一屏的构图、卖点文案与光影要求'}
                        onChange={event => onUpdateItem(index, { prompt: event.target.value })}
                      />
                    </label>
                  </div>
                )}
              </article>
            )
          })
        )}
      </div>

      {actionError && <div className="canvas-batch-overview-banner is-error"><NodeError error={actionError} /></div>}
      {actionNotice && (
        <div className="canvas-batch-overview-banner is-ok" role="status">
          <IconCheck size={12} />
          <span>{actionNotice}</span>
        </div>
      )}

      <footer className="canvas-batch-overview-foot">
        <span className="canvas-batch-overview-progress">
          <i className={doneCount > 0 && doneCount === totalCount ? 'is-done' : ''} aria-hidden="true" />
          {doneCount}/{totalCount} {itemUnit}完成
        </span>
        <span className="canvas-batch-overview-tip" title={isSku ? undefined : stitchHint}>
          {isSku ? '每款 SKU 独立成图，支持单款重绘与画布精修' : stitchHint}
          {onSwitchToVerticalRatio && (
            <button type="button" className="canvas-batch-overview-tip-btn" disabled={locked} onClick={onSwitchToVerticalRatio}>
              切换为 9:16
            </button>
          )}
        </span>
        <button
          type="button"
          className="canvas-batch-overview-resize"
          aria-label="调整结果总览宽度和高度"
          aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home"
          title="拖动或使用方向键调整大小，双击或按 Home 恢复自动尺寸"
          onPointerDown={event => {
            if (event.button !== 0 || move.current || resize.current || !panel.current) return
            resize.current = {
              pointerId: event.pointerId,
              x: event.clientX,
              y: event.clientY,
              startWidth: panel.current.offsetWidth,
              startHeight: panel.current.offsetHeight,
            }
            event.currentTarget.setPointerCapture(event.pointerId)
          }}
          onPointerMove={event => {
            const gesture = resize.current
            if (gesture?.pointerId !== event.pointerId) return
            const zoom = flow.getZoom()
            const width = Math.max(MIN_OVERVIEW_SIZE.width, Math.round(gesture.startWidth + (event.clientX - gesture.x) / zoom))
            const height = Math.max(MIN_OVERVIEW_SIZE.height, Math.round(gesture.startHeight + (event.clientY - gesture.y) / zoom))
            gesture.next = {
              width: width === gesture.startWidth ? size.width : width,
              height: height === gesture.startHeight ? size.height : height,
            }
            setDragSize(gesture.next)
          }}
          onPointerUp={event => finishResize(event.pointerId, true)}
          onPointerCancel={event => finishResize(event.pointerId, false)}
          onLostPointerCapture={event => finishResize(event.pointerId, false)}
          onDoubleClick={resetSize}
          onKeyDown={event => {
            if (!panel.current || resize.current || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home'].includes(event.key)) return
            event.preventDefault()
            event.stopPropagation()
            if (event.key === 'Home') {
              resetSize()
              return
            }
            const axis = event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? 'width' : 'height'
            const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -32 : 32
            const start = axis === 'width' ? panel.current.offsetWidth : panel.current.offsetHeight
            const next = Math.max(MIN_OVERVIEW_SIZE[axis], start + step)
            if (next !== start) onSizeChange({ ...size, [axis]: next })
          }}
        />
      </footer>
      {previewPath && completedPaths.includes(previewPath) && (
        <CanvasNodeImageEditor id={nodeId} data={nodeData} path={previewPath}
          galleryPreview={{ paths: completedPaths, onSelect: setPreviewPath, onClose: () => setPreviewPath(undefined) }} />
      )}
    </aside>
  )
}

function ScreenFields({ screen, locked, onChange, studies, paths, localText }: {
  localText: boolean
  studies: ReferenceStudy[]
  paths: string[]
  screen: DetailScreen
  locked: boolean
  onChange: (screen: DetailScreen) => void
}) {
  if (screen.manual) return (
    <>
      {localText && ([['subtitle', '副标题'], ['tags', '短语（顿号分隔）'], ['specs', '参数']] as const).map(([field, label]) => (
        <label key={field}>{label}
          <input disabled={locked} value={screen[field] ?? ''} onChange={e => onChange({ ...screen, [field]: e.target.value })} />
        </label>
      ))}
      <button type="button" disabled={locked} onClick={() => onChange({ ...screen, manual: false })}>
        放弃手动提示词，恢复自动组合
      </button>
    </>
  )
  return (
    <>
      <DetailReferenceFields screen={screen} studies={studies} paths={paths} disabled={locked}
        change={patch => onChange({ ...screen, ...patch })} />
      <label>
        <span>{screen.category} · {screen.reference || screen.arrangement ? '备用版式' : '版式'}</span>
        <select disabled={locked || !!screen.reference || !!screen.arrangement} value={screen.layout}
          onChange={e => onChange({ ...screen, layout: e.target.value as DetailScreen['layout'] })}>
          {(screen.visible ? Object.keys(layouts) : ['情境', '对页', '分区']).map(name => <option key={name}>{name}</option>)}
        </select>
      </label>
      <label>
        <span>商品出镜</span>
        <select disabled={locked} value={screen.visible ? 'show' : 'hide'}
          onChange={e => onChange(e.target.value === 'show'
            ? { ...screen, visible: true, arrangement: '', subject: '' } : { ...screen, visible: false, arrangement: '', layout: '情境', subject: '使用环境的空镜' })}>
          <option value="show">展示商品</option>
          <option value="hide">只拍环境（重置镜头）</option>
        </select>
      </label>
      {([['subtitle', '副标题'], ['tags', '短语（顿号分隔）'], ['specs', '仅标参数模式（顿号分隔）'], ['subject', '主体与视角']] as const).map(([key, label]) => (
        <label key={key}>
          <span>{label}</span>
          <input disabled={locked} value={screen[key]} onChange={e => onChange({ ...screen, [key]: e.target.value })} />
        </label>
      ))}
      <small>可见文字取决于“图中文字”。直接编辑提示词会暂停自动组合。</small>
    </>
  )
}
