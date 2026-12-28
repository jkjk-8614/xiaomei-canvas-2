export function happywanFrameWarnings(aspect: string, sizes: [number, number][], prompt: string) {
  const [w, h] = aspect.split(':').map(Number)
  const warnings: string[] = []
  const mismatched = sizes.flatMap(([x, y], i) =>
    (w - h) * (x - y) < 0 ? [`${i ? '尾帧' : '首帧'} ${x}×${y}`] : [])
  if (mismatched.length) warnings.push(`${mismatched.join('、')} 与输出 ${aspect} 横竖方向相反，画面可能被裁切或重绘。`)
  const ratios = new Set(Array.from(prompt.matchAll(/(?<!\d)(16|9|4|3|1|21)\s*[:：]\s*(16|9|4|3|1)(?!\d)/g),
    m => m[1] + ':' + m[2]))
  for (const ratio of ratios) {
    if (ratio !== aspect && ['16:9', '9:16', '3:4', '4:3', '1:1', '21:9'].includes(ratio)) {
      warnings.push(`提示词提到 ${ratio}，实际输出为 ${aspect}。`)
    }
  }
  if (sizes.length === 2 && /(?:尾帧|最后一帧|最后一秒|结尾|收尾)[^。！？\n]{0,55}(?:微距|特写|黑场|淡出)/.test(prompt)) {
    warnings.push('提示词指定了结束镜头，请确认它与尾帧图片一致。')
  }
  return warnings
}

// Keep the two positions distinct even when only the last frame is supplied.
export function resolveVideoFrames(saved: string[], linked: string[], reversed = false, linkedSlots = [false, false]) {
  const fromLink = [...linkedSlots]
  const slots = [saved[0] || '', saved[1] || '']
  for (const path of linked) {
    if (!path || slots.includes(path)) continue
    const index = slots.indexOf('')
    if (index < 0) break
    slots[index] = path
    fromLink[index] = true
  }
  if (reversed) {
    slots.reverse()
    fromLink.reverse()
  }
  const [first, last] = slots
  const frameMode = first ? last ? 'both' : 'first' : last ? 'last' : undefined
  return { slots, fromLink, paths: slots.filter(Boolean), frameMode }
}

export function frameRequirement(mode: string | undefined, kind: import('../canvas/video/canvasVideoOptions').VideoCapabilities['frameRequirementKind']) {
  if (kind === 'flow' || kind === 'first_required') return !mode || mode === 'last' ? '请选择首帧图片，尾帧可选' : ''
  if (kind === 'last_required') return !mode || mode === 'first' ? '请选择尾帧图片，首帧可选' : ''
  if (kind === 'single_or_both') return mode ? '' : '请添加首帧或尾帧'
  return mode === 'both' ? '' : '请选择首帧和尾帧图片'
}
