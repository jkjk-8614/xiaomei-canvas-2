import { useCallback, useEffect, useRef } from 'react'
import { type TablePaintRequest } from '../graph/tableStoryboard'
import { buildPaintParamPatch, paintCapabilities, pickDefaultImageModel, resolvePaintParams } from '../paint/canvasPaintParams'
import { canvasNodePosition } from '../graph/canvasGraph'
import { findNonOverlappingPosition } from '../canvasNavHelpers'
import { useUpstreamInputs } from './useUpstreamInputs'
import { useNodeExecution } from './useNodeExecution'
import { useBatchExecution } from './useBatchExecution'
import { useStoryboardActions } from './useStoryboardActions'
import { useCloneActions } from './useCloneActions'
import { useImageActions } from './useImageActions'
import { useGroupActions } from './useGroupActions'
import { useWorkshopNodes } from './useWorkshopNodes'
import { useFrameActions } from './useFrameActions'
import { type CanvasStageProps } from './stageTypes'
import { type useStageGraph } from './useStageGraph'
import { type useStagePanels } from './useStagePanels'
import { type useStageDocument } from './useStageDocument'

interface Inputs {
  props: CanvasStageProps
  graphState: ReturnType<typeof useStageGraph>
  panels: ReturnType<typeof useStagePanels>
  documentState: ReturnType<typeof useStageDocument>
}

