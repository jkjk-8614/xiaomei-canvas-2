import { adjustmentPrompt, isAdjustment } from '../images/imageAdjustments'
import { tableTextRule } from '../graph/scriptTextRules'
import { useWorkbench } from '../../../store'
import { resolveVideoSettings, videoChoices } from '../video/videoSettings'
import { workshopVideoPrompt } from '../video/workshopMentions'
import type { VideoNodeData } from '../video/videoModel'
import { isSegmentPlanner } from '../video/mediaInputs'
import { useCallback, useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'
import { type Edge, type Node } from '@xyflow/react'
import { type CanvasChatStreamEvent, type Task } from '../../../types'
import { chatReplyText, splitStreamingThinkContent } from '../chat/canvasChatUtils'
import { type ConnectedInputs } from '../graph/CanvasNodeTools'
import { shotOutput } from '../video/videoBreakdownModel'
import { cameraPrompt, type Camera, type CanvasFusionCrop, type Table } from '../graph/canvasNodeData'
import { canvasFileKind, canvasUploadImages, canvasUploadItems, canvasUploadOutput, portType } from '../graph/canvasNodePorts'
import { type ScreenInputEdge } from '../graph/canvasGraph'
import { type ChatNodeData, type PromptNodeData } from '../graph/nodeTypes'
import { guardPrompt } from '../paint/paintRequest'
import { inferencePrompt } from '../video/videoCreative'
import { effectiveOutputPort, linkedOutputImages } from '../batch/batchOutputs'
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
      let workshopPromptIndex = -1
      const imagePaths: string[] = []
      const connected: ConnectedInputs = {}
      const linkedCrops: Record<string, CanvasFusionCrop> = {}
      const append = (port: string, paths: string[]) => {
        if (!paths.length) return
        connected[port] = [...new Set([...(connected[port] ?? []), ...paths])]
      }

      const outputVideo = (source: Node) => {
        if (!isSegmentPlanner(source.data.kind)) return source.data.resultPath ?? source.data.path
        const result = (incomingByTarget?.get(source.id) ?? sourceEdges)
          .find(e => e.target === source.id && e.targetHandle === 'video:result')
        return result && (nodeById?.get(result.source) ?? sourceNodes.find(n => n.id === result.source))?.data.resultPath
      }

      for (const edge of incoming) {
        const snapshot = (edge as ScreenInputEdge).screenInputPath
        if (snapshot && (target?.data.workshopManaged || target?.type === 'paintNode' || target?.type === 'chatNode' || (target?.type === 'specialistNode' &&
            ['batch_gen','product_retouch','one_click_clone'].includes(String(target.data.kind)) && portType(edge.targetHandle) === 'image'))) {
          imagePaths.push(snapshot)
          append(target.type === 'specialistNode' && !target.data.workshopManaged ? edge.targetHandle! : 'image', [snapshot])
          append('visual', [snapshot])
          continue
        }
        if (edge.sourceHandle === 'archive' || edge.targetHandle === 'archive') continue
        const src = nodeById ? nodeById.get(edge.source) : sourceNodes.find((n) => n.id === edge.source)
        if (!src) continue
        if (target?.data.workshopManaged && src.id === target.data.workshopOwner && (edge.sourceHandle === 'prompt' || edge.sourceHandle === 'mixed')) {
          // Only forward the approved prompt for this shot, never the complete script.
          const prompt = String(target.data.workshopPrompt ?? '').trim()
          if (prompt) workshopPromptIndex = promptParts.push(prompt) - 1
          continue
        }
        if (target?.data.workshopManaged && src.type === 'paintNode' && src.data.workshopOwner === target.data.workshopOwner &&
          src.data.workshopRow === target.data.workshopRow && src.data.workshopImage) {
          const path = String(src.data.workshopImage)
          imagePaths.push(path)
          append('image', [path])
          append('visual', [path])
          continue
        }
        // Result links identify the source card. The composer keeps the submitted reference images.
        if (target?.data.characterResult && src.data.kind === 'character_views') continue
        if (target?.data.cloneBatch && src.data.kind === 'one_click_clone') continue
        if (target?.data.retouchRunId && src.data.kind === 'product_retouch') continue
        if (renderResult && (src.data.kind === 'ai_render' || src.data.kind === 'local_fusion'
          || target?.data.comfyOutcome && src.data.kind === 'comfy_flow')) continue
        const sourcePort = effectiveOutputPort(src, edge)
        if (target?.data.kind === 'video' && (edge.targetHandle === 'video' || edge.targetHandle === 'audio')) {
          append(sourcePort + ':reference', [src.id])
        }
        if (target?.data.kind === 'video' && (edge.targetHandle === 'image:first' || edge.targetHandle === 'image:last')) {
          append('frame:connected', [src.id])
        }
        const targetPort = edge.targetHandle === 'video:frames' || edge.targetHandle === 'visual' || edge.targetHandle === 'media' || edge.targetHandle === 'table'
          || edge.targetHandle === 'video-input' || edge.targetHandle === 'paint-input'
          || edge.targetHandle === 'prompt-input' || edge.targetHandle === 'chat-input'
          || edge.targetHandle === 'fusion-input'
          ? (sourcePort === 'mixed' ? 'image' : sourcePort) : edge.targetHandle ?? (sourcePort === 'mixed' ? 'image' : sourcePort)
        if (src.data.kind === 'smart_storyboard' && (sourcePort === 'video' || sourcePort === 'mixed')) {
          const story = src.data.story as import('../video/storyboard/types').StoryboardState | undefined
          const clips = story?.modes[story.mode]?.items.flatMap(row => row.clip?.resultPath ? [row.clip.resultPath] : []) ?? []
          const wantsVideo = sourcePort === 'video' || target?.data.kind === 'video_timeline'
            || edge.targetHandle === 'video' || edge.targetHandle === 'visual' || edge.targetHandle === 'media'
          if (clips.length && wantsVideo) {
            append('video', clips)
            append('visual', clips)
            continue
          }
          if (clips.length && edge.targetHandle === 'video-input' && target?.data.frameSource !== src.id) {
            append('video', clips)
          }
        }
        if (sourcePort === 'image' || sourcePort === 'mixed') {
          const kind = src.data.kind
          const forwarded = linkedOutputImages(src, target, sourceNodes, sourceEdges, pathsByNode, edge.sourceHandle)
          if (kind === 'multi_table' && target?.data.kind === 'video' && forwarded.length) {
            append('table:reference', [src.id])
          }
          if (edge.targetHandle === 'image:frames') {
            append('image:frames', forwarded)
            continue
          }
          if (target?.data.kind === 'video' && (targetPort === 'image:first' || targetPort === 'image:last')) {
            append(targetPort === 'image:first' ? 'frame:first' : 'frame:last', forwarded)
            append('image', forwarded)
          }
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
          if (isAdjustment(kind) && kind !== 'portrait_retouch') promptParts.push(adjustmentPrompt(kind, src.data))
          if (kind === 'camera_control') promptParts.push(cameraPrompt(src.data.camera as Camera | undefined))
          if (kind === 'product_guard') promptParts.push(guardPrompt(src))
          if (kind === 'expert_team') {
            const expert = src.data as ChatNodeData
            if (expert.outputText) promptParts.push(expert.outputText)
          }
        }
        if (sourcePort === 'audio' || sourcePort === 'file' || sourcePort === 'video') {
          if (src.data.kind === 'smart_storyboard' && sourcePort === 'video') {
            const story = src.data.story as import('../video/storyboard/types').StoryboardState | undefined
            const clips = story?.modes[story.mode].items.flatMap(row => row.clip?.resultPath ? [row.clip.resultPath] : []) ?? []
            append(targetPort, clips)
            if (targetPort === 'video') append('visual', clips)
            continue
          }
          if (target?.data.kind === 'video_timeline' && (src.type === 'uploadNode' || src.type === 'assetNode')) {
            const paths = canvasUploadItems(src.data).map(item => item.path).filter(path => canvasFileKind(path) === sourcePort)
            append(targetPort, paths)
            if (sourcePort === 'video') append('visual', paths)
            continue
          }
          const path = src.type === 'uploadNode' || src.type === 'assetNode'
            ? canvasUploadOutput(src.data, sourcePort) : outputVideo(src)
          if (typeof path === 'string' && canvasFileKind(path) === sourcePort) {
            append(targetPort, [path])
            if (sourcePort === 'video' && targetPort === 'video') append('visual', [path])
          }
        }
        if (src.type === 'promptNode') {
          const t = String((src.data as PromptNodeData).text ?? '').trim()
          if (t) promptParts.push(t)
        } else if (src.type === 'specialistNode') {
          if (sourcePort !== 'prompt' && sourcePort !== 'mixed') continue
          const note = String(src.data.outputText ?? src.data.note ?? '').trim()
          if (isAdjustment(src.data.kind)) promptParts.push(adjustmentPrompt(src.data.kind, src.data))
          else if (src.data.kind === 'camera_control') promptParts.push(cameraPrompt(src.data.camera as Camera | undefined))
          else if (src.data.kind === 'product_guard') promptParts.push(guardPrompt(src))
          else if (src.data.kind === 'multi_table' || src.data.kind === 'video_breakdown') {
            const output = shotOutput(src.data.kind, src.data.table as Table | undefined, note, edge.sourceHandle)
            if (output) {
              promptParts.push(output)
              const table = src.data.table as Table | undefined
              if (src.data.kind === 'multi_table' && (table?.sections?.length || table?.shotRows) &&
                (target?.data.kind === 'video' || target?.type === 'paintNode')) promptParts.push(tableTextRule(table.scriptSpecs))
            }
          } else if (note) promptParts.push(note)
        } else if (src.type === 'chatNode') {
          const cData = src.data as ChatNodeData
          const precise = cData.creativeKind === 'precise_remix'
          if (target?.data.kind === 'video' && (cData.creativeKind === 'video_remix' || (precise && cData.creative?.referenceMode !== '仅关键帧'))) {
            const needsDepth = precise ? cData.creative?.referenceMode === '深度视频' : cData.creative?.strategy === '深度复刻'
            const videoInputs = (depth: boolean) => sourceEdges.filter(e => e.target === src.id && e.sourceHandle === 'video' && (e.targetHandle === 'video:depth') === depth)
              .flatMap(e => {
                const input = nodeById?.get(e.source) ?? sourceNodes.find(n => n.id === e.source)
                if (!input) return []
                const path = input.type === 'uploadNode' || input.type === 'assetNode'
                  ? canvasUploadOutput(input.data, 'video') : outputVideo(input)
                return typeof path === 'string' && canvasFileKind(path) === 'video' ? [path] : []
              })
            const linked = videoInputs(false)
            const original = linked.length ? linked : cData.creative?.source ? [cData.creative.source] : []
            const depth = cData.creative?.depth
            const valid = depth && (!cData.creative?.depthSource || cData.creative.depthSource === original[0])
            const linkedDepth = videoInputs(true)
            append('video', needsDepth ? linkedDepth.length ? linkedDepth : valid ? [depth] : [] : original)
          }
          const out = chatReplyText(String(cData.outputText || '')).trim()
          if (out) promptParts.push(target?.data.kind === 'video' && cData.creativeKind === 'video_inference' ? inferencePrompt(out) : out)
        }
      }
      const creative = target?.data.creative as ChatNodeData['creative']
      if (target?.data.creativeKind && creative?.source && !connected.video?.length) append('video', [creative.source])
      if (target?.data.kind === 'local_fusion') {
        const allImages = connected.image ?? []
        if (!(connected['image:patch']?.length) && allImages.length > 1) {
          connected['image:patch'] = allImages.slice(1)
        }
      }
      if (workshopPromptIndex >= 0 && target?.data.kind === 'video') {
        const video = target.data as VideoNodeData
        if (video.workshopRawPrompt && video.workshopLabels?.length) {
          const { visibleReferences } = resolveVideoSettings({ ...video, connected }, videoChoices(useWorkbench.getState().providers))
          promptParts[workshopPromptIndex] = workshopVideoPrompt(video.workshopRawPrompt, video.workshopLabels, visibleReferences)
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
