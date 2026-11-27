import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Handle, Position, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react'
import { api } from '../api'
import { IconCanvas, IconFilm, IconImageTool, IconLayers, IconPlus, IconTrash, IconX } from '../components/NavIcons'
import { useWorkbench } from '../store'
import { CanvasDocumentIcon, CanvasDocumentText } from './CanvasDocumentCard'
import { CloneRunBadge } from './CanvasCloneRun'
import { ArchivedConnectionPorts } from './CanvasImportedMedia'
import { CanvasNodeResize } from './CanvasNodeResize'
import { NodeDialogFrame, NodeError, NodeImage, NodeMedia } from './CanvasNodeTools'
import type { UploadNodeData } from './CanvasView'
import { GROUP_IMAGE_SIZE } from './canvasGraph'
import { DEFAULT_COMPOSER_INSETS, useFloatingNodeMetrics, useNodeAction } from './canvasNodeData'
import { canvasFileKind, canvasPorts, fileName, type CanvasUploadItem } from './canvasNodePorts'

const GALLERY_LAYOUTS = { grid: '宫格排列', horizontal: '水平排列', vertical: '垂直排列' } as const
const GALLERY_MINIMUM = [160, 120] as const
const MIXED_TILE_SIZE = { width: 179, height: 179 }
const CLONE_STACK_SIZE = { width: 546, height: 368 }
const OUTPUT_LABELS: Record<string, string> = { image: '图片', file: '文档', audio: '音频', video: '视频' }

const UploadGalleryTile = memo(function UploadGalleryTile({ item, index, count, onSelect, onRemove, onReplace, onPreview, showSize }: {
  item: CanvasUploadItem; index: number; count: number
  onSelect: (extend: boolean) => void; onRemove?: () => void; onReplace?: () => void; onPreview?: () => void; showSize?: boolean
}) {
  const kind = canvasFileKind(item.path)
  const preview = useWorkbench(state => state.canvasPreviewCache[item.path])
  const fallback = useWorkbench(state => state.imageCache[item.path])
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const url = preview?.url ?? fallback
  const tile = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [loadedDimensions, setLoadedDimensions] = useState('')
  const dimensions = kind === 'image' && preview?.width && preview?.height ? `${preview.width} × ${preview.height} px` : loadedDimensions
  useEffect(() => {
    if (kind === 'image') void ensureCanvasPreview(item.path)
  }, [item.path, kind, ensureCanvasPreview])
  useEffect(() => {
    const element = tile.current
    if (kind !== 'video' || url || !element) return
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry || entry.intersectionRatio < 0.1) return
      observer.disconnect()
      void ensureCanvasPreview(item.path, 'video')
    }, { threshold: 0.1 })
    observer.observe(element)
    return () => observer.disconnect()
  }, [item.path, kind, url, ensureCanvasPreview])
  const canPlay = kind === 'video' && Boolean(onPreview)
  const open = canPlay ? () => setPlaying(true) : onPreview
  const showVideo = canPlay && playing
  const videoSize = preview?.width && preview.height ? { width: preview.width, height: preview.height } : { width: 160, height: 120 }
  return <div ref={tile} className={`canvas-upload-tile${index > 0 ? ' is-picked' : ''}`}
    data-media-kind={kind} data-canvas-media={kind === 'video' || kind === 'audio' ? item.path : undefined}>
    <button type="button" className="canvas-upload-tile-pick nodrag nopan" title={item.label} aria-label={item.label}
      data-canvas-image={kind === 'image' ? item.path : undefined} aria-pressed={index > 0}
      aria-haspopup={onPreview && !canPlay ? 'dialog' : undefined}
      tabIndex={showVideo ? -1 : undefined}
      onClick={event => {
        event.stopPropagation()
        onSelect(event.ctrlKey || event.metaKey)
      }} onDoubleClick={open ? event => {
        event.stopPropagation()
        open()
      } : undefined} onKeyDown={open ? event => {
        if (event.key !== 'Enter') return
        event.preventDefault()
        event.stopPropagation()
        onSelect(false)
        open()
      } : undefined}>
      {url ? <img src={url} alt={item.label} draggable={false} decoding="async" onLoad={event => {
        if (kind !== 'image' || (preview?.width && preview?.height)) return
        const { naturalWidth, naturalHeight } = event.currentTarget
        if (naturalWidth && naturalHeight) setLoadedDimensions(`${naturalWidth} × ${naturalHeight} px`)
      }} /> : kind !== 'image' ? <span className="canvas-upload-tile-file">
        {kind === 'video' ? (!canPlay && <IconFilm size={20} />) :
          kind === 'audio' ? <span className="canvas-upload-audio-symbol" aria-hidden="true" /> :
            <CanvasDocumentIcon path={item.path} />}
        <span>{item.label}</span>
      </span> : <span>{item.label}</span>}
    </button>
    {showVideo && <div className="canvas-upload-tile-media nodrag nopan" onLoadedMetadata={event => {
      const media = event.target
      if (media instanceof HTMLVideoElement && media.videoWidth && media.videoHeight) {
        setLoadedDimensions(`${media.videoWidth} × ${media.videoHeight} px`)
      }
    }}>
      <NodeMedia path={item.path} inline play videoSize={videoSize} />
    </div>}
    {index > 0 && <>
      <span className="canvas-upload-tile-order">{index}</span>
      <small className="canvas-upload-tile-picked">{count > 1 ? `已选 ${count} 张` : `已选第 ${index} 张`}</small>
    </>}
    {(showSize || index > 0) && dimensions && <span className="canvas-uploaded-size">{dimensions}</span>}
    {canPlay && <button type="button" className={`canvas-upload-tile-play nodrag nopan${showVideo ? ' is-playing' : ''}`}
      aria-label={`${showVideo ? '关闭播放' : '播放'} ${item.label}`} onClick={event => {
        event.stopPropagation()
        if (!showVideo) onSelect(false)
        setPlaying(!showVideo)
      }}>{showVideo ? <IconX size={14} /> : <span className="canvas-upload-play-symbol" aria-hidden="true" />}</button>}
    {onReplace && <button type="button" className="canvas-uploaded-delete canvas-clone-tile-replace nodrag nopan"
      title="替换" aria-label={`替换 ${item.label}`} onClick={event => {
        event.stopPropagation()
        onReplace()
      }}><IconImageTool tool="replace" size={12} /></button>}
    {onRemove && <button type="button" className="canvas-uploaded-delete nodrag nopan"
      title="删除" aria-label={`删除 ${item.label}`} onClick={event => {
        event.stopPropagation()
        onRemove()
      }}><IconTrash size={12} /></button>}
  </div>
})

