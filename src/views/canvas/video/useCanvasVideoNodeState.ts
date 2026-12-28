import { resolveVideoSettings, videoChoices } from './videoSettings'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useUpdateNodeInternals } from '@xyflow/react'
import { api } from '../../../api'
import { canvasVideoOptions, resolveVideoResolution, type VideoModeKey } from './canvasVideoOptions'
import { videoStorageStatus } from '../../video/videoStorage'
import { useWorkbench } from '../../../store'
import type { NodePatch } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { canvasFileKind } from '../graph/canvasNodePorts'
import { VIDEO_RESOLUTION_SIZES, type StorageChoice } from './videoModel'
import type { CanvasVideoNode } from './CanvasVideoNode'

type SourceProps = Parameters<typeof CanvasVideoNode>[0]

interface Inputs {
  data: SourceProps['data']
  id: SourceProps['id']
  selected: SourceProps['selected']
}

export function useCanvasVideoNodeState({ data, id, selected }: Inputs) {

  const configured = useWorkbench((state) => state.providers)
  const mediaStorage = useWorkbench((state) => state.mediaStorage)
  const savedPublicBaseUrl = useWorkbench((state) => state.videoAssetPublicBaseUrl)
  const prompts = useWorkbench((state) => state.prompts)

  const choices = useMemo(() => videoChoices(configured), [configured])
  const { providers, modelsByProvider } = choices
  const action = useNodeAction()
  const files = useNodeAction()
  const updateNodeInternals = useUpdateNodeInternals()
  const onChange = data.onChange
  const patch = useCallback<NodePatch>((change, undoable) => onChange?.(id, change, undoable), [id, onChange])

  // 选中节点时按需拉取图床与偏好配置，确保 HTTPS 直链状态提示实时准确
  const [globalVideoSource, setGlobalVideoSource] = useState<'auto' | 'temp6789' | 'publicUrl'>('auto')
  useEffect(() => {
    if (!selected) return
    let mounted = true
    if (useWorkbench.getState().mediaStorage === undefined) {
      void api.getMediaStorage().then((result) => {
        if (mounted && useWorkbench.getState().mediaStorage === undefined) {
          useWorkbench.setState({ mediaStorage: result })
        }
      }).catch(() => {
        if (mounted && useWorkbench.getState().mediaStorage === undefined) {
          useWorkbench.setState({ mediaStorage: null })
        }
      })
    }
    void api.getAppPreferences().then((prefs) => {
      if (!mounted) return
      if (prefs.videoReferenceSource) setGlobalVideoSource(prefs.videoReferenceSource)
      if (useWorkbench.getState().videoAssetPublicBaseUrl === undefined && prefs.videoAssetPublicBaseUrl) {
        useWorkbench.setState({ videoAssetPublicBaseUrl: prefs.videoAssetPublicBaseUrl })
      }
    }).catch(() => {})
    return () => { mounted = false }
  }, [selected])

  const {
    saved, linked, references, savedKeyframes, frames,
    keyframes, active, doubao, flow, runway, count, model, selectedMode,
    caps, yanzu, genericHttp, modeLabel, keyframeMode, reference, visibleReferences,
    discreteDurations, duration, sliderMin, sliderMax, durationIndex, resolution, aspect,
  } = resolveVideoSettings(data, choices)
  const vertical = (() => {
    const [w, h] = aspect.split(':').map(Number)
    return Boolean(w && h && h > w)
  })()
  const ratioForApi = (VIDEO_RESOLUTION_SIZES[resolution] ?? VIDEO_RESOLUTION_SIZES['720P'])[vertical ? 1 : 0]
  const selectionLocked = !keyframeMode && selectedMode !== 'auto' && Boolean(reference && linked.includes(reference))

  function setSeconds(seconds: number) {
    if (!Number.isFinite(seconds)) return
    const next = Math.min(caps.maxDuration, Math.max(caps.minDuration, Math.round(seconds)))
    const nextOptions = canvasVideoOptions(active, model, next, selectedMode)
    const allowed = nextOptions.caps
    const nextMode: VideoModeKey = allowed.modes.includes(selectedMode)
      ? selectedMode
      : allowed.modes.includes('auto') ? 'auto' : allowed.modes[0]
    const finalCaps = canvasVideoOptions(active, model, next, nextMode).caps
    const finalDuration = nextOptions.yanzu?.duration
      ?? (finalCaps.durations ? finalCaps.durations.findLast(s => s <= next) ?? finalCaps.durations[0] : next)
    patch({
      videoDuration: finalDuration,
      ...(nextMode !== selectedMode && { videoMode: nextMode }),
      ...(!finalCaps.aspects.includes(aspect) && { videoAspect: finalCaps.aspects[0] }),
      videoResolution: resolveVideoResolution(finalCaps, resolution),
    })
  }
  const changeDuration = (value: number) => setSeconds(discreteDurations?.[value] ?? value)

  function switchMode(nextMode: VideoModeKey) {
    const nextCaps = canvasVideoOptions(active, model, duration, nextMode).caps
    patch({
      videoMode: nextMode,
      videoResolution: resolveVideoResolution(nextCaps, resolution),
    })
  }

  function prepareFrames(both: boolean) {
    const nextMode = both || flow ? 'keyframes' : 'image'
    if (!active || !caps.modes.includes(nextMode)) return
    const nextCaps = canvasVideoOptions(active, model, duration, nextMode).caps
    const change = {
      videoMode: nextMode, videoResolution: resolveVideoResolution(nextCaps, resolution),
      videoFramesReversed: false,
    }
    if (data.onPrepareVideoFrames) data.onPrepareVideoFrames(id, both, change)
    else patch(change)
  }

  // 检查素材兼容性（媒体类型与数量上限）
  const activeMediaCounts = { image: 0, video: 0, audio: 0 }
  for (const path of visibleReferences) {
    const kind = canvasFileKind(path)
    if (kind !== 'file') activeMediaCounts[kind] += 1
  }

  let mediaIssue = ''
  if (visibleReferences.length > 0) {
    if (caps.maxVideos === 0 && activeMediaCounts.video > 0) {
      mediaIssue = `当前模型「${model}」暂不支持视频参考素材，请移除视频或切换支持多模态的平台`
    } else if (caps.maxAudio === 0 && activeMediaCounts.audio > 0) {
      mediaIssue = `当前模型「${model}」暂不支持音频参考素材，请移除音频或切换支持音频的平台`
    } else if (caps.audioRequiresImage && activeMediaCounts.audio > 0 && activeMediaCounts.image === 0) {
      mediaIssue = `${model} 使用音频参考时需要同时提供至少 1 张参考图`
    } else if (activeMediaCounts.image > caps.maxImages) {
      mediaIssue = `${model} 最多支持 ${caps.maxImages} 张参考图（当前 ${activeMediaCounts.image} 张）`
    } else if (activeMediaCounts.video > caps.maxVideos) {
      mediaIssue = `${model} 最多支持 ${caps.maxVideos} 段参考视频（当前 ${activeMediaCounts.video} 段）`
    } else if (activeMediaCounts.audio > caps.maxAudio) {
      mediaIssue = `${model} 最多支持 ${caps.maxAudio} 段参考音频（当前 ${activeMediaCounts.audio} 段）`
    } else if (visibleReferences.length > caps.maxTotalReferences) {
      mediaIssue = `${model} 参考素材合计最多 ${caps.maxTotalReferences} 项（当前 ${visibleReferences.length} 项）`
    }
  }

  // 计算当前节点的图床/参考图发送方式状态
  const nodeSource = data.videoReferenceSource ?? 'auto'
  // 手动选择「跟随全局图床」会明确保存 false，未选择过的节点默认上传。
  const useSavedStorage = data.videoUploadToMediaStorage ?? (nodeSource === 'auto')
  const storageChoice: StorageChoice = useSavedStorage ? 'saved' : nodeSource
  const uploadToMediaStorage = caps.supportsReferenceStorage && storageChoice === 'saved'
  const effectivePublicPrefix = (savedPublicBaseUrl ?? '').trim()
  const referenceSource = storageChoice === 'auto'
    ? globalVideoSource
    : storageChoice === 'saved'
      ? 'auto'
      : storageChoice
  const baseStorageInfo = videoStorageStatus(mediaStorage, effectivePublicPrefix, globalVideoSource)
  const imageOnlyStorage = referenceSource === 'temp6789' ||
    (mediaStorage?.provider === 'temp6789' && (uploadToMediaStorage ||
      (storageChoice === 'auto' && baseStorageInfo.uploading)))
  const storageWarning = '6789 临时图床仅支持图片。音视频请使用支持对应格式的已存图床或自有 HTTPS 公网地址'
  const needsMediaStorage = Boolean(activeMediaCounts.audio || activeMediaCounts.video)
  if (!mediaIssue && imageOnlyStorage && needsMediaStorage && caps.supportsReferenceStorage) mediaIssue = storageWarning
  const savedProfileReady = Boolean(
    mediaStorage && (
      mediaStorage.provider === 'temp6789' ? mediaStorage.profiles.temp6789
        : mediaStorage.profiles[mediaStorage.provider]?.hasCredentials
    ),
  )
  const storageNeedsAction = Boolean(
    mediaStorage !== undefined
    && (caps.requiresHttpsReference || uploadToMediaStorage)
    && visibleReferences.length > 0
    && storageChoice !== 'temp6789'
    && !(storageChoice === 'saved' && savedProfileReady)
    && !(storageChoice === 'auto' && baseStorageInfo.uploading)
    && !(storageChoice === 'publicUrl' && effectivePublicPrefix.startsWith('https://'))
    && !(storageChoice === 'auto' && effectivePublicPrefix.startsWith('https://')),
  )

  const composerRef = useRef<HTMLDivElement>(null)
  const referencePicker = useRef<HTMLButtonElement>(null)
  const promptInputRef = useRef<HTMLTextAreaElement>(null)

  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findIndex, setFindIndex] = useState(-1)
  const [expandedPromptId, setExpandedPromptId] = useState<string | null>(null)

  return {
    expandedPromptId, caps, findQuery, promptInputRef, findIndex, setFindIndex, patch,
    setExpandedPromptId, active, keyframeMode, frames, selectedMode, reference, mediaIssue, model, flow,
    updateNodeInternals, savedKeyframes, saved, duration, resolution, referencePicker, action, doubao,
    yanzu, runway, genericHttp, choices, imageOnlyStorage, storageWarning, configured,
    aspect, referenceSource, uploadToMediaStorage, count, ratioForApi, prompts, storageChoice,
    sliderMax, sliderMin, discreteDurations, durationIndex, visibleReferences, files, modeLabel,
    prepareFrames, composerRef, findOpen, linked, keyframes, references, switchMode, selectionLocked,
    storageNeedsAction, needsMediaStorage, savedProfileReady, mediaStorage, setFindQuery, setFindOpen,
    providers, modelsByProvider, changeDuration, setSeconds, baseStorageInfo, effectivePublicPrefix,
  }
}
