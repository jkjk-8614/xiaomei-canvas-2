export const YANZU_API = 'https://api.yanzuai.xyz/v1'
export const YANZU_VIDEO = 'https://api.yanzuai.xyz/personal/v1'

export function yanzuChannel(address = '') {
  const base = address.trim().replace(/\/+$/, '')
  if (base === YANZU_API || base === 'https://api.yanzuai.xyz') return 'standard'
  if (base === YANZU_VIDEO) return 'personal'
}

// Both video entry points must send the same seconds, aspect and resolution.
export function yanzuVideoOptions(address: string, model: string, seconds: number) {
  const channel = yanzuChannel(address)
  if (!channel) return
  const personal = channel === 'personal'
  const h3 = model === 'M-MiniMax-H3'
  const happy = model === 'M-HappyWan'
  const min = h3 ? 2 : 4
  const max = happy ? 45 : personal && model !== 'yanzu-seedance-2.5' ? 15 : 30
  const durations = Array.from({ length: max - min + 1 }, (_, i) => min + i)
    .filter(s => !h3 || s <= 15 || s === 20 || s === 30)
  const duration = durations.findLast(s => s <= seconds) ?? min
  const aspects = ['16:9', '9:16']
  if (!personal && (!h3 || duration <= 8)) aspects.push('1:1', '4:3', '3:4')
  if (happy) aspects.push('21:9')
  if (personal && model !== 'yanzu-minimax-h3') aspects.push('auto')
  const resolutions = model === 'yanzu-minimax-h3' ? ['768P', '2K']
    : happy || personal ? ['480P', '720P', '1080P']
    : h3 ? [duration > 15 ? '672P' : '768P']
    : [model.match(/(480|720|1080)p/i)?.[0].toUpperCase() ?? '720P']
  const defaultResolution = resolutions.includes('720P') ? '720P' : resolutions[0]
  const frames = personal ? model === 'yanzu-minimax-h3'
    : happy || model.startsWith('M-Seedance-2.5-') || (h3 && duration <= 8)
  const noFramesReason = frames ? undefined : personal
    ? '彦祖专用直传接口暂不支持首尾帧'
    : model.startsWith('seedance-2.6-')
      ? '彦祖 Seedance 2.6 特惠通道暂不支持首尾帧'
      : h3 && duration > 8
        ? 'M-MiniMax-H3 超过 8 秒时不支持首尾帧'
        : undefined
  const limits = personal
    ? model === 'yanzu-minimax-h3'
      ? { maxImages: 9, maxVideos: 3, maxAudio: 3, maxTotalReferences: 12, audioRequiresImage: false }
      : { maxImages: 30, maxVideos: 10, maxAudio: 10, maxTotalReferences: 30, audioRequiresImage: false }
    : happy
      ? { maxImages: 50, maxVideos: 0, maxAudio: 10, maxTotalReferences: 50, audioRequiresImage: true }
      : h3
        ? {
            maxImages: duration <= 8 ? 8 : duration <= 15 ? 7 : 9,
            maxVideos: 3,
            maxAudio: 3,
            maxTotalReferences: 12,
            audioRequiresImage: false,
          }
        : model === 'M-Seedance-2.5-Flash-480p-Full'
          ? { maxImages: 10, maxVideos: 5, maxAudio: 5, maxTotalReferences: 20, audioRequiresImage: false }
          : model === 'seedance-2.6-deal'
            ? { maxImages: 30, maxVideos: 0, maxAudio: 10, maxTotalReferences: 40, audioRequiresImage: false }
            : model === 'seedance-2.6-flash-deal-T'
              ? { maxImages: 10, maxVideos: 0, maxAudio: 5, maxTotalReferences: 15, audioRequiresImage: false }
              : model.endsWith('-Full')
                ? { maxImages: 30, maxVideos: 10, maxAudio: 10, maxTotalReferences: 30, audioRequiresImage: false }
                : { maxImages: 30, maxVideos: 0, maxAudio: 10, maxTotalReferences: 30, audioRequiresImage: false }
  return { personal, durations, duration, aspects, resolutions, defaultResolution, frames, noFramesReason, ...limits }
}
