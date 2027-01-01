import { memo, useContext, useEffect, useRef, useState, type PointerEvent } from 'react'
import { Handle, Position, useStoreApi, useUpdateNodeInternals, type Node, type NodeProps } from '@xyflow/react'
import { CANVAS_PREVIEW_THUMB_EDGE, previewSatisfiesEdge } from '../../../canvasPreviewLoader'
import { IconCheck, IconPalette, IconTrash } from '../../../components/NavIcons'
import { canvasImageEditProviders, canvasImageOptions } from '../../../providerCapabilities'
import { ImageBatchStatus } from '../../shared/ImageBatchStatus'
import { useWorkbench } from '../../../store'
import { CanvasInitialViewportContext } from '../canvasViewport'
import { CanvasImageInfo } from '../images/CanvasImageInfo'
import { CanvasZoomImage } from '../images/CanvasZoomImage'
import { CanvasComfyResult } from '../workflow/CanvasComfyResult'
import { CanvasNodeImageEditor } from '../images/CanvasImageCrop'
import { COMFY_RESULT_SIZE } from '../../comfy/comfyTypes'
import { PaintProgressPanel } from './CanvasPaintProgress'
import { isPaintBusy, usePaintProgress } from './paintProgressState'
import { pickDefaultImageModel } from './canvasPaintParams'
import { NodeImage } from '../graph/CanvasNodeTools'
import { areCanvasNodePropsEqual } from '../graph/canvasNodeData'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'
import { ArchivedConnectionPorts, CanvasImportedGallery } from '../media/CanvasImportedMedia'
import { GROUP_IMAGE_SIZE } from '../graph/canvasGraph'
import { type PaintNodeData } from '../graph/nodeTypes'
import { paintSubmissionError } from './paintErrors'
import { nodePreviewRequest, imageRotationStyle, LONG_IMAGE_MIN_ASPECT, type RotationPreview } from '../media/uploadGeometry'
import { EXPANSION_TASK_WIDTH, RENDER_RESULT_WIDTH, PAINT_FAILURE_WIDTH, STATUS_LABEL } from '../graph/canvasDefaults'
import { paintReferenceImages } from './paintRequest'
import { RenderTaskCard } from './RenderTaskCard'
import { PaintResultThumbnail } from '../images/ResultThumbnail'
import { ImageOutputPort } from '../media/UploadNodeCard'
import { PaintNodeFloatingOverlays } from './PaintNodeFloatingOverlays'
import { savedTask } from '../graph/imageProtection'

