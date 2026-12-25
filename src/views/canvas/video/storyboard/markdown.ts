import type { StoryboardState, StoryboardMode } from './types.ts'
import { STORYBOARD_MODE_MAP } from './options.ts'
import { getModeTotalDuration } from './outputs.ts'

export function formatStoryboardScriptMarkdown(state: StoryboardState, mode: StoryboardMode = state.mode): string {
  const meta = STORYBOARD_MODE_MAP[mode]
  const draft = state.modes[mode]
  if (!draft.items.length) return ''

  const lines: string[] = [`# ${meta.label}分镜脚本`, '']
  if (mode === 'film') {
    const filmDraft = state.modes.film
    lines.push(`- 镜头数：${filmDraft.items.length} | 目标总时长：${filmDraft.settings.targetDuration}s | 实际合计：${getModeTotalDuration(filmDraft)}s`, '')
  }

  draft.items.forEach((item, idx) => {
    lines.push(`## ${idx + 1}. ${item.title}${item.locked ? '（已锁定）' : ''}`)
    if (mode === 'comic') {
      if (item.panelLayout) lines.push(`- 分格布局：${item.panelLayout}`)
      item.panels?.forEach((p, pi) => {
        lines.push(`  - 格 ${pi + 1}：${p.action}${p.dialogue ? `｜${p.speaker ? `${p.speaker}：` : ''}「${p.dialogue}」` : ''}`)
      })
    } else if (mode === 'film') {
      lines.push(`- 景别/机位/运镜：${item.shotSize || '-'} / ${item.cameraAngle || '-'} / ${item.cameraMove || '-'} | 时长：${item.duration ?? 0}s`)
      if (item.subjectAction) lines.push(`- 主体动作：${item.subjectAction}`)
      if (item.startState || item.endState) lines.push(`- 起止状态：${item.startState || '-'} → ${item.endState || '-'}`)
      if (item.videoPrompt) lines.push(`- 视频提示词：${item.videoPrompt}`)
    } else if (mode === 'picture_book') {
      lines.push(`- 版式：${item.isSpread ? '跨页' : '单页'} | 留白：${item.textMargin || '无留白'}`)
      if (item.narration) lines.push(`- 旁白：${item.narration}`)
    } else if (mode === 'ecommerce') {
      if (item.headline) lines.push(`- 标题：${item.headline}`)
      if (item.sellingPoint) lines.push(`- 卖点：${item.sellingPoint}`)
      if (item.scene) lines.push(`- 场景：${item.scene}`)
      if (item.proofVisual) lines.push(`- 证明画面：${item.proofVisual}`)
      if (item.missingInfo) lines.push(`- 待补充：${item.missingInfo}`)
    } else if (mode === 'grid9') {
      if (item.motionPhase) lines.push(`- 动作阶段：${item.motionPhase}`)
    }
    if (item.prompt.trim()) lines.push(`- 画面提示词：${item.prompt.trim()}`)
    lines.push('')
  })

  return lines.join('\n').trim()
}
