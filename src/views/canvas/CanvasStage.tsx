import { useRef } from 'react'
import { attachTimeline } from './video/mediaInputs'
import { DramaOutput, dramaGraph } from './video/dramaGraph'
import { VideoOutput } from './media/videoEdit'
import { canvasResultPosition as dramaPosition } from './graph/resultLayout'
import { WorkflowRunners } from './workflow/useWorkflowRunner'
import { toggleNavPref } from '../../globalSettings'
import { Background, BackgroundVariant, ReactFlow, type Node } from '@xyflow/react'
import { api } from '../../api'
import { IconCube, IconDoc, IconKeyboard, IconImage, IconLibrary, IconLog } from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import { CanvasInitialViewportContext, MAX_CANVAS_ZOOM, MIN_CANVAS_ZOOM, shouldCullCanvasNodes } from './canvasViewport'
import { CanvasWorkflowPanel } from './workflow/CanvasWorkflowPanel'
import { CanvasLogs, CanvasShortcuts } from './CanvasToolbarPanels'
import { CanvasAgentDrawer, CanvasNetworkPopover, CanvasPromptQuickPanel } from './CanvasExtraPanels'
import { CanvasAlignmentGuides, CanvasNavDock } from './CanvasNavDock'
import { CanvasAssetLibrary } from './media/CanvasAssetLibrary'
import { CanvasImageLayers } from './images/CanvasImageLayers'
import { CanvasImagePortrait } from './images/CanvasImagePortrait'
import { CanvasLongSlices } from './images/CanvasLongSlices'
import { CanvasImageOcr } from './images/CanvasImageOcr'
import { CanvasSmartEdit } from './images/CanvasSmartEdit'
import { newCanvasPaintDefaults } from './paint/canvasPaintParams'
import { canvasFileKind, canvasUploadImages } from './graph/canvasNodePorts'
import { isCanvasImageNode, serializeCanvasGraph } from './graph/canvasGraph'
import { codexSelectionImages, orderedCodexImages } from './assistant/codexImageOrder'
import { CanvasCodex } from './assistant/CanvasCodex'
import { handleCanvasRequest } from './assistant/canvasMcpTools'
import { type PaintNodeData, type UploadNodeData } from './graph/nodeTypes'
import { paintReferenceImages } from './paint/paintRequest'
import { selectableCanvasPaths } from './graph/nodeInputs'
import { CardTargetContext } from './graph/selectionGeometry'
import { CanvasSelectionOverlay } from './graph/CanvasSelectionOverlay'
import { CanvasConnectionLine } from './graph/CanvasEdges'
import { STATUS_LABEL } from './graph/canvasDefaults'
import { extractGhostPosition } from './graph/resultLayout'
import { NODE_CATALOG } from './graph/nodeCatalog'
import { CanvasSingleCutoutStatus } from './graph/CanvasSingleCutoutStatus'
import { CanvasNodePicker } from './stage/CanvasNodePicker'
import { useAssistantWorkflow } from './stage/useAssistantWorkflow'
import { type CanvasStageProps } from './stage/stageTypes'
import { useStageGraph } from './stage/useStageGraph'
import { useStagePanels } from './stage/useStagePanels'
import { usePointerState } from './stage/usePointerState'
import { useStageDocument } from './stage/useStageDocument'
import { useStageActions } from './stage/useStageActions'
import { useStageDisplay } from './stage/useStageDisplay'
import { useStageCatalog } from './stage/useStageCatalog'
import { useStageDrag } from './stage/useStageDrag'
import { useStageGestures } from './stage/useStageGestures'
import { useStageShortcuts } from './stage/useStageShortcuts'
import '@xyflow/react/dist/style.css'
import './CanvasEditor.css'

