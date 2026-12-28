import { CanvasArrangeMenu } from './CanvasArrangeMenu'
import type { CanvasArrangement } from './groupLayout'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Position, getBezierPath, useStore, type Connection, type Node, type XYPosition } from '@xyflow/react'
import { IconImageTool, IconLayers } from '../../../components/NavIcons'
import { CanvasMagneticAddButton } from '../CanvasMagneticAddButton'
import { useNodeAction } from './canvasNodeData'
import { canvasPorts } from './canvasNodePorts'
import { canvasNodeFrameSize } from './canvasGraph'
import {
  useConnectionCandidates, selectionNodeMinSize, type MultiResizePatch, type PickerConnection,
  type MultiConnectTargetMatch, type MultiConnectSource,
} from './selectionGeometry'

export function CanvasSelectionOverlay({
  nodes,
  imagePaths,
  canFold,
  onArrange,
  onGroup,
  onFold,
  onRetouch,
  onDownload,
  onResizeStart,
  onResizeSelection,
  onResolveMultiConnect,
  onHoverMultiConnectTarget,
  onCommitMultiConnect,
  onOpenMultiPicker,
}: {
  nodes: Node[]
  imagePaths: string[]
  canFold: boolean
  onArrange: (mode: CanvasArrangement) => void
  onGroup: () => void
  onFold: () => void
  onRetouch: () => void
  onDownload: () => void
  onResizeStart: () => void
  onResizeSelection: (patches: MultiResizePatch[]) => void
  onResolveMultiConnect: (
    sources: PickerConnection[],
    targetNodeId: string,
    preferredHandleId?: string | null,
  ) => MultiConnectTargetMatch | null
  onHoverMultiConnectTarget: (targetId: string | null) => void
  onCommitMultiConnect: (edges: Connection[], targetTitle: string) => void
  onOpenMultiPicker: (left: number, top: number, sources: PickerConnection[]) => void
}) {
  const [vx, vy, zoom] = useStore(state => state.transform)
  const connectionCandidates = useConnectionCandidates()
  const [collapsedBar, setCollapsedBar] = useState(false)
  const [resizeScale, setResizeScale] = useState<number | null>(null)
  const [connectDrag, setConnectDrag] = useState<{
    sources: MultiConnectSource[]
    pointer: XYPosition
    match: MultiConnectTargetMatch | null
  } | null>(null)
  const action = useNodeAction()
  const overlayRef = useRef<HTMLDivElement>(null)

  const resizeSession = useRef<{
    pointerId: number
    startX: number
    startY: number
    zoom: number
    originLeft: number
    originTop: number
    originWidth: number
    originHeight: number
    minScale: number
    recorded: boolean
    items: Array<{ id: string; x: number; y: number; width: number; height: number; minW: number; minH: number }>
  } | null>(null)

  const connectSession = useRef<{
    pointerId: number
    startX: number
    startY: number
    active: boolean
    sources: MultiConnectSource[]
    pickerSources: PickerConnection[]
  } | null>(null)

  useEffect(() => () => {
    onHoverMultiConnectTarget(null)
  }, [onHoverMultiConnectTarget])

  if (nodes.length < 2) return null

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const size = canvasNodeFrameSize(node)
    minX = Math.min(minX, node.position.x)
    minY = Math.min(minY, node.position.y)
    maxX = Math.max(maxX, node.position.x + size.width)
    maxY = Math.max(maxY, node.position.y + size.height)
  }
  if (!Number.isFinite(minX)) return null

  const orderedNodes = [...nodes].sort((a, b) => {
    const rowDiff = Math.round(a.position.y / 90) - Math.round(b.position.y / 90)
    return rowDiff !== 0 ? rowDiff : a.position.x - b.position.x
  })
  const connectSources: MultiConnectSource[] = []
  for (const node of orderedNodes) {
    const outputs = canvasPorts(node).outputs
    if (!outputs.length) continue
    const handleId = outputs.includes('image') ? 'image' : outputs[0]
    const size = canvasNodeFrameSize(node)
    connectSources.push({
      nodeId: node.id,
      handleId,
      anchorX: (node.position.x + size.width) * zoom + vx,
      anchorY: (node.position.y + size.height / 2) * zoom + vy,
    })
  }
  const pickerConnections: PickerConnection[] = connectSources.map((src) => ({
    nodeId: src.nodeId,
    handleId: src.handleId,
    type: 'source',
  }))

  const pad = 12
  const left = minX * zoom + vx - pad
  const top = minY * zoom + vy - pad
  const width = (maxX - minX) * zoom + pad * 2
  const height = (maxY - minY) * zoom + pad * 2
  const centerX = left + width / 2
  const toolbarTop = Math.max(54, top - 44)

  function buildResizeSnapshot() {
    const items = nodes.map((node) => {
      const size = canvasNodeFrameSize(node)
      const [minW, minH] = selectionNodeMinSize(node)
      return {
        id: node.id,
        x: node.position.x,
        y: node.position.y,
        width: size.width,
        height: size.height,
        minW,
        minH,
      }
    })
    const minScale = Math.min(
      1,
      Math.max(
        0.2,
        ...items.map((item) => Math.max(item.minW / Math.max(1, item.width), item.minH / Math.max(1, item.height))),
      ),
    )
    return { items, minScale }
  }

  function applyScaleFromSnapshot(
    originLeft: number,
    originTop: number,
    items: Array<{ id: string; x: number; y: number; width: number; height: number; minW: number; minH: number }>,
    scale: number,
  ) {
    const patches: MultiResizePatch[] = items.map((item) => ({
      id: item.id,
      x: Math.round(originLeft + (item.x - originLeft) * scale),
      y: Math.round(originTop + (item.y - originTop) * scale),
      width: Math.max(item.minW, Math.round(item.width * scale)),
      height: Math.max(item.minH, Math.round(item.height * scale)),
    }))
    onResizeSelection(patches)
  }

  function handleResizePointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const { items, minScale } = buildResizeSnapshot()
    resizeSession.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      zoom: Math.max(0.15, zoom),
      originLeft: minX,
      originTop: minY,
      originWidth: Math.max(1, maxX - minX),
      originHeight: Math.max(1, maxY - minY),
      minScale,
      recorded: false,
      items,
    }
    setResizeScale(1)
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 忽略部分环境下 pointer capture 不可用
    }
  }

  function handleResizePointerMove(event: PointerEvent<HTMLButtonElement>) {
    const session = resizeSession.current
    if (!session || session.pointerId !== event.pointerId) return
    event.stopPropagation()
    const dx = event.clientX - session.startX
    const dy = event.clientY - session.startY
    if (!session.recorded && Math.hypot(dx, dy) < 1) return
    if (!session.recorded) {
      session.recorded = true
      onResizeStart()
    }
    const flowDx = dx / session.zoom
    const flowDy = dy / session.zoom
    const scaleX = (session.originWidth + flowDx) / session.originWidth
    const scaleY = (session.originHeight + flowDy) / session.originHeight
    const rawScale = Math.abs(scaleX - 1) >= Math.abs(scaleY - 1) ? scaleX : scaleY
    const scale = Math.max(session.minScale, Math.min(5, rawScale))
    setResizeScale(scale)
    applyScaleFromSnapshot(session.originLeft, session.originTop, session.items, scale)
  }

  function finishResize(event: PointerEvent<HTMLButtonElement>) {
    const session = resizeSession.current
    if (!session || session.pointerId !== event.pointerId) return
    event.stopPropagation()
    resizeSession.current = null
    setResizeScale(null)
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // 忽略释放失败
    }
  }

  function handleResizeKeyDown(event: React.KeyboardEvent<HTMLButtonElement>) {
    const grow = event.key === 'ArrowRight' || event.key === 'ArrowDown'
    const shrink = event.key === 'ArrowLeft' || event.key === 'ArrowUp'
    if (!grow && !shrink) return
    event.preventDefault()
    event.stopPropagation()
    const { items, minScale } = buildResizeSnapshot()
    const scale = Math.max(minScale, Math.min(5, grow ? 1.1 : 0.9))
    onResizeStart()
    applyScaleFromSnapshot(minX, minY, items, scale)
  }

  function toOverlayPoint(clientX: number, clientY: number): XYPosition {
    const rect = overlayRef.current?.getBoundingClientRect()
    if (!rect) return { x: clientX, y: clientY }
    return { x: clientX - rect.left, y: clientY - rect.top }
  }

  function hitTestConnectTarget(
    clientX: number,
    clientY: number,
    sources: PickerConnection[],
  ): MultiConnectTargetMatch | null {
    for (const { id, preferred } of connectionCandidates(clientX, clientY)) {
      const match = onResolveMultiConnect(sources, id, preferred)
      if (match) return match
    }
    return null
  }

  function handleAddPointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !connectSources.length) return
    event.preventDefault()
    event.stopPropagation()
    connectSession.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      sources: connectSources,
      pickerSources: pickerConnections,
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // 忽略捕获不可用
    }
  }

  function handleAddPointerMove(event: PointerEvent<HTMLButtonElement>) {
    const session = connectSession.current
    if (!session || session.pointerId !== event.pointerId) return
    event.stopPropagation()
    if (!session.active && Math.hypot(event.clientX - session.startX, event.clientY - session.startY) < 5) return
    session.active = true
    const match = hitTestConnectTarget(event.clientX, event.clientY, session.pickerSources)
    onHoverMultiConnectTarget(match?.targetId ?? null)
    setConnectDrag({
      sources: session.sources,
      pointer: toOverlayPoint(event.clientX, event.clientY),
      match,
    })
  }

  function handleAddPointerUp(event: PointerEvent<HTMLButtonElement>) {
    const session = connectSession.current
    if (!session || session.pointerId !== event.pointerId) return
    event.stopPropagation()
    connectSession.current = null
    onHoverMultiConnectTarget(null)
    setConnectDrag(null)
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // 忽略释放失败
    }

    if (!session.active) {
      const rect = event.currentTarget.getBoundingClientRect()
      onOpenMultiPicker(rect.right + 24, rect.top + rect.height / 2, session.pickerSources)
      return
    }

    const finalMatch = hitTestConnectTarget(event.clientX, event.clientY, session.pickerSources)
    if (finalMatch && finalMatch.edges.length > 0) {
      onCommitMultiConnect(finalMatch.edges, finalMatch.targetTitle)
    } else {
      onOpenMultiPicker(event.clientX, event.clientY, session.pickerSources)
    }
  }

  function handleAddPointerCancel(event: PointerEvent<HTMLButtonElement>) {
    const session = connectSession.current
    if (!session || session.pointerId !== event.pointerId) return
    connectSession.current = null
    onHoverMultiConnectTarget(null)
    setConnectDrag(null)
  }

  const dragTargetPoint = connectDrag?.pointer

  return (
    <div ref={overlayRef} className="canvas-selection-overlay">
      <div className={`canvas-selection-frame${resizeScale !== null ? ' is-resizing' : ''}`} style={{ left, top, width, height }}>
        <button
          type="button"
          className="canvas-selection-corner nodrag nopan"
          aria-label="一起缩放选中的节点"
          title="拖动右下角一起放大或缩小选中节点，也可用方向键"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={finishResize}
          onPointerCancel={finishResize}
          onLostPointerCapture={finishResize}
          onKeyDown={handleResizeKeyDown}
        >
          <span aria-hidden="true">⌟</span>
        </button>
        {resizeScale !== null && (
          <span className="canvas-selection-scale-badge" role="status">
            {Math.round(resizeScale * 100)}%
          </span>
        )}
      </div>

      <div
        className={`canvas-selection-toolbar nodrag nopan${collapsedBar ? ' is-collapsed' : ''}`}
        role="toolbar"
        aria-label="多选节点操作"
        style={{ left: centerX, top: toolbarTop }}
      >
        {collapsedBar ? (
          <button type="button" className="canvas-selection-toggle" aria-label="展开多选操作栏" title="展开操作栏"
            onClick={() => setCollapsedBar(false)}>›</button>
        ) : (
          <>
            <CanvasArrangeMenu label="整理" onArrange={onArrange} />
            <button type="button" onClick={onGroup}><IconImageTool tool="groupFrame" size={13} />打组</button>
            <button type="button" disabled={!canFold} onClick={onFold}><IconLayers size={13} />折叠</button>
            <button type="button" disabled={!imagePaths.length} onClick={onRetouch}>
              <IconImageTool tool="generate" size={13} />产品精修
            </button>
            <button type="button" disabled={!imagePaths.length || action.busy}
              onClick={() => void action.run(async () => { await Promise.resolve(onDownload()) })}>
              <IconImageTool tool="download" size={13} />下载
            </button>
            <button type="button" className="canvas-selection-toggle" aria-label="收起多选操作栏" title="收起操作栏"
              onClick={() => setCollapsedBar(true)}>‹</button>
          </>
        )}
      </div>

      {connectSources.length > 0 && (
        <CanvasMagneticAddButton
          buttonClassName={`canvas-selection-add${connectDrag ? ' is-dragging' : ''}`}
          zoneClassName="canvas-selection-add-zone"
          ariaLabel={`从 ${connectSources.length} 个选中节点一起拖出连线或添加下游节点`}
          title={`按住拖出 ${connectSources.length} 条连线，或点击添加下游节点`}
          zoneStyle={{ left: left + width + 34, top: top + height / 2 }}
          dragging={Boolean(connectDrag)}
          onPointerDown={handleAddPointerDown}
          onPointerMove={handleAddPointerMove}
          onPointerUp={handleAddPointerUp}
          onPointerCancel={handleAddPointerCancel}
          onClick={(event) => {
            if (event.detail !== 0) return
            event.stopPropagation()
            const rect = event.currentTarget.getBoundingClientRect()
            onOpenMultiPicker(rect.right + 24, rect.top + rect.height / 2, pickerConnections)
          }}
        />
      )}

      {connectDrag && dragTargetPoint && (
        <div className="canvas-multi-connect-layer" aria-hidden="true">
          <svg className="canvas-multi-connect-svg">
            {connectDrag.sources.map((src) => {
              const [edgePath] = getBezierPath({
                sourceX: src.anchorX,
                sourceY: src.anchorY,
                sourcePosition: Position.Right,
                targetX: dragTargetPoint.x,
                targetY: dragTargetPoint.y,
                targetPosition: Position.Left,
              })
              return (
                <g key={src.nodeId}>
                  <path
                    d={edgePath}
                    className={`canvas-multi-connect-path${connectDrag.match ? ' is-snapped' : ''}`}
                  />
                  <circle cx={src.anchorX} cy={src.anchorY} r={4} className="canvas-multi-connect-dot" />
                </g>
              )
            })}
            <circle
              cx={dragTargetPoint.x}
              cy={dragTargetPoint.y}
              r={connectDrag.match ? 6 : 4.5}
              className={`canvas-multi-connect-tip${connectDrag.match ? ' is-snapped' : ''}`}
            />
          </svg>
          <span
            className={`canvas-multi-connect-badge${connectDrag.match ? ' is-snapped' : ''}`}
            style={{
              transform: `translate3d(${connectDrag.pointer.x + 14}px, ${connectDrag.pointer.y - 14}px, 0)`,
            }}
          >
            {connectDrag.match
              ? `松手连接 ${connectDrag.match.edges.length} 条线 → ${connectDrag.match.targetTitle}`
              : `已拖出 ${connectDrag.sources.length} 条连线 · 拖到目标节点或松手新建`}
          </span>
        </div>
      )}
    </div>
  )
}
