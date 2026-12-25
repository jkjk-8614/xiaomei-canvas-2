import { BATCH_GENERATION_TYPES } from '../canvasCommerceOptions'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Handle, Position, useUpdateNodeInternals } from '@xyflow/react'
import { IconImageTool, IconTrash } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { canvasImageSlots, canvasPorts } from './canvasNodePorts'
import { hasShotRows } from '../video/videoBreakdownModel'
import { ShotOutputs, NodeChoices, NodePorts, type NodePatch } from './CanvasNodeTools'
import { CanvasMultiTableCard } from './CanvasMultiTable'
import { useNodeAction } from './canvasNodeData'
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
import { ImageOperation } from './ImageOperation'
import { ExpertTool } from './ExpertTool'
import { BatchLoopTool } from '../batch/BatchLoopTool'
import { BatchTool } from '../batch/BatchTool'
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
  const batchAction = useNodeAction()
  const batchLoop = data.kind === 'batch_loop'
  const batchIsSku = data.kind === 'batch_gen' && (data.generationType === 'SKU' || data.generationType === '批量 SKU')
  const storyboard = data.kind === 'smart_storyboard'
  const storySummary = useMemo(() => {
    if (!storyboard) return ''
    const state = normalizeStoryboardState(data.story)
    const meta = STORYBOARD_MODE_MAP[state.mode]
    const draft = state.modes[state.mode]
    const done = getOrderedOutputImages(draft).length
    const hasPlan = state.mode === 'grid9'
      ? Boolean(draft.lastPlannedAt || draft.items.some(item => item.prompt.trim() || item.imageHistory.length > 0))
      : draft.items.length > 0
    if (hasPlan) {
      const duration = state.mode === 'film' ? ` · ${getModeTotalDuration(state.modes.film)}s` : ''
      if (done === 0) return `${meta.shortLabel} · 已规划 ${draft.items.length} ${meta.unit}${duration}`
      if (done >= draft.items.length) return `${meta.shortLabel} · 已完成 ${done} ${meta.unit}${duration}`
      return `${meta.shortLabel} · 已画 ${done}/${draft.items.length} ${meta.unit}${duration}`
    }
    const targetCount = state.mode === 'comic'
      ? `${state.modes.comic.settings.pageCount} 页`
      : state.mode === 'film'
        ? `${state.modes.film.settings.shotCount} 镜`
        : state.mode === 'picture_book'
          ? `${state.modes.picture_book.settings.pageCount} 页`
          : state.mode === 'ecommerce'
            ? `${state.modes.ecommerce.settings.itemCount} 屏`
            : '9 格'
    return `${meta.shortLabel} · 计划 ${targetCount}`
  }, [storyboard, data.story])
  useEffect(() => {
    if (data.kind === 'batch_gen' || storyboard) updateNodeInternals(id)
  }, [id, data.kind, batchIsSku, storyboard, updateNodeInternals])
  useEffect(() => {
    const el = cardRef.current
    if (!el || (!storyboard && data.kind !== 'batch_gen') || typeof ResizeObserver === 'undefined') return
    let raf = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => updateNodeInternals(id))
    })
    observer.observe(el)
    // Image rows can wrap and move the prompt port without resizing the card.
    el.querySelectorAll('.canvas-batch-prompt-input, .canvas-batch-slot-row').forEach(row => observer.observe(row))
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  }, [id, data.kind, batchIsSku, storyboard, updateNodeInternals])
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
    && (render || clone || color || camera || expert || batch || batchLoop || storyboard || fusion || data.kind === 'product_guard' || retouch)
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
  const batchRawType = batch ? String(data.generationType ?? '详情页') : '详情页'
  const batchGenerationType = batchRawType === 'SKU' ? '批量 SKU' : batchRawType
  const batchGenerationChoices = BATCH_GENERATION_TYPES.includes(batchGenerationType)
    ? BATCH_GENERATION_TYPES
    : [...BATCH_GENERATION_TYPES, batchGenerationType]
  const batchHasDone = batch && batchEntries.some(entry => {
    const t = entry.taskId ? tasksById[entry.taskId] : undefined
    return Boolean(t?.resultPaths.length)
  })
  const shots = data.kind === 'multi_table' && hasShotRows(data.table) ? data.table?.rows : undefined
  const multiTableWide = data.kind === 'multi_table' && ((data.table?.columns?.length ?? 0) >= 4 || Boolean(shots?.length))
  const minimum = canvasNodeMinimumSize(data.kind)
  const colorSource = color ? (connected.image?.[0] ?? data.slotPaths?.image?.[0]) : undefined
  const activeColorPreview = color && colorPreview
    && (colorPreview.path === data.resultPath || colorPreview.path === colorSource)
    ? colorPreview
    : undefined
  const multiTableStyle = data.kind === 'multi_table' && !data.cardSized
    ? (shots?.length
      ? { height: Math.max(480, Math.min(620, (shots.length + 1) * 32 + 56)) }
      : multiTableWide
        ? { height: 480 }
        : undefined)
    : undefined
  return <>
    <div ref={cardRef} className={`nx-node specialist-node-card canvas-advanced-node canvas-kind-${data.kind}${batchLoop ? ' is-batch-loop' : ''}${multiTableWide ? ' is-wide-table' : ''}`}
    style={multiTableStyle}
    data-clone-status={data.cloneRun?.state}>
    {data.cloneRun && <CloneRunBadge run={data.cloneRun} />}
    <ArchivedConnectionPorts data={batch || batchLoop ? { ...data, hasArchivedOutput: batchLoop } : data} />
    {/* Keep existing wires anchored when the selected batch mode hides their controls. */}
    {batch && ['image', 'image:gift', 'image:style', 'image:reference', 'prompt', 'paint-input']
      .filter(port => !ports.inputs.includes(port))
      .map(port => <Handle key={port} type="target" id={port} position={Position.Left}
        isConnectable={false} style={{ visibility: 'hidden' }} />)}
    {!!shots?.length && <ShotOutputs id={id} titles={shots.map(row => row.slice(0, 2).join(' · '))} />}
    <NodePorts inputs={storyboard || batch ? [] : render || color || clone ? ports.inputs.filter(port => !port.startsWith('image')) : ports.inputs}
      outputs={storyboard || shots?.length ? [] : ports.outputs} labels={Object.fromEntries(canvasImageSlots(batchIsSku ? 'batch_gen_sku' : data.kind))}
      onAddImageOutput={hasOutputShortcut ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined}
      imageOutputTop={clone ? 178 : retouch ? 148 : undefined}
      separateOutputShortcut={retouch ? 'image' : undefined} />
    {data.kind === 'multi_table' ? (
      <CanvasMultiTableCard
        title={data.title}
        table={data.table}
        upstreamText={data.upstreamText ?? ''}
        files={connected.file ?? []}
        patch={patch}
        onDelete={data.onDelete ? () => data.onDelete?.(id) : undefined}
        hasShotPorts={Boolean(shots?.length)}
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
        <IconImageTool tool="generate" size={17} />
        <span><strong>{data.title === 'AI 渲染' ? '商品视觉渲染' : data.title}</strong><small>白模决定成图中的商品及数量</small></span>
      </div> : retouch ? <div className="canvas-retouch-heading">
        <span><IconImageTool tool="generate" size={15} /></span>
        <div>
          <strong>{data.title}</strong>
          <small>{retouchCount > 1 ? `批量精修 · ${retouchCount} 张商品图` : '光影材质提质 · 保留结构与文字'}</small>
        </div>
      </div> : color ? <span className="canvas-color-heading"><b aria-hidden="true">C</b>{data.title}</span>
        : clone ? <span className="canvas-clone-heading"><IconImageTool tool="copy" size={17} />{data.title}</span>
        : expert ? <div className="canvas-expert-heading"><span><IconImageTool tool="flow" size={19} /></span>
          <div><strong>{data.expertName?.trim() || data.title}</strong><small>{data.experts?.length ?? 0} 位专家 · {data.expertReview ? '待审阅' : data.outputText ? '已完成' : '未运行'}</small></div>
        </div> : batch ? <div className="canvas-batch-heading"><span><IconImageTool tool="copy" size={14} /></span>
          <div><strong>{data.title}</strong>
            <small>{batchIsSku ? `${data.skuItems?.length ?? 0} 款 SKU` : `${data.screens?.length ?? 0} 屏`} · {batchSourceCount} 张素材</small></div>
        </div> : storyboard ? <div className="canvas-storyboard-heading"><span><IconImageTool tool="grid" size={15} /></span>
          <div><strong>{data.title}</strong><small>{storySummary}</small></div>
        </div> : guard ? <div className="canvas-guard-heading">
          <span><IconImageTool tool="shield" size={14} /></span>
          <strong>{data.title}</strong>
        </div> : <span>{repairMode ? '细节修复' : data.title}</span>}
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
              values={batchGenerationChoices}
              value={batchGenerationType}
              disabled={batchWorking || batchAction.busy}
              onChange={nextType => {
                if (nextType === batchGenerationType) return
                // Keep screens as the active output for downstream nodes. SKU has its own list.
                const swap = (batchGenerationType === '主图') !== (nextType === '主图')
                const next = swap ? data.otherPlan?.screens : data.screens
                patch({
                  generationType: nextType,
                  ...(swap && {
                    otherPlan: { screens: data.screens ?? [], studies: data.detailStudies ?? [], open: data.batchOverviewOpen },
                    screens: next ?? [], detailStudies: data.otherPlan?.studies ?? [],
                  }),
                  batchOverviewOpen: nextType === '批量 SKU' ? !!data.skuItems?.length
                    : (swap ? data.otherPlan?.open : undefined) ?? !!next?.length,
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
        onClick={() => data.onDelete?.(id)}>{clone || render || color || storyboard || data.kind === 'video_timeline'
          || data.kind === 'product_retouch' || data.kind === 'product_guard' || expert || fusion
          ? <IconTrash size={12} /> : '×'}</button>}</div>}
        <div className={`canvas-node-tools nodrag nopan${data.cardSized ? ' nowheel' : ''}`}>
          {data.kind === 'expert_team' ? <ExpertTool data={data} patch={patch} />
            : storyboard ? <CanvasStoryboard id={id} data={data} patch={patch}
              onAddOutput={hasOutputShortcut ? (x, y, handle) => data.onAddFromResult?.(id, x, y, handle) : undefined} />
            : batchLoop ? <BatchLoopTool action={batchAction} id={id} data={data} patch={patch} />
            : data.kind === 'batch_gen' ? <BatchTool action={batchAction} id={id} data={data} patch={patch} />
            : data.kind === 'video_timeline' ? <TimelineTool data={data} patch={patch} />
            : color ? <ColorTool data={data} patch={patch} onPreview={setColorPreview} />
              : <ImageOperation id={id} data={data} patch={patch} guardFull={guardFull} />}
        </div>
        {data.kind === 'video_timeline' && <div className="nx-node-foot">连接图片、视频和音频后导出成片</div>}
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
