import { useCallback } from 'react'
import { useUpstreamInputs } from './useUpstreamInputs'
import { useNodeExecution } from './useNodeExecution'
import { useBatchExecution } from './useBatchExecution'
import { useStoryboardActions } from './useStoryboardActions'
import { useCloneActions } from './useCloneActions'
import { useImageActions } from './useImageActions'
import { useGroupActions } from './useGroupActions'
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
    ensureUpstreamExecuted, recordPaintTask, ensureUpstreamForInteractiveNode, runPaintNode,
    executePromptLlmOnly, runChatNode, cancelChatNode, spawnPaintFromChat, executeChatNodeOnly,
    executeReversePromptOnly, executeVideoBreakdownOnly, runVideoBreakdownNode,
  } = useNodeExecution({
    activeChatRunIdsRef, graphRef, pushToast, imageProviders, recordEdit, setNodes, setEdges,
    runningNodePromises, imagePathsByNodeRef, collectUpstreamFrom, taskByIdRef, providers,
    patchNodeData, runningNodes, chatStreamBuffersRef, activeCodexRun, promptRuns, refreshTasks,
    paintNeedsRefresh,
  })

  const {
    runningBatchLoopIds, triggerCanvasBatchLoop, stopCanvasBatchLoop,
  } = useBatchExecution({
    graphRef, runningNodes, taskByIdRef, patchNodeData, ensureUpstreamExecuted, collectUpstreamFrom,
    imageProviders, recordPaintTask, setNodes, refreshTasks,
  })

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
    batchOverviewExtraWidth, outputStoryImages, spawnFrameVideo, prepareVideoFrames, spawnBatchPaint,
    ensureBatchLoopPaint, duplicateStoryboardGroup, spawnStoryboardFromBreakdown, spawnTableFromBreakdown, spawnBreakdownMedia,
  } = useFrameActions({
    stageRef, reactFlow, recordEdit, setNodes, graphRef, setEdges, revealCanvasResult, imageProviders,
    imagePathsByNodeRef, pushToast,
  })

  const {
    cropUpload, createImageMask, eraseImageRegion, expandImage, saveImageBrush, addDetailRepair,
    editPaintResult, addFromPaintResult, addEditedResult, addImageRetouch, editLayerOutput,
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
    graphRef, imagePathsByNodeRef, recordEdit, setNodes, pushToast, setEdges, imageProviders,
    revealCanvasResult, addCanvasFiles, canvas, setLayerDialog, removeGroupBackground,
  })

  return {
    collectUpstreamFrom, runningBatchLoopIds, triggerCanvasBatchLoop, focusCanvasNode,
    stopCanvasBatchLoop, ensureUpstreamForInteractiveNode, arrangeGroup, startGroupResize,
    outputCanvasGrid, ungroupByIds, deleteGroupById, cropUpload, createImageMask, eraseImageRegion,
    expandImage, saveImageBrush, addDetailRepair, editPaintResult, addFromPaintResult, runPaintNode,
    attachRenderResult, runCloneBatch, retryCloneJob, cancelCloneBatch, attachFusionResult,
    attachComfyResult, updateComfyOutcome, attachRetouchResults, replaceRetouchSource,
    viewRetouchSource, retryRetouchUpload, outputStoryImages, spawnFrameVideo, prepareVideoFrames,
    spawnBatchPaint, addEditedResult, ensureBatchLoopPaint, executePromptLlmOnly,
    ensureUpstreamExecuted, runChatNode, cancelChatNode, spawnPaintFromChat, runStoryboardScreen,
    spawnPaintFromScreen, duplicateStoryboardGroup, addImageRetouch, openLayers, editLayerOutput,
    publishLayerOutput, extractLayerNodes, removeSingleImageBackground, executeChatNodeOnly,
    executeReversePromptOnly, executeVideoBreakdownOnly, runVideoBreakdownNode,
    spawnStoryboardFromBreakdown, spawnTableFromBreakdown, spawnBreakdownMedia, generateEditedImage, attachLayerOutput, outputLongSlices,
  }
}
