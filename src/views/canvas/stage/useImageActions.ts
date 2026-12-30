import type { Camera } from '../graph/canvasNodeData'
import { useCallback } from 'react'
import { addEdge, type Node, type Rect } from '@xyflow/react'
import {
  api, type CanvasExpansion, type CanvasImageEdit, type CanvasLayerJob, type CanvasLayerSource,
  type CanvasMaskStroke, type CanvasPerspectiveRepair, type CanvasRegion,
} from '../../../api'
import { canvasImageEditProviders, canvasImageOptions } from '../../../providerCapabilities'
import { type CanvasLayerOutputData } from '../images/CanvasImageLayers'
import { type OcrEdit } from '../images/CanvasImageOcr'
import { type SmartEdit } from '../images/CanvasSmartEdit'
import { pickDefaultImageModel } from '../paint/canvasPaintParams'
import { type CanvasFusionCrop } from '../graph/canvasNodeData'
import { canvasPorts, canvasUploadImages } from '../graph/canvasNodePorts'
import { canvasNodePosition, canvasResultPositionBeside } from '../graph/canvasGraph'
import { type PaintNodeData } from '../graph/nodeTypes'
import { paintRequest } from '../paint/paintRequest'
import { STITCH_RESULT_GAP, IMPORTED_IMAGE_EDGE, UPLOAD_IMAGE_MINIMUM } from '../media/uploadGeometry'
import { RENDER_RESULT_WIDTH, LAYER_OUTPUT_SIZE, LAYER_OUTPUT_GAP, LAYER_EXTRACT_SIZE, EXPANSION_TASK_HEIGHT } from '../graph/canvasDefaults'
import { canvasResultPosition } from '../graph/resultLayout'
import { NODE_CATALOG } from '../graph/nodeCatalog'
import { type StageBindings } from './stageTypes'
import { type useCanvasResults } from './useCanvasResults'
import { type useNodeExecution } from './useNodeExecution'
import { type useStoryboardActions } from './useStoryboardActions'

type Options = Pick<StageBindings,
  'graphRef' | 'addCanvasFiles' | 'recordEdit' | 'setNodes' | 'setEdges' |
  'setLayerDialog' | 'pushToast' | 'providers' | 'imageProviders' | 'refreshTasks' |
  'patchNodeData' | 'reactFlow'
> &
  Pick<ReturnType<typeof useCanvasResults>, 'imagePathsByNodeRef'> &
  Pick<ReturnType<typeof useNodeExecution>, 'recordPaintTask'> &
  Pick<ReturnType<typeof useStoryboardActions>, 'revealCanvasResult'> & {
  batchOverviewExtraWidth: (nodeId: string) => number
  setPicker: StageBindings['setPicker']
}

