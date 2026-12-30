import { isAdjustment } from '../images/imageAdjustments'
import { AdjustmentTool } from './AdjustmentTool'
import { BATCH_GENERATION_TYPES } from '../canvasCommerceOptions'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react'
import { IconImagesStack, IconImageTool, IconTrash } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { canvasImageSlots, canvasPorts } from './canvasNodePorts'
import { hasShotRows } from '../video/videoBreakdownModel'
import { NodeChoices, NodePorts, type NodePatch } from './CanvasNodeTools'
import { ShotManager } from './ShotManager'
import { CanvasMultiTableCard } from './CanvasMultiTable'
import { computeMultiTableCardSize, normalizeMultiTable } from './multiTableModel'
import { useNodeAction, type Table } from './canvasNodeData'
import { ArchivedConnectionPorts } from '../media/CanvasImportedMedia'
import { CloneRunBadge } from '../paint/CanvasCloneRun'
import { CanvasNodeImageEditor } from '../images/CanvasImageCrop'
import { CanvasNodeResize } from './CanvasNodeResize'
import { CanvasReversePromptNode, type ReversePromptNodeData } from '../paint/CanvasReversePromptNode'
import { CanvasVideoBreakdownNode, type VideoBreakdownNodeData } from '../video/CanvasVideoBreakdownNode'
import { CanvasStoryboard } from '../video/CanvasStoryboard'
import { getModeTotalDuration, getOrderedOutputImages, normalizeStoryboardState, STORYBOARD_MODE_MAP } from '../video/canvasStoryboardModel'
import { CanvasVideoNode } from '../video/CanvasVideoNode'
import { canvasNodeMinimumSize } from './canvasGraph'
import { type AdvancedData } from './advancedTypes'
import { retouchSourcePaths } from './retouchSourcePaths'
import { CharacterViews } from './CharacterViewsCard'
import { ImageOperation } from './ImageOperation'
import { ExpertTool } from './ExpertTool'
import { BatchLoopTool } from '../batch/BatchLoopTool'
import { BatchTool } from '../batch/BatchTool'
import { DubNode } from '../video/DubNode'
import { DramaNode } from '../video/DramaNode'
import { LongRemixNode } from '../video/LongRemixNode'
import { TimelineTool } from '../video/TimelineTool'
import { ColorTool } from './ColorTool'
import '../batch/CanvasBatchNode.css'
export type { RenderResultPrompt } from './advancedTypes'
export type { RetouchSubmission } from './advancedTypes'
export type { RetouchResultState } from './advancedTypes'
export type { BatchPaintDraft } from './advancedTypes'
export type { AdvancedData } from './advancedTypes'

