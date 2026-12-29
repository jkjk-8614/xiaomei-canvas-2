import { CanvasArrangeMenu } from './CanvasArrangeMenu'
import type { CanvasArrangement } from './groupLayout'
import { memo, useEffect, useRef, type CSSProperties } from 'react'
import { Handle, Position, useStore, useUpdateNodeInternals, type NodeProps } from '@xyflow/react'
import { api, type CanvasGridLayout } from '../../../api'
import { IconImage, IconImageTool, IconLayers, IconLink, IconTrash } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { CanvasMagneticAddButton } from '../CanvasMagneticAddButton'
import { CanvasGroupGrid } from './CanvasGroupGrid'
import { NodeDialog, NodeError, NodeImage } from './CanvasNodeTools'
import { areCanvasNodePropsEqual, useNodeAction } from './canvasNodeData'

export type ResizeGroup = (dx: number, dy: number) => void

export const GroupNodeCard = memo(function GroupNodeCard({ id, data, selected }: NodeProps) {
  const pushToast = useWorkbench(state => state.pushToast)
  const change = data.onChange as ((id: string, patch: Record<string, unknown>) => void) | undefined
  const onArrange = data.onArrange as ((id: string, mode: CanvasArrangement) => void) | undefined
  const startResize = data.onStartGroupResize as (id: string) => ResizeGroup | undefined
  const resize = useRef<{ pointerId: number; x: number; y: number; zoom: number; apply: ResizeGroup } | null>(null)
  const onUngroup = data.onUngroup as ((ids: string[]) => void) | undefined
  const onDeleteGroup = data.onDeleteGroup as ((id: string) => void) | undefined
  const onImport = data.onImportGroupImages as ((id: string) => Promise<void>) | undefined
  const removeBackground = data.onRemoveGroupBackground as ((id: string, paths: string[]) => Promise<void>) | undefined
  const outputGrid = data.onOutputGroupGrid as ((id: string, paths: string[], layout?: CanvasGridLayout, splitColumns?: number) => void) | undefined
  const addFromGroup = data.onAddFromGroup as ((id: string, x: number, y: number) => void) | undefined
  const paths = data.groupImages as string[] | undefined ?? []
  const gridLayout = data.gridLayout as CanvasGridLayout | undefined
  const grid = typeof data.gridResult === 'string' ? data.gridResult : undefined
  const action = useNodeAction()
  const updateNodeInternals = useUpdateNodeInternals()
  const zoom = useStore(state => selected ? state.transform[2] : 1)
  const safeZoom = Math.max(0.25, zoom)
  const groupToolbarStyle: CSSProperties = {
    left: '50%',
    bottom: `calc(100% + ${12 / safeZoom}px)`,
    transform: `translateX(-50%) scale(${1 / safeZoom})`,
    transformOrigin: 'bottom center',
  }
  const count = Number(data.memberCount) || 0
  const collapsed = Boolean(data.collapsed)
  useEffect(() => { updateNodeInternals(id) }, [id, collapsed, count, updateNodeInternals])
  const isImageGroup = Boolean(data.imageGroup)
  const isFoldedStack = collapsed && paths.length > 0
  const title = typeof data.title === 'string' && data.title !== '分组' ? data.title : ''
  const defaultPlaceholder = !count ? '双击或拖入图片' : isImageGroup ? `${count} 图片` : `${count} 个节点`
  const modifier = [
    !count && 'is-empty',
    isImageGroup && !collapsed && 'is-image-group',
    collapsed && 'is-collapsed',
    isFoldedStack && 'is-folded-stack',
    data.dropTarget && 'is-drop-target',
  ].filter(Boolean).join(' ')

  function toggleCollapsed() {
    const next = !collapsed
    change?.(id, { collapsed: next })
    pushToast({
      title: next ? `已折叠 ${paths.length || count} 张图片` : '已取消折叠',
      body: '',
      tone: 'success',
    })
  }

  return <div className={`canvas-group-card${modifier ? ` ${modifier}` : ''}`}>
    {selected && (collapsed ? (
      <div className="canvas-group-toolbar is-folded-toolbar nodrag nopan" role="group" aria-label="折叠图片操作" style={groupToolbarStyle}>
        <button type="button" aria-expanded={false} onClick={toggleCollapsed}>
          <IconLayers size={13} />取消折叠
        </button>
        <button type="button" aria-label="批量下载" title="下载" disabled={!paths.length || action.busy}
          onClick={() => void action.run(async () => { await api.saveCanvasFiles(paths) })}>
          <IconImageTool tool="download" size={13} />
        </button>
        <button type="button" aria-label="删除分组" title="删除" onClick={() => onDeleteGroup?.(id)}>
          <IconTrash size={13} />
        </button>
      </div>
    ) : (
      <div className="canvas-group-toolbar nodrag nopan" role="group" aria-label="分组操作" style={groupToolbarStyle}>
        <CanvasArrangeMenu label="整理排列" disabled={!count} onArrange={mode => onArrange?.(id, mode)} />
        <NodeDialog title="分组图片" button="预览" disabled={!paths.length} icon={<IconImage size={13} />}>
          <div className="canvas-group-images">{paths.map((path, i) => <NodeImage key={path} path={path} label={`分组图片 ${i + 1}`} />)}</div>
        </NodeDialog>
        <button type="button" disabled={count < 2} aria-expanded={!collapsed} onClick={toggleCollapsed}>
          <IconLayers size={13} />折叠
        </button>
        <button type="button" disabled={!paths.length || !!data.groupCutoutBusy || action.busy}
          onClick={() => { if (removeBackground) void action.run(() => removeBackground(id, paths)) }}>
          <IconImageTool tool="eraser" size={13} />{paths.length > 1 ? '批量去背景' : '去背景'}
        </button>
        <CanvasGroupGrid paths={paths} layout={gridLayout} recent={grid}
          onOutput={(path, layout) => outputGrid?.(id, [path], layout)}
          onSplit={(paths, columns) => outputGrid?.(id, paths, undefined, columns)} />
        <button type="button" disabled={!paths.length || action.busy}
          onClick={() => void action.run(async () => { await api.saveCanvasFiles(paths) })}>
          <IconImageTool tool="download" size={13} />批量下载
        </button>
        <button type="button" onClick={() => onUngroup?.([id])}><IconLink size={13} />解散分组</button>
      </div>
    ))}

    {isFoldedStack ? (
      <div className="canvas-group-folded-stack" onDoubleClick={event => { event.stopPropagation(); toggleCollapsed() }}>
        {paths.slice(1, 3).reverse().map((path, idx) => (
          <div key={`${path}-${idx}`} className={`canvas-group-stack-layer layer-${idx + 1}`} aria-hidden="true">
            <NodeImage path={path} label="" decoding="sync" />
          </div>
        ))}
        <div className="canvas-group-stack-cover">
          <NodeImage path={paths[0]} label={title || `${paths.length} 张折叠图片`} decoding="sync" />
        </div>
      </div>
    ) : (
      <>
        <div className="canvas-group-heading">
          <IconImageTool tool="groupFrame" size={13} />
          <input className="nodrag" aria-label="分组名称" value={title}
            placeholder={defaultPlaceholder}
            onChange={event => change?.(id, { title: event.target.value })} />
          {selected && (
            <button type="button" className="canvas-group-delete nodrag nopan" aria-label="删除分组" title="删除分组"
              onClick={event => { event.stopPropagation(); onDeleteGroup?.(id) }}>
              <IconTrash size={11} />
            </button>
          )}
        </div>
        <NodeError error={action.error} />
        {!collapsed && !count && <button type="button" className="canvas-group-empty nodrag" aria-label="导入图片到分组"
          disabled={action.busy} onDoubleClick={event => {
            event.stopPropagation()
            if (onImport) void action.run(() => onImport(id))
          }} onClick={event => { if (event.detail === 0 && onImport) void action.run(() => onImport(id)) }}>
          <span aria-hidden="true">＋</span><strong>拖入图片自动收进分组</strong>
        </button>}
      </>
    )}

    <Handle type="target" position={Position.Left} id="image" title="输入图片"
      className="xm-handle canvas-group-hidden-handle" />
    <Handle type="source" position={Position.Right} id="image" title="输出图片"
      className={selected && !collapsed ? 'xm-handle canvas-output-shortcut' : 'xm-handle canvas-group-hidden-handle'}>
      {selected && !collapsed && <CanvasMagneticAddButton ariaLabel="从分组添加下游节点"
        onClick={event => {
          event.stopPropagation()
          const point = event.currentTarget.getBoundingClientRect()
          addFromGroup?.(id, point.right + 24, point.top + point.height / 2)
        }} />}
    </Handle>
    {selected && !collapsed && <button type="button"
      className="canvas-group-corner-grip canvas-node-resize-control canvas-node-size-grip nodrag nopan"
      aria-label="调整分组大小" title="拖动右下角或使用方向键调整分组大小"
      style={{ scale: 1 / Math.min(1, safeZoom) }}
      onPointerDown={event => {
        if (event.button !== 0 || resize.current) return
        const apply = startResize(id)
        if (!apply) return
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        resize.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, zoom, apply }
      }}
      onPointerMove={event => {
        const drag = resize.current
        if (drag?.pointerId !== event.pointerId) return
        drag.apply((event.clientX - drag.x) / drag.zoom, (event.clientY - drag.y) / drag.zoom)
      }}
      onLostPointerCapture={event => {
        if (resize.current?.pointerId === event.pointerId) resize.current = null
      }}
      onClick={event => event.stopPropagation()}
      onKeyDown={event => {
        const dx = event.key === 'ArrowRight' ? 16 : event.key === 'ArrowLeft' ? -16 : 0
        const dy = event.key === 'ArrowDown' ? 16 : event.key === 'ArrowUp' ? -16 : 0
        if (!dx && !dy) return
        event.preventDefault()
        event.stopPropagation()
        startResize(id)?.(dx, dy)
      }}><span aria-hidden="true" /></button>}
  </div>
}, areCanvasNodePropsEqual)
