import type { CommerceQaItem, CommerceReviewItem } from '../../api'

export type ReviewFilterMode = 'all' | 'with_images' | 'with_append' | 'with_reply'
export type QaFilterMode = 'all' | 'answered' | 'multi_answer'

export function parseFallbackReviewLine(raw: string, index: number): CommerceReviewItem {
  const trimmed = raw.trim()
  let date = ''
  let sku = ''
  let content = trimmed
  const bracketMatch = trimmed.match(/^\[([^\]]+)\]\s*(.*)$/)
  if (bracketMatch) {
    const parts = bracketMatch[1].split('·').map((s) => s.trim()).filter(Boolean)
    if (parts.length >= 1) date = parts[0]
    if (parts.length >= 2) sku = parts.slice(1).join(' · ')
    content = bracketMatch[2]?.trim() || trimmed
  }
  return {
    id: `fallback-r-${index}-${content.slice(0, 24)}`,
    author: '匿名买家',
    vipTag: '',
    date,
    sku,
    rating: '',
    content,
    appendContent: '',
    merchantReply: '',
    images: [],
  }
}

export function parseFallbackQaLine(raw: string, index: number): CommerceQaItem {
  const trimmed = raw.trim()
  const parts = trimmed.split('｜').map((p) => p.trim()).filter(Boolean)
  const question = (parts[0] || trimmed).replace(/^(?:问|Q)[:：]\s*/, '')
  const answers = parts
    .slice(1)
    .flatMap((part) => part.split(/\s+\/\s+/))
    .map((ans) => ans.replace(/^(?:答|A)[:：]\s*/, '').trim())
    .filter(Boolean)
  return {
    id: `fallback-q-${index}-${question.slice(0, 24)}`,
    question,
    answerCount: answers.length,
    answers,
    date: '',
  }
}

export function mergeStructuredReviews(
  existing: CommerceReviewItem[],
  incoming: CommerceReviewItem[],
  fallbackLines: string[] = [],
): CommerceReviewItem[] {
  const out: CommerceReviewItem[] = []
  const byKey = new Map<string, number>()
  const isJdPreview = (item: CommerceReviewItem) => item.author === '京东买家' && !item.date.trim()

  function upsert(item: CommerceReviewItem) {
    const content = item.content.trim()
    if (!content && item.images.length === 0) return
    const snippet = content.slice(0, 80)
    const key = `${item.date.trim()}|${snippet}`
    const hit = byKey.get(key) ?? (snippet ? out.findIndex(
      (prev) => (isJdPreview(prev) || isJdPreview(item)) && prev.content.slice(0, 80) === snippet,
    ) : -1)
    if (hit >= 0) {
      const prev = out[hit]
      const mergedImages = Array.from(new Set([...prev.images, ...item.images].filter(Boolean))).slice(0, 9)
      const enrichPreview = isJdPreview(prev) && !isJdPreview(item)
      if (enrichPreview) {
        byKey.delete(`|${snippet}`)
        byKey.set(key, hit)
      }
      out[hit] = {
        ...prev,
        id: enrichPreview ? item.id || prev.id : prev.id,
        author: (enrichPreview || prev.author === '匿名买家') && item.author.trim() ? item.author.trim() : prev.author,
        date: enrichPreview ? item.date.trim() : prev.date,
        content: enrichPreview ? content : prev.content,
        vipTag: prev.vipTag || item.vipTag.trim(),
        sku: prev.sku || item.sku.trim(),
        rating: prev.rating || item.rating.trim(),
        appendContent: prev.appendContent || item.appendContent.trim(),
        merchantReply: prev.merchantReply || item.merchantReply.trim(),
        images: mergedImages,
      }
      return
    }
    byKey.set(key, out.length)
    out.push({
      id: item.id?.trim() || key,
      author: item.author?.trim() || '匿名买家',
      vipTag: item.vipTag?.trim() || '',
      date: item.date?.trim() || '',
      sku: item.sku?.trim() || '',
      rating: item.rating?.trim() || '',
      content,
      appendContent: item.appendContent?.trim() || '',
      merchantReply: item.merchantReply?.trim() || '',
      images: Array.from(new Set((item.images ?? []).filter(Boolean))).slice(0, 9),
    })
  }

  for (const item of existing) upsert(item)
  for (const item of incoming) upsert(item)
  if (out.length === 0 && fallbackLines.length > 0) {
    fallbackLines.forEach((line, idx) => upsert(parseFallbackReviewLine(line, idx)))
  }
  return out
}

export function mergeStructuredQa(
  existing: CommerceQaItem[],
  incoming: CommerceQaItem[],
  fallbackLines: string[] = [],
): CommerceQaItem[] {
  const out: CommerceQaItem[] = []
  const byQ = new Map<string, number>()

  function upsert(item: CommerceQaItem) {
    const question = item.question.trim()
    if (question.length < 2) return
    const hit = byQ.get(question)
    if (hit !== undefined) {
      const prev = out[hit]
      const answers = Array.from(new Set([...prev.answers, ...item.answers].map((a) => a.trim()).filter(Boolean)))
      out[hit] = {
        ...prev,
        answers,
        answerCount: Math.max(prev.answerCount, item.answerCount || 0, answers.length),
        date: prev.date || item.date?.trim() || '',
      }
      return
    }
    const answers = Array.from(new Set((item.answers ?? []).map((a) => a.trim()).filter(Boolean)))
    byQ.set(question, out.length)
    out.push({
      id: item.id?.trim() || question.slice(0, 64),
      question,
      answerCount: Math.max(item.answerCount || 0, answers.length),
      answers,
      date: item.date?.trim() || '',
    })
  }

  for (const item of existing) upsert(item)
  for (const item of incoming) upsert(item)
  if (out.length === 0 && fallbackLines.length > 0) {
    fallbackLines.forEach((line, idx) => upsert(parseFallbackQaLine(line, idx)))
  }
  return out
}

