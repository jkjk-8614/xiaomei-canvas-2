import { shotTextRule, withShotTextRule } from '../graph/scriptTextRules'
import { useLayoutEffect, useRef } from 'react'
import { resolveVideoSettings } from './videoSettings'
import { videoSignature } from './mediaInputs'
import { frameRequirement, happywanFrameWarnings } from '../../video/videoFrameSlots'
import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import { api } from '../../../api'
import { canvasChatOptions, providerDisplayName } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { optimizeCanvasPrompt } from '../graph/canvasNodeData'
import { canvasFileKind } from '../graph/canvasNodePorts'
import { missingVideoTask, videoResultPatch, VIDEO_PROVIDER_REQUIRED, currentTimestamp, type VideoRun } from './videoModel'
import type { useCanvasVideoNodeState } from './useCanvasVideoNodeState'
import type { useVideoPrompt } from './useVideoPrompt'
import type { CanvasVideoNode } from './CanvasVideoNode'

type SourceProps = Parameters<typeof CanvasVideoNode>[0]

interface Inputs {
  canvasVideoNodeState: ReturnType<typeof useCanvasVideoNodeState>
  videoPrompt: ReturnType<typeof useVideoPrompt>
  data: SourceProps['data']
}

export function useVideoSubmission({ canvasVideoNodeState, videoPrompt, data }: Inputs) {
  const {
    patch, action, active, flow, doubao, yanzu, runway, genericHttp, choices,
    imageOnlyStorage, storageWarning, configured, referenceSource, uploadToMediaStorage, ratioForApi,
  } = canvasVideoNodeState
  const { remote, setQueryError, running, inputHint, setNow, setSubmitting, setRefresh } = videoPrompt

  // A late cancellation response must not overwrite a newer run.
  const activeTask = useRef(remote)
  const cancelPreparation = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    activeTask.current = running ? remote : null
    return () => { activeTask.current = null }
  }, [running, remote])

  function resumeQuery() {
    setQueryError(undefined)
    setRefresh((value) => value + 1)
  }

  async function cancelActiveTask() {
    if (videoPrompt.submitting) {
      cancelPreparation.current?.()
      return
    }
    if (!remote) return
    try {
      if (remote.queued) {
        const task = await api.cancelTask(remote.id)
        if (activeTask.current !== remote) return
        if (task.status === 'cancelled') {
          setQueryError(undefined)
          patch(videoResultPatch(data, 'CANCELED'), false)
          void useWorkbench.getState().refreshTasks()
        } else resumeQuery()
      } else if (remote.workbench) {
        const job = await api.cancelVideoWorkbenchJob(remote.id)
        if (activeTask.current !== remote) return
        setQueryError(undefined)
        patch(videoResultPatch(data, job.status.toUpperCase(), job.resultPath, job.error), false)
      } else {
        // Runway tasks are polled directly. Stop tracking without deleting remote media.
        setQueryError(undefined)
        patch(videoResultPatch(data, 'CANCELED'), false)
      }
    } catch (error) {
      if (activeTask.current !== remote) return
      const message = error instanceof Error ? error.message : String(error)
      if (missingVideoTask(message)) patch(videoResultPatch(data, 'FAILED', null, message), false)
      else setQueryError(message)
    }
  }

  function run() {
    if (!running && !action.busy && !inputHint) void action.run(() => submit())
  }

  async function submit(signal?: AbortSignal) {
    if (!active) throw new Error(VIDEO_PROVIDER_REQUIRED)
    if (!flow && !doubao && !yanzu && !runway && !genericHttp) {
      throw new Error(`当前平台「${active.name}」暂不支持在画布直接提交视频生成，请切换其他视频平台。`)
    }
    if (active.transport === 'http' && !active.hasKey) {
      throw new Error(`请先在 API 设置为「${providerDisplayName(active)}」配置密钥`)
    }
    const refreshed = data.onEnsureUpstream ? await data.onEnsureUpstream() : null
    const effectiveConnected = refreshed?.connected ?? data.connected
    const effectiveUpstreamText = refreshed ? refreshed.upstreamText : data.upstreamText
    const settings = resolveVideoSettings({ ...data, connected: effectiveConnected, pendingUpstreamNames: [] }, choices)
    const { selectedMode, keyframeMode, caps, model, aspect, resolution, duration, count,
      frames: effectiveFrames, keyframes: effectiveKeyframes, references: effectiveReferences,
      multimodal: effectiveMultimodal, mode: effectiveMode, reference: effectiveReference,
      visibleReferences: workbenchPaths } = settings
    if (settings.productIssue) throw Error(settings.productIssue)
    if (data.workshopApprovedFrame !== undefined && (!data.workshopApprovedFrame ||
      workbenchPaths.length !== 1 || workbenchPaths[0] !== data.workshopApprovedFrame ||
      !(selectedMode === 'image' || (keyframeMode && effectiveFrames.frameMode === 'first')))) {
      throw Error('商品首帧未确认或已变化，请回到分镜工坊核对')
    }
    if (signal && data.workshopDirect) {
      const approved = data.imageOrder ?? []
      if (!approved.length || approved.length !== workbenchPaths.length ||
        approved.some((path, index) => path !== workbenchPaths[index])) {
        throw Error('本镜参考图或顺序已变化，请在工坊重新核对')
      }
    }
    const mediaSignature = videoSignature(data, effectiveUpstreamText ?? '', settings)
    if (['frame:first', 'frame:last'].some(key => (effectiveConnected[key]?.length ?? 0) > 1)) {
      throw Error('首帧和尾帧各只能连接一张图片')
    }
    if ((effectiveConnected['image:first'] || effectiveConnected['image:last']) && !keyframeMode) {
      throw Error('当前模型不支持独立首尾帧，请切换支持首尾帧的模型')
    }
    if ((effectiveConnected['video:reference'] || effectiveConnected['audio:reference']) && selectedMode !== 'auto') {
      throw Error('参考视频和音频需要支持全能参考的模型，请检查输入模式')
    }
    const issue = keyframeMode && frameRequirement(effectiveFrames.frameMode, caps.frameRequirementKind)
    if (issue) throw new Error(issue)
    if (effectiveMode !== 'text' && !effectiveReference) throw new Error('请连接或选择参考素材')

    const counts = { image: 0, video: 0, audio: 0 }
    for (const path of workbenchPaths) {
      const kind = canvasFileKind(path)
      if (kind !== 'file') counts[kind] += 1
    }
    if (imageOnlyStorage && caps.supportsReferenceStorage && (counts.video || counts.audio)) throw new Error(storageWarning)
    if (caps.maxVideos === 0 && counts.video > 0) {
      throw new Error(`当前模型「${model}」暂不支持视频参考素材，请移除视频参考后重试`)
    }
    if (caps.maxAudio === 0 && counts.audio > 0) {
      throw new Error(`当前模型「${model}」暂不支持音频参考素材，请移除音频参考后重试`)
    }
    if (caps.audioRequiresImage && counts.audio > 0 && counts.image === 0) {
      throw new Error(`${model} 使用音频参考时需要同时提供参考图`)
    }
    if (counts.image > caps.maxImages) {
      throw new Error(`${model} 最多支持 ${caps.maxImages} 张参考图`)
    }
    if (counts.video > caps.maxVideos) {
      throw new Error(`${model} 最多支持 ${caps.maxVideos} 段参考视频`)
    }
    if (counts.audio > caps.maxAudio) {
      throw new Error(`${model} 最多支持 ${caps.maxAudio} 段参考音频`)
    }
    if (workbenchPaths.length > caps.maxTotalReferences) {
      throw new Error(`${model} 参考素材合计最多 ${caps.maxTotalReferences} 项`)
    }

    const baseText = [effectiveUpstreamText?.trim(), data.request?.trim()].filter(Boolean).join('\n')
    if (!baseText) throw new Error('请输入视频提示词')
    if (caps.promptLimit && baseText.length > caps.promptLimit) {
      throw new Error(`${model} 提示词最多支持 ${caps.promptLimit} 个字符`)
    }

    const startedAt = currentTimestamp()
    const videoRun: VideoRun = { model, providerId: active.id, startedAt }
    setNow(startedAt)
    setSubmitting(videoRun)
    setQueryError(undefined)

    // Preparation can wait on prompt enhancement or image metadata before a job exists.
    let cancelled = false
    const stopped = new Promise<never>((_, reject) => {
      cancelPreparation.current = () => {
        cancelled = true
        reject(new Error('已取消视频提交'))
      }
    })
    try {
      const enhancedPrompt = data.videoEnhancePrompt
        ? await Promise.race([stopped, optimizeCanvasPrompt('视频', canvasChatOptions(configured, data.textModel).selection, data.request ?? '', effectiveUpstreamText)])
        : baseText
      const videoText = effectiveUpstreamText?.includes(shotTextRule) ? withShotTextRule(enhancedPrompt) : enhancedPrompt
      const finalPrompt = [settings.productPrompt, videoText, data.videoLockCamera ? '固定镜头，保持相机位置、焦距和构图。' : '']
        .filter(Boolean)
        .join('\n')

      if (caps.promptLimit && finalPrompt.length > caps.promptLimit) {
        throw new Error(model + ' 最终提示词超出上限，请缩短提示词或关闭附加提示选项')
      }
      if (yanzu || genericHttp) {
        const happyFrames = caps.adapterKind === 'api_6789' && caps.frameRequirementKind === 'first_required'
          && (keyframeMode || selectedMode === 'image')
        if (happyFrames) {
          const sizes = await Promise.race([stopped, Promise.all(workbenchPaths.map(path => api.canvasImageSize(path)))])
          const warnings = happywanFrameWarnings(aspect, sizes, finalPrompt)
          signal?.throwIfAborted()
          if (warnings.length && !window.confirm([...warnings, '', '仍按当前设置提交 Happywan 视频吗？'].join('\n'))) {
            if (signal) throw new Error('已取消 Happywan 视频提交')
            return
          }
        }
        signal?.throwIfAborted()
        // Once IPC starts, wait for the id so cancellation reaches the database.
        cancelPreparation.current = () => { cancelled = true }
        let job = await api.submitVideoWorkbenchJob({
          groupId: '',
          groupName: data.title || '画布视频',
          imagePaths: workbenchPaths,
          providerId: active.id,
          model,
          prompt: finalPrompt,
          params: {
            ratio: aspect,
            resolution,
            duration,
            ...((yanzu || caps.frameRequirementKind === 'first_required') && keyframeMode && { frameMode: effectiveFrames.frameMode }),
            ...(caps.adapterKind === 'api_6789' && caps.frameRequirementKind === 'first_required' && selectedMode === 'image' && { frameMode: 'first' }),
            ...(yanzu && selectedMode === 'image' && yanzu.frames && model !== 'M-MiniMax-H3' && { frameMode: 'first' }),
            referenceSource,
            uploadToMediaStorage,
          },
        }, true)
        if (cancelled && (job.status === 'queued' || job.status === 'running')) {
          cancelled = false
          try {
            job = await api.cancelVideoWorkbenchJob(job.id)
          } catch (error) {
            // Keep the job attached so the user can retry cancellation.
            setQueryError(error instanceof Error ? error.message : String(error))
          }
        }
        if (job.status === 'failed') throw new Error(job.error || '视频提交失败')
        if (job.status === 'cancelled') {
          patch({
            videoTask: null,
            videoRun: { ...videoRun, finishedAt: currentTimestamp() },
            videoStatus: 'CANCELED',
            videoError: null,
          }, false)
          return
        }
        if (job.status === 'succeeded') {
          if (!job.resultPath) throw new Error('视频任务未返回可播放的文件')
          patch({
            mediaSignature,
            videoTask: { providerId: active.id, id: job.id, workbench: true },
            videoRun: { ...videoRun, finishedAt: currentTimestamp() },
            videoStatus: 'SUCCEEDED',
            videoError: null,
            resultPath: job.resultPath,
            flowVideos: [],
          }, false)
          return
        }
        patch({
          videoTask: { providerId: active.id, id: job.id, workbench: true, signature: mediaSignature },
          videoRun,
          videoStatus: job.status.toUpperCase(),
          videoError: null,
        }, false)
        return
      }
      if (flow || doubao) {
        signal?.throwIfAborted()
        cancelPreparation.current = () => { cancelled = true }
        let task = await api.createTask({
          kind: 'video',
          providerId: active.id,
          prompt: finalPrompt,
          model,
          params: {
            video: {
              ratio: aspect,
              resolution,
              duration,
              count: doubao ? 1 : count,
              mode: keyframeMode ? 'frames' : 'ingredients',
            },
          },
          referencePaths: doubao
            ? (effectiveReference ? [effectiveReference] : [])
            : keyframeMode
              ? effectiveKeyframes
              : effectiveReferences,
        })
        if (cancelled) {
          cancelled = false
          try {
            task = await api.cancelTask(task.id)
          } catch (error) {
            setQueryError(error instanceof Error ? error.message : String(error))
          }
        }
        void useWorkbench.getState().refreshTasks()
        patch({
          videoTask: { providerId: active.id, id: task.id, queued: true, signature: mediaSignature },
          videoRun: task.status === 'cancelled' ? { ...videoRun, finishedAt: currentTimestamp() } : videoRun,
          videoStatus: task.status === 'cancelled' ? 'CANCELED' : 'QUEUED',
          videoError: null,
        }, false)
        return
      }
      signal?.throwIfAborted()
      const requestId = crypto.randomUUID()
      const stop = cancelPreparation.current
      cancelPreparation.current = () => {
        stop?.()
        void api.cancelCanvasVideoSubmission(requestId).catch(() => {
          useWorkbench.getState().pushToast({
            title: '已停止本地等待', body: '无法确认 Runway 提交是否停止，请核对平台任务记录', tone: 'error',
          })
        })
      }
      const remoteId = await Promise.race([stopped, api.startCanvasVideo({
        providerId: active.id,
        mode: effectiveMode,
        model,
        ratio: ratioForApi,
        prompt: finalPrompt,
        duration,
        ...(effectiveReference && (!keyframeMode || effectiveFrames.slots[0]) && { reference: effectiveReference }),
        ...(effectiveMultimodal && { references: effectiveReferences }),
        ...(keyframeMode && effectiveFrames.slots[1] && { lastFrame: effectiveFrames.slots[1] }),
        referenceSource,
        uploadToMediaStorage,
      }, requestId)])
      patch({
        videoTask: { providerId: active.id, id: remoteId, signature: mediaSignature },
        videoRun,
        videoStatus: 'PENDING',
        videoError: null,
      }, false)
    } catch (error) {
      patch({
        videoTask: null,
        videoRun: { ...videoRun, finishedAt: currentTimestamp() },
        videoStatus: cancelled ? 'CANCELED' : 'FAILED',
        videoError: cancelled ? null : error instanceof Error ? error.message : String(error),
      }, false)
    } finally {
      cancelPreparation.current = null
      setSubmitting(undefined)
    }
  }

  const cancelCurrent = useRef(cancelActiveTask)
  useLayoutEffect(() => { cancelCurrent.current = cancelActiveTask })
  useWorkflowRunner(async (job) => {
    if (running || action.busy) throw Error('视频正在生成')
    const stop = () => { void cancelCurrent.current() }
    if (data.workshopManaged) job.signal.addEventListener('abort', stop, { once:true })
    try {
      await action.run(() => submit(job.signal), true)
      await job.wait(() => {
        const next = job.read().data
        if (next.videoRun === data.videoRun) return false
        if (next.videoStatus === 'FAILED' || next.videoStatus === 'CANCELED') {
          throw Error(String(next.videoError || '视频生成未完成'))
        }
        return next.videoStatus === 'SUCCEEDED' && !!next.resultPath
      })
    } finally {
      job.signal.removeEventListener('abort', stop)
    }
  })


  return { cancelActiveTask, resumeQuery, run }
}
