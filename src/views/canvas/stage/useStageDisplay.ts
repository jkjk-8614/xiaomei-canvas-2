import { creativeFiles } from '../video/mediaInputs'
import { type WorkflowJob } from '../workflow/canvasWorkflowRun'
import { useMemo } from 'react'
import { type Edge, type Node } from '@xyflow/react'
import { type Task, type TaskInput } from '../../../types'
import { type ComfyOutcome } from '../../comfy/comfyTypes'
import { type RenderResultPrompt } from '../graph/CanvasAdvancedNodes'
import { isPaintBusy } from '../paint/paintProgressState'
import {
  batchPaintPending, isBatchLoopRotatePromptsActive, planBatchLoop, resolveBatchLoopImages,
  type BatchLoopSettings, type BatchLoopSourceSummary, type BatchLoopTask,
} from '../batch/batchLoopPlan'
import { type ConnectedInputs, type PickCanvasImages } from '../graph/CanvasNodeTools'
import { type CloneJob } from '../graph/canvasNodeData'
import { canvasFileKind, canvasUploadImages, canvasUploadItems } from '../graph/canvasNodePorts'
import {
  canvasGroupImageSize, canvasNodeMinimumSize, canConnectCanvasNodes, isCanvasImageNode,
  type ScreenInputEdge,
} from '../graph/canvasGraph'
import { pendingUpstreamDisplayNames } from '../workflow/canvasUpstreamRun'
import { type PaintNodeData } from '../graph/nodeTypes'
import { isBatchLoopTarget, selectableCanvasPaths } from '../graph/nodeInputs'
import { managedShots } from '../graph/shotManagerModel'
import { createBatchSelector, createNodeSelector, type NodeSpec } from './nodeSelectors'
import { type useStageGraph } from './useStageGraph'
import { type useStagePanels } from './useStagePanels'
import { type usePointerState } from './usePointerState'
import { type useStageDocument } from './useStageDocument'
import { type useStageActions } from './useStageActions'

interface Inputs {
  graphState: ReturnType<typeof useStageGraph>
  panels: ReturnType<typeof useStagePanels>
  pointerState: ReturnType<typeof usePointerState>
  documentState: ReturnType<typeof useStageDocument>
  actions: ReturnType<typeof useStageActions>
}