export function filterReviewItems(
  items: CommerceReviewItem[],
  keyword: string,
  mode: ReviewFilterMode,
): CommerceReviewItem[] {
  const q = keyword.trim().toLowerCase()
  return items.filter((item) => {
    if (mode === 'with_images' && item.images.length === 0) return false
    if (mode === 'with_append' && !item.appendContent.trim()) return false
    if (mode === 'with_reply' && !item.merchantReply.trim()) return false
    if (!q) return true
    return [item.author, item.vipTag, item.date, item.sku, item.content, item.appendContent, item.merchantReply]
      .some((field) => field.toLowerCase().includes(q))
  })
}

export function filterQaItems(
  items: CommerceQaItem[],
  keyword: string,
  mode: QaFilterMode,
): CommerceQaItem[] {
  const q = keyword.trim().toLowerCase()
  return items.filter((item) => {
    if (mode === 'answered' && item.answers.length === 0 && item.answerCount === 0) return false
    if (mode === 'multi_answer' && Math.max(item.answerCount, item.answers.length) < 2) return false
    if (!q) return true
    return item.question.toLowerCase().includes(q)
      || item.answers.some((ans) => ans.toLowerCase().includes(q))
  })
}

export function collectReviewImageUrls(items: CommerceReviewItem[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    for (const url of item.images) {
      if (url && !seen.has(url)) {
        seen.add(url)
        out.push(url)
      }
    }
  }
  return out
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const text = String(value ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (/[",\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`
  }
  return text
}

export function buildReviewsCsv(items: CommerceReviewItem[]): string {
  const header = ['序号', '日期', '买家', '标签', '已购规格', '评价正文', '追评', '商家回复', '附图数', '附图链接']
  const rows = items.map((item, idx) => [
    idx + 1,
    item.date,
    item.author,
    item.vipTag,
    item.sku,
    item.content,
    item.appendContent,
    item.merchantReply,
    item.images.length,
    item.images.join(' | '),
  ])
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')
}

export function buildReviewsPlainText(productTitle: string, items: CommerceReviewItem[]): string {
  const head = `【商品用户评价汇总】${productTitle}\n共 ${items.length} 条评价\n${'='.repeat(40)}\n`
  const body = items.map((item, idx) => {
    const meta = [item.author, item.vipTag, item.date, item.sku].filter(Boolean).join(' · ')
    const lines = [`${idx + 1}. ${meta ? `[${meta}] ` : ''}${item.content}`]
    if (item.appendContent) lines.push(`   追评：${item.appendContent}`)
    if (item.merchantReply) lines.push(`   商家回复：${item.merchantReply}`)
    if (item.images.length > 0) lines.push(`   附图（${item.images.length} 张）：${item.images.join(' , ')}`)
    return lines.join('\n')
  }).join('\n\n')
  return `${head}\n${body}`
}

export function buildQaCsv(items: CommerceQaItem[]): string {
  const header = ['序号', '问题', '回答数', '日期', '买家回答']
  const rows = items.map((item, idx) => [
    idx + 1,
    item.question,
    Math.max(item.answerCount, item.answers.length),
    item.date,
    item.answers.map((ans, aIdx) => `${aIdx + 1}. ${ans}`).join('\n'),
  ])
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')
}

export function buildQaPlainText(productTitle: string, items: CommerceQaItem[]): string {
  const head = `【商品问大家汇总】${productTitle}\n共 ${items.length} 个问题\n${'='.repeat(40)}\n`
  const body = items.map((item, idx) => {
    const count = Math.max(item.answerCount, item.answers.length)
    const lines = [`${idx + 1}. 问：${item.question}${count ? `（${count} 个回答）` : ''}`]
    if (item.answers.length > 0) {
      item.answers.forEach((ans, aIdx) => lines.push(`   答${aIdx + 1}：${ans}`))
    } else {
      lines.push('   （暂未抓取到展开回答正文）')
    }
    return lines.join('\n')
  }).join('\n\n')
  return `${head}\n${body}`
}

export function formatReviewSummaryLines(items: CommerceReviewItem[]): string[] {
  return items.map((item) => {
    const meta = [item.date, item.sku].filter(Boolean).join(' · ')
    const prefix = meta ? `[${meta}] ` : ''
    const extra = [
      item.appendContent ? ` [追评：${item.appendContent}]` : '',
      item.merchantReply ? ` [商家回复：${item.merchantReply}]` : '',
    ].join('')
    return `${prefix}${item.content}${extra}`
  })
}

export function formatQaSummaryLines(items: CommerceQaItem[]): string[] {
  return items.map((item) => {
    const head = `问：${item.question}`
    if (!item.answers.length) {
      return item.answerCount > 0 ? `${head}（共 ${item.answerCount} 个回答）` : head
    }
    return `${head}｜${item.answers.map((a) => `答：${a}`).join(' / ')}`
  })
}