export function CanvasStageInner(props: CanvasStageProps) {
  const reattachImage = useRef<((path: string) => void) | null>(null)
  const graphState = useStageGraph({ props })
  const panels = useStagePanels({ graphState })
  const pointerState = usePointerState()
  const documentState = useStageDocument({ props, graphState, panels, pointerState })
  const { protection } = documentState
  const actions = useStageActions({ props, graphState, panels, documentState })
  const display = useStageDisplay({
    graphState, panels, pointerState, documentState, actions,
  })
  const catalogState = useStageCatalog({ props, graphState, panels, documentState })
  const dragActions = useStageDrag({
    graphState, panels, pointerState, documentState, actions, catalogState,
  })
  const gestures = useStageGestures({
    props, graphState, panels, pointerState, documentState, dragActions,
  })
  const shortcuts = useStageShortcuts({
    graphState, panels, pointerState, documentState, actions, catalogState, dragActions, gestures,
  })

  const { visible, canvas } = props
  const {
    graphRef, refreshTasks, stageRef, imageSelection, contextHoverTimer, selectingLocalFiles,
    setImageSelection, groupCutout, topToolbar, providers, reactFlow, resolveAutoAvoid, recordEdit,
    setNodes, setEdges, initialViewportHint, nodes, measureNewNodes, onEdgesChange, snapGrid, controls,
    initialViewport, initialGraph, markViewportReady, contextMenuTarget,
    handleViewportMoveEnd, canvasGridStyle, bottomToolbar, navPrefs, showMap, addNodeOrb,
    imageProviders, ocrSource, setOcrSource, smartEditSource, setSmartEditSource, layerDialog,
    setLayerDialog, sliceSource, setSliceSource, portraitSource, setPortraitSource,
  } = graphState
  const {
    activeCodexRun, setMountWorkflow, runningNodes, runningNodePromises, workflowRunners, returning,
    showPromptQuick, setPicker, setShowWorkflows, setShowShortcuts, setShowPromptQuick, showWorkflows,
    shortcutTrigger, showShortcuts, shortcutId, logDialog, favoritesTrigger, showFavorites,
    favoritesId, shortcutRef, favoritesRef, favoritesActions, saveError, setSaveError,
    setMultiConnectTargetId, multiConnectTargetId, mountWorkflow, alignmentLines, networkOpen,
    networkProbes, setNetworkOpen, runNetworkProbe, networkProbing, agentOpen, setAgentOpen, picker,
    focusPickerPanel,
  } = panels
  const {
    eraserTrail, altDraggedIds, galleryDragGhost, altDrag, dragOverLibrary, libraryDragGhost, selectionBox,
    dragPreviewRef, galleryDropMarkerRef, galleryAnnouncement, galleryGhostRef,
  } = pointerState
  const {
    taskByIdRef, imagePathsByNodeRef, imagePathsByNode, cloneRuns, returnToWorkspace, saveGraph,
    removeEdgeById, nodeTypes, edgeTypes, canvasTasks,
  } = documentState
  const {
    triggerCanvasBatchLoop, runPaintNode, ensureUpstreamExecuted, executeChatNodeOnly,
    executePromptLlmOnly, executeReversePromptOnly, executeVideoBreakdownOnly, executeDubOnly, runChatNode, generateEditedImage,
    extractLayerNodes, attachLayerOutput, outputLongSlices, addEditedResult,
  } = actions
  const { decoratedSpecsById, decoratedNodes, decoratedEdges } = display
  const {
    directlySelected, workflowSelection, insertWorkflow, resetConnectionDrag, dragPort, dragSources,
    findCardConnection, connectionDragged, showNodePicker, onConnect, onConnectStart, onConnectEnd,
    tidyNodes, groupMembers, selectionImagePaths, addSelectionRetouch, resizeSelectionNodes,
    resolveMultiConnectTarget, commitMultiConnect, openMultiSelectionPicker, isConnectionPicker,
    pickerPlacement, catalog, spawnFromCatalog,
  } = catalogState
  const {
    hoverContextImage, canStartAltDrag,  closeFavorites, openCanvasDialog, toggleFavorites, closeShortcuts,
    insertAsset, isValidCanvasConnection, handleBeforeDelete, handleNodeDragStart, handleNodeDrag,
    handleNodeDragStop, handleSelectionDragStart, handlePaneClick, handlePaneContextMenu,
    restoreContextImage, groupImages,
  } = dragActions
  const {
    captureStageClick, releaseStagePointer, captureStageMenu,
    startCanvasPointer, moveCanvasPointer, setNearbyImageOutput,
    finishCanvasPointer, cancelCanvasPointer, selectReferenceFiles,
  } = gestures
  const { triggerShortcutAction } = shortcuts


  const {
    runCodexWorkflow,
  } = useAssistantWorkflow({
    activeCodexRun, setMountWorkflow, graphRef, runningNodes, runningNodePromises,
    triggerCanvasBatchLoop, runPaintNode, ensureUpstreamExecuted, executeChatNodeOnly,
    executePromptLlmOnly, executeReversePromptOnly, executeVideoBreakdownOnly, executeDubOnly, workflowRunners, taskByIdRef, refreshTasks,
    imagePathsByNodeRef,
  })

  function selectedMedia(node: Node) {
    return codexSelectionImages(node, codexImages(node),
      decoratedSpecsById.get(node.id)?.data.linkedImagePaths as string[] | undefined)
  }

  function codexImages(node: Node) {
    const videos = selectableCanvasPaths(node,imagePathsByNode,'video')
    if (videos.length) {
      const paths = [...canvasUploadImages(node.data).map(item=>item.path),...videos]
      const picked = (node.data.uploadSelection as string[] | undefined)?.filter(p=>paths.includes(p))
      return {paths,picked}
    }
    if (node.type === 'group') {
      const paths = decoratedSpecsById.get(node.id)?.data.groupImages as string[] | undefined
      return { paths: (paths ?? []).filter(path => canvasFileKind(path) === 'image') }
    }
    if (node.type === 'uploadNode' || node.type === 'assetNode') {
      const data = node.data as UploadNodeData
      const batch = data.cloneBatch?.finishedAt === undefined && cloneRuns.batches.get(node.id)
      const paths = batch
        ? batch.rows.flatMap(row => row.paths).filter(path => canvasFileKind(path) === 'image')
        : canvasUploadImages(node.data).map(item => item.path)
      if (paths.length > 1) {
        const picked = (data.uploadSelection ?? paths.slice(0, 1)).filter(path => paths.includes(path))
        return { paths, picked }
      }
    }
    return { paths: (imagePathsByNode.get(node.id) ?? []).filter(path => canvasFileKind(path) === 'image') }
  }

  return (
    <div className="canvas-fullscreen" ref={stageRef} inert={returning} tabIndex={0} aria-label="画布编辑器"
      data-erasing={eraserTrail ? 'true' : undefined}
      data-alt-dragging={altDraggedIds ? 'true' : undefined}
      data-gallery-extracting={galleryDragGhost ? 'true' : undefined}
      onPointerDownCapture={startCanvasPointer}
      onPointerOverCapture={hoverContextImage}
      onMouseDownCapture={event => {
        if (altDrag.current || (event.altKey && (event.button === 0 || event.button === 2)
          && event.target instanceof Element && canStartAltDrag(event.target))) {
          event.preventDefault()
          event.stopPropagation()
        }
      }}
      onClickCapture={captureStageClick}
      onPointerMove={moveCanvasPointer}
      onPointerLeave={() => {
        window.clearTimeout(contextHoverTimer.current)
        setNearbyImageOutput(null)
      }}
      onPointerUp={finishCanvasPointer} onPointerCancel={cancelCanvasPointer}
      onLostPointerCapture={releaseStagePointer}
      onContextMenuCapture={captureStageMenu}>
      {imageSelection && <div className="canvas-image-pick-toolbar">
        <span role="status">已选 {imageSelection.paths.length} {imageSelection.media === 'image' ? '张' : '项'}</span>
        <small>点击{imageSelection.media === 'image' ? '图片' : '素材'}添加 · 再次点击取消</small>
        <button type="button" className="btn small" disabled={selectingLocalFiles} onClick={() => void selectReferenceFiles()}>
          {imageSelection.media === 'image' ? '从本机选图' : imageSelection.media === 'video' ? '从本机选视频' : imageSelection.media === 'audio' ? '从本机选音频' : '从本机选素材'}
        </button>
        <button type="button" className="btn small primary" onClick={() => {
          imageSelection.apply(imageSelection.paths)
          setImageSelection(undefined)
        }}>完成选择</button>
        <button type="button" className="canvas-image-pick-close" aria-label={imageSelection.media === 'image' ? '取消选择图片' : '取消选择素材'}
          title={imageSelection.media === 'image' ? '取消选择图片' : '取消选择素材'}
          onClick={() => setImageSelection(undefined)}>×</button>
      </div>}
      {groupCutout?.single ? <CanvasSingleCutoutStatus startedAt={groupCutout.startedAt} preparing={groupCutout.processed === undefined} /> : groupCutout && <div className="canvas-group-cutout-status" role="status">
        <div>
          <strong>{groupCutout.processed === undefined ? '准备本地抠图模型' : '正在批量去背景'}</strong>
          <small>共 {groupCutout.total} 张图片 · 保留原图</small>
        </div>
        <progress aria-label="去背景处理进度" max={groupCutout.total} value={groupCutout.processed} />
      </div>}
      <div className="canvas-floating-top" ref={topToolbar}>
        <div className="row">
          <button
            type="button"
            className="top-pill-btn"
            onClick={() => void returnToWorkspace()}
          >
            ← 返回画布列表
          </button>
        </div>

        <div className="canvas-top-right-stack">
          <div className="row canvas-toolbar-actions" role="group" aria-label="画布工具">
            {visible && !returning && <CanvasCodex runWorkflow={runCodexWorkflow} id={canvas.id} title={canvas.title}
              reattachImage={reattachImage}
              selectedImages={orderedCodexImages(directlySelected, nodes, selectedMedia)}
              handle={(request, confirm) => {
                const stage = stageRef.current
                if (!stage || stage.closest('[hidden]') || useWorkbench.getState().tab !== 'canvas') throw Error('画布已切换')
                return handleCanvasRequest(request, {
                  id: canvas.id, title: canvas.title, providers, graph: graphRef.current, confirm,
                  catalog: NODE_CATALOG,
                  images: node => codexImages(node).paths.filter(p=>canvasFileKind(p)==='image'),
                  referenceCount: node => paintReferenceImages(node.data as PaintNodeData,
                    decoratedSpecsById.get(node.id)?.data.linkedImagePaths as string[] | undefined).length,
                  status: id => useWorkbench.getState().tasksById[id]?.status,
                  place: () => {
                    const rect = stage.getBoundingClientRect()
                    const center = reactFlow.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 })
                    return resolveAutoAvoid({ x: center.x - 160, y: center.y - 130 }, { width: 320, height: 260 }, graphRef.current.nodes)
                  },
                  commit: graph => {
                    recordEdit()
                    graphRef.current = graph
                    setNodes(graph.nodes)
                    setEdges(graph.edges)
                  },
                })
              }}
              run={node => {
                if (node.type === 'chatNode') void runChatNode(node.id)
                else void runPaintNode(node.id)
              }} />}
            <button
              type="button"
              className={`top-pill-btn ${showPromptQuick ? 'primary-tint' : ''}`}
              aria-expanded={showPromptQuick}
              onClick={() => {
                setPicker(null)
                setShowWorkflows(false)
                setShowShortcuts(false)
                closeFavorites()
                setShowPromptQuick((open) => !open)
              }}
            >
              <IconDoc size={15} /> 提示词
            </button>
            <button
              type="button"
              className={`top-pill-btn ${showWorkflows ? 'primary-tint' : ''}`}
              aria-expanded={showWorkflows}
              onClick={() => {
                setShowPromptQuick(false)
                setShowShortcuts(false)
                closeFavorites()
                setShowWorkflows((open) => !open)
              }}
            >
              <IconCube size={16} /> 工作流
            </button>
            <button
              type="button"
              ref={shortcutTrigger}
              className={`top-pill-btn ${showShortcuts ? 'primary-tint' : ''}`}
              aria-expanded={showShortcuts}
              aria-controls={showShortcuts ? shortcutId : undefined}
              onClick={() => {
                setPicker(null)
                setShowPromptQuick(false)
                setShowWorkflows(false)
                closeFavorites()
                setShowShortcuts((open) => !open)
              }}
            >
              <IconKeyboard /> 快捷键
            </button>
            <button
              type="button"
              className="top-pill-btn"
              aria-haspopup="dialog"
              onClick={() => {
                setShowPromptQuick(false)
                openCanvasDialog(logDialog.current)
              }}
            >
              <IconLog /> 日志
            </button>
            <button
              type="button"
              ref={favoritesTrigger}
              className={`top-pill-btn ${showFavorites ? 'canvas-library-active' : ''}`}
              aria-expanded={showFavorites}
              aria-controls={showFavorites ? favoritesId : undefined}
              onClick={() => {
                setShowPromptQuick(false)
                toggleFavorites()
              }}
            >
              <IconLibrary /> 收藏库
            </button>
          </div>
        </div>
        {showPromptQuick && (
          <CanvasPromptQuickPanel
            onClose={() => setShowPromptQuick(false)}
            onInsertPromptNode={(title, body) => {
              const center = reactFlow.screenToFlowPosition({
                x: window.innerWidth * 0.5,
                y: window.innerHeight * 0.45,
              })
              recordEdit()
              const id = `prompt-${Date.now()}`
              setNodes((curr) => [
                ...curr.map((n) => (n.selected ? { ...n, selected: false } : n)),
                {
                  id,
                  type: 'promptNode',
                  position: center,
                  selected: true,
                  data: { text: body, title },
                },
              ])
            }}
          />
        )}
        {showShortcuts && (
          <CanvasShortcuts
            panelRef={shortcutRef}
            id={shortcutId}
            onClose={closeShortcuts}
            onTrigger={triggerShortcutAction}
          />
        )}
        {showFavorites && <CanvasAssetLibrary panelRef={favoritesRef} actionsRef={favoritesActions} id={favoritesId}
          onClose={closeFavorites} onInsert={insertAsset} dragOver={dragOverLibrary} dropScope={libraryDragGhost?.dropScope} />}
      </div>
      {!saveError && protection.failed.length > 0 && <div className="canvas-save-error workspace-error" role="alert"
        title={protection.failed.join('\n')}>
        {protection.missing.length === protection.failed.length
          ? `${protection.missing.length} 张图片找不到原文件`
          : `${protection.failed.length} 张图片未保存副本 · ${protection.reason}`}
        <button className="btn small" disabled={protection.busy} onClick={protection.retry}>重新检查</button>
        {protection.missing.length > 0 && <button className="btn small" disabled={protection.busy}
          onClick={() => void protection.relink()}>按文件名批量关联</button>}
      </div>}
      {saveError && <div className="canvas-save-error workspace-error" role="alert">
        画布保存失败。{saveError}
        <button type="button" className="btn small"
          onClick={() => {
            const json = serializeCanvasGraph(graphRef.current.nodes, graphRef.current.edges)
            void saveGraph(json).then(() => setSaveError(''), (err) => setSaveError(String(err)))
          }}>
          重试保存
        </button>
      </div>}
      {showWorkflows && workflowSelection && <CanvasWorkflowPanel
        selectedGraph={workflowSelection.graphJson}
        selectedCount={workflowSelection.count}
        onInsert={insertWorkflow}
        onClose={() => setShowWorkflows(false)}
      />}

      {/* 主画布舞台（双击空白处直接弹出图1 的 20 种节点选择器） */}
      <div
        className="canvas-stage-full"
        onPointerDownCapture={resetConnectionDrag}
        onPointerMoveCapture={event => {
          if (!dragPort.current) return
          const match = findCardConnection(dragPort.current, event.clientX, event.clientY)
          setMultiConnectTargetId(match?.id ?? null)
        }}
        onClickCapture={event => {
          if (event.detail !== 0 && connectionDragged.current) {
            event.stopPropagation()
            return
          }
          if (!reattachImage.current || event.button !== 0 || event.altKey || !(event.target instanceof Element)) return
          const target = event.target
          const id = target.closest<HTMLElement>('.react-flow__node')?.dataset.id
          const node = id && nodes.find(item => item.id === id)
          if (!node || (node.selected && (event.ctrlKey || event.metaKey || event.shiftKey))) return
          const media = target.closest<HTMLElement>('[data-canvas-image], [data-preview-path], [data-upload-tile-path], [data-original-image]')?.dataset
          if (!media && target.closest('button, input, textarea, select, .react-flow__handle')) return
          const { paths } = selectedMedia(node)
          const path = media?.canvasImage ?? media?.previewPath ?? media?.uploadTilePath ?? media?.originalImage
            ?? (paths.length === 1 ? paths[0] : undefined)
          if (path && paths.includes(path)) reattachImage.current(path)
        }}
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement
          if (target.classList.contains('react-flow__pane') || target.classList.contains('react-flow__renderer')) {
            showNodePicker({ x: e.clientX, y: e.clientY })
          }
        }}
      >
        <CardTargetContext value={{ snapped: multiConnectTargetId !== null, sources: dragSources }}>
        <CanvasInitialViewportContext value={initialViewportHint}>
        <DramaOutput value={async (id, delivery, signal, report) => {
          const current = graphRef.current.nodes
          const source = current.find(n => n.id === id)
          if (!source) throw Error('短剧节点已移除')
          if (delivery.automatic && activeCodexRun.current) throw Error('已有工作流正在运行')
          const graph = dramaGraph(delivery, dramaPosition(source, current, 460, 86, 1600))
          signal.throwIfAborted()
          recordEdit()
          setNodes(previous => [...previous, ...graph.nodes])
          setEdges(previous => attachTimeline(previous, id, graph))
          if (delivery.automatic) {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
            await runCodexWorkflow(graph.nodes, signal, report)
          }
        }}>
        <WorkflowRunners value={workflowRunners}>
        <VideoOutput value={(id, event) => {
          const current = graphRef.current.nodes
          const source = current.find(node => node.id === id)
          if (!source) return
          if ('paths' in event) {
            documentState.addCanvasFiles(event.paths, dramaPosition(source, current, 624, 86, 624), {
              labels: event.labels, groupUploads: event.paths.length > 1,
            })
          } else if ('order' in event) {
            recordEdit()
            setNodes(nodes => {
              const levels = nodes.map(n => n.zIndex ?? 0)
              const zIndex = event.order === 'front' ? Math.max(...levels) + 1 : Math.min(...levels) - 1
              return nodes.map(n => n.id === id ? { ...n, zIndex } : n)
            })
          } else documentState.patchNodeData(id, event)
        }}>
        <ReactFlow
          onlyRenderVisibleElements={!mountWorkflow && shouldCullCanvasNodes(decoratedNodes)}
          nodes={decoratedNodes}
          edges={decoratedEdges}
          onNodesChange={measureNewNodes}
          onEdgesChange={onEdgesChange}
          onEdgeClick={(event, edge) => {
            if (event.button === 0 && !event.ctrlKey && !event.shiftKey && !event.metaKey && !event.altKey) {
              removeEdgeById(edge.id)
            }
          }}
          onConnect={onConnect}
          onConnectStart={onConnectStart}
          onConnectEnd={onConnectEnd}
          connectionLineComponent={CanvasConnectionLine}
          connectionRadius={0}
          isValidConnection={isValidCanvasConnection}
          onBeforeDelete={handleBeforeDelete}
          onNodeDragStart={handleNodeDragStart}
          onNodeDrag={handleNodeDrag}
          onNodeDragStop={handleNodeDragStop}
          onSelectionDragStart={handleSelectionDragStart}
          onPaneClick={handlePaneClick}
          onPaneContextMenu={handlePaneContextMenu}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          selectionKeyCode={null}
          multiSelectionKeyCode={['Shift', 'Control', 'Meta']}
          deleteKeyCode={null}
          edgesReconnectable={false}
          proOptions={{ hideAttribution: true }}
          minZoom={MIN_CANVAS_ZOOM}
          maxZoom={MAX_CANVAS_ZOOM}
          snapToGrid={snapGrid}
          panActivationKeyCode={null}
          zoomOnScroll={!controls.wheelPan}
          snapGrid={[controls.gap, controls.gap]}
          zoomOnDoubleClick={false}
          defaultViewport={initialViewport}
          fitView={!initialViewport && initialGraph.nodes.length > 0}
          onInit={() => markViewportReady()}
          onViewportChange={viewport => {
            window.clearTimeout(contextHoverTimer.current)
            if (contextMenuTarget.current) restoreContextImage()
            markViewportReady(viewport)
          }}
          onMoveEnd={handleViewportMoveEnd}
          fitViewOptions={{ maxZoom: 1 }}
        >
          <Background
            gap={controls.gap}
            size={controls.dot}
            variant={canvasGridStyle === 'lines' ? BackgroundVariant.Lines : BackgroundVariant.Dots}
            color="var(--canvas-grid-color, #dedede)"
          />
          <CanvasAlignmentGuides lines={alignmentLines} />
          <CanvasNavDock
            dockRef={bottomToolbar}
            prefs={navPrefs}
            minZoom={MIN_CANVAS_ZOOM}
            maxZoom={MAX_CANVAS_ZOOM}
            selectedCount={nodes.filter((n) => n.selected && !n.parentId).length}
            networkOpen={networkOpen}
            networkTone={
              (() => {
                const ready = providers.filter((p) => (p.transport === 'http' && p.hasKey) || p.transport !== 'http')
                if (ready.length === 0) return 'idle'
                const vals = Object.values(networkProbes)
                if (vals.length > 0 && vals.some((v) => v.status === 'warn')) return 'warn'
                return 'ok'
              })()
            }
            networkTitle={
              (() => {
                const ready = providers.filter((p) => (p.transport === 'http' && p.hasKey) || p.transport !== 'http')
                if (ready.length === 0) return '未配置可用服务（点击打开网络监测）'
                const vals = Object.values(networkProbes)
                const warn = vals.some((v) => v.status === 'warn')
                return `${warn ? '部分服务异常' : '服务正常'} · ${ready[0].name}（点击打开网络监测）`
              })()
            }
            onTogglePref={toggleNavPref}
            onFitView={() => void reactFlow.fitView({ padding: 0.14, duration: 260, maxZoom: 1 })}
            onTidySelected={tidyNodes}
            onToggleNetwork={() => {
              setNetworkOpen((v) => {
                const next = !v
                if (next && Object.keys(networkProbes).length === 0) void runNetworkProbe()
                return next
              })
            }}
          />
          {groupMembers.length >= 2 && !selectionBox && (
            <CanvasSelectionOverlay
              nodes={groupMembers}
              imagePaths={selectionImagePaths}
              canFold={groupMembers.every(node => isCanvasImageNode(node, imagePathsByNode))}
              onArrange={tidyNodes}
              onGroup={() => groupImages(false)}
              onFold={() => groupImages(true)}
              onRetouch={addSelectionRetouch}
              onDownload={() => { if (selectionImagePaths.length) void api.saveCanvasFiles(selectionImagePaths) }}
              onResizeStart={() => recordEdit()}
              onResizeSelection={resizeSelectionNodes}
              onResolveMultiConnect={resolveMultiConnectTarget}
              onHoverMultiConnectTarget={setMultiConnectTargetId}
              onCommitMultiConnect={commitMultiConnect}
              onOpenMultiPicker={openMultiSelectionPicker}
            />
          )}
        </ReactFlow>
        </VideoOutput>
        </WorkflowRunners>
        </DramaOutput>
        </CanvasInitialViewportContext>
        </CardTargetContext>

        {networkOpen && (
          <CanvasNetworkPopover
            aboveMap={showMap}
            probes={networkProbes}
            probing={networkProbing}
            onProbeAll={() => void runNetworkProbe()}
            onClose={() => setNetworkOpen(false)}
          />
        )}

        {/* 右下角：绿色小美精灵悬浮球（打开画布 Agent 助手） */}
        <button
          type="button"
          className="xiaomei-mascot-orb"
          ref={addNodeOrb}
          title="打开画布 Agent 助手（或双击空白处添加节点）"
          aria-label="打开画布 Agent 助手"
          aria-expanded={agentOpen}
          onClick={() => setAgentOpen((open) => !open)}
        >
          <span className="orb-eyes">
            <i />
            <i />
          </span>
        </button>
        {agentOpen && (
          <CanvasAgentDrawer
            canvasTitle={canvas.title}
            selectedContext={{
              texts: nodes
                .filter((n) => n.selected)
                .map((n) => String(n.data.text ?? n.data.outputText ?? n.data.prompt ?? '').trim())
                .filter(Boolean),
              images: nodes
                .filter((n) => n.selected)
                .flatMap((n) => imagePathsByNode.get(n.id) ?? []),
            }}
            onOpenNodePicker={() => showNodePicker()}
            onInsertPromptNode={(title, body) => {
              const center = reactFlow.screenToFlowPosition({
                x: window.innerWidth * 0.45,
                y: window.innerHeight * 0.45,
              })
              const pos = resolveAutoAvoid(center, { width: 320, height: 220 }, graphRef.current.nodes)
              recordEdit()
              setNodes((curr) => [
                ...curr.map((n) => (n.selected ? { ...n, selected: false } : n)),
                {
                  id: `prompt-${Date.now()}`,
                  type: 'promptNode',
                  position: pos,
                  selected: true,
                  data: { text: body, title },
                },
              ])
            }}
            onInsertPaintNode={(prompt) => {
              const center = reactFlow.screenToFlowPosition({
                x: window.innerWidth * 0.48,
                y: window.innerHeight * 0.48,
              })
              const pos = resolveAutoAvoid(center, { width: 360, height: 280 }, graphRef.current.nodes)
              const defaults = newCanvasPaintDefaults(imageProviders[0])
              recordEdit()
              setNodes((curr) => [
                ...curr.map((n) => (n.selected ? { ...n, selected: false } : n)),
                {
                  id: `paint-${Date.now()}`,
                  type: 'paintNode',
                  position: pos,
                  selected: true,
                  data: {
                    prompt,
                    ...defaults,
                    n: 1,
                    refPaths: [],
                  },
                },
              ])
            }}
            onClose={() => setAgentOpen(false)}
          />
        )}
      </div>
      {selectionBox && <div className="canvas-gesture-selection" style={{
        left: selectionBox.x, top: selectionBox.y, width: selectionBox.width, height: selectionBox.height,
      }} />}
      {eraserTrail && eraserTrail.points.length > 0 && (() => {
        const polylinePoints = eraserTrail.points.map((pt) => `${pt.x},${pt.y}`).join(' ')
        const tip = eraserTrail.points[eraserTrail.points.length - 1]
        const hitCount = eraserTrail.hitIds.length
        return (
          <div className="canvas-eraser-layer" aria-hidden="true">
            <svg className="canvas-eraser-svg">
              {eraserTrail.points.length >= 2 && (
                <>
                  <polyline className="canvas-eraser-glow" points={polylinePoints} />
                  <polyline className="canvas-eraser-line" points={polylinePoints} />
                </>
              )}
              <circle className="canvas-eraser-tip" cx={tip.x} cy={tip.y} r={4.5} />
            </svg>
            {hitCount > 0 && (
              <span
                className="canvas-eraser-badge"
                style={{ transform: `translate3d(${tip.x + 14}px, ${tip.y - 12}px, 0)` }}
              >
                断开 {hitCount} 条连线
              </span>
            )}
          </div>
        )
      })()}
      {libraryDragGhost && (
        <div
          ref={dragPreviewRef}
          className={`canvas-gallery-extract-ghost${libraryDragGhost.ready ? ' is-ready' : ''}`}
          style={{ left: 0, top: 0, transform: `translate3d(${libraryDragGhost.x}px, ${libraryDragGhost.y}px, 0)` }}
          aria-live="polite"
        >
          <div className="canvas-gallery-extract-thumb">
            {libraryDragGhost.previewUrl ? <img src={libraryDragGhost.previewUrl} alt="" draggable={false} /> : <IconImage size={20} />}
          </div>
          <span className="canvas-gallery-extract-tip">
            {libraryDragGhost.source === 'library'
              ? (libraryDragGhost.dropLabel ? `松开移到「${libraryDragGhost.dropLabel}」` : libraryDragGhost.ready ? '松开添加到画布' : '拖入画布添加')
              : (libraryDragGhost.ready ? '松开保存到收藏库' : '拖到右侧收藏库保存')}
          </span>
        </div>
      )}
      <div ref={galleryDropMarkerRef} className="canvas-gallery-drop-marker" aria-hidden="true" />
      <p className="canvas-upload-sr-only" role="status" aria-live="polite">{galleryAnnouncement}</p>
      {galleryDragGhost && (() => {
        const preview = useWorkbench.getState().canvasPreviewCache[galleryDragGhost.leadPath]?.url
          ?? useWorkbench.getState().imageCache[galleryDragGhost.leadPath]
        const isActionReady = galleryDragGhost.outsideSource || galleryDragGhost.reorderTarget !== null
        const tipText = galleryDragGhost.outsideSource
          ? (galleryDragGhost.count > 1 ? `松开移出 ${galleryDragGhost.count} 张` : '松开移出为独立节点')
          : galleryDragGhost.reorderTarget !== null
            ? (galleryDragGhost.count > 1
                ? `松开将 ${galleryDragGhost.count} 张移至第 ${galleryDragGhost.reorderTarget} 位`
                : `松开移至第 ${galleryDragGhost.reorderTarget} 位`)
            : galleryDragGhost.canReorder
              ? '拖动排序 · 拖出容器移出'
              : '拖出容器移出'
        return (
          <div
            ref={galleryGhostRef}
            className={`canvas-gallery-extract-ghost${isActionReady ? ' is-ready' : ''}`}
            style={{ left: 0, top: 0, transform: extractGhostPosition(galleryDragGhost.x, galleryDragGhost.y) }}
            aria-live="polite"
          >
            <div className="canvas-gallery-extract-thumb">
              {preview ? <img src={preview} alt="" draggable={false} /> : <IconImage size={20} />}
              {galleryDragGhost.count > 1 && <span className="canvas-gallery-extract-count">{galleryDragGhost.count}</span>}
            </div>
            <span className="canvas-gallery-extract-tip">{tipText}</span>
          </div>
        )
      })()}

      {ocrSource && nodes.some(node => node.id === ocrSource.id && !node.hidden) && <CanvasImageOcr
        key={`${ocrSource.id}:${ocrSource.path}`} id={ocrSource.id} path={ocrSource.path}
        preferred={nodes.find(node => node.id === ocrSource.id)?.data as PaintNodeData | undefined}
        onClose={() => { setOcrSource(current => current === ocrSource ? undefined : current); stageRef.current?.focus({ preventScroll: true }) }}
        onGenerate={input => generateEditedImage(ocrSource, input)} />}
      {smartEditSource && <CanvasSmartEdit key={`${smartEditSource.id}:${smartEditSource.path}`} path={smartEditSource.path}
        initialPrompt={smartEditSource.initialPrompt}
        preferred={nodes.find(node => node.id === smartEditSource.id)?.data as PaintNodeData | undefined}
        onClose={() => setSmartEditSource(undefined)} onSubmit={input => generateEditedImage(smartEditSource, input)} />}
      {layerDialog && (
        <CanvasImageLayers
          key={`${layerDialog.source.sourceNodeId}:${layerDialog.jobId ?? ''}`}
          source={layerDialog.source}
          jobId={layerDialog.jobId}
          nodeId={layerDialog.nodeId}
          onExtractLayerNodes={extractLayerNodes}
          onAccepted={attachLayerOutput}
          onClose={() => setLayerDialog(undefined)}
        />
      )}
      {sliceSource && <CanvasLongSlices path={sliceSource.path} onClose={() => setSliceSource(undefined)}
        onOutput={(paths, grouped) => outputLongSlices(sliceSource.id, paths, grouped)} />}
      {portraitSource && <CanvasImagePortrait key={`${portraitSource.id}:${portraitSource.path}`} path={portraitSource.path}
        onClose={() => { setPortraitSource(undefined); stageRef.current?.focus({ preventScroll: true }) }}
        onOutput={savedPath => {
          documentState.patchNodeData(portraitSource.id, { resultSource: portraitSource.path, resultPath: savedPath })
          addEditedResult(portraitSource.id, savedPath)
        }} />}

      {picker && (
        <CanvasNodePicker
          catalog={catalog}
          isConnectionPicker={isConnectionPicker}
          placement={pickerPlacement}
          stageRef={stageRef}
          panelRef={focusPickerPanel}
          onSelect={spawnFromCatalog}
          onClose={() => {
            setPicker(null)
            stageRef.current?.focus({ preventScroll: true })
          }}
        />
      )}

      <CanvasLogs dialogRef={logDialog} tasks={canvasTasks} providers={providers} statusLabels={STATUS_LABEL} />
    </div>
  )
}
