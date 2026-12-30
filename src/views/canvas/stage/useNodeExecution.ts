import { characterResult } from '../graph/characterResults'
import { characterInput, generateCharacterViews } from '../graph/characterViews.ts'
import { validateMediaChoice } from '../video/mediaModels'
import { dubInput, type DubSettings } from '../video/dub'
import type { AdvancedData } from '../graph/advancedTypes'
import { selectedModel, selectedTextModel } from '../graph/advancedOptions'
import { executeExpertTeam, reviewRequired } from '../graph/expertExecution'
import { pickDefaultBreakdownSelection } from '../video/breakdownSelection'
import { remixGraph } from '../video/remixGraph'
import type { RemixExpansion } from '../video/remixPlan'
import { attachTimeline, creativeFiles, isSegmentPlanner } from '../video/mediaInputs'
import { waitForWorkflow, type Runner, type WorkflowJob } from '../workflow/canvasWorkflowRun'
import { canvasFrames, selectedFrames } from '../video/remixPlan'
import { creativeDefaults, creativeInput, depthRequest } from '../video/videoCreative'
import { videoBrief, videoSheet } from '../video/canvasVideoAnalysis'
import {
  buildVideoBreakdownPrompts, breakdownTime, videoBatches, mergeBreakdownParts,
  missingVideoInput,
  usesVideoFrames,
  normalizeBreakdownDimensions,
  normalizeBreakdownPreset,
  normalizeBreakdownProtocol,
  videoBreakdownInputSignature,
} from '../video/videoBreakdownModel'
import { type createPromptRuns } from '../paint/canvasPromptRuns'
import { useCallback, useRef, type RefObject } from 'react'
import { addEdge, type Node } from '@xyflow/react'
import { api } from '../../../api'
import { canvasImageEditProviders, canvasImageOptions, canvasChatOptions, dreaminaOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { type Task } from '../../../types'
import {
  buildChatHistoryPayload, CHAT_IMAGE_ONLY, chatReplyText, normalizeChatOptions,
  splitStreamingThinkContent,
} from '../chat/canvasChatUtils'
import { resolveOrderedReferenceImages } from '../paint/canvasReferenceImages'
import { imageTaskFailureReason } from '../../../imageTaskFailure'
import { newCanvasPaintDefaults } from '../paint/canvasPaintParams'
import { batchPaintPaths, batchPaintPending } from '../batch/batchLoopPlan'
import { type ConnectedInputs, type ModelConfig } from '../graph/CanvasNodeTools'
import { canvasUploadImages, fileName } from '../graph/canvasNodePorts'
import { type ScreenInputEdge } from '../graph/canvasGraph'
import {
  chatNodeInputSignature, collectTopologicalUpstream, nodeDisplayName, promptLlmInputSignature,
  reversePromptInputSignature, shouldRunUpstreamNode,
} from '../workflow/canvasUpstreamRun'
import { type PaintNodeData, type ChatNodeData, type PromptNodeData } from '../graph/nodeTypes'
import { samePaintRequest, paintRequest } from '../paint/paintRequest'
import { isBatchLoopTarget } from '../graph/nodeInputs'
import { CHAT_SYSTEM_PLACEHOLDER } from '../graph/canvasDefaults'
import { canvasResultPosition } from '../graph/resultLayout'
import { type StageBindings } from './stageTypes'
import { type useCanvasResults } from './useCanvasResults'
import { type useUpstreamInputs } from './useUpstreamInputs'

type Options = Pick<StageBindings,
  'graphRef' | 'pushToast' | 'imageProviders' | 'recordEdit' | 'setNodes' |
  'setEdges' | 'runningNodePromises' | 'providers' | 'patchNodeData' | 'runningNodes' |
  'chatStreamBuffersRef' | 'activeCodexRun' | 'refreshTasks'
> &
  Pick<ReturnType<typeof useCanvasResults>, 'imagePathsByNodeRef' | 'taskByIdRef'> &
  Pick<ReturnType<typeof useUpstreamInputs>, 'collectUpstreamFrom'> & {
  workflowRunners: Map<string, Runner>
  setMountWorkflow: (mount: boolean) => void
  activeChatRunIdsRef: RefObject<Map<string, string>>
  promptRuns: ReturnType<typeof createPromptRuns>
  paintNeedsRefresh: (node: Node, task: Task, prompts: string[], images: string[]) => boolean
}

function guardGenerationInputs(graph: Options['graphRef'], id: string) {
  const connections = () => JSON.stringify(graph.current.edges
    .filter(edge => edge.target === id && edge.targetHandle !== 'archive' && edge.sourceHandle !== 'archive')
    .map(edge => [edge.source, edge.sourceHandle, edge.targetHandle]))
  const initial = connections()
  return () => {
    if (!graph.current.nodes.some(node => node.id === id)) throw Error('等待期间生成节点已删除')
    if (initial !== connections()) throw Error('等待期间输入连线已变化，请确认素材后重新运行')
  }
}

export function useNodeExecution({
  activeChatRunIdsRef, graphRef, pushToast, imageProviders, recordEdit, setNodes, setEdges,
  runningNodePromises, imagePathsByNodeRef, collectUpstreamFrom, taskByIdRef, providers,
  patchNodeData, runningNodes, chatStreamBuffersRef, activeCodexRun, promptRuns, refreshTasks,
  paintNeedsRefresh, workflowRunners, setMountWorkflow,
}: Options) {

  const mediaRuns = useRef(0)
  const preparingBreakdowns = useRef(new Set<string>())
  const cancelChatNode = useCallback(
    async (chatId: string) => {
      const runId = activeChatRunIdsRef.current.get(chatId)
      if (!runId) return
      preparingBreakdowns.current.delete(runId)
      try {
        await api.cancelCanvasChat(runId)
      } catch {
        // 忽略后端已完成时产生的取消错误
      }
    },
    [activeChatRunIdsRef],
  )

  const expandRemix = useCallback((id: string, plan: RemixExpansion) => {
    const current = graphRef.current.nodes
    const source = current.find(n => n.id === id)
    if (source?.data.kind !== 'long_remix') return
    const position = canvasResultPosition(source, current, 430, 90, 1800)
    const graph = remixGraph(plan, position)
    recordEdit()
    setNodes(nodes => [...nodes, ...graph.nodes])
    setEdges(edges => attachTimeline(edges, id, graph))
    pushToast({ title: '已展开 ' + plan.clips.length + ' 段', body: '逐段生成视频后可在时间线合片', tone: 'success' })
  }, [graphRef, recordEdit, setNodes, setEdges, pushToast])

  const spawnVideoFromCreative = useCallback((id: string) => {
    const current = graphRef.current.nodes
    const source = current.find(node => node.id === id)
    if (!source?.data.creativeKind) return
    const videoId = crypto.randomUUID()
    const settings = (source.data as ChatNodeData).creative
    const position = canvasResultPosition(source, current, 470)
    recordEdit()
    setNodes(nodes => [...nodes.map(node => node.selected ? { ...node, selected: false } : node), {
      id: videoId, type: 'specialistNode', position, selected: true,
      data: { kind: 'video', title: '视频', note: '', icon: '🎞️',
        videoMode: source.data.creativeKind === 'video_inference' ? 'text' : 'auto',
        videoDuration: source.data.creativeKind === 'video_inference' ? undefined : settings?.duration },
    }])
    setEdges(edges => addEdge({ source: id, sourceHandle: 'mixed', target: videoId, targetHandle: 'video-input', type: 'removable' }, edges))
    pushToast({ title: '已连接视频节点', body: '请核对视频模型、参考素材和时长后再生成', tone: 'success' })
  }, [graphRef, recordEdit, setNodes, setEdges, pushToast])

  const spawnPaintFromChat = useCallback(
    (chatId: string) => {
      const current = graphRef.current.nodes
      const target = current.find((n) => n.id === chatId)
      if (!target) return
      const cData = target.data as ChatNodeData
      const outputText = chatReplyText(String(cData.outputText ?? '')).trim()
      if (!outputText) {
        pushToast({ title: '暂无输出内容可发送到绘画节点', body: '', tone: 'error' })
        return
      }
      const position = canvasResultPosition(target, current, 430)
      const paintId = crypto.randomUUID()
      const defaults = newCanvasPaintDefaults(imageProviders[0])
      recordEdit()
      setNodes((curr) => [
        ...curr.map((node) => (node.selected ? { ...node, selected: false } : node)),
        {
          id: paintId,
          type: 'paintNode',
          position,
          selected: true,
          data: {
            title: '绘画',
            ...defaults,
            n: 1,
            extraPrompt: '',
          },
        },
      ])
      setEdges((curr) =>
        addEdge(
          {
            id: `e-${chatId}-${paintId}`,
            source: chatId,
            sourceHandle: 'mixed',
            target: paintId,
            targetHandle: 'paint-input',
            type: 'removable',
          },
          curr,
        ),
      )
      pushToast({ title: '已创建并连接下游绘画节点', body: '可直接调整比例和张数并运行', tone: 'success' })
    },
    [graphRef, imageProviders, pushToast, recordEdit, setEdges, setNodes],
  )

  const executeChatNodeOnly = useCallback(
    async (chatId: string, freshPathsByNode?: Map<string, string[]>): Promise<boolean> => {
      const existing = runningNodePromises.current.get(chatId)
      if (existing) return existing
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === chatId)
        if (!target) return false
        let cData = target.data as ChatNodeData
        const { nodes: currentNodes, edges: currentEdges } = graphRef.current
        const pathsMap = freshPathsByNode ?? imagePathsByNodeRef.current
        const { promptParts, imagePaths, connected } = collectUpstreamFrom(
          chatId,
          currentNodes,
          currentEdges,
          pathsMap,
          taskByIdRef.current,
        )
        const { providerId, model } = canvasChatOptions(providers, cData).selection
        const startedAt = Date.now()
        const outcome = (status: 'succeeded' | 'failed' | 'cancelled') => ({
          status,
          seconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
        })
        const chatFailure = (reason: unknown) =>
          new Error(`「${nodeDisplayName(target)}」运行失败：${reason instanceof Error ? reason.message : String(reason)}`)
        const orderedImages = resolveOrderedReferenceImages(
          imagePaths,
          cData.referencePaths,
          cData.imageOrder,
          cData.excludedLinkedPaths,
        )
        const rawUserInput = (cData.userPrompt ?? '').trim()
        let combinedUserPrompt = [...promptParts, rawUserInput]
          .map((s) => s.trim())
          .filter(Boolean)
          .join('\n')
        if (!providerId || !model) {
          patchNodeData(chatId, { chatRun: outcome('failed') }, false)
          throw chatFailure('请在 API 设置中添加对话平台并选择模型')
        }
        if (!cData.creativeKind && !combinedUserPrompt && !connected.file?.length && !connected.video?.length && !orderedImages.length) {
          patchNodeData(chatId, { chatRun: outcome('failed') }, false)
          throw chatFailure('请输入要求或连接提示词节点')
        }
        const runId = crypto.randomUUID()
        const previousOutput = cData.outputText ?? ''
        const previousReasoning = cData.reasoningText ?? ''
        const opts = normalizeChatOptions({
          temperature: cData.temperature,
          maxTokens: cData.maxTokens,
          maxContextTurns: cData.maxContextTurns,
        })
        const history = buildChatHistoryPayload(cData.turns, Boolean(cData.multiTurn), opts.maxContextTurns)

        if (cData.creativeKind) preparingBreakdowns.current.add(runId)
        runningNodes.current.add(chatId)
        activeChatRunIdsRef.current.set(chatId, runId)
        chatStreamBuffersRef.current.set(runId, { nodeId: chatId, rawContent: '', explicitReasoning: '' })
        patchNodeData(
          chatId,
          {
            running: true,
            chatStartedAt: startedAt,
            activeRunId: runId,
            outputText: '',
            reasoningText: '',
            thinkingActive: false,
          },
          false,
        )
        try {
          const videos = connected.video ?? []
          const settings = { ...creativeDefaults, ...cData.creative }
          const frameImages = connected['image:frames']
          if (cData.creativeKind === 'precise_remix' && frameImages?.length && videos.length === 1) {
            settings.frames = canvasFrames(frameImages, (await api.canvasVideoProbe(videos[0])).durationSeconds)
            settings.frameSource = videos[0]
          }
          const depthMode = (cData.creativeKind === 'precise_remix' && settings.referenceMode === '深度视频')
            || (cData.creativeKind === 'video_remix' && settings.strategy === '深度复刻')
          const depthInputs = connected['video:depth']
          if (depthMode && videos.length === 1 && depthInputs?.length) {
            if (depthInputs.length !== 1 || depthInputs[0] === videos[0]) throw Error('请连接一条独立的深度视频')
            const [original, depth] = await Promise.all([api.canvasVideoProbe(videos[0]), api.canvasVideoProbe(depthInputs[0])])
            if (Math.abs(original.durationSeconds - depth.durationSeconds) > .5) throw Error('深度视频与原片时长不匹配')
            settings.depth = depthInputs[0]
            settings.depthSource = videos[0]
          }
          if (depthMode && videos.length === 1 && (!settings.depth || (settings.depthSource && settings.depthSource !== videos[0]))) {
            // Validate the remaining inputs before starting potentially billable processing.
            creativeInput(cData.creativeKind!, { ...settings, depth: 'pending', depthSource: videos[0] }, videos, orderedImages.length)
            const request = depthRequest(settings, videos[0], runId)
            if (request.operation === 'depthApi') await validateMediaChoice('depthApi', request)
            if (!preparingBreakdowns.current.has(runId)) throw Error('已停止深度处理')
            const depth = await api.canvasProcessVideo(request)
            if (!preparingBreakdowns.current.has(runId)) throw Error('已停止深度处理')
            settings.depth = depth
            settings.depthSource = videos[0]
            cData = { ...cData, creative: { ...creativeDefaults, ...cData.creative, depthMode: settings.depthMode ?? 'local', depth, depthSource: videos[0] } }
            patchNodeData(chatId, { creative: cData.creative }, false)
          }
          const creative = cData.creativeKind
            ? creativeInput(cData.creativeKind, settings, videos, orderedImages.length)
            : undefined
          if (cData.creativeKind === 'precise_remix') orderedImages.unshift(...selectedFrames(settings.frames))
          if (creative) combinedUserPrompt = [creative.prompt, combinedUserPrompt].filter(Boolean).join('\n')
          if (target.data.videoAnalysis && !videos.length) throw Error('请接入有可用视频的素材或视频节点')
          if (videos.length && !combinedUserPrompt) combinedUserPrompt = videoBrief
          for (const path of creative?.direct ? [] : videos) {
            const sheet = await videoSheet(path)
            if (activeCodexRun.current?.targets.has(chatId)) activeCodexRun.current.signal.throwIfAborted()
            orderedImages.push(sheet.path)
            combinedUserPrompt += '\n附件 '+orderedImages.length+' 是视频采样图。'+sheet.note
          }
          const files = await Promise.all(
            (connected.file ?? []).map(async (path) => {
              if (/\.(csv|tsv|txt)$/i.test(path)) return `${fileName(path)}\n${await api.readCanvasTableFile(path)}`
              try {
                const { text } = await api.inspectCanvasDocument(path)
                if (!text) throw new Error('没有可读取的文字')
                return `${fileName(path)}\n${text}`
              } catch (error) {
                throw new Error(`${fileName(path)}，${error instanceof Error ? error.message : String(error)}`)
              }
            }),
          )
          combinedUserPrompt = [combinedUserPrompt, ...files].filter(Boolean).join('\n\n')
          const voice = cData.systemPrompt === CHAT_SYSTEM_PLACEHOLDER ? '' : cData.systemPrompt?.trim()
          const skill = useWorkbench.getState().skills.find((item) => item.id === cData.skillId)
          if (creative && !preparingBreakdowns.current.delete(runId)) {
            patchNodeData(chatId, { outputText: previousOutput, chatRun: outcome('cancelled') }, false)
            return false
          }
          const response = creative?.direct
            ? await api.runCanvasVideoBreakdownStream({
              providerId, model, videoPath: videos[0], protocol: 'auto', userPrompt: combinedUserPrompt,
              runId, temperature: opts.temperature, maxTokens: opts.maxTokens,
            })
            : await api.runCanvasChatStream({
            providerId,
            model,
            systemPrompt: [voice, skill?.systemPrompt].filter(Boolean).join('\n\n'),
            userPrompt: combinedUserPrompt || '请分析参考图。',
            imagePaths: orderedImages,
            runId,
            history,
            temperature: opts.temperature,
            maxTokens: opts.maxTokens,
          })
          const res = {
            ...response,
            reply: chatReplyText(response.reply),
            reasoning: response.reasoning && chatReplyText(response.reasoning),
          }
          if (creative && !res.cancelled && (!res.reply.trim() || (videos.length && missingVideoInput(res.reply)))) {
            throw Error('未获得有效分析，请检查所选模型是否支持当前素材')
          }
          if (!res.cancelled && videos.length && !res.reply.trim()) throw Error('视频分析未返回文字，请检查识图模型')
          if (!res.cancelled && !res.reply.trim() && response.reply.trim()) throw new Error(CHAT_IMAGE_ONLY)
          const finalSeconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
          if (res.cancelled) {
            const keptReply = res.reply || previousOutput
            const keptReasoning = res.reasoning ?? (res.reply ? '' : previousReasoning)
            patchNodeData(
              chatId,
              {
                outputText: keptReply,
                reasoningText: keptReasoning,
                thinkingActive: false,
                chatRun: { status: 'cancelled', seconds: finalSeconds },
              },
              false,
            )
            pushToast({ title: '已停止本次对话', body: res.reply ? '已保留流式生成的部分内容' : '', tone: 'success' })
            return false
          }
          const latestTurns = Array.isArray(cData.turns) ? cData.turns : []
          const nextTurns = cData.multiTurn
            ? [
                ...latestTurns,
                {
                  id: runId,
                  userPrompt: rawUserInput || combinedUserPrompt || '请分析参考图。',
                  reply: res.reply,
                  reasoning: res.reasoning || undefined,
                  imageCount: orderedImages.length,
                  model: res.model || model,
                  seconds: finalSeconds,
                  createdAt: Date.now(),
                },
              ].slice(-30)
            : latestTurns
          const completedPrompt = cData.multiTurn ? '' : cData.userPrompt
          patchNodeData(
            chatId,
            current => ({
              outputText: res.reply,
              reasoningText: res.reasoning ?? '',
              thinkingActive: false,
              chatRun: { status: 'succeeded', seconds: finalSeconds },
              chatRunSignature: chatNodeInputSignature(
                { ...cData, turns: nextTurns, userPrompt: completedPrompt }, promptParts, imagePaths, creativeFiles(connected),
              ),
              turns: nextTurns,
              ...(cData.multiTurn && current.userPrompt === cData.userPrompt ? { userPrompt: completedPrompt } : {}),
            }),
            false,
          )
          return true
        } catch (error) {
          const buf = chatStreamBuffersRef.current.get(runId)
          const split = buf ? splitStreamingThinkContent(buf.rawContent, buf.explicitReasoning) : null
          patchNodeData(
            chatId,
            {
              outputText: split?.content || previousOutput,
              reasoningText: split?.reasoning || previousReasoning,
              thinkingActive: false,
              chatRun: outcome('failed'),
            },
            false,
          )
          throw chatFailure(error)
        } finally {
          const buf = chatStreamBuffersRef.current.get(runId)
          if (buf?.rafId !== undefined) window.cancelAnimationFrame(buf.rafId)
          chatStreamBuffersRef.current.delete(runId)
          if (activeChatRunIdsRef.current.get(chatId) === runId) {
            activeChatRunIdsRef.current.delete(chatId)
          }
          preparingBreakdowns.current.delete(runId)
          runningNodes.current.delete(chatId)
          patchNodeData(
            chatId,
            { running: false, chatStartedAt: undefined, activeRunId: undefined, thinkingActive: false },
            false,
          )
        }
      })()
      runningNodePromises.current.set(chatId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(chatId) === promise) {
          runningNodePromises.current.delete(chatId)
        }
      }
    },
    [runningNodes, runningNodePromises, graphRef, taskByIdRef, chatStreamBuffersRef, activeCodexRun, imagePathsByNodeRef, activeChatRunIdsRef, providers, collectUpstreamFrom, patchNodeData, pushToast],
  )

  const recordPaintTask = useCallback((paintId: string, taskId: string, activeTaskIds?: string[]) => patchNodeData(paintId, data => ({
    lastTaskId: taskId,
    ...(data.workshopManaged ? { workshopImage: undefined } : {}),
    activeTaskIds,
    paintSubmissionError: undefined,
    resultReplacements: undefined,
    resultSplitTaskId: undefined,
    resultSplitNodeIds: undefined,
    resultTaskIndex: undefined,
    resultSplitFrom: undefined,
    taskIds: [...new Set([
      ...(Array.isArray(data.taskIds) ? data.taskIds : []),
      ...(typeof data.lastTaskId === 'string' ? [data.lastTaskId] : []),
      taskId,
    ])],
  }), false), [patchNodeData])

  const executePromptLlmOnly = useCallback(
    async (promptId: string, upstream: Map<string, string[]> | (() => Promise<Map<string, string[]>>)): Promise<boolean> => {
      const existing = runningNodePromises.current.get(promptId)
      if (existing) return existing
      const manual = typeof upstream === 'function'
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === promptId)
        if (!target || target.type !== 'promptNode') return false
        const pData = target.data as PromptNodeData
        runningNodes.current.add(promptId)
        patchNodeData(promptId, { running: true }, false)
        try {
          const output = await promptRuns.run(promptId, async () => {
            const { providerId, model } = canvasChatOptions(providers, pData.textModel).selection
            if (!providerId || !model) throw new Error('请在 API 设置中添加对话平台并选择模型')
            const freshPathsByNode = manual ? await upstream() : upstream
            const { nodes, edges } = graphRef.current
            const { promptParts, imagePaths } = collectUpstreamFrom(
              promptId, nodes, edges, freshPathsByNode, taskByIdRef.current,
            )
            const references = [...new Set([...imagePaths, ...(pData.referencePaths ?? [])])]
            const userPrompt = [pData.request, promptParts.join('\n'), pData.text].filter(Boolean).join('\n').trim()
            if (!userPrompt && !references.length) throw new Error('请填写处理要求或连接参考素材')
            return {
              signature: promptLlmInputSignature(pData, promptParts, references),
              input: {
                providerId, model,
                systemPrompt: pData.systemPrompt || '根据输入生成可直接使用的提示词，只输出提示词正文。',
                userPrompt: userPrompt || '根据参考图生成提示词。',
                imagePaths: references,
              },
            }
          })
          if (!output) {
            if (!manual) useWorkbench.setState({ bannerError: '上游「提示词」已取消，已中止运行当前节点' })
            return false
          }
          patchNodeData(promptId, output, manual)
          return true
        } catch (error) {
          if (manual) throw error
          useWorkbench.setState({ bannerError: `上游「提示词」运行失败：${error instanceof Error ? error.message : String(error)}` })
          return false
        } finally {
          runningNodes.current.delete(promptId)
          patchNodeData(promptId, { running: false }, false)
        }
      })()
      runningNodePromises.current.set(promptId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(promptId) === promise) {
          runningNodePromises.current.delete(promptId)
        }
      }
    },
    [runningNodes, runningNodePromises, graphRef, taskByIdRef, providers, collectUpstreamFrom, patchNodeData, promptRuns],
  )

  const executeReversePromptOnly = useCallback(
    async (reverseId: string, freshPathsByNode: Map<string, string[]>): Promise<boolean> => {
      const existing = runningNodePromises.current.get(reverseId)
      if (existing) return existing
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === reverseId)
        if (!target || target.type !== 'specialistNode' || target.data.kind !== 'reverse_prompt') return false
        const { nodes: currentNodes, edges: currentEdges } = graphRef.current
        const { imagePaths } = collectUpstreamFrom(
          reverseId,
          currentNodes,
          currentEdges,
          freshPathsByNode,
          taskByIdRef.current,
        )
        const localImages = ((target.data.slotPaths as ConnectedInputs | undefined)?.image ?? []).filter(Boolean)
        const sources = imagePaths.length ? imagePaths : localImages
        if (!sources.length) {
          useWorkbench.setState({ bannerError: '上游「反推提示词」节点未连接或选择图片' })
          return false
        }
        const { providerId, model } = canvasChatOptions(providers, target.data.textModel as ModelConfig | undefined).selection
        if (!providerId || !model) {
          useWorkbench.setState({ bannerError: '上游「反推提示词」节点缺少识图模型，请在 API 设置中配置' })
          return false
        }
        const sig = reversePromptInputSignature(target.data, sources)
        runningNodes.current.add(reverseId)
        patchNodeData(reverseId, { running: true }, false)
        try {
          let instruction = typeof target.data.reverseInstruction === 'string' ? target.data.reverseInstruction.trim() : ''
          if (!instruction) {
            const prefs = await api.getAppPreferences().catch(() => null)
            instruction = prefs?.reversePromptTemplate?.trim()
              || '根据参考图片反推可直接用于 AI 生图的中文提示词。具体描述主体外观、数量与位置、构图与机位、背景、主辅色、光线与阴影、材质纹理和视觉风格；直接输出提示词正文。'
          }
          const reply = await api.runMultimodalChat({
            providerId,
            model,
            systemPrompt: instruction,
            userPrompt: '请结合附带图片，直接输出高质量 AI 生图提示词正文，不要输出多余寒暄。',
            imagePaths: sources,
          }, { reversePrompt: true })
          const text = reply.reply.trim()
          if (!text) throw new Error('模型未返回反推提示词')
          patchNodeData(reverseId, { outputText: text, reverseRunSignature: sig }, false)
          return true
        } catch (error) {
          useWorkbench.setState({ bannerError: `上游「反推提示词」运行失败：${error instanceof Error ? error.message : String(error)}` })
          return false
        } finally {
          runningNodes.current.delete(reverseId)
          patchNodeData(reverseId, { running: false }, false)
        }
      })()
      runningNodePromises.current.set(reverseId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(reverseId) === promise) {
          runningNodePromises.current.delete(reverseId)
        }
      }
    },
    [runningNodes, runningNodePromises, graphRef, taskByIdRef, providers, collectUpstreamFrom, patchNodeData],
  )

  const executeVideoBreakdownOnly = useCallback(
    async (breakdownId: string, freshPathsByNode?: Map<string, string[]>): Promise<boolean> => {
      const existing = runningNodePromises.current.get(breakdownId)
      if (existing) return existing
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === breakdownId)
        if (!target || target.type !== 'specialistNode' || target.data.kind !== 'video_breakdown') return false
        const { nodes: currentNodes, edges: currentEdges } = graphRef.current
        const pathsMap = freshPathsByNode ?? imagePathsByNodeRef.current
        const { promptParts, connected } = collectUpstreamFrom(
          breakdownId,
          currentNodes,
          currentEdges,
          pathsMap,
          taskByIdRef.current,
        )
        const linkedVideos = connected.video ?? []
        const localVideos = ((target.data.slotPaths as ConnectedInputs | undefined)?.video ?? []).filter(Boolean)
        const videoPath = linkedVideos[0] ?? localVideos[0] ?? ''
        if (!videoPath) {
          const msg = '请先连接左侧视频节点，或在卡片内选择本地视频'
          patchNodeData(breakdownId, { breakdownError: msg }, false)
          useWorkbench.setState({ bannerError: `「${nodeDisplayName(target)}」${msg}` })
          return false
        }

        const savedModel = target.data.textModel as ModelConfig | undefined
        const options = pickDefaultBreakdownSelection(providers, savedModel)
        const { providerId, model } = options.selection
        const chosenProvider = options.providers.find(item => item.id === providerId)
        if (!providerId || !model) {
          const msg = '请先在 API 设置中配置支持视频直传的对话平台与模型（如 Gemini）'
          patchNodeData(breakdownId, { breakdownError: msg }, false)
          useWorkbench.setState({ bannerError: `「${nodeDisplayName(target)}」${msg}` })
          return false
        }

        const startedAt = Date.now()
        const runId = crypto.randomUUID()
        const previousOutput = typeof target.data.outputText === 'string' ? target.data.outputText : ''
        const previousReasoning = typeof target.data.reasoningText === 'string' ? target.data.reasoningText : ''
        const dimensions = normalizeBreakdownDimensions(target.data.breakdownDimensions)
        const protocol = normalizeBreakdownProtocol(target.data.breakdownProtocol)
        const preset = normalizeBreakdownPreset(target.data.breakdownPreset)
        const customPrompt = typeof target.data.customPrompt === 'string' ? target.data.customPrompt : ''
        const systemPromptOverride = typeof target.data.breakdownSystemPrompt === 'string'
          ? target.data.breakdownSystemPrompt
          : undefined
        const upstreamText = promptParts.join('\n').trim()

        let completedSegments = ''
        runningNodes.current.add(breakdownId)
        activeChatRunIdsRef.current.set(breakdownId, runId)
        chatStreamBuffersRef.current.set(runId, { nodeId: breakdownId, rawContent: '', explicitReasoning: '' })
        patchNodeData(
          breakdownId,
          {
            running: true,
            breakdownStartedAt: startedAt,
            breakdownProgress: target.data.breakdownSegmented === false ? '读取视频' : '检测镜头切点',
            activeRunId: runId,
            breakdownError: undefined,
            outputText: '',
            reasoningText: '',
            thinkingActive: false,
            resultCollapsed: false,
          },
          false,
        )
        try {
          const sample = chosenProvider?.transport === 'http' && usesVideoFrames(protocol, model)
          if (protocol === 'frames' && !sample) throw new Error('抽帧分析需要支持识图的 HTTP API 平台')
          preparingBreakdowns.current.add(runId)
          const probe = await api.canvasVideoProbe(videoPath).catch(() => null)
          const segmented = target.data.breakdownSegmented !== false && probe && chosenProvider?.transport === 'http'
          const cuts = segmented && preparingBreakdowns.current.has(runId) ? await api.canvasVideoCuts(videoPath) : null
          const groups = cuts ? videoBatches(cuts, sample) : [[0, probe?.durationSeconds ?? 0]]
          const parts: { text: string; start: number; end: number }[] = []
          let response = { cancelled: true, reply: '', reasoning: '' }
          for (const [i, times] of groups.entries()) {
            if (!preparingBreakdowns.current.has(runId)) {
              response.cancelled = true
              break
            }
            const start = times[0]
            const end = times[times.length - 1]
            const offsets = times.map(t => breakdownTime(t - start)).join('、')
            patchNodeData(breakdownId, { breakdownProgress: '分析第 ' + (i + 1) + '/' + groups.length + ' 段' }, false)
            const sheet = sample ? cuts ? {
              path: await api.canvasVideoSegment(videoPath, times, 'sheet'),
              note: '每行一个时间区间，按从上到下顺序展示首、中、尾画面。区间边界为 ' + offsets + '。没有音轨。',
            } : await videoSheet(videoPath) : null
            if (sample && !sheet) throw Error('未能提取视频采样图，请检查 FFmpeg')
            const inputPath = !sample && groups.length > 1
              ? await api.canvasVideoSegment(videoPath, [start, end], 'preview') : videoPath
            if (!preparingBreakdowns.current.delete(runId)) {
              response.cancelled = true
              break
            }
            const prompts = buildVideoBreakdownPrompts({
              dimensions, preset, customPrompt, upstreamText, systemPromptOverride,
              probe: probe && groups.length > 1 ? { ...probe, durationSeconds: end - start, durationFormatted: breakdownTime(end - start) } : probe,
              frameNote: sheet?.note,
            })
            const request = {
              providerId, model, runId, temperature: 0.2, maxTokens: 8192, ...prompts,
              userPrompt: prompts.userPrompt + (cuts ? '\n本段从 00:00.00 开始，参考切点（含长镜头采样边界）：' + offsets +
                '。以本段相对时间输出，标题严格为 #### 镜头1｜00:00.00—00:02.30，不得超过本段时长。' : ''),
            }
            let result
            if (sheet) {
              result = await api.runCanvasChatStream({ ...request, imagePaths: [sheet.path] })
            } else {
              if (protocol === 'frames') throw Error('未能读取采样图')
              result = await api.runCanvasVideoBreakdownStream({ ...request, videoPath: inputPath, protocol })
            }
            const reply = chatReplyText(result.reply).trim()
            if (result.cancelled) {
              response = { cancelled: true, reply: response.reply || reply, reasoning: result.reasoning ?? '' }
              break
            }
            if (!reply || missingVideoInput(reply)) throw Error('第 ' + (i + 1) + ' 段未读取到有效画面，请检查模型是否支持当前输入')
            parts.push({ text: reply, start, end })
            response = {
              cancelled: false, reasoning: result.reasoning ?? '',
              reply: groups.length > 1 ? mergeBreakdownParts(parts) : reply,
            }
            completedSegments = response.reply
            const buffer = chatStreamBuffersRef.current.get(runId)
            if (buffer) {
              buffer.rawContent = response.reply + '\n\n'
              buffer.explicitReasoning = ''
            }
            if (i + 1 < groups.length) {
              preparingBreakdowns.current.add(runId)
              patchNodeData(breakdownId, { outputText: response.reply }, false)
            }
          }
          const cleanReply = chatReplyText(response.reply).trim()
          const cleanReasoning = response.reasoning ? chatReplyText(response.reasoning).trim() : ''
          const finalSeconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
          if (response.cancelled) {
            const keptReply = cleanReply || previousOutput
            const keptReasoning = cleanReasoning || (cleanReply ? '' : previousReasoning)
            patchNodeData(
              breakdownId,
              {
                outputText: keptReply,
                breakdownSourcePath: cleanReply ? videoPath : target.data.breakdownSourcePath,
                reasoningText: keptReasoning,
                thinkingActive: false,
                breakdownRun: { status: 'cancelled', seconds: finalSeconds },
              },
              false,
            )
            pushToast({
              title: '已停止逐帧拉片',
              body: cleanReply ? '已保留流式生成的部分分镜内容' : '',
              tone: 'success',
            })
            return false
          }
          if (!cleanReply) {
            throw new Error('模型未返回有效的分镜拉片结果，请重试或切换支持视频直传的模型')
          }
          if (missingVideoInput(cleanReply)) {
            throw new Error('模型未读取到画面，请切换支持识图的 GPT 自动模式或支持视频直传的 Gemini 模型')
          }
          const sig = videoBreakdownInputSignature(
            { ...target.data, textModel: { providerId, model } },
            videoPath,
            upstreamText,
          )
          patchNodeData(
            breakdownId,
            {
              outputText: cleanReply,
              reasoningText: cleanReasoning,
              thinkingActive: false,
              breakdownError: undefined,
              breakdownRun: { status: 'succeeded', seconds: finalSeconds },
              breakdownRunSignature: sig,
              breakdownSourcePath: videoPath,
            },
            false,
          )
          return true
        } catch (error) {
          const buf = chatStreamBuffersRef.current.get(runId)
          const split = buf ? splitStreamingThinkContent(buf.rawContent, buf.explicitReasoning) : null
          const partial = split?.content && !missingVideoInput(split.content) ? split.content : ''
          const message = error instanceof Error ? error.message : String(error)
          patchNodeData(
            breakdownId,
            {
              breakdownSourcePath: completedSegments || partial ? videoPath : target.data.breakdownSourcePath,
              outputText: completedSegments || partial || (missingVideoInput(previousOutput) ? '' : previousOutput),
              reasoningText: split?.reasoning || previousReasoning,
              thinkingActive: false,
              breakdownError: message,
              breakdownRun: {
                status: 'failed',
                seconds: Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
              },
            },
            false,
          )
          useWorkbench.setState({ bannerError: `「${nodeDisplayName(target)}」运行失败：${message}` })
          return false
        } finally {
          const buf = chatStreamBuffersRef.current.get(runId)
          if (buf?.rafId !== undefined) window.cancelAnimationFrame(buf.rafId)
          chatStreamBuffersRef.current.delete(runId)
          if (activeChatRunIdsRef.current.get(breakdownId) === runId) {
            activeChatRunIdsRef.current.delete(breakdownId)
          }
          preparingBreakdowns.current.delete(runId)
          runningNodes.current.delete(breakdownId)
          patchNodeData(
            breakdownId,
            { running: false, breakdownProgress: undefined, breakdownStartedAt: undefined, activeRunId: undefined, thinkingActive: false },
            false,
          )
        }
      })()
      runningNodePromises.current.set(breakdownId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(breakdownId) === promise) {
          runningNodePromises.current.delete(breakdownId)
        }
      }
    },
    [
      runningNodes,
      runningNodePromises,
      graphRef,
      taskByIdRef,
      chatStreamBuffersRef,
      imagePathsByNodeRef,
      activeChatRunIdsRef,
      providers,
      collectUpstreamFrom,
      patchNodeData,
      pushToast,
    ],
  )

  const executeExpertTeamOnly = useCallback(
    async (expertNodeId: string, freshPathsByNode: Map<string, string[]>): Promise<boolean> => {
      const existing = runningNodePromises.current.get(expertNodeId)
      if (existing) return existing
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === expertNodeId)
        if (!target || target.type !== 'specialistNode' || target.data.kind !== 'expert_team') return false
        const data = target.data as AdvancedData
        const { promptParts, connected } = collectUpstreamFrom(
          expertNodeId, graphRef.current.nodes, graphRef.current.edges, freshPathsByNode, taskByIdRef.current,
        )
        runningNodes.current.add(expertNodeId)
        patchNodeData(expertNodeId, { running: true }, false)
        try {
          if (data.expertReview) throw Error(reviewRequired)
          const references = [...new Set([...(connected.image ?? []), ...(data.referencePaths ?? [])])]
          const paused = await executeExpertTeam(
            { ...data, upstreamText: promptParts.join('\n') }, references, connected.file ?? [],
            useWorkbench.getState().skills, model => selectedTextModel(providers, model), api,
            (update) => patchNodeData(expertNodeId, update, false),
          )
          if (paused) throw Error(reviewRequired)
          return true
        } catch (error) {
          useWorkbench.setState({ bannerError: error instanceof Error ? error.message : String(error) })
          return false
        } finally {
          runningNodes.current.delete(expertNodeId)
          patchNodeData(expertNodeId, { running: false }, false)
        }
      })()
      runningNodePromises.current.set(expertNodeId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(expertNodeId) === promise) {
          runningNodePromises.current.delete(expertNodeId)
        }
      }
    },
    [runningNodes, runningNodePromises, graphRef, taskByIdRef, providers, collectUpstreamFrom, patchNodeData],
  )

  const executeUpstreamPaintOnly = useCallback(
    async (paintId: string, freshPathsByNode: Map<string, string[]>): Promise<boolean> => {
      const existing = runningNodePromises.current.get(paintId)
      if (existing) {
        // Each downstream run owns its own input snapshot, even when sharing a job.
        if (!await existing) return false
        const data = graphRef.current.nodes.find(node => node.id === paintId)?.data as PaintNodeData | undefined
        const task = data?.lastTaskId && taskByIdRef.current.get(data.lastTaskId)
        if (!task || task.status !== 'succeeded' || !task.resultPaths.length) return false
        freshPathsByNode.set(paintId, task.resultPaths.map(path => data?.resultReplacements?.[path] ?? path))
        return true
      }
      const promise = (async (): Promise<boolean> => {
        const target = graphRef.current.nodes.find((n) => n.id === paintId)
        if (!target) return false
        const gData = target.data as PaintNodeData
        let task = gData.lastTaskId ? taskByIdRef.current.get(gData.lastTaskId) : undefined
        if (!task || (task.status !== 'queued' && task.status !== 'running')) {
          const { nodes: currentNodes, edges: currentEdges } = graphRef.current
          const { promptParts, imagePaths } = collectUpstreamFrom(
            paintId,
            currentNodes,
            currentEdges,
            freshPathsByNode,
            taskByIdRef.current,
          )
          runningNodes.current.add(paintId)
          patchNodeData(paintId, { running: true }, false)
          try {
            const verifyInputs = guardGenerationInputs(graphRef, paintId)
            const input = await paintRequest(gData, imageProviders, promptParts, imagePaths)
            verifyInputs()
            if (task?.status === 'succeeded' && task.resultPaths.length && samePaintRequest(input, task)) {
              freshPathsByNode.set(paintId, task.resultPaths.map(path => gData.resultReplacements?.[path] ?? path))
              return true
            }
            task = await api.createTask(input)
            taskByIdRef.current.set(task.id, task)
            useWorkbench.getState().trackSubmittedTask(task)
            recordPaintTask(paintId, task.id)
            await refreshTasks()
          } catch (error) {
            useWorkbench.setState({ bannerError: `上游「${gData.title || '绘画'}」提交失败：${error instanceof Error ? error.message : String(error)}` })
            return false
          } finally {
            runningNodes.current.delete(paintId)
            patchNodeData(paintId, { running: false }, false)
          }
        }
        const taskId = task.id
        const deadline = Date.now() + 10 * 60 * 1000
        while (task && (task.status === 'queued' || task.status === 'running')) {
          if (Date.now() > deadline) {
            useWorkbench.setState({ bannerError: `等待上游「${gData.title || '绘画'}」超时，请稍后重试` })
            return false
          }
          await new Promise<void>((resolve) => { window.setTimeout(resolve, 700) })
          await refreshTasks()
          task = useWorkbench.getState().tasksById[taskId]
          if (task) taskByIdRef.current.set(taskId, task)
        }
        if (task?.status === 'succeeded' && task.resultPaths.length > 0) {
          const current = graphRef.current.nodes.find(node => node.id === paintId)?.data as PaintNodeData | undefined
          if (!current || current.lastTaskId !== taskId) return false
          freshPathsByNode.set(paintId, task.resultPaths.map(path => current.resultReplacements?.[path] ?? path))
          return true
        }
        const reason = task?.error || (task?.status === 'cancelled' ? '任务已取消' : '未生成有效图片')
        useWorkbench.setState({ bannerError: `上游「${gData.title || '绘画'}」未完成：${reason}` })
        return false
      })()
      runningNodePromises.current.set(paintId, promise)
      try {
        return await promise
      } finally {
        if (runningNodePromises.current.get(paintId) === promise) {
          runningNodePromises.current.delete(paintId)
        }
      }
    },
    [runningNodes, runningNodePromises, graphRef, taskByIdRef, collectUpstreamFrom, imageProviders, patchNodeData, recordPaintTask, refreshTasks],
  )

  const executeDubOnly = useCallback(async (id: string, fresh?: Map<string, string[]>) => {
    const existing = runningNodePromises.current.get(id)
    if (existing) return existing
    const job = (async () => {
      const { nodes, edges } = graphRef.current
      const target = nodes.find(n => n.id === id && n.data.kind === 'video_dub')
      if (!target) return false
      const runId = crypto.randomUUID()
      try {
        const { connected, promptParts } = collectUpstreamFrom(id, nodes, edges, fresh ?? imagePathsByNodeRef.current, taskByIdRef.current)
        const input = dubInput(target.data.dub as DubSettings, connected.video, connected.audio, promptParts)
        if (!input.video) throw Error('请选择或连接原片')
        if (!input.providerId || !input.model) throw Error('请选择已配置的 API 平台和配音模型')
        if (input.operation === 'speech' && (!input.text || !input.voice)) throw Error('请填写音色和台词，或连接上游文字')
        activeChatRunIdsRef.current.set(id, runId)
        runningNodes.current.add(id)
        patchNodeData(id, { running: true, dubError: '' }, false)
        preparingBreakdowns.current.add(runId)
        const dubSignature = JSON.stringify(input)
        const option = await validateMediaChoice(input.operation, input)
        if (!preparingBreakdowns.current.delete(runId)) throw Error('已停止配音')
        if (input.operation === 'speech') {
          if (!option.voices.includes(input.voice)) throw Error('当前音色不可用，请重新选择')
          if (option.speed && (input.speed < option.speed[0] || input.speed > option.speed[1])) throw Error('请调整语速至模型允许的范围')
          if (!option.speed) input.speed = 1
          if (!option.instructions) input.prompt = ''
        }
        const resultPath = await api.canvasProcessVideo({ ...input, runId, wav: option.wav })
        patchNodeData(id, { resultPath, dubSignature, running: false }, false)
        return true
      } catch (error) {
        const dubError = error instanceof Error ? error.message : String(error)
        patchNodeData(id, { running: false, dubError }, false)
        useWorkbench.setState({ bannerError: dubError })
        return false
      } finally {
        preparingBreakdowns.current.delete(runId)
        activeChatRunIdsRef.current.delete(id)
        runningNodes.current.delete(id)
      }
    })()
    runningNodePromises.current.set(id, job)
    try { return await job } finally { runningNodePromises.current.delete(id) }
  }, [activeChatRunIdsRef, collectUpstreamFrom, graphRef, imagePathsByNodeRef, patchNodeData, runningNodePromises, runningNodes, taskByIdRef])

  const runMediaUpstream = useCallback(async (node: Node) => {
    const id = node.id
    const signal = activeCodexRun.current?.signal ?? new AbortController().signal
    const job: WorkflowJob = {
      signal, startedAt: Date.now(), track() {},
      read(key = id) {
        const current = graphRef.current.nodes.find(n => n.id === key)
        if (!current) throw Error('上游节点已删除')
        return current
      },
      wait: (probe, timeout) => waitForWorkflow(signal, probe, timeout),
    }
    if (++mediaRuns.current === 1) setMountWorkflow(true)
    try {
      await job.wait(() => workflowRunners.has(id), 10000)
      const data = job.read().data
      if (data.kind === 'video' && data.videoTask && !['SUCCEEDED','FAILED','CANCELED'].includes(String(data.videoStatus))) {
        await job.wait(() => {
          const current = job.read().data
          if (['FAILED','CANCELED'].includes(String(current.videoStatus))) throw Error(String(current.videoError || '上游视频未完成'))
          return current.videoStatus === 'SUCCEEDED' && !!current.resultPath
        })
      } else {
        await workflowRunners.get(id)!(job)
        await job.wait(() => {
          const current = job.read().data
          return !!current.resultPath && (current.resultPath !== data.resultPath || current.mediaSignature !== data.mediaSignature ||
            (current.videoRun !== data.videoRun && current.videoStatus === 'SUCCEEDED'))
        }, 10000)
      }
      // Validate before resolving the shared promise so concurrent consumers also stop.
      if (data.kind === 'video') {
        const current = job.read()
        const { nodes, edges } = graphRef.current
        const pathsByNode = imagePathsByNodeRef.current
        const inputs = collectUpstreamFrom(id, nodes, edges, pathsByNode, taskByIdRef.current)
        if (shouldRunUpstreamNode(current, {
          ...inputs, providers, connectedFiles: creativeFiles(inputs.connected),
          pathsByNode, taskById: taskByIdRef.current,
        })) throw Error('等待期间上游视频输入已变化，请确认后重新运行')
      }
      return true
    } finally {
      if (--mediaRuns.current === 0 && !activeCodexRun.current) setMountWorkflow(false)
    }
  }, [activeCodexRun, graphRef, setMountWorkflow, workflowRunners, collectUpstreamFrom, providers, taskByIdRef, imagePathsByNodeRef])

  const characterRuns = useRef(new Map<string, { controller: AbortController; result: Promise<string[]>; outputs: Promise<string[]>[] }>())
  const runCharacter = useCallback((id: string, upstream: Map<string, string[]> | (() => Promise<Map<string, string[]>>), slot: 0 | 1 | 'both' = 'both') => {
    const existing = characterRuns.current.get(id)
    if (existing) return slot === 'both' ? existing.result : Promise.race([existing.outputs[slot], existing.result])
    const publish: ((paths: string[]) => void)[] = []
    const outputs = [0, 1].map(() => new Promise<string[]>(resolve => { publish.push(resolve) }))
    const controller = new AbortController()
    const { signal } = controller
    const result = (async () => {
      patchNodeData(id, { running: true, characterError: undefined }, false)
      const fresh = typeof upstream === 'function' ? await upstream() : upstream
      signal.throwIfAborted()
      const { nodes, edges } = graphRef.current
      const node = nodes.find(item => item.id === id)
      if (!node) throw Error('人物节点已删除')
      const data = node.data as AdvancedData
      const { promptParts, imagePaths } = collectUpstreamFrom(id, nodes, edges, fresh, taskByIdRef.current)
      const input = characterInput(data, promptParts, imagePaths)
      const options = canvasImageOptions(canvasImageEditProviders(providers, { includeDreamina: true }), data.imageModel)
      const model = selectedModel(options.selection)
      const dreamina = options.providers.find(provider => provider.id === model.providerId)?.transport === 'dreamina_canvas'
      return generateCharacterViews(input, model, data, signal, {
        createTask: request => {
          const explicit = dreamina && dreaminaOptions(model.model, request.kind === 'image2image').resolutions.includes(input.resolution)
          return api.createTask(explicit
            ? { ...request, params: { ...request.params, dreaminaCanvasResolution: input.resolution } }
            : request)
        },
        getTask: api.getTask, cancelTask: api.cancelTask,
        exists: () => graphRef.current.nodes.some(item => item.id === id),
        track: task => useWorkbench.getState().trackSubmittedTask(task),
        update: (paths, completed) => {
          const current = graphRef.current
          const source = current.nodes.find(item => item.id === id)
          if (!source) return
          const output = characterResult(source, current.nodes, current.edges, paths, completed)
          recordEdit()
          patchNodeData(id, { characterPaths: paths, characterSignature: input.signature, characterExpanded: true }, false)
          const latest = graphRef.current
          graphRef.current = { ...latest, nodes: [...latest.nodes, output.node], edges: [...latest.edges, output.edge] }
          setNodes(list => [...list, output.node])
          setEdges(list => [...list, output.edge])
          void useWorkbench.getState().ensureCanvasPreview(paths[completed], 'image', { priority: 'high', maxEdge: 600 })
          publish[completed](paths)
        },
      })
    })().catch(error => {
      const message = signal.aborted ? '已取消生成' : error instanceof Error ? error.message : String(error)
      patchNodeData(id, { characterError: message }, false)
      throw Error(message)
    }).finally(() => {
      characterRuns.current.delete(id)
      patchNodeData(id, { running: false }, false)
      void refreshTasks()
    })
    characterRuns.current.set(id, { controller, result, outputs })
    return slot === 'both' ? result : Promise.race([outputs[slot], result])
  }, [collectUpstreamFrom, graphRef, patchNodeData, providers, refreshTasks, taskByIdRef, recordEdit, setNodes, setEdges])

  const ensureUpstreamExecuted = useCallback(
    async (targetId: string, waitingNodeId = targetId): Promise<Map<string, string[]>> => {
      const freshPathsByNode = new Map(imagePathsByNodeRef.current)
      const characterSlots = new Map<string, 0 | 1 | 'both'>()
      const ancestors = collectTopologicalUpstream(targetId, graphRef.current.nodes, graphRef.current.edges, characterSlots)
      if (!ancestors.length) return freshPathsByNode
      try {
        for (const ancestor of ancestors) {
          if (!graphRef.current.nodes.some(node => node.id === targetId)) throw Error('等待上游期间目标节点已删除')
          const workflow = activeCodexRun.current
          if (workflow?.targets.has(targetId)) {
            workflow.signal.throwIfAborted()
            if (workflow.done.has(ancestor.id)) continue
          }
          let latestNode = graphRef.current.nodes.find((item) => item.id === ancestor.id)
          if (!latestNode) throw Error('等待期间上游节点已删除，请确认连线后重新运行')
          const waitingLabel = `等待上游「${nodeDisplayName(latestNode)}」`
          if (isBatchLoopTarget(latestNode) && (latestNode.data as PaintNodeData).activeTaskIds?.length) {
            // Each loop job has distinct inputs. Replaying the last one would replace the collection.
            const deadline = Date.now() + 10 * 60 * 1000
            let batch = latestNode.data as PaintNodeData
            const ids = batch.activeTaskIds
            if (batch.running || batchPaintPending(batch.activeTaskIds, taskByIdRef.current)) {
              patchNodeData(waitingNodeId, { upstreamWaitingLabel: waitingLabel }, false)
            }
            while (batch.running || batchPaintPending(batch.activeTaskIds, taskByIdRef.current)) {
              if (Date.now() > deadline) throw new Error(`${waitingLabel}超时，请稍后重试`)
              await new Promise(resolve => window.setTimeout(resolve, 700))
              const current = graphRef.current.nodes.find(node => node.id === ancestor.id)
              if (!current) throw new Error('上游批量执行节点已删除')
              batch = current.data as PaintNodeData
            }
            const paths = batch.batchLoopOutput && !batch.activeTaskIds
              ? canvasUploadImages(batch).map(item => item.path)
              : batchPaintPaths(batch.activeTaskIds ?? ids ?? [], taskByIdRef.current, batch.resultReplacements)
            if (!paths.length) throw new Error('上游批量执行没有可用图片，请先重新生成')
            freshPathsByNode.set(ancestor.id, paths)
            continue
          }
          if (latestNode.type === 'specialistNode' && ['batch_gen','one_click_clone','product_retouch'].includes(String(latestNode.data.kind))
              && !freshPathsByNode.get(latestNode.id)?.length && graphRef.current.edges.some(edge =>
                edge.source === ancestor.id && (edge as ScreenInputEdge).commerceInput && (edge.target === targetId || ancestors.some(n => n.id === edge.target)))) {
            throw Error('请先在上游「' + nodeDisplayName(latestNode) + '」完成生成，再运行下游节点')
          }
          const ongoing = runningNodePromises.current.get(latestNode.id)
          if (ongoing) {
            patchNodeData(waitingNodeId, { upstreamWaitingLabel: waitingLabel }, false)
            const ok = await ongoing
            if (!ok) throw new Error(`上游「${nodeDisplayName(latestNode)}」运行失败，已中止运行当前节点`)
            latestNode = graphRef.current.nodes.find(item => item.id === ancestor.id)
            if (!latestNode) throw Error('等待期间上游节点已删除，请确认连线后重新运行')
            const finishedTask = typeof latestNode.data.lastTaskId === 'string'
              ? taskByIdRef.current.get(latestNode.data.lastTaskId)
              : undefined
            if (finishedTask?.status === 'succeeded' && finishedTask.resultPaths.length) {
              const replacements = (latestNode.data as PaintNodeData).resultReplacements
              freshPathsByNode.set(latestNode.id, finishedTask.resultPaths.map(path => replacements?.[path] ?? path))
            }
          }
          const { promptParts, imagePaths, connected } = collectUpstreamFrom(
            latestNode.id,
            graphRef.current.nodes,
            graphRef.current.edges,
            freshPathsByNode,
            taskByIdRef.current,
          )
          if (isSegmentPlanner(latestNode.data.kind) && !connected['video:result']?.length) {
            throw Error('请先在「' + nodeDisplayName(latestNode) + '」展开分段并连接合片时间线')
          }
          const characterSlot = characterSlots.get(latestNode.id)
          const needsRun = shouldRunUpstreamNode(latestNode, {
            characterSlot,
            providers,
            promptParts,
            imagePaths,
            connected, connectedFiles: creativeFiles(connected),
            pathsByNode: freshPathsByNode,
            taskById: taskByIdRef.current,
            paintNeedsRefresh,
          })
          if (!needsRun) continue
          patchNodeData(waitingNodeId, { upstreamWaitingLabel: waitingLabel }, false)
          let ok = true
          if (latestNode.data.kind === 'character_views') {
            freshPathsByNode.set(latestNode.id, await runCharacter(latestNode.id, freshPathsByNode, characterSlot))
          } else if (latestNode.type === 'specialistNode' && ['video', 'video_timeline'].includes(String(latestNode.data.kind))) {
            const run = runMediaUpstream(latestNode)
            runningNodePromises.current.set(latestNode.id, run)
            try { ok = await run } finally { runningNodePromises.current.delete(latestNode.id) }
          } else if (latestNode.type === 'chatNode') {
            ok = await executeChatNodeOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'promptNode') {
            ok = await executePromptLlmOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'specialistNode' && latestNode.data.kind === 'reverse_prompt') {
            ok = await executeReversePromptOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'specialistNode' && latestNode.data.kind === 'video_breakdown') {
            ok = await executeVideoBreakdownOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'specialistNode' && latestNode.data.kind === 'video_dub') {
            ok = await executeDubOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'specialistNode' && latestNode.data.kind === 'expert_team') {
            ok = await executeExpertTeamOnly(latestNode.id, freshPathsByNode)
          } else if (latestNode.type === 'paintNode' || latestNode.type === 'generatorNode') {
            ok = await executeUpstreamPaintOnly(latestNode.id, freshPathsByNode)
          }
          if (!ok) {
            const detail = useWorkbench.getState().bannerError
            throw new Error(detail || `上游「${nodeDisplayName(latestNode)}」运行失败，已中止运行当前节点`)
          }
        }
        return freshPathsByNode
      } finally {
        patchNodeData(waitingNodeId, { upstreamWaitingLabel: undefined }, false)
      }
    },
    [activeCodexRun, imagePathsByNodeRef, graphRef, runningNodePromises, taskByIdRef, providers,
      collectUpstreamFrom,
      executeChatNodeOnly,
      executeExpertTeamOnly,
      executePromptLlmOnly,
      executeReversePromptOnly,
      executeVideoBreakdownOnly, executeDubOnly, runMediaUpstream,
      executeUpstreamPaintOnly, runCharacter,
      patchNodeData,
      paintNeedsRefresh,
    ],
  )

  const onCharacterRun = useCallback((id: string, cancel = false) => {
    if (cancel) characterRuns.current.get(id)?.controller.abort()
    else void runCharacter(id, () => ensureUpstreamExecuted(id)).catch(() => { /* Shown on the node. */ })
  }, [ensureUpstreamExecuted, runCharacter])

  const ensureUpstreamForInteractiveNode = useCallback(
    async (nodeId: string) => {
      const previous = imagePathsByNodeRef.current
      const verifyInputs = graphRef.current.nodes.find(node => node.id === nodeId)?.data.kind === 'video'
        ? guardGenerationInputs(graphRef, nodeId) : undefined
      const freshPathsByNode = await ensureUpstreamExecuted(nodeId)
      verifyInputs?.()
      const { promptParts, imagePaths, connected } = collectUpstreamFrom(
        nodeId,
        graphRef.current.nodes,
        graphRef.current.edges,
        freshPathsByNode,
        taskByIdRef.current,
      )
      // Track replacements by upstream node and output slot, not flattened product order.
      const replacements = new Map<string, string>()
      if (['batch_gen', 'batch_loop'].includes(String(graphRef.current.nodes.find(node => node.id === nodeId)?.data.kind))) {
        for (const edge of graphRef.current.edges) {
          if (edge.target !== nodeId || (edge.targetHandle !== 'image' && edge.targetHandle !== 'paint-input')) continue
          const fresh = freshPathsByNode.get(edge.source)
          previous.get(edge.source)?.forEach((path, index) => {
            const next = fresh?.[index]
            if (next && next !== path && !connected.image?.includes(path)) replacements.set(path, next)
          })
        }
      }
      return {
        replacements,
        upstreamText: [...new Set(promptParts)].join('\n'),
        imagePaths,
        connected,
      }
    },
    [imagePathsByNodeRef, graphRef, taskByIdRef, collectUpstreamFrom, ensureUpstreamExecuted],
  )

  const runChatNode = useCallback(
    async (chatId: string) => {
      const target = graphRef.current.nodes.find((n) => n.id === chatId)
      if (!target || runningNodes.current.has(chatId)) return
      try {
        const freshPathsByNode = await ensureUpstreamExecuted(chatId)
        await executeChatNodeOnly(chatId, freshPathsByNode)
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        useWorkbench.setState({ bannerError: error })
      }
    },
    [graphRef, runningNodes, ensureUpstreamExecuted, executeChatNodeOnly],
  )

  const runVideoBreakdownNode = useCallback(
    async (breakdownId: string) => {
      const target = graphRef.current.nodes.find((n) => n.id === breakdownId)
      if (!target || runningNodes.current.has(breakdownId)) return
      try {
        const freshPathsByNode = await ensureUpstreamExecuted(breakdownId)
        await executeVideoBreakdownOnly(breakdownId, freshPathsByNode)
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        patchNodeData(breakdownId, { breakdownError: error }, false)
        useWorkbench.setState({ bannerError: error })
      }
    },
    [graphRef, runningNodes, ensureUpstreamExecuted, executeVideoBreakdownOnly, patchNodeData],
  )

  const runPaintNode = useCallback(
    async (paintId: string, workflow?: WorkflowJob, concurrentBatch = false) => {
      const target = graphRef.current.nodes.find((n) => n.id === paintId)
      if (!target || runningNodes.current.has(paintId) || runningNodePromises.current.has(paintId)) return
      const initialData = target.data as PaintNodeData
      if (initialData.comfyOutcome) return
      const previous = initialData.lastTaskId ? useWorkbench.getState().tasksById[initialData.lastTaskId] : undefined
      if (previous?.status === 'queued' || previous?.status === 'running' || batchPaintPending(initialData.activeTaskIds, taskByIdRef.current)) return
      // Downstream runs must wait for the manual submission to acquire its task ID.
      let finishSubmission!: (accepted: boolean) => void
      const submission = new Promise<boolean>(resolve => { finishSubmission = resolve })
      runningNodePromises.current.set(paintId, submission)
      let accepted = false
      const verifyInputs = guardGenerationInputs(graphRef, paintId)
      runningNodes.current.add(paintId)
      patchNodeData(paintId, { running: true, paintSubmissionError: undefined }, false)
      try {
        const freshPathsByNode = await ensureUpstreamExecuted(paintId)
        verifyInputs()
        const latestTarget = graphRef.current.nodes.find((n) => n.id === paintId)
        if (!latestTarget) throw Error('绘画节点已删除')
        const gData = latestTarget.data as PaintNodeData
        const { promptParts, imagePaths } = collectUpstreamFrom(
          paintId,
          graphRef.current.nodes,
          graphRef.current.edges,
          freshPathsByNode,
          taskByIdRef.current,
        )
        const input = await paintRequest(gData, imageProviders, promptParts, imagePaths)
        if (concurrentBatch) input.params = { ...input.params, concurrentBatch }
        if (gData.retouchRunId && !input.referencePaths?.length) throw new Error('请添加商品原图后再精修')
        const retry = gData.renderResult && previous && ['failed', 'cancelled'].includes(previous.status)
          && samePaintRequest(input, previous)
        workflow?.signal.throwIfAborted()
        verifyInputs()
        const created = retry ? await api.retryTask(previous.id) : await api.createTask(input)
        taskByIdRef.current.set(created.id, created)
        workflow?.track(created)
        recordPaintTask(paintId, created.id)
        useWorkbench.getState().trackSubmittedTask(created)
        accepted = true
        // Release the area under the composer. The user can reselect this card while it runs.
        if (!gData.renderResult) {
          setNodes(current => current.map(node => node.id === paintId && node.selected
            ? { ...node, selected: false } : node))
        }
        if (gData.retouchSubmissionError) patchNodeData(paintId, { retouchSubmissionError: undefined }, false)
        if (gData.expansionSubmissionError) patchNodeData(paintId, { expansionSubmissionError: undefined }, false)
        void refreshTasks()
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err)
        if (initialData.canvasExpansion) patchNodeData(paintId, { expansionSubmissionError: error }, false)
        else if (initialData.retouchRunId) patchNodeData(paintId, { retouchSubmissionError: error }, false)
        else if (!initialData.renderResult) patchNodeData(paintId, { paintSubmissionError: imageTaskFailureReason(error) }, false)
        else useWorkbench.setState({ bannerError: error })
        if (workflow) throw err
      } finally {
        finishSubmission(accepted)
        if (runningNodePromises.current.get(paintId) === submission) runningNodePromises.current.delete(paintId)
        runningNodes.current.delete(paintId)
        patchNodeData(paintId, { running: false }, false)
      }
    },
    [runningNodes, runningNodePromises, graphRef, taskByIdRef, imageProviders, ensureUpstreamExecuted, collectUpstreamFrom, patchNodeData, recordPaintTask, refreshTasks, setNodes],
  )

  return {
    onCharacterRun, ensureUpstreamExecuted, recordPaintTask, ensureUpstreamForInteractiveNode, runPaintNode,
    executePromptLlmOnly, runChatNode, cancelChatNode, spawnPaintFromChat, spawnVideoFromCreative, expandRemix, executeChatNodeOnly,
    executeReversePromptOnly, executeVideoBreakdownOnly, runVideoBreakdownNode, executeDubOnly,
  }
}