function GalleryToolbarOverlay({ id, data, dragging, defaultWidth, defaultHeight, layout, paths, action, mixed, hasImages, onAppend, onReplace, onPreview }: {
  id: string
  data: UploadNodeData
  dragging?: boolean
  defaultWidth: number
  defaultHeight: number
  layout: keyof typeof GALLERY_LAYOUTS
  paths: string[]
  action: ReturnType<typeof useNodeAction>
  mixed: boolean
  hasImages: boolean
  onAppend: () => void
  onReplace: () => void
  onPreview?: () => void
}) {
  const details = useRef<HTMLDetailsElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const [toolbarFolded, setToolbarFolded] = useState(false)
  const [toolbarHeight, setToolbarHeight] = useState(34)
  const clone = Boolean(data.cloneResult)
  const folded = !!data.uploadFolded
  const showGroupActions = !folded && !toolbarFolded
  const {
    viewportX, viewportY, zoom, stageWidth, stageHeight,
    positionAbsoluteX, positionAbsoluteY, measuredWidth, measuredHeight,
  } = useFloatingNodeMetrics(id, dragging)
  const width = data.cardSized && !folded ? measuredWidth ?? defaultWidth : defaultWidth
  const viewport = data.composerInsets ?? DEFAULT_COMPOSER_INSETS
  const desiredWidth = folded ? 212 : toolbarFolded ? 30 : clone ? 634 : mixed ? 560 : 520
  const toolbarWidth = Math.max(0, Math.min(desiredWidth, (stageWidth - viewport.right - 12) / zoom))
  const x = positionAbsoluteX * zoom + viewportX
  const y = positionAbsoluteY * zoom + viewportY
  const toolbarX = Math.max(12, Math.min(x + (width - toolbarWidth) * zoom / 2, stageWidth - viewport.right - toolbarWidth * zoom))
  let toolbarY = Math.max(viewport.top, y - 64 * zoom)
  if (clone) {
    const height = data.cardSized && !folded ? measuredHeight ?? defaultHeight : defaultHeight
    const barHeight = toolbarHeight * zoom
    const above = y - (folded ? 12 : 36) * zoom - barHeight
    const below = y + (height + 8) * zoom
    const lowerLimit = stageHeight - viewport.bottom
    const roomAbove = above + barHeight - viewport.top
    const roomBelow = lowerLimit - below
    const placeAbove = roomAbove >= barHeight || (roomBelow < barHeight && roomAbove >= roomBelow)
    toolbarY = Math.max(viewport.top, Math.min(placeAbove ? above : below, lowerLimit - barHeight))
  }

  useLayoutEffect(() => {
    const element = toolbar.current
    if (!clone || !element) return
    const measure = () => setToolbarHeight(element.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [clone])

  return <div ref={toolbar} className={`canvas-upload-gallery-bar nodrag nopan${toolbarFolded && !folded ? ' is-compact' : ''}`} role="group" aria-label={mixed ? '素材操作' : '多图操作'}
    style={{ width: toolbarWidth, left: (toolbarX - x) / zoom, top: (toolbarY - y) / zoom }}>
    {showGroupActions && <>
      <details ref={details}>
        <summary><IconCanvas size={14} />整理</summary>
        <div className="canvas-upload-arrange-menu">
          {(Object.keys(GALLERY_LAYOUTS) as (keyof typeof GALLERY_LAYOUTS)[]).map(option =>
            <button key={option} type="button" aria-pressed={option === layout} onClick={() => {
              data.onManageUploads?.(id, { uploadLayout: option }, true)
              if (details.current) details.current.open = false
            }}>{GALLERY_LAYOUTS[option]}</button>)}
        </div>
      </details>
      <button type="button" disabled><IconLayers size={14} />打组</button>
    </>}
    {(showGroupActions || folded) && <button type="button" aria-expanded={!folded}
      onClick={() => data.onManageUploads?.(id, { uploadFolded: !folded })}>
      <IconLayers size={14} />{folded ? '取消折叠' : '折叠'}
    </button>}
    {showGroupActions && <>
      {mixed && <>
        <button type="button" disabled={action.busy} onClick={onReplace}><IconImageTool tool="replace" size={14} />替换</button>
        <button type="button" disabled={action.busy} onClick={onAppend}><IconPlus size={14} />添加素材</button>
        {onPreview && <button type="button" aria-haspopup="dialog" onClick={onPreview}>预览文件</button>}
      </>}
      <button type="button" disabled={!hasImages} onClick={() => data.onRetouchUploads?.(id)}>
        <IconImageTool tool="generate" size={14} />产品精修
      </button>
      {!mixed && <button type="button" disabled={data.groupCutoutBusy || action.busy} onClick={() => void action.run(async () => {
        await data.onRemoveGroupBackground?.(id, paths)
      })}><IconImageTool tool="eraser" size={14} />批量去背景</button>}
    </>}
    {(showGroupActions || folded) && <button type="button" className="canvas-upload-gallery-download" disabled={action.busy}
      aria-label={folded ? '下载全部图片' : undefined} title={folded ? '下载' : undefined} onClick={() => void action.run(async () => {
        await api.saveCanvasFiles(paths)
      })}><IconImageTool tool="download" size={14} />{!folded && '下载'}</button>}
    {folded ? <button type="button" aria-label="删除上传节点" title="删除" onClick={() => data.onDelete?.(id)}>
      <IconTrash size={14} />
    </button> : <button type="button" className="canvas-upload-gallery-bar-toggle" aria-expanded={!toolbarFolded}
      aria-label={toolbarFolded ? '展开操作栏' : '折叠操作栏'} title={toolbarFolded ? '展开操作栏' : '折叠操作栏'}
      onClick={() => setToolbarFolded(value => !value)}><span aria-hidden="true">{toolbarFolded ? '›' : '‹'}</span></button>}
  </div>
}

export function CanvasUploadGallery({ id, data, selected, dragging, items, onPreviewImage }:
  NodeProps<Node<UploadNodeData>> & { items: CanvasUploadItem[]; onPreviewImage?: (path: string) => void }) {
  const action = useNodeAction()
  const previewDialog = useRef<HTMLDialogElement>(null)
  const [preview, setPreview] = useState<CanvasUploadItem>()
  const updateNodeInternals = useUpdateNodeInternals()
  const paths = items.map(item => item.path)
  const selection = (data.uploadSelection ?? [items[0].path]).filter(path => paths.includes(path))
  const folded = !!data.uploadFolded
  const { inputs, outputs } = canvasPorts({ type: 'uploadNode', data })
  const portKey = [...inputs, '/', ...outputs].join(',')
  const mixed = outputs.some(output => output !== 'image')
  const clone = data.cloneResult
  const layout = data.uploadLayout ?? 'grid'
  const columns = layout === 'vertical' ? 1 : Math.min(layout === 'horizontal' ? 5 : mixed ? 2 : 3, items.length)
  const tile = mixed ? MIXED_TILE_SIZE : clone ? { width: 220, height: 153 }
    : layout === 'grid' && columns === 3 ? GROUP_IMAGE_SIZE : { width: 175, height: 130 }
  const stackSize = mixed ? { width: 298, height: 176 } : clone ? CLONE_STACK_SIZE : { width: 286, height: 197 }
  const defaultWidth = folded ? stackSize.width : layout === 'vertical' ? 211 : columns * tile.width + (columns - 1) * 8 + 40
  const rows = layout === 'horizontal' ? 1 : Math.min(4, Math.ceil(items.length / columns))
  const defaultHeight = folded ? stackSize.height : rows * tile.height + (rows - 1) * (layout === 'vertical' ? 12 : 8) + (mixed ? 32 : 36)
  const active = items.find(item => item.path === selection[0]) ?? items[0]
  const activeKind = canvasFileKind(active.path)
  const cover = activeKind === 'file' || activeKind === 'audio'
    ? items.find(item => ['image', 'video'].includes(canvasFileKind(item.path))) ?? active : active

  useEffect(() => { updateNodeInternals(id) }, [id, folded, selected, portKey, defaultWidth, defaultHeight, updateNodeInternals])
  useLayoutEffect(() => { if (preview) previewDialog.current?.showModal() }, [preview])

  function openPreview(item: CanvasUploadItem) {
    setPreview({ ...item })
  }

  function updateItems(next: CanvasUploadItem[], nextSelection: string[]) {
    const first = next[0]
    if (!first) return
    data.onManageUploads?.(id, {
      ...first, uploadImages: next.length > 1 ? next : undefined,
      uploadSelection: nextSelection, uploadFolded: next.length > 1 && folded,
    }, next.length === 1)
  }

  function remove(path: string) {
    updateItems(items.filter(item => item.path !== path), selection.filter(item => item !== path))
  }

  function append() {
    void action.run(async () => {
      const picked = await api.pickCanvasFiles(true)
      if (picked.length) data.onAppendUploads?.(id, picked)
    })
  }

  function replace(item: CanvasUploadItem) {
    void action.run(async () => {
      if (clone && data.onReplaceCloneResult && canvasFileKind(item.path) === 'image') {
        const [path] = await api.pickImageFiles(false)
        if (!path) return
        const origin = Object.entries(data.resultReplacements ?? {}).find(([, replacement]) => replacement === item.path)?.[0]
        data.onReplaceCloneResult(id, origin ?? item.path, path)
        return
      }
      const [path] = await api.pickCanvasFiles(false)
      if (!path || path === item.path) return
      if (paths.includes(path)) throw new Error('此文件已在当前节点中')
      updateItems(items.map(current => current === item ? { path, label: fileName(path) } : current),
        selection.length ? selection.map(previous => previous === item.path ? path : previous) : [path])
    })
  }

  return <div className={`canvas-upload-gallery${folded ? ' is-folded' : ''}${mixed ? ' is-mixed' : ''}${clone ? ' canvas-clone-result' : ''}`}
    data-status={clone?.state}
    style={data.cardSized && !folded ? undefined : { width: defaultWidth, height: defaultHeight }}>
    {clone && !folded && <CloneRunBadge run={clone} />}
    <ArchivedConnectionPorts data={data} />
    {inputs.includes('image') && <Handle id="image" type="target" position={Position.Left} title="输入图片" className="xm-handle" />}
    {folded ? <div className="canvas-upload-stack">
      {clone && items.filter(item => item !== cover).slice(0, 2).map(item => <div key={item.path} className="canvas-clone-stack-back" aria-hidden="true">
        <NodeImage path={item.path} label="" />
      </div>)}
      {mixed && items.filter(item => item !== cover).slice(0, 3).map(item => <div key={item.path} className="canvas-upload-stack-back"
        aria-hidden="true"><span className="canvas-upload-tile-file">
          <CanvasDocumentIcon path={item.path} />
          <span>{item.label}</span>
        </span></div>)}
      <UploadGalleryTile key={cover.path} item={cover} index={0} count={0} showSize={mixed} onSelect={() =>
        data.onManageUploads?.(id, { uploadFolded: false })} />
      {!clone && <div className="canvas-upload-stack-bar nodrag nopan">
        <button type="button" aria-expanded={false} onClick={() => data.onManageUploads?.(id, { uploadFolded: false })}>
          <IconLayers size={13} />取消折叠
        </button>
        {mixed && <button type="button" aria-label="添加素材" title="添加素材" disabled={action.busy} onClick={append}><IconPlus size={13} /></button>}
        <button type="button" aria-label={mixed ? '下载全部文件' : '下载全部图片'}
          disabled={action.busy} onClick={() => void action.run(async () => { await api.saveCanvasFiles(paths) })}>
          <IconImageTool tool="download" size={13} />
        </button>
        <button type="button" aria-label="删除上传节点" onClick={() => data.onDelete?.(id)}><IconTrash size={13} /></button>
      </div>}
    </div> :
      <div className={`canvas-upload-grid nowheel is-${layout}`}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(140px, 1fr))`,
          gridAutoRows: mixed ? `${tile.height}px` : `minmax(90px, ${tile.height}px)` }}>
        {items.map((item, position) => <UploadGalleryTile key={item.path} item={item}
          index={selected && selection.includes(item.path) ? (clone ? position : selection.indexOf(item.path)) + 1 : 0}
          count={selection.length} showSize={!!clone}
          onSelect={extend => data.onManageUploads?.(id, { uploadSelection: extend
            ? selection.includes(item.path) ? selection.filter(path => path !== item.path) : [...selection, item.path]
            : [item.path] })}
          onRemove={selected ? () => remove(item.path) : undefined}
          onReplace={selected && clone && canvasFileKind(item.path) === 'image' ? () => replace(item) : undefined}
          onPreview={canvasFileKind(item.path) === 'image' ? onPreviewImage && (() => onPreviewImage(item.path)) : () => openPreview(item)} />)}
      </div>}
    {(selected && !folded || Boolean(clone) && folded) && <GalleryToolbarOverlay id={id} data={data} dragging={dragging}
      defaultWidth={defaultWidth} defaultHeight={defaultHeight} layout={layout} paths={paths} action={action} mixed={mixed} hasImages={outputs.includes('image')}
      onAppend={append} onReplace={() => replace(active)} onPreview={activeKind === 'file' || activeKind === 'audio' ? () => openPreview(active) : undefined} />}
    {action.error && <div className="canvas-upload-bundle-error"><NodeError error={action.error} /></div>}
    {outputs.map((output, index) => {
      const label = OUTPUT_LABELS[output]
      const showShortcut = output === activeKind && selected && !folded
      return <Handle key={output} id={output} type="source" position={Position.Right} title={`输出${label}`}
        style={outputs.length === 1 ? undefined : { top: `${(index + 1) / (outputs.length + 1) * 100}%` }}
        className={showShortcut ? 'xm-handle canvas-output-shortcut' : 'xm-handle'}>
        {showShortcut && <button type="button" className="canvas-output-add nodrag nopan" aria-label={`从${label}添加下游节点`}
          onClick={event => {
            event.stopPropagation()
            const point = event.currentTarget.getBoundingClientRect()
            data.onAddFromResult?.(id, point.right + 24, point.top + point.height / 2, output)
          }}>+</button>}
      </Handle>
    })}
    {preview && <NodeDialogFrame key={preview.path} dialog={previewDialog} title={preview.label} closeIcon className="canvas-document-dialog"
      onOpenChange={() => { if (!previewDialog.current?.open) setPreview(undefined) }}>
      {canvasFileKind(preview.path) === 'file' ? <CanvasDocumentText path={preview.path} action={action} /> : <>
        <NodeMedia path={preview.path} />
        <footer><button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
          await api.saveCanvasFiles([preview.path])
        })}>下载文件</button></footer>
      </>}
    </NodeDialogFrame>}
    {selected && !folded && data.onFirstResize && data.onSizeChange &&
      <CanvasNodeResize id={id} minimum={GALLERY_MINIMUM} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}
