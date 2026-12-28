import { api } from '../../api'
import { canvasChatOptions } from '../../providerCapabilities'
import { useWorkbench } from '../../store'
import { videoStorageStatus } from './videoStorage'
import type { VideoAssetGroup, VideoWorkbenchJob } from '../../types'
import { mergeJobProgress } from './videoPresets'
import type { useVideoWorkbenchViewState } from './useVideoWorkbenchViewState'

interface Inputs {
  videoWorkbenchViewState: ReturnType<typeof useVideoWorkbenchViewState>
}

export function useVideoJobActions({ videoWorkbenchViewState }: Inputs) {
  const {
    category, customCategory, optAddModel, optVoiceover, optSubtitles, optCopyExpert, providers,
    runMultimodalChat, setError, groups, selectedGroupIds, prompt, activeProvider, activeModel, setBusy,
    duration, ratio, resolution, yanzu, optAutoRetry, setJobs, pushToast, setRetryingJobIds, source,
    publicBaseUrlDraft, prefs, setPrefs, setConfigOpen, setPreviewVideoUrl, mediaStorage, publicBaseUrl,
    video6789,
  } = videoWorkbenchViewState

  async function buildFinalPrompt(basePrompt: string, group: VideoAssetGroup): Promise<string> {
    const resolvedCategory = category === '自定义品类' ? customCategory.trim() || '商品' : category
    const modifiers = [
      `商品品类：${resolvedCategory}`,
      optAddModel ? '画面自然融入真人模特手持或使用示范。' : '',
      optVoiceover ? '镜头节奏预留清晰的人声口播配音停顿与起承转合。' : '',
      optSubtitles ? '构图底部保留清晰安全的画面字幕留白区域。' : '',
    ].filter(Boolean)

    const composed = `${basePrompt.trim()}\n${modifiers.join(' ')}`.trim()
    if (!optCopyExpert) return composed

    const { providerId: chatProviderId, model: chatModel } =
      canvasChatOptions(providers.filter(p => p.hasKey || p.transport !== 'http')).selection
    if (!chatProviderId || !chatModel) return composed

    const reply = await runMultimodalChat({
      providerId: chatProviderId,
      model: chatModel,
      systemPrompt:
        '你是商业短视频分镜导演。请把用户的商品视频要求扩写为紧凑、可直接用于图生视频模型的单段分镜提示词，不输出多余解释。',
      userPrompt: `素材组：${group.name}\n原始要求：${composed}`,
      imagePaths: group.imagePaths.slice(0, 3),
    })
    return reply?.reply.trim() || composed
  }

  function showSubmittedJob(incoming: VideoWorkbenchJob) {
    setJobs(current => current.some(job => job.id === incoming.id)
      ? current.map(job => job.id === incoming.id ? mergeJobProgress(job, incoming) : job)
      : [incoming, ...current])
  }

  async function submitSelectedGroups() {
    setError('')
    const targets = groups.filter((g) => selectedGroupIds.includes(g.id))
    if (targets.length === 0) {
      setError('请先在上方「素材库」中勾选至少 1 个素材组')
      return
    }
    if (!prompt.trim()) {
      setError('请先填写视频提示词')
      return
    }
    if (!activeProvider?.hasKey || !activeModel) {
      setError('请先在「API 设置」中配置可用的视频 API 平台与模型')
      return
    }

    setBusy(true)
    try {
      let submitted = 0
      const failures: string[] = []
      for (const group of targets) {
        const finalPrompt = await buildFinalPrompt(prompt, group)
        const created = await api.submitVideoWorkbenchJob({
          groupId: group.id,
          groupName: group.name,
          imagePaths: group.imagePaths,
          providerId: activeProvider.id,
          model: activeModel,
          prompt: finalPrompt,
          params: {
            duration,
            ratio,
            resolution,
            category: category === '自定义品类' ? customCategory.trim() || '自定义品类' : category,
            copyExpert: optCopyExpert,
            addModel: optAddModel,
            voiceover: optVoiceover,
            subtitles: optSubtitles,
            autoRetry: !yanzu && optAutoRetry,
          },
        }, false, showSubmittedJob)
        // A cancelled job may already have been cleared while the request was in flight.
        if (created.status !== 'cancelled') showSubmittedJob(created)
        else setJobs(current => current.map(job => job.id === created.id ? mergeJobProgress(job, created) : job))
        if (created.status === 'failed') {
          failures.push(`「${group.name}」${created.error || '视频生成失败'}`)
        } else if (created.status !== 'cancelled') {
          submitted += 1
        }
      }
      if (failures.length) setError(failures.join('\n'))
      if (submitted > 0) {
        pushToast({
          title: '已提交视频生成任务',
          body: `共提交 ${submitted} 个素材组，可在下方生成队列查看进度`,
          tone: 'success',
        })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function updateVideoJob(id: string, update: (id: string) => Promise<VideoWorkbenchJob>) {
    setError('')
    try {
      const updated = await update(id)
      setJobs(current => current.map(job => job.id === id ? mergeJobProgress(job, updated) : job))
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error))
    }
  }

  async function retryVideoJob(id: string) {
    setRetryingJobIds(current => [...current, id])
    try {
      await updateVideoJob(id, jobId => api.retryVideoWorkbenchJob(jobId, showSubmittedJob))
    } finally {
      setRetryingJobIds(current => current.filter(jobId => jobId !== id))
    }
  }

  async function saveVideoConfig() {
    setBusy(true)
    setError('')
    try {
      const saved = await api.saveAppPreferences({
        videoReferenceSource: source,
        ...(publicBaseUrlDraft !== null && { videoAssetPublicBaseUrl: publicBaseUrlDraft.trim() }),
        videoAssetDir: prefs.videoAssetDir ?? '',
        videoOutputDir: prefs.videoOutputDir ?? '',
      })
      if (publicBaseUrlDraft !== null) {
        useWorkbench.setState({ videoAssetPublicBaseUrl: saved.videoAssetPublicBaseUrl ?? '' })
      }
      setPrefs(saved)
      setConfigOpen(false)
      pushToast({ title: '已保存视频工作台配置', body: '新配置已立即生效', tone: 'success' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function previewJobVideo(job: VideoWorkbenchJob) {
    if (!job.resultPath) return
    try {
      const buf = await api.readCanvasMedia(job.resultPath)
      const blob = new Blob([buf], { type: 'video/mp4' })
      const url = URL.createObjectURL(blob)
      await api.registerMainMediaDownload(url, job.resultPath).catch(() => {})
      setPreviewVideoUrl({ title: job.groupName, url })
    } catch (err) {
      setError(`读取视频文件失败：${String(err)}`)
    }
  }

  const normalStorage = videoStorageStatus(mediaStorage, publicBaseUrl, prefs.videoReferenceSource)
  const storage = yanzu?.personal ? { label: '参考素材直接上传至彦祖', uploading: false, blocked: false }
    : (yanzu || video6789) && !normalStorage.uploading && !publicBaseUrl.trim().startsWith('https://')
      ? { label: '参考素材需配置图床或 HTTPS 公网地址', uploading: false, blocked: true }
      : normalStorage
  const draftStorage = videoStorageStatus(mediaStorage, publicBaseUrlDraft ?? publicBaseUrl, source)
  const videoStatus = !activeProvider ? '请配置视频 API 平台和模型'
    : !activeProvider.hasKey ? '请配置视频 API 密钥'
    : !activeModel ? '请选择视频模型' : '视频模型已配置'
  const isConfigReady = Boolean(activeProvider?.hasKey && activeModel && (yanzu?.personal || (mediaStorage
    && !storage.blocked)))
  const assetDirDisplay = prefs.videoAssetDir || '默认应用数据目录\\video_workbench\\assets'
  const outputDirDisplay = prefs.videoOutputDir || '默认应用数据目录\\video_workbench\\outputs'

  return {
    isConfigReady, videoStatus, storage, submitSelectedGroups, updateVideoJob, retryVideoJob,
    previewJobVideo, assetDirDisplay, outputDirDisplay, draftStorage, saveVideoConfig,
  }
}
