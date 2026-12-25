import { useCallback, useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { type Edge, type Node } from '@xyflow/react'
import { type CanvasChatStreamEvent, type Task } from '../../../types'
import { chatReplyText, splitStreamingThinkContent } from '../chat/canvasChatUtils'
import { type ConnectedInputs } from '../graph/CanvasNodeTools'
import { shotOutput } from '../video/videoBreakdownModel'
import { cameraPrompt, type Camera, type CanvasFusionCrop, type Table } from '../graph/canvasNodeData'
import { canvasFileKind, canvasUploadImages, canvasUploadOutput, portType } from '../graph/canvasNodePorts'
import { type ScreenInputEdge } from '../graph/canvasGraph'
import { type ChatNodeData, type PromptNodeData } from '../graph/nodeTypes'
import { guardPrompt } from '../paint/paintRequest'
import { linkedOutputImages } from '../batch/batchOutputs'
import { type StageBindings } from './stageTypes'
import { type useCanvasResults } from './useCanvasResults'

type Options = Pick<StageBindings,
  'graphRef' | 'chatStreamBuffersRef' | 'patchNodeData'
> &
  Pick<ReturnType<typeof useCanvasResults>, 'imagePathsByNodeRef' | 'taskByIdRef'>

export function useUpstreamInputs({
  graphRef, imagePathsByNodeRef, taskByIdRef, chatStreamBuffersRef, patchNodeData,
}: Options) {

  const collectUpstreamFrom = useCallback(
    (
      targetId: string,
      sourceNodes: Node[],
      sourceEdges: Edge[],
      pathsByNode: Map<string, string[]>,
      tasksMap: Map<string, Task>,
      nodeById?: Map<string, Node>,
      incomingByTarget?: Map<string, Edge[]>,
      excludeSource?: string,
    ) => {
      const incoming = (incomingByTarget
        ? incomingByTarget.get(targetId) ?? []
        : sourceEdges.filter((e) => e.target === targetId))
        .filter((e) => e.source !== excludeSource)
      const target = nodeById ? nodeById.get(targetId) : sourceNodes.find(node => node.id === targetId)
      const renderResult = target?.data.renderResult
      const comparisonInputs: string[] | undefined = target?.data.kind === 'compare_slider' ? [] : undefined
      const promptParts: string[] = []
      const imagePaths: string[] = []
      const connected: ConnectedInputs = {}
      const linkedCrops: Record<string, CanvasFusionCrop> = {}
      const append = (port: string, paths: string[]) => {
        if (!paths.length) return
        connected[port] = [...new Set([...(connected[port] ?? []), ...paths])]
      }

      for (const edge of incoming) {
        const snapshot = (edge as ScreenInputEdge).screenInputPath
        if (snapshot && (target?.type === 'paintNode' || target?.type === 'chatNode' || (target?.type === 'specialistNode' &&
            ['batch_gen','product_retouch','one_click_clone'].includes(String(target.data.kind)) && portType(edge.targetHandle) === 'image'))) {
          imagePaths.push(snapshot)
          append(target.type === 'specialistNode' ? edge.targetHandle! : 'image', [snapshot])
          append('visual', [snapshot])
          continue
        }
        if (edge.sourceHandle === 'archive' || edge.targetHandle === 'archive') continue
        const src = nodeById ? nodeById.get(edge.source) : sourceNodes.find((n) => n.id === edge.source)
        if (!src) continue
        // Result links identify the source card. The composer keeps the submitted reference images.
        if (target?.data.cloneBatch && src.data.kind === 'one_click_clone') continue
        if (target?.data.retouchRunId && src.data.kind === 'product_retouch') continue
        if (renderResult && (src.data.kind === 'ai_render' || src.data.kind === 'local_fusion'
          || target?.data.comfyOutcome && src.data.kind === 'comfy_flow')) continue
        const sourcePort = portType(edge.sourceHandle) ?? 'image'
        const targetPort = edge.targetHandle === 'media' || edge.targetHandle === 'table'
          || edge.targetHandle === 'video-input' || edge.targetHandle === 'paint-input'
          || edge.targetHandle === 'prompt-input' || edge.targetHandle === 'chat-input'
          || edge.targetHandle === 'fusion-input'
          ? (sourcePort === 'mixed' ? 'image' : sourcePort) : edge.targetHandle ?? (sourcePort === 'mixed' ? 'image' : sourcePort)
        if (sourcePort === 'image' || sourcePort === 'mixed') {
          const kind = src.data.kind
          const forwarded = linkedOutputImages(src, target, sourceNodes, sourceEdges, pathsByNode)
          imagePaths.push(...forwarded)
          if (target?.data.kind === 'video' && (src.data.videoFrameSlot === 'first' || src.data.videoFrameSlot === 'last')) {
            append('frame:' + src.data.videoFrameSlot, forwarded.slice(0, 1))
          }
          if (comparisonInputs && forwarded.length) {
            comparisonInputs.push(forwarded[0])
            // Keep the selected image first, then allow a single gallery to supply both slots.
            if (src.type === 'uploadNode' || src.type === 'assetNode') {
              imagePaths.push(...canvasUploadImages(src.data).map(item => item.path))
            }
          }
          if (target?.data.kind === 'local_fusion' && edge.targetHandle === 'fusion-input') {
            if (src.data.fusionCropOrigin) {
              append('image:patch', forwarded)
            } else {
              append('image', forwarded)
            }
          } else {
            append(targetPort, forwarded)
          }
          append('visual', forwarded)
          if (target?.data.kind === 'local_fusion' && (targetPort === 'image:patch' || edge.targetHandle === 'fusion-input') && src.data.fusionCropOrigin) {
            const crop = src.data.fusionCropOrigin as CanvasFusionCrop
            const task = tasksMap.get(String(src.data.lastTaskId ?? ''))
            if (task?.referencePaths.includes(crop.preview)) {
              for (const path of forwarded) {
                if (task.resultPaths.includes(path)) linkedCrops[path] = crop
              }
            }
          }
          if (kind === 'camera_control') promptParts.push(cameraPrompt(src.data.camera as Camera | undefined))
          if (kind === 'product_guard') promptParts.push(guardPrompt(src))
          if (kind === 'expert_team') {
            const expert = src.data as ChatNodeData
            if (expert.outputText) promptParts.push(expert.outputText)
          }
        }
        if (sourcePort === 'audio' || sourcePort === 'file' || sourcePort === 'video') {
          const path = src.type === 'uploadNode' || src.type === 'assetNode'
            ? canvasUploadOutput(src.data, sourcePort) : src.data.resultPath ?? src.data.path
          if (typeof path === 'string' && canvasFileKind(path) === sourcePort) {
            append(targetPort, [path])
            if (sourcePort === 'video') append('visual', [path])
          }
        }
        if (src.type === 'promptNode') {
          const t = String((src.data as PromptNodeData).text ?? '').trim()
          if (t) promptParts.push(t)
        } else if (src.type === 'specialistNode') {
          if (sourcePort !== 'prompt' && sourcePort !== 'mixed') continue
          const note = String(src.data.outputText ?? src.data.note ?? '').trim()
          if (src.data.kind === 'camera_control') promptParts.push(cameraPrompt(src.data.camera as Camera | undefined))
          else if (src.data.kind === 'product_guard') promptParts.push(guardPrompt(src))
          else if (src.data.kind === 'multi_table' || src.data.kind === 'video_breakdown') {
            const output = shotOutput(src.data.kind, src.data.table as Table | undefined, note, edge.sourceHandle)
            if (output) promptParts.push(output)
          } else if (note) promptParts.push(note)
        } else if (src.type === 'chatNode') {
          const cData = src.data as ChatNodeData
          const out = chatReplyText(String(cData.outputText || '')).trim()
          if (out) promptParts.push(out)
        }
      }
      if (target?.data.kind === 'local_fusion') {
        const allImages = connected.image ?? []
        if (!(connected['image:patch']?.length) && allImages.length > 1) {
          connected['image:patch'] = allImages.slice(1)
        }
      }
      const paths = comparisonInputs && comparisonInputs.length >= 2
        ? comparisonInputs.slice(0, 2) : [...new Set(imagePaths)]
      return { promptParts: [...new Set(promptParts)], imagePaths: paths, connected, linkedCrops }
    },
    [],
  )

  const collectUpstreamForNode = useCallback(
    (targetId: string, excludeSource?: string) => {
      const { nodes: currentNodes, edges: currentEdges } = graphRef.current
      return collectUpstreamFrom(
        targetId,
        currentNodes,
        currentEdges,
        imagePathsByNodeRef.current,
        taskByIdRef.current,
        undefined,
        undefined,
        excludeSource,
      )
    },
    [taskByIdRef, imagePathsByNodeRef, graphRef, collectUpstreamFrom],
  )

  useEffect(() => {
    const buffers = chatStreamBuffersRef.current
    const handleStreamPayload = (payload: CanvasChatStreamEvent) => {
      const buf = buffers.get(payload.runId)
      if (!buf) return
      if (payload.kind === 'reasoning') {
        buf.explicitReasoning += payload.text
      } else {
        buf.rawContent += payload.text
      }
      if (buf.rafId !== undefined) return
      buf.rafId = window.requestAnimationFrame(() => {
        buf.rafId = undefined
        const current = buffers.get(payload.runId)
        if (!current) return
        const split = splitStreamingThinkContent(current.rawContent, current.explicitReasoning)
        patchNodeData(
          current.nodeId,
          {
            outputText: split.content,
            reasoningText: split.reasoning,
            thinkingActive: split.thinkingActive || (payload.kind === 'reasoning' && !split.content),
          },
          false,
        )
      })
    }

    let unlisten: (() => void) | undefined
    let disposed = false
    if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
      void listen<CanvasChatStreamEvent>('canvas-chat:stream', (event) => {
        if (!disposed && event.payload) handleStreamPayload(event.payload)
      })
        .then((fn) => {
          if (disposed) fn()
          else unlisten = fn
        })
        .catch(() => {})
    }
    const onBrowserStream = (event: Event) => {
      const detail = (event as CustomEvent<CanvasChatStreamEvent>).detail
      if (detail) handleStreamPayload(detail)
    }
    window.addEventListener('xiaomei:canvas-chat-stream', onBrowserStream)
    return () => {
      disposed = true
      unlisten?.()
      window.removeEventListener('xiaomei:canvas-chat-stream', onBrowserStream)
      for (const buf of buffers.values()) {
        if (buf.rafId !== undefined) window.cancelAnimationFrame(buf.rafId)
      }
    }
  }, [chatStreamBuffersRef, patchNodeData])

  return {
    collectUpstreamFrom, collectUpstreamForNode,
  }
}
