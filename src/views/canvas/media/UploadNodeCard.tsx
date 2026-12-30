import { memo, useContext, useEffect, useRef, useState } from 'react'
import { Handle, Position, useStoreApi, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react'
import { api, type CanvasRegion } from '../../../api'
import { protectImports } from './protectImports'
import { ImagePrompt } from './ImagePrompt'
import { previewSatisfiesEdge } from '../../../canvasPreviewLoader'
import { IconImageTool, IconRefresh, IconTrash, IconUpload, IconX } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { CanvasInitialViewportContext } from '../canvasViewport'
import { CanvasImageInfo } from '../images/CanvasImageInfo'
import { CanvasZoomImage } from '../images/CanvasZoomImage'
import { UploadedVideo } from './UploadedVideo'
import { CanvasDocumentCard } from './CanvasDocumentCard'
import { CanvasUploadGallery } from './CanvasUploadGallery'
import { CanvasMagneticAddButton } from '../CanvasMagneticAddButton'
import { CanvasClonePendingResult, CloneRunBadge } from '../paint/CanvasCloneRun'
import { CanvasNodeImageEditor } from '../images/CanvasImageCrop'
import { CanvasLayerOutput, type CanvasLayerOutputData } from '../images/CanvasImageLayers'
import { CanvasNodeResize } from '../graph/CanvasNodeResize'
import { NodeDialog, NodeError, NodeMedia, RegionPicker } from '../graph/CanvasNodeTools'
import { areCanvasNodePropsEqual, cloneResultSize, useFloatingNodeMetrics, useNodeAction, type CloneRunState } from '../graph/canvasNodeData'
import { canvasFileKind, canvasUploadItems, fileName } from '../graph/canvasNodePorts'
import { ArchivedConnectionPorts, CanvasImportedGallery, CanvasImportedImage } from './CanvasImportedMedia'
import { GROUP_IMAGE_SIZE } from '../graph/canvasGraph'
import { type UploadNodeData } from '../graph/nodeTypes'
import {
  IMPORTED_IMAGE_EDGE, uploadedImagePreviewSize, nodePreviewRequest, imageRotationStyle,
  LONG_IMAGE_MIN_ASPECT, UPLOAD_IMAGE_MINIMUM, type RotationPreview,
} from './uploadGeometry'
import { PaintResultTools } from '../paint/PaintResultTools'
import { LAYER_OUTPUT_MINIMUM, STATUS_LABEL, RENDER_RESULT_WIDTH } from '../graph/canvasDefaults'
import { retouchSubmissionErrorOf } from '../paint/paintErrors'

export function ImageOutputPort({ id, onAdd, empty }: {
  id: string
  onAdd?: UploadNodeData['onAddFromResult']
  empty?: boolean
}) {
  return <Handle id="image" type="source" position={Position.Right} title="输出图片"
    className={onAdd ? 'xm-handle canvas-image-output' : empty ? 'xm-handle canvas-comfy-unfilled-output' : 'xm-handle'}>
    {onAdd && <CanvasMagneticAddButton ariaLabel="从图片添加下游节点" onClick={event => {
      event.stopPropagation()
      const point = event.currentTarget.getBoundingClientRect()
      onAdd(id, point.right + 24, point.top + point.height / 2)
    }} />}
  </Handle>
}

function UploadedImageToolsOverlay({ id, path, originalPath, data, dragging, tallImage, onReplace, onPreviewRotation, partialResult }: {
  id: string
  path: string
  originalPath?: string
  data: UploadNodeData
  dragging?: boolean
  tallImage: boolean
  onReplace: (path: string) => void
  onPreviewRotation: (preview?: RotationPreview) => void
  partialResult?: boolean
}) {
  const { zoom } = useFloatingNodeMetrics(id, dragging)
  const safeZoom = Math.max(0.25, zoom)
  const gapPx = partialResult ? 10 : 12

  return <PaintResultTools key={path} id={id} path={path} originalPath={originalPath} data={data} tallImage={tallImage}
    onPreviewRotation={onPreviewRotation}
    style={{
      left: '50%',
      bottom: `calc(100% + ${gapPx / safeZoom}px)`,
      transform: `translateX(-50%) scale(${1 / safeZoom})`,
      transformOrigin: 'bottom center',
    }}
    onReplace={onReplace} />
}

function UploadedImageCard({ id, data, selected, dragging, parentId, baseSize, originalPath, onReplaceImage, onPreviewImage, deleteLabel = '删除上传节点' }:
  NodeProps<Node<UploadNodeData>> & {
    baseSize?: { width: number; height: number }; originalPath?: string; onReplaceImage?: (path: string) => void
    onPreviewImage?: (path: string) => void; deleteLabel?: string
  }) {
  const [rotationPreview, setRotationPreview] = useState<RotationPreview>()
  const cachedPreview = useWorkbench(state => state.canvasPreviewCache[data.path])
  const fallbackUrl = useWorkbench(state => state.imageCache[data.path])
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const storeApi = useStoreApi()
  const initialViewportHint = useContext(CanvasInitialViewportContext)
  const url = cachedPreview?.url ?? fallbackUrl
  const [preview, setPreview] = useState<{ path: string; dimensions?: [number, number]; failed?: boolean; failedUrl?: string }>()
  const action = useNodeAction()
  const updateNodeInternals = useUpdateNodeInternals()
  const dimensions: readonly [number, number] | undefined = cachedPreview?.width && cachedPreview?.height
    ? [cachedPreview.width, cachedPreview.height]
    : (preview?.path === data.path ? preview.dimensions : undefined)
  const failed = preview?.path === data.path && preview.failed && preview.failedUrl === url
  const ratio = dimensions ? dimensions[0] / dimensions[1] : 4 / 3
  const edge = data.videoFrameSlot ? 280 : data.cloneResult ? cloneResultSize(1).width : IMPORTED_IMAGE_EDGE
  const { width: defaultWidth, height: defaultHeight } = baseSize ?? (parentId ? data.groupImageSize ?? GROUP_IMAGE_SIZE : uploadedImagePreviewSize(ratio, edge))
  const label = data.label || fileName(data.path)
  const replace = onReplaceImage ?? ((path: string) => data.onChange?.(id, { path, label: fileName(path), importedMedia: undefined }))

  useEffect(() => {
    const request = nodePreviewRequest(storeApi, id, defaultWidth, defaultHeight, selected, initialViewportHint)
    if (previewSatisfiesEdge(cachedPreview, request.maxEdge)) return
    let active = true
    void ensureCanvasPreview(data.path, 'image', request).then(() => {
      const state = useWorkbench.getState()
      if (active && !state.canvasPreviewCache[data.path] && !state.imageCache[data.path]) setPreview({ path: data.path, failed: true })
    })
    return () => { active = false }
  }, [cachedPreview, data.path, defaultHeight, defaultWidth, ensureCanvasPreview, id, initialViewportHint, selected, storeApi])
  const inGroup = Boolean(parentId)
  useEffect(() => { updateNodeInternals(id) }, [id, selected, inGroup, updateNodeInternals])

  const picture = url && !failed && <CanvasZoomImage key={data.path} path={data.path} preview={cachedPreview}
    src={url} alt={label} className="upload-preview-img" draggable={false} decoding="async"
    data-canvas-image={data.canDragImage ? data.path : undefined}
    style={imageRotationStyle(data.path, ratio, selected ? rotationPreview : undefined)}
    onLoad={event => {
      if (cachedPreview?.width && cachedPreview?.height) return
      const { naturalWidth, naturalHeight } = event.currentTarget
      if (naturalWidth && naturalHeight) setPreview({ path: data.path, dimensions: [naturalWidth, naturalHeight] })
    }}
    onError={() => setPreview({ path: data.path, failed: true, failedUrl: url })} />
  const inMultiSelection = Boolean((data as Record<string, unknown>).inMultiSelection)
  const showSingleChrome = Boolean(selected && !inGroup && !inMultiSelection)
  return <div className={`paint-node-wrapper canvas-uploaded-image${data.cloneResult ? ' canvas-clone-result' : ''}${inGroup ? ' is-in-group' : ''}`}
    data-status={data.cloneResult?.state}
    style={data.cardSized && !inGroup ? undefined : { width: defaultWidth, height: defaultHeight }}>
    {data.cloneResult && <CloneRunBadge run={data.cloneResult} />}
    <ArchivedConnectionPorts data={data} />
    {!inGroup && <Handle id="image" type="target" position={Position.Left} title="输入图片" className="xm-handle" />}
    <div className="canvas-uploaded-surface">
      {data.videoFrameSlot && <span className="video-input-caption">{data.videoFrameSlot === 'first' ? '首帧' : '尾帧'}</span>}
      {picture ? onPreviewImage ? <button type="button" className="canvas-uploaded-preview-button"
        aria-label={`预览 ${label}`} aria-haspopup="dialog" data-preview-path={data.path}
        onClick={event => { if (event.detail === 0) onPreviewImage(data.path) }}
        onDoubleClick={event => { event.stopPropagation(); onPreviewImage(data.path) }}>{picture}</button> : picture
        : <div className="canvas-upload-preview-status nodrag">
          <span role="status">{failed ? '图片无法预览' : '正在读取图片…'}</span>
          {failed && <button type="button" disabled={action.busy} onClick={() => void action.run(async () => {
            const [path] = await protectImports(await api.pickCanvasFiles(false))
            if (path) replace(path)
          })}>更换素材</button>}
          <NodeError error={action.error} />
        </div>}
      {selected && picture && dimensions && !inMultiSelection &&
        <CanvasImageInfo path={data.path} width={dimensions[0]} height={dimensions[1]} />}
      {data.onViewRetouch && !inGroup && !inMultiSelection && <button type="button" className="canvas-retouch-result-origin nodrag nopan"
        title="查看产品精修节点" aria-label="查看产品精修节点" onClick={event => {
          event.stopPropagation()
          data.onViewRetouch?.()
        }}>产品精修</button>}
      {picture && onPreviewImage && !inMultiSelection && <button type="button"
        className={`canvas-uploaded-preview-btn nodrag nopan${selected ? ' has-delete' : ''}`}
        title="放大预览" aria-label={`放大预览 ${label}`} aria-haspopup="dialog"
        onClick={event => {
          event.stopPropagation()
          onPreviewImage(data.path)
        }}><IconImageTool tool="expand" size={12} /></button>}
      {selected && !inMultiSelection && <button type="button" className="canvas-uploaded-delete nodrag" aria-label={deleteLabel}
        onClick={() => data.onDelete?.(id)}><IconTrash size={12} /></button>}
    </div>
    {selected && <span className="canvas-uploaded-name" title={label}>{label}</span>}
    {showSingleChrome && <ImagePrompt prompt={data.savedImagePrompts?.[data.path]} />}
    {!inGroup && <ImageOutputPort id={id} onAdd={inMultiSelection ? undefined : data.onAddFromResult} />}
    {showSingleChrome && url && !failed && <UploadedImageToolsOverlay id={id} path={data.path} originalPath={originalPath} data={data}
      dragging={dragging}
      tallImage={ratio <= 1 / LONG_IMAGE_MIN_ASPECT}
      onReplace={replace} onPreviewRotation={setRotationPreview} />}
    {showSingleChrome && data.onFirstResize && data.onSizeChange &&
      <CanvasNodeResize id={id} minimum={UPLOAD_IMAGE_MINIMUM} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}

export const LayerOutputCard = memo(function LayerOutputCard(props: NodeProps<Node<CanvasLayerOutputData & Partial<UploadNodeData>>>) {
  const { id, data, selected } = props
  return (
    <div className={`canvas-layer-node-shell${selected ? ' is-selected' : ''}`} style={{ width: '100%', height: '100%' }}>
      <CanvasLayerOutput id={id} data={data} />
      {selected && data.onFirstResize && data.onSizeChange && (
        <CanvasNodeResize
          id={id}
          minimum={LAYER_OUTPUT_MINIMUM}
          onFirstChange={data.onFirstResize}
          onSizeChange={data.onSizeChange}
        />
      )}
    </div>
  )
}, areCanvasNodePropsEqual)

function PendingCloneUpload({ id, data, run, selected, dragging, onPreview }: NodeProps<Node<UploadNodeData>> & {
  run: CloneRunState; onPreview: (path: string) => void
}) {
  const [rotation, setRotation] = useState<RotationPreview>()
  const images = run.rows.flatMap(row => row.paths)
  const picked = data.uploadSelection?.find(path => images.includes(path))
  const active = picked ?? images[0]
  const original = run.rows.flatMap(row => row.task?.resultPaths ?? [])
    .find(path => (data.resultReplacements?.[path] ?? path) === active)
  function select(path: string) {
    data.onManageUploads?.(id, { uploadSelection: [path] })
  }
  return <CanvasClonePendingResult id={id} run={run} canDrag={data.canDragImage} onDelete={() => data.onDelete?.(id)}
    picked={picked} cardSized={data.cardSized} onSelect={select} onPreview={path => { select(path); onPreview(path) }}
    imageStyle={(path, aspect) => imageRotationStyle(path, aspect, selected ? rotation : undefined)}
    onAddOutput={data.onAddFromResult && ((x, y) => data.onAddFromResult?.(id, x, y))}>
    {selected && active && original && <UploadedImageToolsOverlay id={id} path={active} data={data} dragging={dragging}
      partialResult tallImage={false}
      onReplace={replacement => data.onReplaceCloneResult?.(id, original, replacement)} onPreviewRotation={setRotation} />}
    {selected && data.onFirstResize && data.onSizeChange && <CanvasNodeResize id={id} minimum={[320, 240]}
      onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </CanvasClonePendingResult>
}

function PendingRetouchUpload({ id, data, selected }: NodeProps<Node<UploadNodeData>>) {
  const task = useWorkbench(state => data.lastTaskId ? state.tasksById[data.lastTaskId] : undefined)
  const updateNodeInternals = useUpdateNodeInternals()
  const resubmitting = Boolean(data.running)
  const submissionError = retouchSubmissionErrorOf(data)
  const error = submissionError || task?.error
  const failed = !resubmitting && (task?.status === 'failed' || Boolean(submissionError))
  const cancelled = !resubmitting && task?.status === 'cancelled'
  const retryable = !resubmitting && (failed || cancelled || task?.status === 'succeeded')
  const waiting = !failed && !cancelled && (resubmitting || !task || task.status === 'queued' || task.status === 'running')
  const [nowMs, setNowMs] = useState(Date.now)
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [waiting])
  useEffect(() => { updateNodeInternals(id) }, [id, selected, failed, updateNodeInternals])

  const startedSec = task?.startedAt ?? data.retouchTask?.startedAt ?? Math.floor(nowMs / 1000)
  const runningSeconds = waiting ? Math.max(0, Math.floor(nowMs / 1000 - startedSec)) : 0
  const finishedElapsed = task?.startedAt ? Math.max(0, task.updatedAt - task.startedAt) : 0
  const elapsedMinutes = finishedElapsed >= 60 ? `${Math.floor(finishedElapsed / 60)}分` : ''
  const statusText = failed ? '生成失败'
    : resubmitting ? '正在提交精修…'
      : !task ? '正在读取任务…'
        : task.status === 'succeeded' ? '任务未返回图片'
          : task.status === 'running' ? '正在生成…'
            : STATUS_LABEL[task.status]
  const model = data.retouchTask?.input.model
  const inMultiSelection = Boolean((data as Record<string, unknown>).inMultiSelection)
  const showSingleChrome = Boolean(selected && !inMultiSelection)

  return <div
    className={`nx-node canvas-render-task-card is-retouch-result canvas-retouch-upload-pending${failed ? ' has-failed' : ''}`}
    style={data.cardSized ? undefined : { width: RENDER_RESULT_WIDTH, minHeight: RENDER_RESULT_WIDTH }}
    role="group"
    aria-label="产品精修上传节点"
  >
    <Handle id="image" type="target" position={Position.Left} title="精修来源" className="xm-handle" />
    <Handle id="image" type="source" position={Position.Right} title="输出图片"
      className={showSingleChrome ? 'xm-handle canvas-output-shortcut' : 'xm-handle'}>
      {showSingleChrome && <CanvasMagneticAddButton ariaLabel="从图片添加下游节点"
        onClick={event => {
          event.stopPropagation()
          const point = event.currentTarget.getBoundingClientRect()
          data.onAddFromResult?.(id, point.right + 24, point.top + point.height / 2)
        }} />}
    </Handle>
    <button type="button" className="node-close nodrag" aria-label="删除精修结果节点" onClick={() => data.onDelete?.(id)}>
      <IconTrash size={12} />
    </button>
    {failed && <span className="canvas-render-task-state">
      <IconImageTool tool="info" size={12} />
      运行失败 · {elapsedMinutes}{finishedElapsed % 60}秒
    </span>}
    {waiting ? <div className="canvas-comfy-elapsed">
      <progress aria-label={statusText} />
      <span aria-hidden="true">{runningSeconds}s</span>
    </div> : <span className="canvas-render-task-icon">
      {failed ? <IconX size={18} /> : <IconUpload size={18} />}
    </span>}
    <strong role="status">{statusText}</strong>
    {model && <span className="canvas-render-task-model">{model}</span>}
    {waiting && <small className="canvas-retouch-upload-hint">完成后自动转为上传图片节点</small>}
    <NodeError error={resubmitting ? undefined : error || undefined} />
    {retryable && data.onRetryRetouch && <>
      <small>可在原节点重试，或返回产品精修修改方案与模型</small>
      <button type="button" className="canvas-render-task-retry nodrag" disabled={resubmitting}
        onClick={() => data.onRetryRetouch?.()}>
        <IconRefresh size={16} />重新生成
      </button>
    </>}
    {data.onViewRetouch && !inMultiSelection && <button type="button" className="canvas-retouch-result-origin nodrag nopan"
      title="查看产品精修节点" aria-label="查看产品精修节点" onClick={event => {
        event.stopPropagation()
        data.onViewRetouch?.()
      }}>产品精修</button>}
    {showSingleChrome && data.onFirstResize && data.onSizeChange && <CanvasNodeResize id={id} minimum={[260, 260]}
      onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
  </div>
}

export const UploadNodeCard = memo(function UploadNodeCard(props: NodeProps<Node<UploadNodeData>>) {
  const { id, data } = props
  const [preview, setPreview] = useState<string>()
  const previewFrom = useRef<string | undefined>(undefined)
  const items = canvasUploadItems(data)
  const partial = Boolean(data.cloneResult && data.cloneBatch?.finishedAt === undefined)
  const previewPaths = partial && data.cloneResult
    ? data.cloneResult.rows.flatMap(row => row.paths)
    : items.filter(item => canvasFileKind(item.path) === 'image').map(item => item.path)

  function originalOf(path: string) {
    return Object.entries(data.resultReplacements ?? {}).find(([, replacement]) => replacement === path)?.[0]
  }
  function openPreview(path: string) {
    previewFrom.current = path
    setPreview(path)
  }
  function closePreview() {
    setPreview(undefined)
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body || !previewFrom.current) return
      const node = document.querySelector(`.react-flow__node[data-id="${CSS.escape(id)}"]`)
      const path = CSS.escape(previewFrom.current)
      node?.querySelector<HTMLButtonElement>(`button[data-preview-path="${path}"], button[data-canvas-image="${path}"]`)
        ?.focus({ preventScroll: true })
    })
  }

  const previewModal = preview && previewPaths.includes(preview) ? <CanvasNodeImageEditor id={id} data={data} path={preview}
    originalPath={originalOf(preview) ?? data.retouchTask?.originalPath}
    galleryPreview={{ paths: previewPaths, onSelect: setPreview, onClose: closePreview }} /> : null

  if (data.cloneResult) {
    const run = data.cloneResult
    return <>
      {partial ? <PendingCloneUpload {...props} run={run} onPreview={openPreview} />
        : items.length > 1 ? <CanvasUploadGallery {...props} items={items} onPreviewImage={openPreview} />
          : <UploadedImageCard {...props} onPreviewImage={openPreview} originalPath={originalOf(data.path)}
            onReplaceImage={replacement => data.onReplaceCloneResult?.(id, originalOf(data.path) ?? data.path, replacement)} />}
      {previewModal}
    </>
  }
  if (data.retouchTask && !data.path) {
    return <PendingRetouchUpload {...props} />
  }
  if (items.length > 1) return <>
    <CanvasUploadGallery {...props} items={items} onPreviewImage={openPreview} />
    {previewModal}
  </>
  if (data.path && canvasFileKind(data.path) === 'file') return <CanvasDocumentCard key={data.path} {...props} />
  if (data.path && canvasFileKind(data.path) === 'image' && !data.importedMedia?.length) {
    return <>
      <UploadedImageCard {...props} onPreviewImage={openPreview} originalPath={data.retouchTask?.originalPath} />
      {previewModal}
    </>
  }
  return <UploadPlaceholderCard {...props} />
}, areCanvasNodePropsEqual)