export const PaintNodeCard = memo(function PaintNodeCard({ id, data, selected, dragging, parentId }: NodeProps<Node<PaintNodeData>>) {
  const allProviders = useWorkbench(state => state.providers)
  const linkedTask = useWorkbench(state => savedTask(data, data.lastTaskId ? state.tasksById[data.lastTaskId] : undefined))
  const comfyOutcome = data.comfyOutcome
  const busy = isPaintBusy(data.running || data.batchPending, linkedTask?.status)
  const keepPreviousResult = Boolean(
    !data.renderResult &&
    !comfyOutcome &&
    !linkedTask?.resultPaths.length &&
    busy,
  )
  const fallbackCompletedTask = useWorkbench(state => {
    if (!keepPreviousResult) return undefined
    const ids = Array.isArray(data.taskIds) ? data.taskIds : []
    if (!ids.length) return undefined
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      const candidateId = ids[i]
      if (typeof candidateId !== 'string') continue
      const candidate = state.tasksById[candidateId]
      if (candidate?.resultPaths.length) return candidate
    }
    return undefined
  })
  const ensureCanvasPreview = useWorkbench(state => state.ensureCanvasPreview)
  const storeApi = useStoreApi()
  const initialViewportHint = useContext(CanvasInitialViewportContext)
  const imageOptions = data.canvasExpansion || data.smartEdit ? undefined : canvasImageOptions(allProviders)
  const providers = imageOptions?.providers ?? canvasImageEditProviders(allProviders, { includeDreamina: Boolean(data.smartEdit && !data.smartEdit.mask?.length && !data.smartEdit.strokes?.length) })
  const activeProvider =
    providers.find((p) => p.id === data.providerId) ?? (data.providerId === 'dreamina' ? undefined : providers[0])
  const modelName = pickDefaultImageModel(activeProvider, activeProvider?.id === data.providerId ? data.model : undefined)
  const importedMedia = data.importedMedia ?? []
  const archivedResults = importedMedia.flatMap(media =>
    media.path && media.previewPath && !media.missing ? [media.path] : [])
  const submissionError = paintSubmissionError(data)
  const showPaintStatus = !busy && !comfyOutcome && !data.renderResult && !linkedTask?.resultPaths.length &&
    (Boolean(submissionError) || linkedTask?.status === 'failed' || linkedTask?.status === 'cancelled')
  const resultTask = linkedTask?.resultPaths.length ? linkedTask : keepPreviousResult ? fallbackCompletedTask : undefined
  const taskResultPaths = resultTask?.resultPaths
  const requestedImages = linkedTask?.params.n ?? 1
  const activeTaskPaths = taskResultPaths
    ? typeof data.resultTaskIndex === 'number'
      ? (taskResultPaths[data.resultTaskIndex] ? [taskResultPaths[data.resultTaskIndex]] : [])
      : data.resultSplitTaskId === resultTask?.id || data.resultSplitNodeIds?.length ? taskResultPaths.slice(0, 1) : taskResultPaths
    : undefined
  const originals = comfyOutcome?.phase === 'finished' ? comfyOutcome.paths
    : activeTaskPaths ? activeTaskPaths :
    data.gridSlices ?? (data.resultPath && canvasFileKind(data.resultPath) === 'image' ? [data.resultPath] : archivedResults)
  const results = originals.map(path => data.resultReplacements?.[path] ?? path)
  const deleteLabel = data.renderResult ? `删除${data.title ?? '结果'}节点` : '删除绘画节点'
  const [activeResult, setActiveResult] = useState(0)
  const [previewResultPath, setPreviewResultPath] = useState<string>()
  const [rotationPreview, setRotationPreview] = useState<RotationPreview>()
  const [pickedSlice, setPickedSlice] = useState<number>()
  const [imageSize, setImageSize] = useState<{ path: string; width: number; height: number }>()
  const [resizeWidth, setResizeWidth] = useState<number>()
  const resizing = useRef<{ x: number; width: number; next: number } | null>(null)
  const updateNodeInternals = useUpdateNodeInternals()
  const resultIndex = Math.min(activeResult, results.length - 1)
  const result = results[resultIndex]
  const originalResult = originals[resultIndex]
  const unedited = result && (result === originalResult ||
    (/[\\/]canvas-images[\\/]result-[a-f0-9]{64}[\\/]/i.test(result) && fileName(result) === fileName(originalResult)))
  const svgPath = !comfyOutcome && unedited
    ? resultTask?.svgPaths?.find(path => path === originalResult.replace(/\.png$/, '.svg'))
    : undefined
  const resultPreview = useWorkbench(state => result ? state.canvasPreviewCache[result] : undefined)
  const resultFallback = useWorkbench(state => result ? state.imageCache[result] : undefined)
  const resultUrl = resultPreview?.url ?? resultFallback
  const originalPath = linkedTask?.status === 'succeeded' && linkedTask.kind === 'image2image'
    && unedited && linkedTask.referencePaths.length === 1 && linkedTask.resultPaths.includes(originalResult) && linkedTask.referencePaths[0] !== result
    ? linkedTask.referencePaths[0] : undefined
  const liveResult = Boolean(busy && result && linkedTask?.status === 'running' && linkedTask.resultPaths.length)
  const waitingForResult = busy && !liveResult
  const hasResult = Boolean(result)
  const sliceGallery = Boolean(data.gridSlices && data.gridSlices.length > 1 && !linkedTask?.resultPaths.length)
  const showSlices = sliceGallery && !data.gridSlicesFolded
  const singleImageResult = Boolean(result && !sliceGallery)
  const inGroup = Boolean(parentId && singleImageResult)
  const inMultiSelection = Boolean((data as Record<string, unknown>).inMultiSelection)
  const focused = Boolean(selected && result && !showPaintStatus)
  const showResultDelete = Boolean(focused && resultUrl && !showSlices && !busy && !inMultiSelection)
  const showSingleOverlays = Boolean(focused && !busy && !inGroup && !inMultiSelection)
  const retouchOutput = Boolean(data.retouchRunId && result)
  const showComposer = Boolean(selected && !inGroup && !inMultiSelection && !comfyOutcome && !data.retouchRunId)
  const resultName = result && fileName(result)
  const retouchName = resultName && `产品精修${resultName.match(/\.[^.]+$/)?.[0] ?? ''}`
  const emptyPreview = !results.length && !importedMedia.length
  const dimensions = resultPreview?.width && resultPreview?.height
    ? { path: result, width: resultPreview.width, height: resultPreview.height }
    : (imageSize?.path === result ? imageSize : undefined)
  const ratio = dimensions ? dimensions.width / dimensions.height : 1
  const compactEditTask = !hasResult && Boolean(data.canvasExpansion || data.smartEdit && linkedTask?.status === 'failed')
  const smartEditTask = Boolean(data.smartEdit && !hasResult)
  const minimumResultWidth = compactEditTask || smartEditTask ? 320 : 128
  const groupSize = data.groupImageSize ?? GROUP_IMAGE_SIZE
  const preferredWidth = inGroup ? groupSize.width : resizeWidth ?? data.resultDisplayWidth ?? (compactEditTask ? EXPANSION_TASK_WIDTH
    : comfyOutcome ? COMFY_RESULT_SIZE : data.renderResult ? RENDER_RESULT_WIDTH : Math.max(128, Math.min(380, Math.round(354 * ratio))))
  const resultWidth = compactEditTask || smartEditTask ? Math.max(minimumResultWidth, preferredWidth) : preferredWidth
  const nodeWidth = inGroup ? groupSize.width : showPaintStatus ? PAINT_FAILURE_WIDTH
    : singleImageResult || focused || data.renderResult ? resultWidth : emptyPreview ? 300 : 366
  const refs = data.referencePaths ?? []
  const fixedReference = data.smartEdit?.source ?? data.canvasExpansion?.source
  const references = fixedReference ? [fixedReference] : paintReferenceImages(data)
  const firstRefPath = references[0]
  const firstRefPreview = useWorkbench(state => firstRefPath ? state.canvasPreviewCache[firstRefPath] : undefined)
  const paintInputSize = data.smartEdit?.sourceSize ?? (firstRefPreview?.width && firstRefPreview?.height
    ? { width: firstRefPreview.width, height: firstRefPreview.height }
    : (dimensions ? { width: dimensions.width, height: dimensions.height } : undefined))
  const paintProgress = usePaintProgress({
    busy: Boolean(busy && !comfyOutcome && !(data.renderResult && !result)),
    task: linkedTask,
    upstreamWaitingLabel: data.upstreamWaitingLabel,
  })

  useEffect(() => {
    if (!result) return
    const request = nodePreviewRequest(storeApi, id, nodeWidth, nodeWidth, selected, initialViewportHint)
    if (previewSatisfiesEdge(resultPreview, request.maxEdge)) return
    void ensureCanvasPreview(result, 'image', request)
  }, [result, resultPreview, ensureCanvasPreview, id, initialViewportHint, nodeWidth, selected, storeApi])
  useEffect(() => {
    if (firstRefPath && !firstRefPreview) {
      void ensureCanvasPreview(firstRefPath, 'image', {
        priority: 'low',
        maxEdge: CANVAS_PREVIEW_THUMB_EDGE,
      })
    }
  }, [firstRefPath, firstRefPreview, ensureCanvasPreview])
  useEffect(() => { updateNodeInternals(id) }, [id, focused, hasResult, nodeWidth, inGroup, showPaintStatus, updateNodeInternals])

  function resizeResult(event: PointerEvent<HTMLButtonElement>) {
    if (!resizing.current) return
    const { x, width } = resizing.current
    const zoom = storeApi.getState().transform[2]
    const next = Math.max(minimumResultWidth, Math.min(900, Math.round(width + (event.clientX - x) / zoom)))
    resizing.current.next = next
    setResizeWidth(next)
  }

  function finishResize(commit: boolean) {
    if (resizing.current && commit && resizing.current.width !== resizing.current.next) {
      data.onChange?.(id, { resultDisplayWidth: resizing.current.next })
    }
    resizing.current = null
    setResizeWidth(undefined)
  }

  const resizeControl = <button type="button" className="paint-result-resize nodrag nopan" aria-label={compactEditTask || smartEditTask ? '调整节点大小' : '调整图片大小'}
    title={compactEditTask || smartEditTask ? '拖动调整宽度，也可用左右方向键' : '拖动调整图片大小，也可用左右方向键'}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.currentTarget.setPointerCapture(event.pointerId)
      resizing.current = { x: event.clientX, width: resultWidth, next: resultWidth }
    }}
    onPointerMove={resizeResult} onPointerUp={() => finishResize(true)} onLostPointerCapture={() => finishResize(false)}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.stopPropagation()
      event.preventDefault()
      const offset = event.key === 'ArrowLeft' ? -16 : 16
      data.onChange?.(id, { resultDisplayWidth: Math.max(minimumResultWidth, Math.min(900, Math.round(resultWidth + offset))) })
    }}>⌟</button>

  return (
    <div className="paint-node-wrapper">
      <ArchivedConnectionPorts data={data} />
      {comfyOutcome && !result ? <CanvasComfyResult outcome={comfyOutcome} submitting={data.running}
        onChange={next => data.onUpdateComfyOutcome?.(next)} onRetry={data.onRetryComfy} onDelete={() => data.onDelete?.(id)} />
        : (data.renderResult && !result || showPaintStatus) ? <RenderTaskCard id={id} data={data} task={linkedTask} selected={selected}
          grouped={inGroup} width={showPaintStatus ? nodeWidth : compactEditTask || smartEditTask || data.resultTaskIndex !== undefined ? resultWidth : RENDER_RESULT_WIDTH}
          resizeControl={selected && Boolean(compactEditTask || smartEditTask) && resizeControl} /> :
        <div className={'nx-node paint-node-card' + (data.renderResult ? ' is-render-result' : '') + (retouchOutput ? ' is-retouch-result' : '') +
        (comfyOutcome ? ' is-comfy-result' : '') + (singleImageResult ? ' is-single-result' : '') + (inGroup ? ' is-in-group' : '') +
        (focused ? ' is-focused-result' : emptyPreview ? ' is-placeholder' : '') +
        (waitingForResult ? ' is-waiting-preview' : '')}
        style={inGroup ? groupSize : singleImageResult || focused || data.renderResult ? { width: resultWidth } : undefined}>
        {busy && <span className="canvas-activity-border" aria-hidden="true" />}
        {comfyOutcome && result && <span className="canvas-comfy-result-done"><IconCheck size={12} />已完成</span>}
        {!inGroup && <Handle type="target" position={Position.Left} id={comfyOutcome ? 'image' : 'paint-input'}
          title={comfyOutcome ? '输入图片' : '输入图片或提示词'}
          style={{ top: '50%' }} className="xm-handle" />}

        <div className="nx-node-header">
          <span title={focused ? resultName : undefined}>{focused ? retouchOutput ? retouchName : resultName : result ? 'Image' : data.title || '绘画'}</span>
          {!showResultDelete && <button type="button" className="node-close nodrag" aria-label={deleteLabel} title={deleteLabel}
            onClick={() => data.onDelete?.(id)}><IconTrash size={12} /></button>}
        </div>

        <div className={'paint-stage-box' + (result || (!busy && importedMedia.length) ? ' with-results' : '')}>
          {showSlices ? <div className="paint-result-frame canvas-grid-slices-frame">
            <div className="canvas-grid-slices" role="group" aria-label="宫格裁片"
              style={{ gridTemplateColumns: `repeat(${Math.min(3, Math.ceil(Math.sqrt(results.length)))}, minmax(0, 1fr))` }}>
              {results.map((path, index) => <button type="button" key={originals[index]} className="nodrag nopan" data-paint-result={path}
                aria-label={`选择宫格裁片 ${index + 1}`} aria-pressed={pickedSlice === index && focused}
                aria-haspopup="dialog" title={`${fileName(path)}（拖到画布可创建独立图片，双击放大预览）`}
                onClick={() => { setActiveResult(index); setPickedSlice(index) }}
                onDoubleClick={event => {
                  event.stopPropagation()
                  setActiveResult(index)
                  setPickedSlice(index)
                  setPreviewResultPath(path)
                }}>
                <NodeImage path={path} label={`宫格裁片 ${index + 1}`} canDrag={data.canDragImage}
                  style={imageRotationStyle(path, ratio, focused ? rotationPreview : undefined)} />
                {pickedSlice === index && focused && !busy && !inMultiSelection && <CanvasImageInfo path={path} />}
              </button>)}
            </div>
            {focused && !busy && resizeControl}
          </div> : result ? (
            <div className="paint-result-frame" data-paint-result={result} data-rotating={focused && rotationPreview?.path === result}>
              {resultUrl ? <button type="button" className="canvas-uploaded-preview-button"
                aria-label={`放大预览 ${resultName}`} aria-haspopup="dialog" aria-disabled={waitingForResult || undefined}
                tabIndex={waitingForResult ? -1 : undefined} title={waitingForResult ? undefined : '双击放大预览'}
                onClick={event => {
                  if (event.detail !== 0 || waitingForResult) return
                  event.stopPropagation()
                  setPreviewResultPath(result)
                }}
                onDoubleClick={event => {
                  event.stopPropagation()
                  if (!waitingForResult) setPreviewResultPath(result)
                }}>
                <CanvasZoomImage key={result} path={result} preview={resultPreview} src={resultUrl} alt={fileName(result)}
                  className="paint-result-img" draggable={false} decoding="async"
                  data-canvas-image={data.canDragImage ? result : undefined}
                  style={{ aspectRatio: dimensions && !inGroup ? ratio : undefined,
                    ...imageRotationStyle(result, ratio, focused ? rotationPreview : undefined) }}
                  onLoad={event => {
                    if (resultPreview?.width && resultPreview?.height) return
                    const { naturalWidth, naturalHeight } = event.currentTarget
                    if (naturalHeight) setImageSize({ path: result, width: naturalWidth, height: naturalHeight })
                  }} />
              </button> : <span>{fileName(result)}</span>}
              {showResultDelete && <button type="button" className="canvas-uploaded-delete nodrag nopan"
                title={deleteLabel} aria-label={deleteLabel}
                onClick={event => {
                  event.stopPropagation()
                  data.onDelete?.(id)
                }}><IconTrash size={12} /></button>}
              {focused && resultUrl && !busy && !inMultiSelection &&
                <CanvasImageInfo path={result} width={dimensions?.width} height={dimensions?.height} />}
              {data.onViewRetouch && !busy && !inGroup && <button type="button" className="canvas-retouch-result-origin nodrag nopan"
                title="查看产品精修节点" aria-label="查看产品精修节点" onClick={event => {
                  event.stopPropagation()
                  data.onViewRetouch?.()
                }}>产品精修</button>}
              {showSingleOverlays && resizeControl}
            </div>
          ) : busy ? null : importedMedia.length ? <CanvasImportedGallery media={importedMedia} canDrag={data.canDragImage} /> : (
            <>
              <div className="paint-circle-icon"><IconPalette size={22} /></div>
              <strong>{data.title || '绘画'}</strong>
              <span>{data.subtitle || '使用模型生成或编辑图片'}</span>
            </>
          )}
          {waitingForResult && <PaintProgressPanel progress={paintProgress}
            count={paintProgress.taskId ? linkedTask?.params.n : data.n} />}
        </div>
        {liveResult && <PaintProgressPanel progress={paintProgress} count={requestedImages}
          completed={linkedTask?.resultPaths.length} />}
        {!busy && !inGroup && !comfyOutcome && linkedTask?.status === 'succeeded' &&
          activeTaskPaths === linkedTask.resultPaths && linkedTask.resultPaths.length < requestedImages &&
          <div className="paint-partial-result"><ImageBatchStatus task={linkedTask} /></div>}
        {!waitingForResult && results.length > 1 && !sliceGallery && <div className="paint-result-pages nodrag nopan" aria-label="切换绘画结果">
          {results.map((path, index) => <button type="button" key={originals[index]}
            title={fileName(path)} aria-pressed={index === resultIndex} aria-label={'选择绘画结果 ' + (index + 1)}
            onClick={() => setActiveResult(index)}><PaintResultThumbnail path={path} number={index + 1} /></button>)}
        </div>}
        {!busy && !focused && result && !linkedTask && importedMedia.length > archivedResults.length &&
          <details className="canvas-imported-details nodrag nopan">
            <summary>导入素材</summary>
            <CanvasImportedGallery media={importedMedia} canDrag={data.canDragImage} />
          </details>}

        {!busy && !singleImageResult && (!focused || (linkedTask && linkedTask.status !== 'succeeded')) && <div className="nx-node-foot row between">
          {!focused && (
            <span className="paint-foot-caption">
              {data.subtitle || '使用模型生成或编辑图片'}
            </span>
          )}
          {linkedTask && linkedTask.status !== 'succeeded' && (
            <span className={'badge status-' + linkedTask.status}>{STATUS_LABEL[linkedTask.status]}</span>
          )}
        </div>}

        {!inGroup && <ImageOutputPort id={id} empty={emptyPreview && !result}
          onAdd={result ? data.onAddFromResult : undefined} />}
      </div>}

      {(showSingleOverlays || showComposer) && <PaintNodeFloatingOverlays
        id={id} data={data} dragging={dragging} focused={showSingleOverlays} showComposer={showComposer}
        result={result} originalPath={originalPath} originals={originals} resultIndex={resultIndex} results={results} svgPath={svgPath}
        nodeWidth={nodeWidth} tallImage={ratio <= 1 / LONG_IMAGE_MIN_ASPECT} sliceGallery={sliceGallery} pickedSlice={pickedSlice}
        emptyPreview={emptyPreview} compactEditTask={compactEditTask} smartEditTask={smartEditTask}
        refs={refs} references={references} refsLocked={!!fixedReference} providers={imageOptions?.pickerProviders ?? providers} activeProvider={activeProvider}
        modelName={modelName} inputSize={paintInputSize}
        busy={busy} onPreviewRotation={setRotationPreview} />}
      {previewResultPath && results.includes(previewResultPath) && <CanvasNodeImageEditor id={id} data={data} path={previewResultPath}
        originalPath={originalPath}
        galleryPreview={{
          paths: results,
          onSelect: nextPath => {
            setPreviewResultPath(nextPath)
            const nextIndex = results.indexOf(nextPath)
            if (nextIndex >= 0) setActiveResult(nextIndex)
          },
          onClose: () => setPreviewResultPath(undefined),
        }} />}
    </div>
  )
}, areCanvasNodePropsEqual)
