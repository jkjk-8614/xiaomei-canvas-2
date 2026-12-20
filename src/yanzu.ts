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
    : happy || personal ? ['720P', '480P', '1080P']
    : h3 ? [duration > 15 ? '672P' : '768P']
    : [model.match(/(480|720|1080)p/)?.[0].toUpperCase() ?? '720P']
  const frames = !personal && !model.startsWith('seedance-2.6-') && (!h3 || duration <= 8)
  return { personal, durations, duration, aspects, resolutions, frames }
}