export function useStageActions({ props, graphState, panels, documentState }: Inputs) {
  const { canvas } = props
  const {
    graphRef, chatStreamBuffersRef, activeChatRunIdsRef, pushToast, imageProviders, recordEdit,
    setNodes, setEdges, providers, promptRuns, refreshTasks, paintNeedsRefresh, reactFlow, stageRef,
    topToolbar, bottomToolbar, setLayerDialog,
  } = graphState
  const { runningNodePromises, runningNodes, activeCodexRun, setPicker } = panels
  const {
    imagePathsByNodeRef, taskByIdRef, patchNodeData, addCanvasFiles, removeGroupBackground,
  } = documentState

  const {
    collectUpstreamFrom, collectUpstreamForNode,
  } = useUpstreamInputs({
    graphRef, imagePathsByNodeRef, taskByIdRef, chatStreamBuffersRef, patchNodeData,
  })

  const {
    ensureUpstreamExecuted, recordPaintTask, ensureUpstreamForInteractiveNode, runPaintNode, onCharacterRun,
    executePromptLlmOnly, runChatNode, cancelChatNode, spawnPaintFromChat, spawnVideoFromCreative, expandRemix, executeChatNodeOnly,
    executeReversePromptOnly, executeVideoBreakdownOnly, executeDubOnly, runVideoBreakdownNode,
  } = useNodeExecution({
    activeChatRunIdsRef, graphRef, pushToast, imageProviders, recordEdit, setNodes, setEdges,
    runningNodePromises, imagePathsByNodeRef, collectUpstreamFrom, taskByIdRef, providers,
    patchNodeData, runningNodes, chatStreamBuffersRef, activeCodexRun, promptRuns, refreshTasks,
    paintNeedsRefresh, workflowRunners: panels.workflowRunners, setMountWorkflow: panels.setMountWorkflow,
  })

  const {
    runningBatchLoopIds, triggerCanvasBatchLoop, stopCanvasBatchLoop,
  } = useBatchExecution({
    graphRef, runningNodes, taskByIdRef, patchNodeData, ensureUpstreamExecuted, collectUpstreamFrom,
    imageProviders, recordPaintTask, setNodes, refreshTasks,
  })

  const prepareWorkshop = useWorkshopNodes(graphState, panels, documentState, runPaintNode)

  // runPaintNode reads graphRef, refreshed in useStageGraph's layout effect.
  const pendingPaint = useRef<string[]>([])
  useEffect(() => {
    for (const id of pendingPaint.current.splice(0)) void runPaintNode(id)
  }, [graphState.nodes, runPaintNode])

  const spawnTablePaint = useCallback((sourceId: string, { drafts, selection, generate, resolution, count }: TablePaintRequest) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === sourceId)
    if (!source || !drafts.length) return
    const origin = canvasNodePosition(source, current)
    const left = origin.x + (source.measured?.width ?? source.width ?? 640) + 80
    const provider = imageProviders.find(p => p.id === selection.providerId) ?? imageProviders[0]
    const model = pickDefaultImageModel(provider, selection.model)
    const ratios = paintCapabilities(provider, model).ratios
    const occupied = [...current]
    const added = drafts.map(({ title, prompt, referencePaths, ratio }, i) => {
      const desired = { x: left + (i % 3) * 560, y: origin.y + Math.floor(i / 3) * 640 }
      const box = { width: 500, height: 580 }
      const position = findNonOverlappingPosition(desired, box, occupied, { rightOnly: true, gap: 24 })
      const paintRatio = ratios.find(option => option.key === ratio)?.key ?? '16:9'
      const params = resolvePaintParams({ paintRatio, paintResolution: resolution ?? '1K', dreaminaCanvasResolution: resolution }, provider, model)
      const node = { id: crypto.randomUUID(), type: 'paintNode', position, data: {
        title, providerId: provider?.id ?? '', model, n: count ?? 1, extraPrompt: prompt,
        referencePaths, imageOrder: referencePaths, ...buildPaintParamPatch({}, params),
      } }
      occupied.push({ ...node, ...box })
      return node
    })
    recordEdit()
    const managed = source.data.kind === 'shot_manager'
    const shotBatch = { owner: sourceId, ids: added.map(node => node.id) }
    setNodes(nodes => [...nodes.map(n => {
      if (managed && n.id === sourceId) return { ...n, data: { ...n.data, shotBatch, shotExcluded: [] } }
      return n.selected ? { ...n, selected: false } : n
    }), ...added])
    if (generate && !managed) pendingPaint.current.push(...added.map(n => n.id))
    requestAnimationFrame(() => void reactFlow.fitView({ nodes: managed ? [source, ...added] : added, padding: 0.15, maxZoom: 1, duration: 200 }))
  }, [graphRef, imageProviders, reactFlow, recordEdit, setNodes])

  const focusCanvasNode = useCallback((nodeId: string) => {
    setNodes(current => current.map(node => ({ ...node, selected: node.id === nodeId })))
  }, [setNodes])

  const {
    revealCanvasResult, attachRenderResult, attachComfyResult, updateComfyOutcome, replaceRetouchSource,
    viewRetouchSource, runStoryboardScreen, spawnPaintFromScreen,
  } = useStoryboardActions({
    graphRef, collectUpstreamForNode, imageProviders, patchNodeData, refreshTasks, setEdges, recordEdit,
    setNodes, reactFlow, stageRef,
  })

  const {
    runCloneBatch, retryCloneJob, cancelCloneBatch, attachFusionResult, attachRetouchResults,
    retryRetouchUpload,
  } = useCloneActions({
    taskByIdRef, patchNodeData, graphRef, recordEdit, setNodes, setEdges, stageRef, topToolbar,
    bottomToolbar, reactFlow, refreshTasks, revealCanvasResult, runningNodes, imageProviders,
  })

  const {
    batchOverviewExtraWidth, outputWorkshop, outputStoryImages, spawnFrameVideo, prepareVideoFrames, spawnBatchPaint,
    ensureBatchLoopPaint, duplicateStoryboardGroup, spawnStoryboardFromBreakdown, spawnTableFromBreakdown, spawnBreakdownMedia,
  } = useFrameActions({
    stageRef, reactFlow, recordEdit, setNodes, graphRef, setEdges, revealCanvasResult, imageProviders,
    imagePathsByNodeRef, pushToast,
  })

  const {
    cropUpload, createImageMask, eraseImageRegion, expandImage, saveImageBrush, addDetailRepair,
    editPaintResult, addFromPaintResult, addEditedResult, addCamera, addImageRetouch, editLayerOutput,
    publishLayerOutput, extractLayerNodes, generateEditedImage, attachLayerOutput,
  } = useImageActions({
    graphRef, addCanvasFiles, batchOverviewExtraWidth, imagePathsByNodeRef, recordEdit, setNodes,
    setEdges, revealCanvasResult, setLayerDialog, pushToast, providers, imageProviders, recordPaintTask,
    refreshTasks, patchNodeData, setPicker, reactFlow,
  })

  const {
    arrangeGroup, startGroupResize, outputCanvasGrid, ungroupByIds, deleteGroupById, openLayers,
    removeSingleImageBackground, outputLongSlices,
  } = useGroupActions({
    graphRef, imagePathsByNodeRef, recordEdit, setNodes, pushToast, setEdges,
    revealCanvasResult, addCanvasFiles, canvas, setLayerDialog, removeGroupBackground,
  })

  return {
    prepareWorkshop, collectUpstreamFrom, runningBatchLoopIds, triggerCanvasBatchLoop, focusCanvasNode,
    stopCanvasBatchLoop, ensureUpstreamForInteractiveNode, arrangeGroup, startGroupResize,
    outputCanvasGrid, ungroupByIds, deleteGroupById, cropUpload, createImageMask, eraseImageRegion,
    expandImage, saveImageBrush, addDetailRepair, editPaintResult, addFromPaintResult, runPaintNode, onCharacterRun,
    attachRenderResult, runCloneBatch, retryCloneJob, cancelCloneBatch, attachFusionResult,
    attachComfyResult, updateComfyOutcome, attachRetouchResults, replaceRetouchSource,
    viewRetouchSource, retryRetouchUpload, outputWorkshop, outputStoryImages, spawnFrameVideo, prepareVideoFrames,
    spawnTablePaint, spawnBatchPaint, addEditedResult, ensureBatchLoopPaint, executePromptLlmOnly,
    ensureUpstreamExecuted, runChatNode, cancelChatNode, spawnPaintFromChat, spawnVideoFromCreative, expandRemix, runStoryboardScreen,
    spawnPaintFromScreen, duplicateStoryboardGroup, addCamera, addImageRetouch, openLayers, editLayerOutput,
    publishLayerOutput, extractLayerNodes, removeSingleImageBackground, executeChatNodeOnly,
    executeReversePromptOnly, executeVideoBreakdownOnly, executeDubOnly, runVideoBreakdownNode,
    spawnStoryboardFromBreakdown, spawnTableFromBreakdown, spawnBreakdownMedia, generateEditedImage, attachLayerOutput, outputLongSlices,
  }
}