export function AdvancedNodeCard({ id, data, selected, dragging }: { id: string; data: AdvancedData; selected: boolean; dragging?: boolean }) {
  const updateNodeInternals = useUpdateNodeInternals()
  const tasksById = useWorkbench(state => state.tasksById)
  const cardRef = useRef<HTMLDivElement>(null)
  const [guardFull, setGuardFull] = useState(false)
  const [colorPreview, setColorPreview] = useState<{ path: string; originalPath?: string }>()
  const [tablePreview, setTablePreview] = useState<Table>()
  const batchAction = useNodeAction()
  const batchLoop = data.kind === 'batch_loop'
  const batchIsSku = data.kind === 'batch_gen' && (data.generationType === 'SKU' || data.generationType === '批量 SKU')
  const storyboard = data.kind === 'smart_storyboard'
  const storySummary = useMemo(() => {
    if (!storyboard) return ''
    const state = normalizeStoryboardState(data.story ?? { mode: 'film' })
    const meta = STORYBOARD_MODE_MAP[state.mode]
    const draft = state.modes[state.mode]
    const done = getOrderedOutputImages(draft).length
    const hasPlan = state.mode === 'grid9'
      ? Boolean(draft.lastPlannedAt || draft.items.some(item => item.prompt.trim() || item.imageHistory.length > 0))
      : draft.items.length > 0
    if (hasPlan) {
      const totalSeconds = state.mode === 'film' ? getModeTotalDuration(state.modes.film) : 0
      const duration = totalSeconds > 0 ? ` · ${totalSeconds} 秒` : ''
      if (state.mode === 'film') {
        const videoDone = draft.items.filter(item => item.clip?.resultPath).length
        const parts = [`${draft.items.length} 个镜头`]
        if (totalSeconds > 0) parts.push(`${totalSeconds} 秒`)
        if (done > 0) parts.push(`${done} 张图`)
        if (videoDone > 0) parts.push(`${videoDone} 段视频`)
        return parts.join(' · ')
      }
      if (done === 0) return `${meta.shortLabel} · 已规划 ${draft.items.length} ${meta.unit}${duration}`
      if (done >= draft.items.length) return `${meta.shortLabel} · 已完成 ${done} ${meta.unit}${duration}`
      return `${meta.shortLabel} · 已画 ${done}/${draft.items.length} ${meta.unit}${duration}`
    }
    if (state.mode === 'film') return '连入脚本即可整理镜头与生成'
    const targetCount = state.mode === 'comic'
      ? `${state.modes.comic.settings.pageCount} 页`

        : state.mode === 'picture_book'
          ? `${state.modes.picture_book.settings.pageCount} 页`
          : state.mode === 'ecommerce'
            ? `${state.modes.ecommerce.settings.itemCount} 屏`
            : '9 格'
    return `${meta.shortLabel} · 计划 ${targetCount}`
  }, [storyboard, data.story])
  useEffect(() => {
    if (data.kind === 'batch_gen' || storyboard || data.kind === 'character_views') updateNodeInternals(id)
  }, [id, data.kind, batchIsSku, storyboard, updateNodeInternals])
  useEffect(() => {
    const el = cardRef.current
    if (!el || (!storyboard && data.kind !== 'batch_gen' && data.kind !== 'character_views') || typeof ResizeObserver === 'undefined') return
    let raf = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => updateNodeInternals(id))
    })
    observer.observe(el)
    // Image rows can wrap and move the prompt port without resizing the card.
    el.querySelectorAll('.canvas-batch-prompt-input, .canvas-batch-slot-row, .canvas-image-slot').forEach(row => observer.observe(row))
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [id, data.kind, batchIsSku, storyboard, updateNodeInternals])
  if (data.kind === 'video_dub') return <DubNode id={id} data={data} />
  if (data.kind === 'drama_sell' || data.kind === 'drama_remake') return <DramaNode id={id} data={data} />
  if (data.kind === 'long_remix') return <LongRemixNode id={id} data={data} />
  if (data.kind === 'video') return <CanvasVideoNode id={id} data={data} selected={selected} dragging={dragging} />
  if (data.kind === 'reverse_prompt') {
    return <CanvasReversePromptNode id={id} data={data as unknown as ReversePromptNodeData} selected={selected} />
  }
  if (data.kind === 'video_breakdown') {
    return <CanvasVideoBreakdownNode id={id} data={data as unknown as VideoBreakdownNodeData} selected={selected} />
  }
  const patch: NodePatch = (change, undoable) => data.onChange?.(id, change, undoable)
  const ports = canvasPorts({ type: 'specialistNode', data })
  const connected = data.connected ?? {}
  const render = data.kind === 'ai_render'
  const color = data.kind === 'color_restore'
  const clone = data.kind === 'one_click_clone'
  const camera = data.kind === 'camera_control'
  const expert = data.kind === 'expert_team'
  const batch = data.kind === 'batch_gen'
  const fusion = data.kind === 'local_fusion'
  const retouch = data.kind === 'product_retouch'
  const guard = data.kind === 'product_guard'
  const retouchCount = retouch ? retouchSourcePaths(data).length : 0
  const repairMode = fusion && data.fusionMode === '双图细节修复'
  const hasOutputShortcut = selected && Boolean(data.onAddFromResult)
    && (data.kind === 'video_timeline' || data.kind === 'character_views' || render || clone || color || camera || isAdjustment(data.kind) || expert || batch || batchLoop || storyboard || fusion || data.kind === 'product_guard' || retouch)
  const batchSlotKeys = batchIsSku ? ['image', 'image:gift', 'image:style'] : ['image', 'image:reference']
  const batchSourceCount = batch ? new Set([
    ...batchSlotKeys.flatMap(slot => connected[slot]?.length ? connected[slot] : data.slotPaths?.[slot] ?? []),
    ...(batchIsSku && data.skuTemplatePath ? [data.skuTemplatePath] : []),
  ]).size : 0
  const batchEntries = batch ? (batchIsSku ? data.skuItems ?? [] : data.screens ?? []) : []
  const batchWorking = batch && batchEntries.some(entry => {
    const t = entry.taskId ? tasksById[entry.taskId] : undefined
    return t && (t.status === 'queued' || t.status === 'running')
  })
  const batchGenerationType = batchIsSku ? '批量 SKU' : '详情页'
  const batchHasDone = batch && batchEntries.some(entry => {
    const t = entry.taskId ? tasksById[entry.taskId] : undefined
    return Boolean(t?.resultPaths.length)
  })
  const activeMultiTable = data.kind === 'multi_table' ? (tablePreview ?? data.table) : undefined
  const normalizedMultiTable = data.kind === 'multi_table' ? normalizeMultiTable(activeMultiTable) : undefined
  const shots = data.kind === 'multi_table' && hasShotRows(normalizedMultiTable) ? normalizedMultiTable?.rows : undefined
  const hasMultiTableRail = data.kind === 'multi_table' && Boolean(shots?.length || normalizedMultiTable?.sections?.length)
  const multiTableWide = data.kind === 'multi_table' && ((normalizedMultiTable?.columns?.length ?? 0) >= 4 || Boolean(shots?.length))
  const minimum = canvasNodeMinimumSize(data.kind)
  const colorSource = color ? (connected.image?.[0] ?? data.slotPaths?.image?.[0]) : undefined
  const activeColorPreview = color && colorPreview
    && (colorPreview.path === data.resultPath || colorPreview.path === colorSource)
    ? colorPreview
    : undefined
  const multiTableStyle = data.kind === 'multi_table' && !data.cardSized
    ? computeMultiTableCardSize(activeMultiTable)
    : undefined
  return <>
    <div ref={cardRef} className={`nx-node specialist-node-card canvas-advanced-node canvas-kind-${data.kind}${data.kind === 'video_timeline' ? ' video-creative' : ''}${batchLoop ? ' is-batch-loop' : ''}${multiTableWide ? ' is-wide-table' : ''}`}
    style={multiTableStyle}
    data-clone-status={data.cloneRun?.state}>
    {data.cloneRun && <CloneRunBadge run={data.cloneRun} />}
    <ArchivedConnectionPorts data={batch || batchLoop ? { ...data, hasArchivedOutput: batchLoop } : data} />
    {/* Keep existing wires anchored when the selected batch mode hides their controls. */}
    {batch && ['image', 'image:gift', 'image:style', 'image:reference', 'prompt', 'paint-input']
      .filter(port => !ports.inputs.includes(port))
      .map(port => <Handle key={port} type="target" id={port} position={Position.Left}
        isConnectable={false} style={{ visibility: 'hidden' }} />)}
    <NodePorts inputs={data.kind === 'video_timeline' ? ['media'] : storyboard || batch || data.kind === 'character_views' ? [] : render || color || clone ? ports.inputs.filter(port => !port.startsWith('image')) : ports.inputs}
      outputs={hasMultiTableRail ? [] : ports.outputs}
      labels={data.kind === 'shot_manager'
        ? { prompt: '分镜表 · 全部', image: '参考图' }
        : storyboard
          ? { ...Object.fromEntries(canvasImageSlots(data.kind)), mixed: '分镜内容（自动匹配下游文字、图片或视频）' }
          : Object.fromEntries(canvasImageSlots(batchIsSku ? 'batch_gen_sku' : data.kind))}
      onAddImageOutput={hasOutputShortcut ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined}
      imageOutputTop={clone ? 178 : retouch ? 148 : undefined}
      separateOutputShortcut={!color} />
    {data.kind === 'multi_table' ? (
      <CanvasMultiTableCard
        nodeId={id}
        cardRef={cardRef}
        data={data}
        title={data.title}
        table={data.table}
        upstreamText={data.upstreamText ?? ''}
        files={connected.file ?? []}
        patch={patch}
        onDelete={data.onDelete ? () => data.onDelete?.(id) : undefined}
        hasShotPorts={Boolean(shots?.length)}
        onPreviewTable={setTablePreview}
      />
    ) : data.kind === 'video_timeline' ? (
      <TimelineTool
        title={data.title}
        data={data}
        patch={patch}
        onDelete={data.onDelete ? () => data.onDelete?.(id) : undefined}
      />
    ) : (
      <>
        {camera ? (
          <button type="button" aria-label={`删除${data.title}节点`} title={`删除${data.title}节点`}
            className="node-close canvas-camera-floating-delete nodrag" onClick={() => data.onDelete?.(id)}>
            <IconTrash size={12} />
          </button>
        ) : <div className="nx-node-header">
      {batchLoop ? <>
        <div className="canvas-loop-heading">
          <span className="canvas-loop-heading-icon"><IconImageTool tool="batchQueue" size={14} /></span>
          <strong>{data.title}</strong>
        </div>
        <div className="canvas-loop-header-actions nodrag nopan">

          <button
            type="button"
            aria-label={`删除${data.title}节点`}
            title={`删除${data.title}节点`}
            className="canvas-batch-header-delete nodrag"
            onClick={() => data.onDelete?.(id)}
          >
            <IconTrash size={12} />
          </button>
        </div>
      </> : render ? <div className="canvas-render-heading">
        <IconImageTool tool="aiRender" size={17} />
        <span><strong>{data.title === 'AI 渲染' ? '商品视觉渲染' : data.title}</strong><small>白模决定成图中的商品及数量</small></span>
      </div> : retouch ? <div className="canvas-retouch-heading">
        <span><IconImageTool tool="retouchWand" size={15} /></span>
        <div>
          <strong>{data.title}</strong>
          <small>{retouchCount > 1 ? `批量精修 · ${retouchCount} 张商品图` : '光影材质提质 · 保留结构与文字'}</small>
        </div>
      </div> : color ? <span className="canvas-color-heading"><span className="canvas-color-heading-icon" aria-hidden="true"><IconImageTool tool="eyedropper" size={13} /></span>{data.title}</span>
        : clone ? <span className="canvas-clone-heading"><IconImageTool tool="cloneStamp" size={17} />{data.title}</span>
        : expert ? <div className="canvas-expert-heading"><span><IconImageTool tool="flow" size={19} /></span>
          <div><strong>{data.expertName?.trim() || data.title}</strong><small>{data.experts?.length ?? 0} 位专家 · {data.expertReview ? '待审阅' : data.outputText ? '已完成' : '未运行'}</small></div>
        </div> : batch ? <div className="canvas-batch-heading"><span><IconImagesStack size={14} /></span>
          <div><strong>{data.title}</strong>
            <small>{batchIsSku ? `${data.skuItems?.length ?? 0} 款 SKU` : `${data.screens?.length ?? 0} 屏`} · {batchSourceCount} 张素材</small></div>
        </div> : storyboard ? <div className="canvas-storyboard-heading"><span><IconImageTool tool="storyboardStrip" size={15} /></span>
          <div><strong>{data.title}</strong><small>{storySummary}</small></div>
        </div> : guard ? <div className="canvas-guard-heading">
          <span><IconImageTool tool="shield" size={14} /></span>
          <strong>{data.title}</strong>
        </div> : fusion ? <span className="canvas-inline-node-heading"><IconImageTool tool="localFusion" size={14} />{repairMode ? '细节修复' : data.title}</span>
        : data.kind === 'character_views' ? <span className="canvas-inline-node-heading"><IconImageTool tool="portraitFrame" size={14} />{data.title}</span>
        : <span>{data.title}</span>}
      {guard && (
        <div className="canvas-guard-header-actions nodrag nopan">
          <NodeChoices label="保护设置范围" values={['简洁', '全部设置']} value={guardFull ? '全部设置' : '简洁'}
            onChange={value => setGuardFull(value === '全部设置')} />
        </div>
      )}
      {batch ? (
        <>
          <div className="canvas-batch-mode-bar nodrag nopan">
            <NodeChoices
              label="生成类型"
              values={BATCH_GENERATION_TYPES}
              display={type => type === '详情页' ? '单品套图' : type}
              value={batchGenerationType}
              disabled={batchWorking || batchAction.busy}
              onChange={nextType => {
                if (nextType === batchGenerationType) return
                patch({
                  generationType: nextType,
                  batchOverviewOpen: nextType === '批量 SKU' ? !!data.skuItems?.length : !!data.screens?.length,
                })
              }}
            />
          </div>
          <div className="canvas-batch-header-right">
          <button
            type="button"
            aria-label={`删除${data.title}节点`}
            title={`删除${data.title}节点`}
            className="canvas-batch-header-delete nodrag"
            onClick={() => data.onDelete?.(id)}
          >
            <IconTrash size={12} />
          </button>
          <span className={`canvas-batch-status-pill${batchWorking ? ' is-working' : batchHasDone ? ' is-done' : ''}`}>
            {batchWorking ? '处理中' : batchHasDone ? '已生成' : '待生成'}
          </span>
        </div>
        </>
      ) : !batchLoop && <button type="button" aria-label={`删除${data.title}节点`} title={`删除${data.title}节点`} className="node-close nodrag"
        onClick={() => data.onDelete?.(id)}>{clone || render || color || storyboard
          || data.kind === 'product_retouch' || data.kind === 'product_guard' || expert || fusion
          ? <IconTrash size={12} /> : '×'}</button>}</div>}
        <div className={`canvas-node-tools nodrag nopan${data.cardSized ? ' nowheel' : ''}`}>
          {data.kind === 'shot_manager' ? <ShotManager data={data} patch={patch} />
            : data.kind === 'expert_team' ? <ExpertTool data={data} patch={patch} />
            : data.kind === 'character_views' ? <CharacterViews id={id} data={data} patch={patch} />
            : storyboard ? <CanvasStoryboard id={id} data={data} patch={patch} />
            : batchLoop ? <BatchLoopTool action={batchAction} id={id} data={data} patch={patch} />
            : data.kind === 'batch_gen' ? <BatchTool action={batchAction} id={id} data={data} patch={patch} />
            : isAdjustment(data.kind) ? <AdjustmentTool id={id} kind={data.kind} data={data} patch={patch} />
            : color ? <ColorTool data={data} patch={patch} onPreview={setColorPreview} />
              : <ImageOperation id={id} data={data} patch={patch} guardFull={guardFull} />}
        </div>
      </>
    )}
    {minimum && selected && data.onFirstResize && data.onSizeChange &&
      <CanvasNodeResize id={id} minimum={minimum} onFirstChange={data.onFirstResize} onSizeChange={data.onSizeChange} />}
    </div>
    {activeColorPreview && (
      <CanvasNodeImageEditor
        id={id}
        data={data}
        path={activeColorPreview.path}
        originalPath={activeColorPreview.originalPath}
        galleryPreview={{
          paths: [activeColorPreview.path],
          onSelect: nextPath => setColorPreview(current => current ? { ...current, path: nextPath } : undefined),
          onClose: () => setColorPreview(undefined),
        }}
      />
    )}
  </>
}
