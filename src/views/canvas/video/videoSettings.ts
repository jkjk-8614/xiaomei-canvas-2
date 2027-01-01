import type { VideoNodeData } from './videoModel'
import type { ConnectedInputs } from '../graph/CanvasNodeTools'
import type { Provider } from '../../../types'
import type { CanvasVideoInput } from '../../../api'
import { canvasVideoProviders, isRunwayProvider } from '../../../providerCapabilities.ts'
import { canvasFileKind } from '../graph/canvasNodePorts.ts'
import { resolveOrderedReferenceImages } from '../paint/canvasReferenceImages.ts'
import { resolveVideoFrames } from '../../video/videoFrameSlots.ts'
import { canvasVideoOptions, resolveVideoResolution, VIDEO_MODES, type VideoModeKey } from './canvasVideoOptions.ts'

export function videoChoices(configured: Provider[]) {
  const entries = canvasVideoProviders(configured)
  return {
    providers: entries.map(entry => entry.provider),
    modelsByProvider: new Map(entries.map(entry => [entry.provider.id, entry.models])),
  }
}

export function resolveVideoSettings(data: VideoNodeData, { providers, modelsByProvider }: ReturnType<typeof videoChoices>) {
  const normalizedSavedMode: VideoModeKey = data.connected['frame:connected']?.length
    ? 'keyframes'
    : data.connected['video:reference']?.length || data.connected['audio:reference']?.length ? 'auto'
    : data.videoMode === 'reference'
    ? 'auto'
    : data.videoMode && Object.hasOwn(VIDEO_MODES, data.videoMode)
      ? data.videoMode
      : 'text'

  const saved = (data.videoReferences ?? (data.videoReference ? [data.videoReference] : []))
    .filter((path) => typeof path === 'string' && canvasFileKind(path) !== 'file')
  const linked = [...(data.connected.image ?? []), ...(data.connected.video ?? []), ...(data.connected.audio ?? [])]
  const references = resolveOrderedReferenceImages(linked, saved, data.imageOrder, data.excludedLinkedPaths)
  const savedKeyframes = (data.videoKeyframes ?? []).map((path) =>
    typeof path === 'string' && path && canvasFileKind(path) === 'image' ? path : '',
  )
  const { connected } = data
  const linkedFrames = [connected['frame:first']?.[0], connected['frame:last']?.[0]]
  const frames = resolveVideoFrames(
    linkedFrames.map((path, index) => path || savedKeyframes[index]),
    (connected.image ?? []).filter((path) => canvasFileKind(path) === 'image'),
    data.videoFramesReversed,
    linkedFrames.map(Boolean),
  )
  const keyframes = frames.paths

  const active = providers.find((provider) => provider.id === data.imageModel?.providerId)
    ?? providers.find((provider) => provider.transport !== 'http' || provider.hasKey)
    ?? providers[0]
  const doubao = active?.transport === 'doubao_cli'
  const flow = active?.transport === 'flow'
  const runway = Boolean(active && isRunwayProvider(active))
  const count = Math.min(4, Math.max(1, Math.round(data.flowCount ?? 1)))
  const providerModels = active ? (modelsByProvider.get(active.id) ?? []) : []
  const savedModel = data.imageModel?.model?.trim()
  const model = active?.id === data.imageModel?.providerId && savedModel && providerModels.includes(savedModel)
    ? savedModel
    : providerModels[0] ?? 'seedance2_5'

  // 先解析基础能力以确定安全模式，再按最终模式解析依赖模式的清晰度限制
  const baseOptions = canvasVideoOptions(active, model, data.videoDuration)
  const useTableImages = !data.videoMode && normalizedSavedMode === 'text' &&
    data.connected['table:reference']?.length && references.length > 0
  const selectedMode: VideoModeKey = !useTableImages && baseOptions.caps.modes.includes(normalizedSavedMode)
    ? normalizedSavedMode
    : flow
      ? 'auto'
      : (references.length > 0 && baseOptions.caps.modes.includes('auto')
          ? 'auto'
          : references.length > 0 && baseOptions.caps.modes.includes('image')
            ? 'image'
            : baseOptions.caps.modes[0])
  const capabilityMode = selectedMode === 'auto' && !references.length && !data.pendingUpstreamNames?.length
    ? 'text' : selectedMode
  const { caps, yanzu, duration } = canvasVideoOptions(active, model, data.videoDuration, capabilityMode)
  const genericHttp = Boolean(active && active.transport === 'http' && !yanzu && !runway)
  const modeLabel = (key: VideoModeKey) => (flow ? (key === 'keyframes' ? '首尾帧' : '素材参考') : VIDEO_MODES[key][0])

  const keyframeMode = selectedMode === 'keyframes'
  const primary = references[0]
  const multimodal = selectedMode === 'auto'
    && (references.length > 1 || (runway && primary && canvasFileKind(primary) === 'image') || Boolean(primary && canvasFileKind(primary) === 'audio'))
  const mode: CanvasVideoInput['mode'] = keyframeMode
    ? 'image'
    : selectedMode === 'auto'
      ? primary && !multimodal
        ? canvasFileKind(primary) === 'video' ? 'reference' : 'image'
        : 'text'
      : selectedMode
  const referenceKind = mode === 'image' ? 'image' : 'video'
  const reference = keyframeMode
    ? keyframes[0]
    : mode === 'text'
      ? undefined
      : selectedMode === 'image' ? framesForImage(data.connected, references)
        : references.find((path) => canvasFileKind(path) === referenceKind)
  const visibleReferences = keyframeMode
    ? keyframes
    : selectedMode === 'auto'
      ? references
      : reference
        ? [reference]
        : []

  const productOptions = visibleReferences.filter(path => canvasFileKind(path) === 'image').map((path, index) => ({
    path,
    label: keyframeMode ? (frames.slots[0] === path ? '首帧' : '尾帧')
      : (data.workshopManaged ? '图片' : '图') + (index + 1),
  }))
  const product = productOptions.find(item => item.path === data.videoProductPath)
  const productIssue = data.videoProductPath && !product
    ? '当前参考中缺少已锁定的产品图，请重新选择产品图或关闭「锁定产品」'
    : ''
  const productPrompt = product ? [
    '【锁定产品】所有镜头以' + (keyframeMode ? product.label : '@' + product.label) + '中的产品为唯一实物原型。',
    !keyframeMode && productOptions.length > 1 ? '其他图片仅参考场景、光线和构图，禁止混用其中的产品或装饰。' : '',
    '逐帧保持产品外形、长宽比、材质、颜色、边框、留白和版式一致。原样保留文字笔迹、数字日期、印章、标识及其位置，禁止重绘、拉伸、增删配件或覆盖产品。分镜与此冲突时以产品图为准。',
  ].join('') : ''

  const discreteDurations = caps.durations
  const sliderMin = discreteDurations ? 0 : caps.minDuration
  const sliderMax = discreteDurations ? Math.max(0, discreteDurations.length - 1) : caps.maxDuration
  const durationIndex = discreteDurations ? Math.max(0, discreteDurations.indexOf(duration)) : duration

  const resolution = resolveVideoResolution(caps, data.videoResolution)
  const [savedWidth, savedHeight] = (data.videoRatio ?? '').split(':').map(Number)
  const fallbackAspect = savedHeight > savedWidth ? '9:16' : '16:9'
  const aspect = data.videoAspect && caps.aspects.includes(data.videoAspect)
    ? data.videoAspect
    : caps.aspects.includes(fallbackAspect) ? fallbackAspect : caps.aspects[0]
  function framesForImage(inputs: ConnectedInputs, paths: string[]) {
    return inputs['frame:first']?.[0] ?? paths.find(path =>
      canvasFileKind(path) === 'image' && !inputs['frame:last']?.includes(path))
  }

  return {
    saved, linked, references, savedKeyframes, frames, productOptions, productIssue, productPrompt,
    keyframes, active, doubao, flow, runway, count, model, selectedMode,
    caps, yanzu, genericHttp, modeLabel, keyframeMode, reference, visibleReferences,
    discreteDurations, duration, sliderMin, sliderMax, durationIndex, resolution, aspect,
    mode, multimodal,
  }
}