export function useStageDisplay({
  graphState, panels, pointerState, documentState, actions,
}: Inputs) {
  const {
    nodes, edges, imageSelection, openImageSelection, paintNeedsRefresh, providers, composerInsets,
    groupCutoutBusy, openImageOcr, openSmartEdit, registerComfyRetry, retryComfy, promptRuns,
    openLongSlices, openPortraitRetouch, recordEdit, setNodeSize,
  } = graphState
  const { showFavorites, multiConnectTargetId } = panels
  const { dropHoverGroupId, altDraggedIds, draggedNodeIds, eraserTrail } = pointerState
  const {
    structuralNodes, imagePathsByNode, isAnyNodeInteracting, taskById, comfyResults, cloneRuns,
    importGroupImages, removeGroupBackground, canvasImages, patchNodeData, retouchRuns, deleteNode,
    appendCanvasUploads, manageUploadGallery, replaceCloneResult, contentNodes, removeEdgeById,
  } = documentState
  const {
    collectUpstreamFrom, runningBatchLoopIds, triggerCanvasBatchLoop, focusCanvasNode,
    stopCanvasBatchLoop, ensureUpstreamForInteractiveNode, arrangeGroup, startGroupResize,
    outputCanvasGrid, ungroupByIds, deleteGroupById, cropUpload, createImageMask, eraseImageRegion,
    expandImage, saveImageBrush, addDetailRepair, editPaintResult, addFromPaintResult, runPaintNode, onCharacterRun,
    attachRenderResult, runCloneBatch, retryCloneJob, cancelCloneBatch, attachFusionResult,
    attachComfyResult, updateComfyOutcome, attachRetouchResults, replaceRetouchSource,
    viewRetouchSource, retryRetouchUpload, outputWorkshop, outputStoryImages, spawnFrameVideo, prepareVideoFrames,
    spawnTablePaint, spawnBatchPaint, addEditedResult, ensureBatchLoopPaint, executePromptLlmOnly,
    ensureUpstreamExecuted, runChatNode, cancelChatNode, spawnPaintFromChat, spawnVideoFromCreative, expandRemix, runStoryboardScreen,
    spawnPaintFromScreen, duplicateStoryboardGroup, addCamera, addImageRetouch, openLayers, editLayerOutput,
    publishLayerOutput, extractLayerNodes, removeSingleImageBackground, runVideoBreakdownNode, executeDubOnly,
    spawnStoryboardFromBreakdown, spawnTableFromBreakdown, spawnBreakdownMedia,
  } = actions

  const selectBatchInputs = useMemo(() => createBatchSelector(), [])
  const batchLoopPositionImagesById = useMemo(
    () => selectBatchInputs(structuralNodes, nodes, edges, imagePathsByNode, isAnyNodeInteracting),
    [selectBatchInputs, structuralNodes, nodes, edges, imagePathsByNode, isAnyNodeInteracting],
  )

  const decoratedSpecsById = useMemo(() => {
    const nodeById = new Map<string, Node>()
    const membersByGroup = new Map<string, Node[]>()
    const collapsedGroups = new Set<string>()
    const visibleRetouchIds = new Set<string>()
    for (const node of structuralNodes) {
      nodeById.set(node.id, node)
      if (node.parentId) {
        const list = membersByGroup.get(node.parentId)
        if (list) list.push(node)
        else membersByGroup.set(node.parentId, [node])
      }
      if (node.type === 'group' && node.data.collapsed) collapsedGroups.add(node.id)
      if (node.data.kind === 'product_retouch' && !node.hidden) visibleRetouchIds.add(node.id)
    }
    const incomingByTarget = new Map<string, Edge[]>()
    for (const edge of edges) {
      const list = incomingByTarget.get(edge.target)
      if (list) list.push(edge)
      else incomingByTarget.set(edge.target, [edge])
    }

    return new Map(structuralNodes.map((n): [string, NodeSpec] => {
      const incoming = incomingByTarget.get(n.id) ?? []
      const activeBatchLoopSource = (n.type === 'paintNode' || n.type === 'generatorNode')
        ? incoming
          .filter(edge => edge.sourceHandle === 'image')
          .map(edge => nodeById.get(edge.source))
          .find(src => src?.data.kind === 'batch_loop')
        : undefined
      const { imagePaths: linkedImagePaths, connected, promptParts, linkedCrops } = collectUpstreamFrom(
        n.id, structuralNodes, edges, imagePathsByNode, taskById, nodeById, incomingByTarget, activeBatchLoopSource?.id,
      )
      const loopPositionImages = n.data.kind === 'batch_loop'
        ? batchLoopPositionImagesById.get(n.id)
        : undefined
      let batchLoopSource: BatchLoopSourceSummary | undefined
      if (activeBatchLoopSource) {
        const bData = activeBatchLoopSource.data as {
          batchLoop?: BatchLoopSettings
          batchLoopTasks?: BatchLoopTask[]
          slotPaths?: ConnectedInputs
          request?: string
        }
        const loop = bData.batchLoop ?? {}
        const upstreamOfBatch = collectUpstreamFrom(
          activeBatchLoopSource.id, structuralNodes, edges, imagePathsByNode, taskById, nodeById, incomingByTarget,
        )
        const slot = (port: string) => upstreamOfBatch.connected[port]?.length
          ? upstreamOfBatch.connected[port]
          : bData.slotPaths?.[port] ?? []
        const connectedImages = [...new Set([...slot('image'), ...slot('image:reference'), ...slot('image:gift')])]
        const posImages = batchLoopPositionImagesById.get(activeBatchLoopSource.id)
        const orderedImages = resolveBatchLoopImages({
          connectedImages,
          positionImages: posImages,
          extraImages: loop.extraImages,
          sortByPosition: loop.sortByPosition,
          reverseOrder: loop.reverseOrder,
        })
        const sharedPrompt = [bData.request, ...upstreamOfBatch.promptParts].filter(Boolean).join('\n').trim()
        const jobs = planBatchLoop(loop, orderedImages, sharedPrompt)
        const activeLoopTasks = (bData.batchLoopTasks ?? []).some(entry => {
          const task = taskById.get(entry.taskId)
          return task && (task.status === 'queued' || task.status === 'running')
        })
        batchLoopSource = {
          id: activeBatchLoopSource.id,
          count: jobs.length,
          unit: (loop.swapImages ?? true) ? '张' : '次',
          running: runningBatchLoopIds.includes(activeBatchLoopSource.id) || activeLoopTasks,
          imageCount: orderedImages.length,
          rotatePrompts: isBatchLoopRotatePromptsActive(loop),
          hasSource: jobs.length > 0,
        }
      }
      const sourcePaths = imageSelection ? selectableCanvasPaths(n, imagePathsByNode, imageSelection.media) : []
      const mayPick = !!imageSelection && imageSelection.nodeId !== n.id && !!sourcePaths.length
      const picked = mayPick && sourcePaths.some(path => imageSelection.paths.includes(path))
      const pickCanvasImages: PickCanvasImages = (paths, limit, apply, media) => openImageSelection(n.id, paths, limit, apply, media)
      const upload = n.type === 'uploadNode' || n.type === 'assetNode'
      const uploadedKind = upload && typeof n.data.path === 'string' && canvasFileKind(n.data.path)
      const uploadGallery = upload && canvasUploadItems(n.data).length > 1
      const videoResult = n.data.kind === 'video' && Boolean(n.data.resultPath)
      const autoHeight = n.data.kind === 'sketch_board' || videoResult
      const resized = (canvasNodeMinimumSize(n.data.kind ?? n.type) || uploadedKind === 'image' || uploadedKind === 'file' ||
        uploadGallery || n.data.cloneBatch || n.data.retouchTask || n.type === 'layerOutputNode')
        && typeof n.width === 'number' && (autoHeight || typeof n.height === 'number')
      const foldedPrompt = n.type === 'promptNode' && n.data.collapsed && resized
      const foldedUpload = uploadGallery && n.data.uploadFolded
      const retouchSource = (n.type === 'uploadNode' || n.type === 'paintNode') && n.data.retouchRunId
        ? incoming.find(edge => (edge.targetHandle === 'image' || edge.targetHandle === 'paint-input') && visibleRetouchIds.has(edge.source))
        : undefined
      const latestComfyResult = comfyResults.latest.get(n.id)
      const comfyOrigin = comfyResults.origins.get(n.id)
      const comfySource = n.data.kind === 'comfy_flow'
      const clone = n.data.kind === 'one_click_clone'
      const lastClone = clone ? cloneRuns.sources.get(n.id) : undefined
      const colorCycle = n.data.kind === 'color_restore' && incoming.some(edge =>
        !canConnectCanvasNodes({ source: edge.source, target: edge.target, sourceHandle: null, targetHandle: null }, edges))
      const members = n.type === 'group' ? (membersByGroup.get(n.id) ?? []) : undefined
      const groupImagePaths = members ? [...new Set(members.flatMap(node => (node.type === 'uploadNode' || node.type === 'assetNode')
        ? canvasUploadImages(node.data).map(item => item.path) : imagePathsByNode.get(node.id) ?? []))] : undefined
      const foldedImageGroup = Boolean(n.type === 'group' && n.data.collapsed && groupImagePaths?.length)
      const tracksPendingUpstream = (n.type === 'paintNode' || n.type === 'generatorNode')
        || n.type === 'chatNode'
        || (n.type === 'specialistNode' && (['drama_remake', 'long_remix'].includes(String(n.data.kind)) || n.data.kind === 'video_timeline' || n.data.kind === 'video' || n.data.kind === 'video_dub' || n.data.kind === 'video_breakdown' || n.data.kind === 'smart_storyboard' || n.data.kind === 'batch_gen' || n.data.kind === 'batch_loop'))
      const pendingUpstreamNames = tracksPendingUpstream
        ? pendingUpstreamDisplayNames(
            n.id,
            structuralNodes,
            edges,
            imagePathsByNode,
            taskById,
            (nodeId) => {
              const res = collectUpstreamFrom(nodeId, structuralNodes, edges, imagePathsByNode, taskById, nodeById, incomingByTarget)
              return { promptParts: res.promptParts, imagePaths: res.imagePaths, connected: res.connected, connectedFiles: creativeFiles(res.connected) }
            },
            paintNeedsRefresh, providers,
          )
        : undefined
      const needsEnsureUpstream = n.data.kind === 'multi_table' || n.data.creativeKind === 'precise_remix' || n.data.creativeKind === 'video_remix' || n.data.kind === 'drama_sell' || n.data.kind === 'drama_remake' || n.data.kind === 'long_remix' || (n.type === 'specialistNode' && (n.data.kind === 'video_timeline' || n.data.kind === 'video' || n.data.kind === 'video_dub' || n.data.kind === 'video_breakdown' || n.data.kind === 'reverse_prompt' || n.data.kind === 'smart_storyboard' || n.data.kind === 'batch_gen' || n.data.kind === 'batch_loop'))

      return [n.id, {
        width: foldedUpload ? undefined : n.width,
        height: foldedPrompt || foldedUpload || autoHeight ? undefined : n.height,
        className: [n.className, resized && 'canvas-resized-node', mayPick && 'canvas-image-pick-candidate',
          picked && 'canvas-image-pick-selected', foldedImageGroup && 'canvas-folded-group-node'].filter(Boolean).join(' '),
        hidden: n.hidden || Boolean(n.parentId && collapsedGroups.has(n.parentId)),
        style: foldedImageGroup ? { ...n.style, width: 220, height: 220 }
          : n.data.collapsed && n.type === 'group' ? { ...n.style, height: 56 }
            : foldedPrompt || videoResult ? { ...n.style, height: 'auto' } : n.style,
        data: {
          ...n.data,
          ...((n.data.kind === 'shot_manager' || n.data.kind === 'smart_storyboard') && {
            shotTables: incoming.flatMap(edge => {
              const src = nodeById.get(edge.source)
              return src?.data.kind === 'multi_table' && edge.sourceHandle === 'prompt' && src.data.table ? [src.data.table] : []
            }),
            shotChildren: managedShots(n, nodeById, taskById),
            runShot: runPaintNode,
          }),
          batchPending: isBatchLoopTarget(n) && batchPaintPending((n.data as PaintNodeData).activeTaskIds, taskById),
          batchLoopSource,
          onRunBatchLoop: batchLoopSource ? (batchId: string) => { void triggerCanvasBatchLoop(batchId, n.id) } : undefined,
          onFocusNode: batchLoopSource ? focusCanvasNode : undefined,
          loopPositionImages,
          loopRunning: n.data.kind === 'batch_loop' ? runningBatchLoopIds.includes(n.id) : undefined,
          onTriggerBatchLoop: n.data.kind === 'batch_loop' ? triggerCanvasBatchLoop : undefined,
          onStopBatchLoop: n.data.kind === 'batch_loop' ? stopCanvasBatchLoop : undefined,
          linkedImagePaths,
          connected,
          fusionCropLinks: linkedCrops,
          upstreamText: [...new Set(promptParts)].join('\n'),
          pendingUpstreamNames: pendingUpstreamNames?.length ? pendingUpstreamNames : undefined,
          onEnsureUpstream: needsEnsureUpstream ? () => ensureUpstreamForInteractiveNode(n.id) : undefined,
          composerInsets,
          memberCount: members?.length,
          imageGroup: members?.every(member => isCanvasImageNode(member, imagePathsByNode)),
          groupImageSize: n.parentId ? canvasGroupImageSize(nodeById.get(n.parentId)) : undefined,
          groupImages: groupImagePaths,
          onArrange: arrangeGroup,
          onStartGroupResize: startGroupResize,
          onOutputGroupGrid: outputCanvasGrid,
          onOutputImageGrid: outputCanvasGrid,
          onUngroup: ungroupByIds,
          onDeleteGroup: deleteGroupById,
          onImportGroupImages: importGroupImages,
          onRemoveGroupBackground: removeGroupBackground,
          groupCutoutBusy,
          onCrop: cropUpload,
          onCreateMask: createImageMask,
          onEraseRegion: eraseImageRegion,
          onExpandImage: expandImage,
          onOpenOcr: openImageOcr,
          onOpenSmartEdit: openSmartEdit,
          onAddCamera: addCamera,
          onSaveBrush: saveImageBrush,
          onDetailRepair: addDetailRepair,
          onEditImage: editPaintResult,
          onAddFromResult: addFromPaintResult,
          onAddFromGroup: addFromPaintResult,
          canvasImages,
          pickCanvasImages,
          canDragImage: showFavorites,
          onChange: patchNodeData,
          onCharacterRun: n.data.kind === 'character_views' ? onCharacterRun : undefined,
          onRun: runPaintNode,
          onRenderQueued: n.data.kind === 'ai_render' ? (task: Task, prompt: RenderResultPrompt) => attachRenderResult(n.id, task, prompt) : undefined,
          cloneResult: cloneRuns.batches.get(n.id),
          cloneRun: lastClone?.run,
          onRunClone: clone ? (jobs: CloneJob[], workflow?:WorkflowJob) => runCloneBatch(n.id, jobs,workflow) : undefined,
          onRetryClone: lastClone ? (index: number) => retryCloneJob(lastClone.id, index) : undefined,
          onCancelClone: lastClone ? () => cancelCloneBatch(lastClone.id) : undefined,
          onFusionResult: n.data.kind === 'local_fusion' ? (path: string, source: string) => attachFusionResult(n.id, path, source) : undefined,
          latestComfyResult: latestComfyResult?.data.comfyOutcome ? {
            id: latestComfyResult.id, outcome: latestComfyResult.data.comfyOutcome, submitting: latestComfyResult.data.running,
          } : undefined,
          hasComfyOutput: comfySource && Boolean(imagePathsByNode.get(n.id)?.length),
          onBeginComfyResult: comfySource
            ? (workflowId: string, outcome: ComfyOutcome, reuseId?: string) => attachComfyResult(n.id, workflowId, outcome, reuseId) : undefined,
          onUpdateComfyResult: comfySource ? updateComfyOutcome : undefined,
          registerComfyRetry: comfySource ? (retry: (id: string) => void) => registerComfyRetry(n.id, retry) : undefined,
          onUpdateComfyOutcome: n.data.comfyOutcome ? (next: ComfyOutcome) => updateComfyOutcome(n.id, next) : undefined,
          onRetryComfy: comfyOrigin ? () => retryComfy(comfyOrigin, n.id) : undefined,
          onRetouchQueued: n.data.kind === 'product_retouch' ? (inputs: TaskInput[]) => attachRetouchResults(n.id, inputs) : undefined,
          onRetouchSourceChange: n.data.kind === 'product_retouch' ? (path?: string) => replaceRetouchSource(n.id, path) : undefined,
          onViewRetouch: retouchSource ? () => viewRetouchSource(retouchSource.source) : undefined,
          onRetryRetouch: n.type === 'uploadNode' && n.data.retouchTask ? () => { void retryRetouchUpload(n.id) } : undefined,
          retouchRun: retouchRuns.get(n.id),

          hasLoopTarget: n.data.kind === 'batch_loop'
            ? edges.some(edge => edge.source === n.id && edge.sourceHandle === 'image'
              && structuralNodes.some(candidate => candidate.id === edge.target && isBatchLoopTarget(candidate)))
            : undefined,
          prepareWorkshop: n.data.kind === 'smart_storyboard' ? actions.prepareWorkshop : undefined,
          onWorkshopOutput: n.data.kind === 'smart_storyboard' ? outputWorkshop : undefined,
          onStoryOutput: n.data.kind === 'smart_storyboard' ? outputStoryImages : undefined,
          onFrameVideo: n.data.kind === 'smart_storyboard' ? spawnFrameVideo : undefined,
          onPrepareVideoFrames: n.data.kind === 'video' ? prepareVideoFrames : undefined,
          onSpawnBatchPaint: n.data.kind === 'batch_gen' ? spawnBatchPaint : undefined,
          onBatchStitched: n.data.kind === 'batch_gen' || n.data.kind === 'smart_storyboard' ? addEditedResult : undefined,
          onEnsureLoopPaint: n.data.kind === 'batch_loop' ? ensureBatchLoopPaint : undefined,
          onRunPrompt: async (id: string) => { await executePromptLlmOnly(id, () => ensureUpstreamExecuted(id)) },
          onCancelPrompt: promptRuns.cancel,
          onRunChat: runChatNode,
          onCancelChat: cancelChatNode,
          onExpandRemix: n.data.kind === 'long_remix' ? expandRemix : undefined,
          onSpawnVideoFromCreative: n.data.creativeKind ? spawnVideoFromCreative : undefined,
          onSpawnPaintFromChat: spawnPaintFromChat,
          onDub: n.data.kind === 'video_dub' ? executeDubOnly : undefined,
          stopDub: n.data.kind === 'video_dub' ? cancelChatNode : undefined,
          onRunVideoBreakdown: n.data.kind === 'video_breakdown' ? runVideoBreakdownNode : undefined,
          onCancelVideoBreakdown: n.data.kind === 'video_breakdown' ? cancelChatNode : undefined,
          onTablePaint: n.data.kind === 'multi_table' || n.data.kind === 'shot_manager' ? (request: import('../graph/tableStoryboard').TablePaintRequest) => spawnTablePaint(n.id, request) : undefined,
          onTableStory: n.data.kind === 'multi_table'
            ? (story: import('../video/storyboard/types').StoryboardState) => spawnStoryboardFromBreakdown(n.id, story, story.modes.film.items.length)
            : undefined,
          onSpawnStoryboardFromBreakdown: n.data.kind === 'video_breakdown' ? spawnStoryboardFromBreakdown : undefined,
          onSpawnBreakdownMedia: n.data.kind === 'video_breakdown' ? spawnBreakdownMedia : undefined,
          onSpawnTableFromBreakdown: n.data.kind === 'video_breakdown' ? spawnTableFromBreakdown : undefined,
          onRunScreen: runStoryboardScreen,
          onSpawnPaintFromScreen: spawnPaintFromScreen,
          onDuplicateGroup: duplicateStoryboardGroup,
          onDelete: deleteNode,
          onAppendUploads: appendCanvasUploads,
          onManageUploads: manageUploadGallery,
          onReplaceCloneResult: n.data.cloneBatch ? replaceCloneResult : undefined,
          onOpenLayers: openLayers,
          onOpenLongSlices: openLongSlices,
          onOpenPortraitRetouch: openPortraitRetouch,
          onEditLayerOutput: editLayerOutput,
          onPublishLayerOutput: publishLayerOutput,
          onExtractLayerNodes: extractLayerNodes,
          onRemoveImageBackground: removeSingleImageBackground,
          onRetouchUploads: addImageRetouch,
          onFirstResize: recordEdit,
          onSizeChange: setNodeSize,
          cardSized: !!resized,
          colorCycle,
        },
      }]
    }))
  }, [
    structuralNodes,
    edges,
    taskById,
    composerInsets,
    arrangeGroup,
    startGroupResize,
    outputCanvasGrid,
    ungroupByIds,
    deleteGroupById,
    importGroupImages,
    removeGroupBackground,
    removeSingleImageBackground,
    groupCutoutBusy,
    cropUpload,
    createImageMask,
    eraseImageRegion,
    expandImage,
    openImageOcr,
    openSmartEdit,
    openLongSlices,
    openPortraitRetouch,
    openLayers,
    editLayerOutput,
    publishLayerOutput,
    extractLayerNodes,
    saveImageBrush,
    addDetailRepair,
    editPaintResult,
    addFromPaintResult,
    imagePathsByNode,
    imageSelection,
    openImageSelection,
    canvasImages,
    showFavorites,
    collectUpstreamFrom,
    paintNeedsRefresh, providers,
    patchNodeData,
    runPaintNode, onCharacterRun,
    attachRenderResult,
    attachFusionResult,
    attachComfyResult,
    updateComfyOutcome,
    registerComfyRetry,
    retryComfy,
    comfyResults,
    cloneRuns,
    runCloneBatch,
    retryCloneJob,
    cancelCloneBatch,
    attachRetouchResults,
    retryRetouchUpload,
    replaceRetouchSource,
    viewRetouchSource,
    retouchRuns,

    triggerCanvasBatchLoop,
    stopCanvasBatchLoop,
    focusCanvasNode,
    runningBatchLoopIds,
    batchLoopPositionImagesById,
    actions.prepareWorkshop,
    outputWorkshop,
    outputStoryImages,
    spawnFrameVideo,
    prepareVideoFrames,
    spawnTablePaint, spawnBatchPaint,
    addEditedResult,
    ensureBatchLoopPaint,
    ensureUpstreamForInteractiveNode,
    executePromptLlmOnly,
    ensureUpstreamExecuted,
    promptRuns,
    runChatNode,
    cancelChatNode,
    spawnPaintFromChat, spawnVideoFromCreative, expandRemix,
    runVideoBreakdownNode, executeDubOnly,
    spawnStoryboardFromBreakdown,
    spawnTableFromBreakdown, spawnBreakdownMedia,
    runStoryboardScreen,
    spawnPaintFromScreen,
    duplicateStoryboardGroup,
    deleteNode,
    appendCanvasUploads,
    manageUploadGallery,
    replaceCloneResult,
    addCamera, addImageRetouch,
    recordEdit,
    setNodeSize,
  ])

  const selectNodes = useMemo(() => createNodeSelector(), [])
  const decoratedNodes = useMemo(
    () => selectNodes(nodes, decoratedSpecsById, dropHoverGroupId, multiConnectTargetId),
    [selectNodes, nodes, decoratedSpecsById, dropHoverGroupId, multiConnectTargetId],
  )

  const focusedPaintResultKey = nodes
    .filter(node => node.selected && (node.type === 'paintNode' || node.type === 'generatorNode') && imagePathsByNode.get(node.id)?.length)
    .map(node => node.id)
    .join('\0')

  const busyPaintKey = useMemo(() => contentNodes
    .filter(node => {
      if (node.type !== 'paintNode' && node.type !== 'generatorNode') return false
      const data = node.data as PaintNodeData
      return !data.comfyOutcome && isPaintBusy(data.running, taskById.get(data.lastTaskId ?? '')?.status)
    })
    .map(node => node.id)
    .join('\0'), [contentNodes, taskById])

  const movingNodeIds = altDraggedIds ?? draggedNodeIds
  const decoratedEdges = useMemo(() => {
    const focusedResults = new Set(focusedPaintResultKey ? focusedPaintResultKey.split('\0') : [])
    const busyPaintIds = new Set(busyPaintKey ? busyPaintKey.split('\0') : [])
    const erasingHits = new Set(eraserTrail?.hitIds ?? [])
    const routes = new Map<string, Edge[]>()
    for (const edge of edges as ScreenInputEdge[]) {
      if (!edge.screenInputPath) continue
      const key = edge.source + '\0' + edge.target
      const route = routes.get(key)
      if (route) route.push(edge)
      else routes.set(key, [edge])
    }
    return edges.map(edge => {
      const route = routes.get(edge.source + '\0' + edge.target)
      const classes = [
        edge.className,
        focusedResults.has(edge.source) || focusedResults.has(edge.target) ? 'paint-result-edge' : '',
        erasingHits.has(edge.id) ? 'is-eraser-hit' : '',
      ].filter(Boolean).join(' ')
      return {
        ...edge,
        className: classes || undefined,
        animated: edge.animated || busyPaintIds.has(edge.target)
          || (comfyResults.origins.get(edge.target) === edge.source && comfyResults.waiting.has(edge.target)),
        type: 'removable',
        data: {
          onRemove: removeEdgeById,
          offset: route?.includes(edge) ? (route.indexOf(edge) - (route.length - 1) / 2) * 80 : 0,
          dragging: Boolean(movingNodeIds?.has(edge.source) || movingNodeIds?.has(edge.target)),
        },
      }
    })
  }, [edges, focusedPaintResultKey, busyPaintKey, eraserTrail, removeEdgeById, comfyResults, movingNodeIds])

  return { decoratedSpecsById, decoratedNodes, decoratedEdges }
}