export function useImageActions({
  graphRef, addCanvasFiles, batchOverviewExtraWidth, imagePathsByNodeRef, recordEdit, setNodes,
  setEdges, revealCanvasResult, setLayerDialog, pushToast, providers, imageProviders, recordPaintTask,
  refreshTasks, patchNodeData, setPicker, reactFlow,
}: Options) {

  const addEditedResult = useCallback((id: string, result: string, label?: string, placement?: Rect) => {
    const current = graphRef.current.nodes
    const original = current.find(node => node.id === id)
    if (!original) return
    const labels = label ? [label] : undefined
    if (placement) {
      const { x, y, width, height } = placement
      addCanvasFiles([result], { x: x + STITCH_RESULT_GAP, y }, {
        labels, alignedSize: { width: Math.max(UPLOAD_IMAGE_MINIMUM[0], width), height },
      })
      return
    }
    const gap = 40 + (original.data.kind === 'batch_gen' ? batchOverviewExtraWidth(id) : 0)
    const position = canvasResultPositionBeside(original, current, { width: IMPORTED_IMAGE_EDGE, height: IMPORTED_IMAGE_EDGE }, gap)
    addCanvasFiles([result], position, { labels })
  }, [graphRef, addCanvasFiles, batchOverviewExtraWidth])

  const addImageControl = useCallback((id: string, path?: string, camera?: Camera) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source) return
    const multipleSourceImages = canvasUploadImages(source.data).length > 1
    if (!path && !multipleSourceImages) return
    const entry = NODE_CATALOG.find(item => item.kind === (camera ? 'camera_control' : 'product_retouch'))!
    const origin = canvasNodePosition(source, current)
    const target = crypto.randomUUID()
    const outputs = imagePathsByNodeRef.current.get(id)
    const connected = !path || (!multipleSourceImages && outputs?.length === 1 && outputs[0] === path && canvasPorts(source).outputs.includes('image'))
    const size = camera ? { width: 330, height: 340 } : { width: 400, height: 536 }
    const position = path ? canvasResultPositionBeside(source, current, size, 60)
      : { x: origin.x + (source.measured?.width ?? 398) + 62, y: origin.y }
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), {
      id: target, type: 'specialistNode', selected: true, position,
      data: { kind: entry.kind, title: entry.title, subtitle: entry.subtitle, icon: entry.icon,
        ...(camera && { camera, cameraView: 'third' }),
        ...(path && !connected && { slotPaths: { image: [path] } }) },
    }])
    if (connected) setEdges(edges => addEdge({ source: id, target, type: 'removable', sourceHandle: 'image', targetHandle: 'image' }, edges))
    if (path) revealCanvasResult(source, current, position, 80, size.width, size.height)
  }, [imagePathsByNodeRef, graphRef, recordEdit, revealCanvasResult, setEdges, setNodes])

  const editLayerOutput = useCallback(
    (source: CanvasLayerSource, jobId?: string, nodeId?: string) => setLayerDialog({ source, jobId, nodeId }),
    [setLayerDialog],
  )

  const attachLayerOutput = useCallback((source: CanvasLayerSource, job: CanvasLayerJob) => {
    setLayerDialog(current => current && current.source.canvasId === source.canvasId &&
      current.source.sourceNodeId === source.sourceNodeId && current.source.sourcePath === source.sourcePath ? undefined : current)
    const current = graphRef.current.nodes
    const existing = current.find(node => {
      if (node.type !== 'layerOutputNode') return false
      const d = node.data as CanvasLayerOutputData
      return d.layerSource?.sourceNodeId === source.sourceNodeId && d.layerSource?.sourcePath === source.sourcePath
    })
    if (existing) {
      setNodes(list =>
        list.map(node =>
          node.id === existing.id
            ? {
                ...node,
                data: {
                  ...node.data,
                  layerJobId: job.id,
                  layerSettings: job.settings,
                  ...(job.compositePath ? { resultPath: job.compositePath } : {}),
                },
              }
            : node,
        ),
      )
      return
    }
    const original = current.find(node => node.id === source.sourceNodeId)
    const id = `layer-output-${job.id}`
    if (!original || current.some(node => node.id === id)) return
    const position = canvasResultPositionBeside(original, current, LAYER_OUTPUT_SIZE, LAYER_OUTPUT_GAP)
    position.y += ((original.measured?.height ?? original.height ?? LAYER_OUTPUT_SIZE.height) - LAYER_OUTPUT_SIZE.height) / 2
    const data: CanvasLayerOutputData = { layerSource: source, layerJobId: job.id, layerSettings: job.settings, layerOrigin: position }
    recordEdit()
    setNodes(list => list.some(node => node.id === id) ? list : [...list, { id, type: 'layerOutputNode', position, ...LAYER_OUTPUT_SIZE, data }])
    if (canvasPorts(original).outputs.includes('image')) {
      setEdges(list => addEdge({ source: original.id, target: id, type: 'removable', sourceHandle: 'image', targetHandle: 'image' }, list))
    }
    revealCanvasResult(original, current, position, 60, LAYER_OUTPUT_SIZE.width, LAYER_OUTPUT_SIZE.height)
    pushToast({ title: '分层已开始', body: '可在画布「图层分解」节点内查看实时进度。', tone: 'success' })
  }, [setLayerDialog, graphRef, pushToast, recordEdit, revealCanvasResult, setEdges, setNodes])

  const publishLayerOutput = useCallback((id: string, job: CanvasLayerJob) => {
    const current = graphRef.current.nodes
    const bundle = current.find(node => node.id === id)
    if (!bundle) return
    const data = bundle.data as CanvasLayerOutputData
    const paths = job.layers.map(layer => layer.path ?? null)
    const uids = job.layers.map((layer, index) => layer.uid ?? String(index))
    const previous = new Map(data.layerPaths?.map((path, index) => [data.layerUids?.[index] ?? String(index), path]))
    const resultPath = job.compositePath ?? data.resultPath
    if (
      data.layerJobId === job.id &&
      data.layerSettings &&
      resultPath === data.resultPath &&
      paths.length === previous.size &&
      paths.every((path, index) => path === previous.get(uids[index]))
    ) {
      return
    }
    setNodes(list =>
      list.map(node =>
        node.id === id
          ? {
              ...node,
              data: {
                ...node.data,
                layerJobId: job.id,
                layerSettings: job.settings,
                resultPath,
                layerPaths: paths,
                layerUids: uids,
              },
            }
          : node,
      ),
    )
  }, [graphRef, setNodes])

  const extractLayerNodes = useCallback((nodeId: string, items: { path: string; name: string }[]) => {
    if (!items.length) return
    const current = graphRef.current.nodes
    const host = current.find(node => node.id === nodeId)
    if (!host) return
    const hostData = host.data as CanvasLayerOutputData
    const base = canvasResultPositionBeside(host, current, LAYER_EXTRACT_SIZE, 80)
    const created: Node[] = items.map((item, idx) => ({
      id: crypto.randomUUID(),
      type: 'uploadNode',
      selected: idx === 0,
      position: {
        x: base.x + (idx % 2) * (LAYER_EXTRACT_SIZE.width + 36),
        y: base.y + Math.floor(idx / 2) * (LAYER_EXTRACT_SIZE.height + 36),
      },
      ...LAYER_EXTRACT_SIZE,
      data: {
        path: item.path,
        label: `${item.name}.png`,
        originalPath: hostData.layerSource?.sourcePath,
      },
    }))
    recordEdit()
    setNodes(list => [...list.map(n => ({ ...n, selected: false })), ...created])
    setEdges(list =>
      created.reduce(
        (edgesAcc, node) =>
          addEdge(
            {
              source: host.id,
              target: node.id,
              type: 'removable',
              sourceHandle: 'image',
              targetHandle: 'image',
            },
            edgesAcc,
          ),
        list,
      ),
    )
    revealCanvasResult(host, current, base, 60, LAYER_EXTRACT_SIZE.width, LAYER_EXTRACT_SIZE.height)
  }, [graphRef, recordEdit, revealCanvasResult, setEdges, setNodes])

  const addEditedImage = useCallback(async (id: string, input: CanvasImageEdit, label?: string) =>
    addEditedResult(id, await api.editCanvasImage(input), label), [addEditedResult])

  const cropUpload = useCallback((id: string, source: string, region: CanvasRegion) =>
    addEditedImage(id, { operation: 'crop', source, region }), [addEditedImage])
  const createImageMask = useCallback((id: string, source: string, strokes: CanvasMaskStroke[]) =>
    addEditedImage(id, { operation: 'protection_mask', source, strokes }, '保护蒙版.png'), [addEditedImage])
  const saveImageBrush = useCallback((id: string, result: string) =>
    addEditedResult(id, result, '画笔标注.png'), [addEditedResult])
  const eraseImageRegion = useCallback(async (id: string, source: string, strokes: CanvasMaskStroke[]) => {
    const original = graphRef.current.nodes.find(node => node.id === id)
    const paint = original?.type === 'paintNode' ? original.data as PaintNodeData : undefined
    const { selection: { providerId, model } } = canvasImageOptions(canvasImageEditProviders(providers), paint)
    if (!providerId || !model) throw new Error('请先在 API 设置添加支持图片编辑的生图模型并填写密钥')
    const result = await api.eraseCanvasRegion({ source, strokes, providerId, model })
    addEditedResult(id, result, '抹除结果.png')
  }, [graphRef, addEditedResult, providers])
  const expandImage = useCallback(async (id: string, source: string, input: CanvasExpansion) => {
    const current = graphRef.current.nodes
    const original = current.find(node => node.id === id)
    if (!original) return
    const sourceHeight = original.measured?.height ?? EXPANSION_TASK_HEIGHT
    const offsetY = Math.max(0, (sourceHeight - EXPANSION_TASK_HEIGHT) / 2)
    const position = canvasResultPosition(original, current, IMPORTED_IMAGE_EDGE, 86, RENDER_RESULT_WIDTH, offsetY)
    const paintId = crypto.randomUUID()
    const outputs = imagePathsByNodeRef.current.get(id)
    const linked = outputs?.length === 1 && outputs[0] === source && canvasPorts(original).outputs.includes('image')
    const { providerId, model, size, quality, count, margins, resolution } = input
    const extraPrompt = [input.prompt.trim(), `将图片扩展到 ${size}，沿原图边缘自然延续背景、结构和光线。保留原图的位置和主体。`]
      .filter(Boolean).join('\n\n')
    const data: PaintNodeData = {
      title: '绘画', providerId, model, size, quality, n: count, extraPrompt,
      renderResult: true, running: true, canvasExpansion: { source, initialSize: size, margins, resolution },
      referencePaths: linked ? [] : [source],
    }
    const task = await paintRequest(data, imageProviders, [], [])
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })),
      { id: paintId, type: 'paintNode', position, selected: true, data }])
    if (linked) setEdges(edges => addEdge({
      source: id, target: paintId, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable',
    }, edges))
    revealCanvasResult(original, current, position, 390, RENDER_RESULT_WIDTH, EXPANSION_TASK_HEIGHT)
    try {
      const created = await api.createTask(task)
      recordPaintTask(paintId, created.id)
      void refreshTasks()
    } catch (error) {
      patchNodeData(paintId, { expansionSubmissionError: error instanceof Error ? error.message : String(error) }, false)
    } finally {
      patchNodeData(paintId, { running: false }, false)
    }
  }, [imagePathsByNodeRef, graphRef, imageProviders, patchNodeData, recordEdit, recordPaintTask, refreshTasks, revealCanvasResult, setEdges, setNodes])

  const generateEditedImage = useCallback(async (source: { id: string; path: string }, input: OcrEdit | SmartEdit) => {
    const before = graphRef.current.nodes
    const original = before.find(node => node.id === source.id)
    if (!original) throw new Error('原图已移除，请重新选择图片')
    const { providerId, model, prompt } = input
    const smart = 'sourceSize' in input ? input : undefined
    const size = smart?.size ?? (typeof original.data.size === 'string' ? original.data.size : 'auto')
    const smartEdit = smart && { source: source.path, sourceSize: smart.sourceSize,
      aspectRatio: smart.sourceSize.width / smart.sourceSize.height, mask: smart.mask, strokes: smart.strokes }
    const data: PaintNodeData = {
      title: smart ? '智能改图' : 'OCR 改字', renderResult: true, providerId, model, size, n: 1, extraPrompt: prompt,
      ...(smart && { dreaminaCanvasResolution: smart.dreaminaCanvasResolution, paintResolution: smart.resolution, paintRatio: 'match_input', smartEdit }),
    }
    const task = await api.createTask(smart ? await paintRequest(data, imageProviders, [], []) : {
      kind: 'image2image', providerId, model, prompt, referencePaths: [source.path],
      params: { size, n: 1 },
    })
    const current = graphRef.current.nodes
    const activeSource = current.find(node => node.id === source.id)
    const position = canvasResultPosition(activeSource ?? original, activeSource ? current : before, IMPORTED_IMAGE_EDGE)
    const paintId = crypto.randomUUID()
    const canLinkOriginal = activeSource && imagePathsByNodeRef.current.get(source.id)?.length === 1
      && imagePathsByNodeRef.current.get(source.id)?.[0] === source.path && canvasPorts(activeSource).outputs.includes('image')
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })),
      { id: paintId, type: 'paintNode', position, selected: true,
        data: { ...data, providerId: task.providerId, model: task.model, lastTaskId: task.id, referencePaths: canLinkOriginal ? [] : [source.path] } }])
    if (canLinkOriginal) setEdges(edges => addEdge({
      source: source.id, target: paintId, sourceHandle: 'image', targetHandle: 'paint-input', type: 'removable',
    }, edges))
    if (activeSource) revealCanvasResult(activeSource, current, position, smartEdit ? 280 : 100, RENDER_RESULT_WIDTH,
      smartEdit ? Math.max(168, Math.min(540, RENDER_RESULT_WIDTH / smartEdit.aspectRatio)) : RENDER_RESULT_WIDTH)
    void refreshTasks()
  }, [imagePathsByNodeRef, graphRef, imageProviders, recordEdit, refreshTasks, revealCanvasResult, setEdges, setNodes])

  const addDetailRepair = useCallback((id: string, path: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source) return
    const position = canvasResultPositionBeside(source, current, { width: 420, height: 512 }, 64)
    const repairId = crypto.randomUUID()
    const entry = NODE_CATALOG.find(item => item.kind === 'local_fusion')!
    const outputs = imagePathsByNodeRef.current.get(id)
    const linked = outputs?.length === 1 && outputs[0] === path && canvasPorts(source).outputs.includes('image')
    const repair: Node = {
      id: repairId, type: 'specialistNode', position, selected: true,
      data: {
        kind: entry.kind, title: '细节修复', subtitle: entry.subtitle, icon: entry.icon,
        fusionMode: '双图细节修复',
        ...(linked ? {} : { slotPaths: { image: [path] } }),
      },
    }
    recordEdit()
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), repair])
    if (linked) setEdges(edges => addEdge({ source: id, target: repairId, sourceHandle: 'image', targetHandle: 'fusion-input', type: 'removable' }, edges))
    revealCanvasResult(source, current, position, 100, 420)
  }, [imagePathsByNodeRef, graphRef, recordEdit, revealCanvasResult, setEdges, setNodes])

  const editPaintResult = useCallback(async (id: string, path: string, repair: CanvasPerspectiveRepair) => {
    const { crop, reference } = await api.prepareCanvasPerspective(path, repair)
    const { region } = repair
    const current = graphRef.current.nodes
    const original = current.find(node => node.id === id)
    if (!original) return
    const position = canvasNodePosition(original, current)
    const x = position.x + (original.measured?.width ?? 366) + 110
    const paintId = crypto.randomUUID()
    const source = original.data as PaintNodeData
    const provider = imageProviders.find(item => item.id === source.providerId) ?? imageProviders[0]
    const edit: Node = {
      id: paintId,
      type: 'paintNode',
      position: { x, y: position.y },
      data: {
        title: '绘画',
        providerId: provider?.id ?? '',
        model: pickDefaultImageModel(provider, provider?.id === source.providerId ? source.model : undefined),
        size: '1024x1024',
        quality: source.quality,
        n: 1,
        extraPrompt: '以图 1 为待修复场景，使用图 2 的透视参考修复对应区域，保留区域外的构图和光线。',
        referencePaths: [crop, reference],
        fusionCropOrigin: { source: path, preview: crop, region } satisfies CanvasFusionCrop,
      },
      selected: true,
    }
    recordEdit()

    const fusionId = crypto.randomUUID()
    const entry = NODE_CATALOG.find(item => item.kind === 'local_fusion')!
    const fusion: Node = {
      id: fusionId,
      type: 'specialistNode',
      position: { x: x + 500, y: position.y },
      data: {
        kind: entry.kind, title: entry.title, subtitle: entry.subtitle, icon: entry.icon, note: '',
        slotPaths: { image: [path] }, region, regionSource: path, croppedPath: crop, croppedSource: path,
      },
    }
    setNodes(nodes => [...nodes.map(node => ({ ...node, selected: false })), edit, fusion])
    setEdges(edges => addEdge({
      source: paintId, target: fusionId, sourceHandle: 'image', targetHandle: 'fusion-input', type: 'removable',
    }, edges))
  }, [graphRef, imageProviders, recordEdit, setEdges, setNodes])

  const addImageRetouch = useCallback((id: string, path?: string) => addImageControl(id, path), [addImageControl])
  const addCamera = useCallback((id: string, path: string, camera: Camera) => addImageControl(id, path, camera), [addImageControl])

  const addFromPaintResult = useCallback((id: string, left: number, top: number, sourceHandle = 'image') => {
    setPicker({
      position: reactFlow.screenToFlowPosition({ x: left, y: top }),
      anchor: { x: left, y: top },
      anchored: true,
      connection: { nodeId: id, handleId: sourceHandle, type: 'source' },
    })
  }, [setPicker, reactFlow])

  return {
    cropUpload, createImageMask, eraseImageRegion, expandImage, saveImageBrush, addDetailRepair,
    editPaintResult, addFromPaintResult, addEditedResult, addCamera, addImageRetouch, editLayerOutput,
    publishLayerOutput, extractLayerNodes, generateEditedImage, attachLayerOutput,
  }
}
