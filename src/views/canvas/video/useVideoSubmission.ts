import { frameRequirement, happywanFrameWarnings } from '../../video/videoFrameSlots'
import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import { api, type CanvasVideoInput } from '../../../api'
import { canvasChatOptions, providerDisplayName } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { optimizeCanvasPrompt } from '../graph/canvasNodeData'
import { canvasFileKind } from '../graph/canvasNodePorts'
import { VIDEO_PROVIDER_REQUIRED, currentTimestamp, type VideoRun } from './videoModel'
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
    patch, action, active, flow, doubao, yanzu, runway, genericHttp, saved, framesFor, selectedMode,
    keyframeMode, framesForImage, caps, imageOnlyStorage, storageWarning, model, configured, aspect,
    resolution, duration, referenceSource, uploadToMediaStorage, count, ratioForApi,
  } = canvasVideoNodeState
  const { remote, setQueryError, running, inputHint, setNow, setSubmitting, setRefresh } = videoPrompt

  async function cancelActiveTask() {
    if (!remote) return
    try {
      if (remote.queued) {
        await api.cancelTask(remote.id)
        resumeQuery()
      } else if (remote.workbench) {
        await api.cancelVideoWorkbenchJob(remote.id)
        patch({
          videoStatus: 'CANCELED',
          videoError: null,
          ...(data.videoRun && { videoRun: { ...data.videoRun, finishedAt: currentTimestamp() } }),
        }, false)
      }
    } catch (error) {
      setQueryError(error instanceof Error ? error.message : String(error))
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
    const effectiveLinked = [
      ...(effectiveConnected.image ?? []),
      ...(effectiveConnected.video ?? []),
      ...(effectiveConnected.audio ?? []),
    ]
    const effectiveReferences = [...new Set([...effectiveLinked, ...saved])]
    const effectiveFrames = framesFor(effectiveConnected)
    const effectiveKeyframes = effectiveFrames.paths
    const effectivePrimary = effectiveReferences[0]
    const effectiveMultimodal = selectedMode === 'auto'
      && (effectiveReferences.length > 1 || (runway && effectivePrimary && canvasFileKind(effectivePrimary) === 'image') || Boolean(effectivePrimary && canvasFileKind(effectivePrimary) === 'audio'))
    const effectiveMode: CanvasVideoInput['mode'] = selectedMode === 'keyframes'
      ? 'image'
      : selectedMode === 'auto'
        ? effectivePrimary && !effectiveMultimodal
          ? canvasFileKind(effectivePrimary) === 'video' ? 'reference' : 'image'
          : 'text'
        : selectedMode
    const effectiveReferenceKind = effectiveMode === 'image' ? 'image' : 'video'
    const effectiveReference = keyframeMode
      ? effectiveKeyframes[0]
      : effectiveMode === 'text'
        ? undefined
        : selectedMode === 'image' ? framesForImage(effectiveConnected, effectiveReferences)
          : effectiveReferences.find((path) => canvasFileKind(path) === effectiveReferenceKind)

    const issue = keyframeMode && frameRequirement(effectiveFrames.frameMode, caps.frameRequirementKind)
    if (issue) throw new Error(issue)
    if (effectiveMode !== 'text' && !effectiveReference) throw new Error('请连接或选择参考素材')

    const workbenchPaths = keyframeMode
      ? effectiveKeyframes
      : selectedMode === 'auto'
        ? effectiveReferences
        : effectiveReference
          ? [effectiveReference]
          : []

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

    try {
      const enhancedPrompt = data.videoEnhancePrompt
        ? await optimizeCanvasPrompt('视频', canvasChatOptions(configured, data.textModel).selection, data.request ?? '', effectiveUpstreamText)
        : baseText
      const finalPrompt = [enhancedPrompt, data.videoLockCamera ? '固定镜头，保持相机位置、焦距和构图。' : '']
        .filter(Boolean)
        .join('\n')

      if (caps.promptLimit && finalPrompt.length > caps.promptLimit) {
        throw new Error(model + ' 最终提示词超出上限，请缩短提示词或关闭提示词增强、固定镜头')
      }
      if (yanzu || genericHttp) {
        const happyFrames = caps.adapterKind === 'api_6789' && caps.frameRequirementKind === 'first_required'
          && (keyframeMode || selectedMode === 'image')
        if (happyFrames) {
          const sizes = await Promise.all(workbenchPaths.map(path => api.canvasImageSize(path)))
          const warnings = happywanFrameWarnings(aspect, sizes, finalPrompt)
          signal?.throwIfAborted()
          if (warnings.length && !window.confirm([...warnings, '', '仍按当前设置提交 Happywan 视频吗？'].join('\n'))) {
            if (signal) throw new Error('已取消 Happywan 视频提交')
            return
          }
        }
        signal?.throwIfAborted()
        const job = await api.submitVideoWorkbenchJob({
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
        })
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
          videoTask: { providerId: active.id, id: job.id, workbench: true },
          videoRun,
          videoStatus: job.status === 'running' ? 'RUNNING' : 'PENDING',
          videoError: null,
        }, false)
        return
      }
      if (flow || doubao) {
        signal?.throwIfAborted()
        const task = await api.createTask({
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
        void useWorkbench.getState().refreshTasks()
        patch({
          videoTask: { providerId: active.id, id: task.id, queued: true },
          videoRun,
          videoStatus: 'QUEUED',
          videoError: null,
        }, false)
        return
      }
      signal?.throwIfAborted()
      const remoteId = await api.startCanvasVideo({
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
      })
      patch({
        videoTask: { providerId: active.id, id: remoteId },
        videoRun,
        videoStatus: 'PENDING',
        videoError: null,
      }, false)
    } catch (error) {
      patch({
        videoTask: null,
        videoRun: { ...videoRun, finishedAt: currentTimestamp() },
        videoStatus: 'FAILED',
        videoError: error instanceof Error ? error.message : String(error),
      }, false)
    } finally {
      setSubmitting(undefined)
    }
  }

  useWorkflowRunner(async (job) => {
    if (running || action.busy) throw Error('视频正在生成')
    await action.run(() => submit(job.signal), true)
    await job.wait(() => {
      const next = job.read().data
      if (next.videoRun === data.videoRun) return false
      if (next.videoStatus === 'FAILED' || next.videoStatus === 'CANCELED') {
        throw Error(String(next.videoError || '视频生成未完成'))
      }
      return next.videoStatus === 'SUCCEEDED' && !!next.resultPath
    })
  })

  function resumeQuery() {
    setQueryError(undefined)
    setRefresh((value) => value + 1)
  }

  return { cancelActiveTask, resumeQuery, run }
}