function UploadPlaceholderCard({ id, data }: NodeProps<Node<UploadNodeData>>) {
  const preview = useWorkbench(state => data.path ? state.canvasPreviewCache[data.path] : undefined)
  const fallback = useWorkbench(state => data.path ? state.imageCache[data.path] : undefined)
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const previewUrl = preview?.url ?? fallback
  const action = useNodeAction()
  const [selection, setSelection] = useState<{ path: string; region: CanvasRegion | null }>()
  const updateNodeInternals = useUpdateNodeInternals()
  const kind = data.path ? canvasFileKind(data.path) : 'image'
  useEffect(() => { updateNodeInternals(id) }, [id, kind, updateNodeInternals])
  const imported = data.importedMedia?.find((media) => media.path && media.path === data.path) ??
    (!data.path ? data.importedMedia?.[0] : undefined)
  const hasImage = kind === 'image' && Boolean(data.path || imported?.previewPath)
  const frameLabel = data.videoFrameSlot === 'first' ? '首帧' : data.videoFrameSlot === 'last' ? '尾帧' : ''
  const uploadHint = frameLabel ? '点击选择或拖入图片' : '点击 / 拖入图片、影音或策划文件'

  useEffect(() => {
    if (data.path && !imported && kind === 'image') {
      void ensureCanvasPreview(data.path)
    }
  }, [data.path, imported, ensureCanvasPreview, kind])

  async function handlePick() {
    const [first, ...rest] = await protectImports(frameLabel ? await api.pickImageFiles(false) : await api.pickCanvasFiles(!data.path && !imported))
    if (!first) return
    if (rest.length && data.onAppendUploads) data.onAppendUploads(id, [first, ...rest])
    else data.onChange?.(id, { path: first, label: fileName(first), importedMedia: undefined })
  }

  const details = !!data.importedMedia?.length && (data.importedMedia.length > 1 || !imported) &&
    <details className="canvas-imported-details nodrag nopan">
      <summary>旧版素材 · {data.importedMedia.length}</summary>
      <CanvasImportedGallery media={data.importedMedia} canDrag={data.canDragImage} />
    </details>

  if (kind === 'video') return <>
    <ArchivedConnectionPorts data={data} />
    <UploadedVideo key={data.path} path={data.path} onReplace={handlePick} onDelete={() => data.onDelete?.(id)}
      onAdd={data.onAddFromResult} />
    {details}
  </>

  return (
    <div className="nx-node upload-node-card">
      <ArchivedConnectionPorts data={data} />
      {!data.path && (!imported || imported.missing) && (
        <Handle type="target" position={Position.Left} id="image" title="连接输入" className="xm-handle" />
      )}
      <div className="nx-node-header">
        <span>{frameLabel || '上传节点'}</span>
        <button
          type="button"
          className="node-close nodrag"
          aria-label="删除上传节点"
          title="删除上传节点"
          onClick={() => data.onDelete?.(id)}
        >
          <IconTrash size={12} />
        </button>
      </div>

      {data.path && kind !== 'image' && <div className="nodrag nopan"><NodeMedia path={data.path} /></div>}
      <button type="button" className={kind === 'image' ? `upload-dropzone nodrag nopan${hasImage ? ' has-image' : ''}` : 'canvas-upload-replace nodrag nopan'}
        onClick={() => void action.run(handlePick)} aria-label={hasImage || data.path ? '更换素材' : '选择素材'}>
        {kind !== 'image' ? '更换素材' :
        imported ? <CanvasImportedImage media={imported} className="upload-preview-img" canDrag={data.canDragImage} /> : data.path && previewUrl ? (
          <img src={previewUrl} alt={data.label} className="upload-preview-img" draggable={false} decoding="async"
            data-original-image={data.path} data-canvas-image={data.canDragImage ? data.path : undefined} />
        ) : hasImage ? <span>图片预览</span> : (
          <>
            <span className="upload-circle-icon"><IconUpload size={22} /></span>
            <strong>{frameLabel ? '添加' + frameLabel : '上传节点'}</strong>
            <span>{uploadHint}</span>
          </>
        )}
      </button>

      <div className="nx-node-foot" title={hasImage ? data.label || imported?.name : undefined}>
        {hasImage ? 'Image' : data.label || uploadHint}
      </div>
      {data.path && <div className="canvas-tool-row canvas-node-tools nodrag nopan">
        {kind === 'image' && <NodeDialog title="裁剪图片" button="裁剪">
          <div className="canvas-node-tools">
            <RegionPicker path={data.path} value={selection?.path === data.path ? selection.region ?? undefined : undefined}
              onChange={region => setSelection({ path: data.path, region })} />
            <button type="button" disabled={action.busy || selection?.path !== data.path || !selection.region}
              onClick={() => void action.run(async () => {
                if (selection?.region) await data.onCrop?.(id, data.path, selection.region)
              })}>生成裁剪图</button>
            <NodeError error={action.error} />
          </div>
        </NodeDialog>}
        <button type="button" disabled={action.busy} onClick={() => void action.run(async () => { await api.saveCanvasFiles([data.path]) })}>下载素材</button>
      </div>}
      <NodeError error={action.error} />
      {details}

      {(data.path || imported || data.workflowImageOutput === true) && <Handle
        type="source"
        position={Position.Right}
        id={kind}
        className="xm-handle"
      />}
    </div>
  )
}
