import { memo, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Handle, Position, useStore, useStoreApi, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react'
import { api } from '../../../api'
import { protectImports } from './protectImports'
import { ImagePrompt } from './ImagePrompt'
import { pickCanvasPreviewEdge, previewSatisfiesEdge } from '../../../canvasPreviewLoader'
import { CanvasInitialViewportContext } from '../canvasViewport'
import { IconCanvas, IconFilm, IconImageTool, IconLayers, IconPlus, IconTrash, IconX } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { CanvasDocumentIcon, CanvasDocumentText } from './CanvasDocumentCard'
import { CloneRunBadge } from '../paint/CanvasCloneRun'
import { ArchivedConnectionPorts } from './CanvasImportedMedia'
import { CanvasImageInfo } from '../images/CanvasImageInfo'
import { CanvasZoomImage } from '../images/CanvasZoomImage'
import { CanvasNodeResize } from '../graph/CanvasNodeResize'
import { CanvasMagneticAddButton } from '../CanvasMagneticAddButton'
import { NodeDialogFrame, NodeError, NodeImage, NodeMedia } from '../graph/CanvasNodeTools'
import type { UploadNodeData } from '../CanvasView'
import { GROUP_IMAGE_SIZE } from '../graph/canvasGraph'
import { useNodeAction } from '../graph/canvasNodeData'
import { canvasFileKind, canvasPorts, fileName, type CanvasUploadItem } from '../graph/canvasNodePorts'
import { computeKeyboardReorderTarget, moveUploadItemByIndex } from './canvasUploadReorder'

const GALLERY_LAYOUTS = { grid: '宫格排列', horizontal: '水平排列', vertical: '垂直排列' } as const
const GALLERY_MINIMUM = [160, 120] as const
const MIXED_TILE_SIZE = { width: 179, height: 179 }
const CLONE_STACK_SIZE = { width: 546, height: 368 }
const OUTPUT_LABELS: Record<string, string> = { image: '图片', file: '文档', audio: '音频', video: '视频' }

const UploadGalleryTile = memo(function UploadGalleryTile({ item, index, count, canReorder, onSelect, onRemove, onReplace, onPreview, onKeyboardMove, showSize }: {
  item: CanvasUploadItem; index: number; count: number; canReorder?: boolean
  onSelect: (extend: boolean) => void; onRemove?: () => void; onReplace?: () => void; onPreview?: () => void
  onKeyboardMove?: (key: string) => void; showSize?: boolean
}) {
  const kind = canvasFileKind(item.path)
  const preview = useWorkbench(state => state.canvasPreviewCache[item.path])
  const fallback = useWorkbench(state => state.imageCache[item.path])
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const storeApi = useStoreApi()
  const initialViewportHint = useContext(CanvasInitialViewportContext)
  const url = preview?.url ?? fallback
  const tile = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [loadedDimensions, setLoadedDimensions] = useState<{ width: number; height: number }>()
  useEffect(() => {
    if (kind !== 'image') return
    const zoom = initialViewportHint && !initialViewportHint.readyRef.current
      ? initialViewportHint.zoom
      : storeApi.getState().transform[2]
    const maxEdge = pickCanvasPreviewEdge({
      displayWidth: MIXED_TILE_SIZE.width,
      displayHeight: MIXED_TILE_SIZE.height,
      zoom,
      devicePixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio : 1,
    })
    if (previewSatisfiesEdge(preview, maxEdge)) return
    void ensureCanvasPreview(item.path, 'image', { maxEdge })
  }, [item.path, kind, preview, ensureCanvasPreview, initialViewportHint, storeApi])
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
    data-upload-tile-path={item.path}
    data-media-kind={kind} data-canvas-media={kind === 'video' || kind === 'audio' ? item.path : undefined}>
    <button type="button" className="canvas-upload-tile-pick nodrag nopan"
      title={canReorder
        ? `${item.label}（拖动可调整顺序，拖出容器移为独立节点 · Alt+方向键微调 · Alt+拖动复制）`
        : `${item.label}（拖出容器移出为独立节点 · 按住 Alt 拖动复制）`}
      aria-label={item.label}
      data-canvas-image={kind === 'image' ? item.path : undefined} aria-pressed={index > 0}
      aria-haspopup={onPreview && !canPlay ? 'dialog' : undefined}
      tabIndex={showVideo ? -1 : undefined}
      onClick={event => {
        event.stopPropagation()
        onSelect(event.ctrlKey || event.metaKey)
      }} onDoubleClick={open ? event => {
        event.stopPropagation()
        open()
      } : undefined} onKeyDown={event => {
        if (event.altKey && canReorder && onKeyboardMove && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
          event.preventDefault()
          event.stopPropagation()
          onKeyboardMove(event.key)
          return
        }
        if (open && event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          onSelect(false)
          open()
        }
      }}>
      {url ? <CanvasZoomImage key={item.path} path={item.path} preview={kind === 'image' ? preview : undefined}
        src={url} alt={item.label} draggable={false} decoding="async" onLoad={event => {
        if (kind !== 'image' || (preview?.width && preview?.height)) return
        const { naturalWidth, naturalHeight } = event.currentTarget
        if (naturalWidth && naturalHeight) setLoadedDimensions({ width: naturalWidth, height: naturalHeight })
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
        setLoadedDimensions({ width: media.videoWidth, height: media.videoHeight })
      }
    }}>
      <NodeMedia path={item.path} inline play videoSize={videoSize} />
    </div>}
    {index > 0 && <>
      <span className="canvas-upload-tile-order">{index}</span>
      <small className="canvas-upload-tile-picked">{count > 1 ? `已选 ${count} 张` : `已选第 ${index} 张`}</small>
    </>}
    {(showSize || index > 0) && (kind === 'image'
      ? url && <CanvasImageInfo path={item.path} width={loadedDimensions?.width} height={loadedDimensions?.height} />
      : kind === 'video' && loadedDimensions && <span className="canvas-uploaded-size">{loadedDimensions.width} × {loadedDimensions.height} px</span>)}
    {canPlay && <button type="button" className={`canvas-upload-tile-play nodrag nopan${showVideo ? ' is-playing' : ''}`}
      aria-label={`${showVideo ? '关闭播放' : '播放'} ${item.label}`} onClick={event => {
        event.stopPropagation()
        if (!showVideo) onSelect(false)
        setPlaying(!showVideo)
      }}>{showVideo ? <IconX size={14} /> : <span className="canvas-upload-play-symbol" aria-hidden="true" />}</button>}
    {onPreview && kind === 'image' && <button type="button"
      className={`canvas-uploaded-preview-btn nodrag nopan${onRemove ? ' has-delete' : ''}`}
      title="放大预览" aria-label={`放大预览 ${item.label}`} aria-haspopup="dialog"
      onClick={event => {
        event.stopPropagation()
        onSelect(false)
        onPreview()
      }}><IconImageTool tool="expand" size={12} /></button>}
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

function GalleryToolbarOverlay({ id, data, layout, paths, action, mixed, hasImages, onAppend, onReplace, onPreview }: {
  id: string
  data: UploadNodeData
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
  const [toolbarFolded, setToolbarFolded] = useState(false)
  const zoom = useStore(state => state.transform[2])
  const safeZoom = Math.max(0.25, zoom)
  const clone = Boolean(data.cloneResult)
  const folded = !!data.uploadFolded
  const showGroupActions = !folded && !toolbarFolded
  const gapPx = clone && !folded ? 34 : 12

  return <div className={`canvas-upload-gallery-bar nodrag nopan${toolbarFolded && !folded ? ' is-compact' : ''}`} role="group" aria-label={mixed ? '素材操作' : '多图操作'}
    style={{
      left: '50%',
      bottom: `calc(100% + ${gapPx / safeZoom}px)`,
      transform: `translateX(-50%) scale(${1 / safeZoom})`,
      transformOrigin: 'bottom center',
    }}>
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

export function CanvasUploadGallery({ id, data, selected, items, onPreviewImage }:
  NodeProps<Node<UploadNodeData>> & { items: CanvasUploadItem[]; onPreviewImage?: (path: string) => void }) {
  const action = useNodeAction()
  const previewDialog = useRef<HTMLDialogElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const prevPositionsRef = useRef<Map<string, { left: number; top: number }>>(new Map())
  const prevOrderRef = useRef('')
  const prevLayoutRef = useRef<'grid' | 'horizontal' | 'vertical'>('grid')
  const restoreFocusPathRef = useRef<string | null>(null)
  const [preview, setPreview] = useState<CanvasUploadItem>()
  const [reorderAnnouncement, setReorderAnnouncement] = useState('')
  const updateNodeInternals = useUpdateNodeInternals()
  const safeZoom = useStore(state => data.uploadFolded && !data.cloneResult ? Math.max(0.25, state.transform[2]) : 1)
  const paths = items.map(item => item.path)
  const orderKey = paths.join('\0')
  const selection = (data.uploadSelection ?? [items[0].path]).filter(path => paths.includes(path))
  const folded = !!data.uploadFolded
  const canReorder = !folded && items.length > 1 && !(data.cloneBatch && data.cloneBatch.finishedAt === undefined)
  const { inputs, outputs } = canvasPorts({ type: 'uploadNode', data })
  const portKey = [...inputs, '/', ...outputs].join(',')
  const mixed = outputs.some(output => output !== 'image')
  const clone = data.cloneResult
  const layout = data.uploadLayout ?? 'grid'
  const columns = layout === 'vertical' ? 1 : Math.min(layout === 'horizontal' ? 5 : mixed ? 2 : 3, items.length)
  const gridTemplateColumns = layout === 'grid' && data.cardSized
    ? 'repeat(auto-fit, minmax(min(100%, 140px), 1fr))'
    : `repeat(${columns}, minmax(140px, 1fr))`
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

  // 组内排序/撤销/删图后对位置发生变化的卡片执行局部 FLIP 平滑位移动画（基于局部坐标，免疫画布缩放与滚动）
  useLayoutEffect(() => {
    const grid = gridRef.current
    if (folded || !grid) {
      prevPositionsRef.current.clear()
      prevOrderRef.current = ''
      prevLayoutRef.current = layout
      return
    }
    const tileEls = Array.from(grid.querySelectorAll<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]'))
    const nextPositions = new Map<string, { left: number; top: number }>()
    for (const el of tileEls) {
      const path = el.dataset.uploadTilePath
      if (path) nextPositions.set(path, { left: el.offsetLeft, top: el.offsetTop })
    }
    const reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    if (
      prevOrderRef.current
      && prevOrderRef.current !== orderKey
      && prevLayoutRef.current === layout
      && !reducedMotion
      && tileEls.length <= 80
    ) {
      for (const el of tileEls) {
        const path = el.dataset.uploadTilePath
        if (!path) continue
        const prev = prevPositionsRef.current.get(path)
        const next = nextPositions.get(path)
        if (!prev || !next) continue
        const dx = prev.left - next.left
        const dy = prev.top - next.top
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue
        el.getAnimations?.().forEach(animation => animation.finish())
        el.animate?.(
          [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }],
          { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        )
      }
    }
    prevPositionsRef.current = nextPositions
    prevOrderRef.current = orderKey
    prevLayoutRef.current = layout
  }, [folded, layout, orderKey])

  // 键盘 Alt+方向键重排后保持焦点并滚入可视区域
  useEffect(() => {
    const path = restoreFocusPathRef.current
    if (!path) return
    restoreFocusPathRef.current = null
    const grid = gridRef.current
    if (!grid) return
    const tile = Array.from(grid.querySelectorAll<HTMLElement>('.canvas-upload-tile[data-upload-tile-path]'))
      .find(el => el.dataset.uploadTilePath === path)
    if (!tile) return
    tile.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    tile.querySelector<HTMLElement>('.canvas-upload-tile-pick')?.focus({ preventScroll: true })
  }, [orderKey])

  function handleKeyboardMove(path: string, key: string) {
    if (!canReorder) return
    const fromIndex = items.findIndex(item => item.path === path)
    if (fromIndex < 0) return
    let effectiveColumns = columns
    if (layout === 'grid' && gridRef.current) {
      const template = window.getComputedStyle(gridRef.current).gridTemplateColumns.trim()
      if (template) {
        const count = template.split(/\s+/).filter(Boolean).length
        if (count > 0) effectiveColumns = count
      }
    }
    const toIndex = computeKeyboardReorderTarget(fromIndex, items.length, effectiveColumns, layout, key)
    if (toIndex === null) return
    const nextItems = moveUploadItemByIndex(items, fromIndex, toIndex)
    if (!nextItems) return
    const moved = items[fromIndex]
    restoreFocusPathRef.current = path
    const nextSelection = selection.includes(path)
      ? nextItems.filter(item => selection.includes(item.path)).map(item => item.path)
      : [path]
    updateItems(nextItems, nextSelection)
    setReorderAnnouncement('')
    window.requestAnimationFrame(() => {
      setReorderAnnouncement(`已将「${moved.label}」移至第 ${toIndex + 1} 位`)
    })
  }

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
      const picked = await protectImports(await api.pickCanvasFiles(true))
      if (picked.length) data.onAppendUploads?.(id, picked)
    })
  }

  function replace(item: CanvasUploadItem) {
    void action.run(async () => {
      if (clone && data.onReplaceCloneResult && canvasFileKind(item.path) === 'image') {
        const [path] = await protectImports(await api.pickImageFiles(false))
        if (!path) return
        const origin = Object.entries(data.resultReplacements ?? {}).find(([, replacement]) => replacement === item.path)?.[0]
        data.onReplaceCloneResult(id, origin ?? item.path, path)
        return
      }
      const [path] = await protectImports(await api.pickCanvasFiles(false))
      if (!path || path === item.path) return
      if (paths.includes(path)) throw new Error('此文件已在当前节点中')
      updateItems(items.map(current => current === item ? { path, label: fileName(path) } : current),
        selection.length ? selection.map(previous => previous === item.path ? path : previous) : [path])
    })
  }

  return <div className={`canvas-upload-gallery${folded ? ' is-folded' : ''}${mixed ? ' is-mixed' : ''}${clone ? ' canvas-clone-result' : ''}${data.dropTarget ? ' is-drop-target-gallery' : ''}`}
    data-status={clone?.state}
    style={data.cardSized && !folded ? undefined : { width: defaultWidth, height: defaultHeight }}>
    {data.dropTarget && <span className="canvas-drop-gallery-hint" role="status" aria-live="polite">松手加入合集</span>}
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
      <UploadGalleryTile key={cover.path} item={cover} index={0} count={0}
        showSize={canvasFileKind(cover.path) === 'image' ? selected : mixed} onSelect={() =>
        data.onManageUploads?.(id, { uploadFolded: false })} />
      {!clone && <div className="canvas-upload-stack-bar nodrag nopan"
        style={mixed ? {
          left: '50%',
          bottom: `calc(100% + ${10 / safeZoom}px)`,
          transform: `translateX(-50%) scale(${1 / safeZoom})`,
          transformOrigin: 'bottom center',
        } : {
          left: '50%',
          top: 22 / safeZoom,
          transform: `translateX(-50%) scale(${1 / safeZoom})`,
          transformOrigin: 'top center',
        }}>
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
      <div ref={gridRef} className={`canvas-upload-grid nowheel is-${layout}`}
        data-upload-layout={layout}
        data-upload-reorderable={canReorder ? 'true' : undefined}
        style={{ gridTemplateColumns,
          gridAutoRows: mixed ? `${tile.height}px` : `minmax(90px, ${tile.height}px)` }}>
        {items.map((item, position) => <UploadGalleryTile key={item.path} item={item}
          index={selected && selection.includes(item.path) ? (clone ? position : selection.indexOf(item.path)) + 1 : 0}
          count={selection.length}
          canReorder={canReorder}
          onSelect={extend => data.onManageUploads?.(id, { uploadSelection: extend
            ? selection.includes(item.path) ? selection.filter(path => path !== item.path) : [...selection, item.path]
            : [item.path] })}
          onKeyboardMove={canReorder ? key => handleKeyboardMove(item.path, key) : undefined}
          onRemove={selected ? () => remove(item.path) : undefined}
          onReplace={selected && clone && canvasFileKind(item.path) === 'image' ? () => replace(item) : undefined}
          onPreview={canvasFileKind(item.path) === 'image' ? onPreviewImage && (() => onPreviewImage(item.path)) : () => openPreview(item)} />)}
      </div>}
    {selected && !folded && <ImagePrompt key={active.path} prompt={data.savedImagePrompts?.[active.path]} />}
    <p className="canvas-upload-sr-only" role="status" aria-live="polite">{reorderAnnouncement}</p>
    {(selected && !folded || Boolean(clone) && folded) && <GalleryToolbarOverlay id={id} data={data}
      layout={layout} paths={paths} action={action} mixed={mixed} hasImages={outputs.includes('image')}
      onAppend={append} onReplace={() => replace(active)} onPreview={activeKind === 'file' || activeKind === 'audio' ? () => openPreview(active) : undefined} />}
    {action.error && <div className="canvas-upload-bundle-error"><NodeError error={action.error} /></div>}
    {outputs.map((output, index) => {
      const label = OUTPUT_LABELS[output]
      const showShortcut = output === activeKind && selected && !folded
      return <Handle key={output} id={output} type="source" position={Position.Right} title={`输出${label}`}
        style={outputs.length === 1 ? undefined : { top: `${(index + 1) / (outputs.length + 1) * 100}%` }}
        className={showShortcut ? 'xm-handle canvas-output-shortcut' : 'xm-handle'}>
        {showShortcut && <CanvasMagneticAddButton ariaLabel={`从${label}添加下游节点`}
          onClick={event => {
            event.stopPropagation()
            const point = event.currentTarget.getBoundingClientRect()
            data.onAddFromResult?.(id, point.right + 24, point.top + point.height / 2, output)
          }} />}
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
