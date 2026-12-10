/**
 * 估算多行提示词在 664px 宽浮动输入条中的视觉行数。
 * CJK/全角字符按 1 计宽，ASCII/半角按 0.55 计宽，空行按 1 行计。
 */
export function estimatePromptVisualLines(text: string, charsPerLine = 32): number {
  const normalized = text.replace(/\r\n?/g, '\n')
  if (!normalized.trim()) return 0
  const lines = normalized.split('\n')
  let total = 0
  for (const line of lines) {
    if (!line.length) {
      total += 1
      continue
    }
    let width = 0
    for (const ch of line) {
      width += ch.charCodeAt(0) > 0x7f ? 1 : 0.55
    }
    total += Math.max(1, Math.ceil(width / charsPerLine))
  }
  return total
}

/**
 * 判定提示词是否属于「长提示词」：超出常规 4 行输入区或正文超过 110 字符。
 */
export function isLongCanvasPrompt(text: string): boolean {
  const trimmed = text.trim()
  if (!trimmed) return false
  if (trimmed.length > 110) return true
  return estimatePromptVisualLines(trimmed) > 4
}

/**
 * 生成长提示词收起态的可读摘要（最多 4 个视觉行），保证完整断行不出现半行腰斩。
 */
export function buildCollapsedPromptPreview(
  text: string,
  maxLines = 4,
  charsPerLine = 32,
): { lines: string[]; truncated: boolean } {
  const normalized = text.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return { lines: [], truncated: false }

  const rawLines = normalized.split('\n')
  const preview: string[] = []
  let usedVisualLines = 0
  let truncated = false

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i]
    if (usedVisualLines >= maxLines) {
      truncated = true
      break
    }

    if (!line.trim()) {
      if (preview.length > 0 && usedVisualLines + 1 < maxLines) {
        preview.push('')
        usedVisualLines += 1
      }
      continue
    }

    const remainingVisual = maxLines - usedVisualLines
    const maxWidth = remainingVisual * charsPerLine
    let width = 0
    let cutIndex = line.length
    for (let j = 0; j < line.length; j += 1) {
      const ch = line[j]
      const w = ch.charCodeAt(0) > 0x7f ? 1 : 0.55
      if (width + w > maxWidth) {
        cutIndex = j
        break
      }
      width += w
    }

    if (cutIndex < line.length) {
      preview.push(line.slice(0, Math.max(1, cutIndex)).trimEnd())
      truncated = true
      break
    }

    preview.push(line)
    usedVisualLines += Math.max(1, Math.ceil(width / charsPerLine))
    if (i < rawLines.length - 1 && usedVisualLines >= maxLines) {
      truncated = true
      break
    }
  }

  return { lines: preview, truncated }
}
