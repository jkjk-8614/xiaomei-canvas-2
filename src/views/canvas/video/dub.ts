export type Service = { providerId?: string; model?: string }
export type DubSettings = {
  mode?: 'speech' | 'dubbing'
  speech?: Service; dubbing?: Service; transcribe?: Service
  source?: string; reference?: string; voice?: string; speed?: number
  text?: string; prompt?: string; dubbingPrompt?: string; originalVolume?: number
}
export function dubInput(d: DubSettings = {}, videos: string[] = [], audio: string[] = [], prompts: string[] = []) {
  const operation = d.mode ?? 'speech'
  const service = d[operation]
  const base = { video: videos[0] || d.source || '', operation, providerId: service?.providerId,
    model: service?.model?.trim(), prompt: d.prompt?.trim() || '' }
  const script = [...new Set(prompts)].join('\n').trim()
  if (videos.length > 1) throw Error('请只连接一个原片')
  if (operation === 'dubbing') {
    if (audio.length > 1) throw Error('请只连接一个参考音频')
    return { ...base, operation, reference: audio[0] || d.reference || '', prompt: [script, d.dubbingPrompt?.trim() ?? (d.speech ? '' : base.prompt)].filter(Boolean).join('\n') }
  }
  return { ...base, operation, voice: (d.voice ?? 'alloy').trim(), speed: d.speed ?? 1, originalVolume: d.originalVolume ?? 0,
    text: d.text?.trim() || script }
}
