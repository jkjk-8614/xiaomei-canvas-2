import type { Table } from './canvasNodeData'

export function wholeSeconds(weights: number[], target?: number) {
  const total = weights.reduce((sum, n) => sum + n, 0)
  const seconds = target ?? Math.max(weights.length, Math.round(total))
  if (seconds < weights.length) throw Error('镜头数超过可用秒数，请减少镜头，每镜至少 1 秒')
  let elapsed = 0
  let used = 0
  return weights.map((weight, i) => {
    elapsed += weight
    const end = Math.min(seconds - weights.length + i + 1, Math.max(used + 1, Math.round(elapsed * seconds / total)))
    const duration = end - used
    used = end
    return duration
  })
}

function declaredSeconds(text: string) {
  const clean = text.replace(/[*_\x60]/g, '').trim()
  const header = clean.match(/(?:要求|总时长|总共|全长|片长|共计|共|(?<!每镜|单镜|镜头)时长)\s*(?:为|约|是|[:：])?\s*约?\s*(?=\d|三)/)
  const value = header ? clean.slice(header.index! + header[0].length) : clean
  const match = value.match(/^(?:(\d+|三)\s*分(?:钟)?(?:\s*(\d+)\s*秒)?|(\d+)\s*(?:秒|s\b)|(\d+):([0-5]\d)(?!\s*[-—–~～至→]))/i)
  if (!match) return 0
  return (match[1] === '三' ? 3 : Number(match[1] || match[4] || 0)) * 60 + Number(match[2] || match[3] || match[5] || 0)
}

export type ScriptBatch = {
  start: number; end: number; spans: number[]
  numbers?: string[]
  outline?: string[]
  count?: number
  afterNumber?: string
  replan?: boolean
  act?: { title: string; continuation: boolean; instruction: string; progress: string }
}

export function scriptSpecs(source: string, request = '') {
  const text = (request + '\n' + source).replace(/[*_\x60]/g, '')
  const ratio = text.match(/(?:比例|画幅|竖屏|横屏)\s*[:：]?\s*(\d+\s*[:：]\s*\d+)/)?.[1]?.replace(/\s/g, '').replace('：', ':')
  const style = text.match(/(?:视觉风格|风格)\s*[:：]\s*([^\r\n]+)/)?.[1]?.trim()
  return { ratio, style }
}

// Only group whole source units for transport. Never create a time boundary inside a shot.
function groupUnits(units: { seconds: number; number?: string; outline?: string }[], start = 0) {
  const batches: ScriptBatch[] = []
  let elapsed = start
  for (const unit of units) {
    let batch = batches.at(-1)
    if (!batch || batch.spans.length >= (unit.number ? 12 : 4)) {
      batch = { start: elapsed, end: elapsed, spans: [] }
      batches.push(batch)
    }
    batch.spans.push(unit.seconds)
    if (unit.number) (batch.numbers ??= []).push(unit.number)
    if (unit.outline) (batch.outline ??= []).push(unit.outline)
    elapsed += unit.seconds
    batch.end = elapsed
  }
  return batches
}

const timeRange = /(\d{1,3}):([0-5]\d)\s*(?:[-—–~～至]+|→)\s*(\d{1,3}):([0-5]\d)/g
const actHeading = /^[ \t#]*((第[ \t]*[一二三四五六七八九十百零〇两\d]+[ \t]*幕)(?=[ \t:：｜|（(—-]|$).*)$/gm

export function isActTitle(title: string) {
  return title.search(actHeading) === 0
}

function actBatches(source: string, request: string): ScriptBatch[] {
  const headings = [...source.matchAll(actHeading)]
  if (!headings.length) return []
  const batches: ScriptBatch[] = []
  const split = /细拆|拆成多个|拆分为多个|每镜最多|每镜不超过|重新划分|重新分镜/.test(request)
  for (const [i, heading] of headings.entries()) {
    const title = heading[1].trim()
    const body = source.slice(heading.index + heading[0].length, headings[i + 1]?.index)
    const shots = split ? [] : [...body.matchAll(/^[ \t#>-]*(?:镜头|分镜|镜号)[ \t]*[:：#第-]?[ \t]*(\d+).*/gm)]
    for (let j = 0; j < Math.max(1, shots.length); j += 12) {
      const chunk = shots.slice(j, j + 12)
      const numbers = chunk.map(m => m[1])
      const spans = chunk.map(m => {
        const t = [...m[0].replace(/：/g, ':').matchAll(timeRange)][0]
        return t && !/忽略原时间/.test(request) ? Math.max(0, (+t[3] - +t[1]) * 60 + +t[4] - +t[2]) : 0
      })
      const instruction = '只输出「' + title + '」的一个 section，不扩写后续剧情。' + (chunk.length
        ? '按以下顺序每镜一行，禁止拆分或合并：' + numbers.map((n, k) => '镜头' + n + (spans[k] ? '(' + spans[k] + '秒)' : '')).join('、')
        : '按本幕动作和对白安排分镜。')
      const progress = '共 ' + headings.length + ' 幕 · ' + heading[2]
        + (shots.length ? ' ' + shots.length + ' 镜' : ' 拆镜中')
        + (shots.length > 12 ? '（' + (j + 1) + '–' + (j + chunk.length) + '）' : '')
      batches.push({ start: 0, end: 0, spans, numbers: numbers.length ? numbers : undefined,
        act: { title, continuation: j > 0, instruction, progress } })
    }
  }
  return batches
}

export function finishActTiming(table: Table, fixed: number[], source: string, request = '') {
  const requested = declaredSeconds(request)
  const total = requested || declaredSeconds(source)
  const weights = table.rows.map(row => Number(row[5]))
  const actual = weights.reduce((a, b) => a + b, 0)
  if (!total || actual === total) return
  const free = weights.filter((_, i) => !fixed[i])
  const remaining = total - fixed.reduce((a, b) => a + b, 0)
  if (free.length && remaining >= free.length) {
    const durations = wholeSeconds(free, remaining)
    let j = 0
    table.rows.forEach((row, i) => { if (!fixed[i]) row[5] = String(durations[j++]) })
  } else if (requested) {
    wholeSeconds(weights, requested).forEach((s, i) => { table.rows[i][5] = String(s) })
    return '已按要求调整为 ' + requested + ' 秒，请核对。'
  } else {
    return '原稿分镜合计 ' + actual + ' 秒，与标注的 ' + total + ' 秒不符，已保留原镜头。'
  }
}

export function scriptBatches(source: string, request = ''): ScriptBatch[] {
  const acts = actBatches(source.replace(/[*_\x60]/g, ''), request)
  if (acts.length) {
    if ((declaredSeconds(request) || declaredSeconds(source)) > 3600) throw Error('请将超过 60 分钟的脚本分开拆镜')
    return acts
  }
  const clean = source.replace(/[*_\x60]/g, '').replace(/：/g, ':')
  const ranges = [...clean.matchAll(timeRange)]
    .map(m => ({
      start: Number(m[1]) * 60 + Number(m[2]), end: Number(m[3]) * 60 + Number(m[4]),
      number: clean.slice(clean.lastIndexOf('\n', m.index) + 1, m.index).match(/(?:镜头|分镜|镜号)\s*[:#第-]?\s*(\d+)/)?.[1],
    }))
  const numbered = ranges.filter(r => r.number)
  const completeRanges = ranges.every((r, i) => r.start === (ranges[i - 1]?.end ?? 0) && r.end > r.start)
  const timed = numbered.length && !completeRanges ? numbered : ranges
  if (completeRanges && numbered.length) timed.forEach((r, i) => { r.number ??= String(i + 1) })
  const total = declaredSeconds(request) || declaredSeconds(source) || timed.at(-1)?.end || 0
  if (total > 3600) throw Error('请将超过 60 分钟的脚本分开拆镜')
  const count = Number((request + '\n' + source).match(/(?:共|拆成|拆为|分成|需要|^|[，、\s])\s*(\d+)\s*个?(?:镜头|分镜|镜)(?!\d)/)?.[1]) || undefined
  if (!timed.length || (count && count !== timed.length) || /重新划分|忽略原时间|重新分镜/.test(request)) return [{ start: 0, end: total, spans: [], count }]
  const last = timed.at(-1)!.end
  const continuous = timed.every((r, i) => r.start === (timed[i - 1]?.end ?? 0) && r.end > r.start)
  const split = /细拆|拆成多个|拆分为多个|每镜最多|每镜不超过/.test(request)
  // Conflicting timecodes are cues for planning, never a reason to discard the requested runtime.
  if (!continuous || last > total || (last < total && (count || !numbered.length || split))) {
    return [{ start: 0, end: total, spans: [], count, replan: true }]
  }
  const batches = groupUnits(timed.map(r => ({ seconds: r.end - r.start, number: split ? undefined : r.number })))
  if (last < total) {
    batches.push({ start: last, end: total, spans: [], afterNumber: timed.at(-1)!.number })
  }
  return batches
}

export function planBatches(reply: string, target: ScriptBatch) {
  const text = reply.replace(/<think>[\s\S]*?<\/think>/gi, '')
  const plan = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).shots
  if (!Array.isArray(plan) || !plan.length || plan.length > 500 || (target.count && target.count !== plan.length))
    throw Error('分镜提纲的镜头数量与要求不符，请重试')
  for (const shot of plan) {
    if (!shot || typeof shot.visual !== 'string' || !shot.visual.trim() || !Number.isFinite(shot.seconds) || shot.seconds <= 0)
      throw Error('分镜提纲缺少画面或有效时长，请重试')
  }
  const durations = wholeSeconds(plan.map(shot => shot.seconds), target.end - target.start || undefined)
  const last = target.afterNumber ?? '0'
  return groupUnits(plan.map((shot, i) => ({
    number: String(Number(last) + i + 1).padStart(last.length, '0'), seconds: durations[i], outline: shot.visual,
  })), target.start)
}

export function timeScript(table: Table, batch?: ScriptBatch) {
  const rows = table.rows
  if (batch?.act) {
    table.sections = batch.act.continuation ? [] : [{ start: 0, title: batch.act.title }]
  }
  if (batch?.count && rows.length !== batch.count) throw Error('镜头数量与指定要求不一致，请重试')
  if (batch?.numbers) {
    if (rows.length !== batch.numbers.length) throw Error('镜头数量与原稿不一致，请检查是否漏镜或重复拆分')
    rows.forEach((row, i) => {
      row[0] = batch.numbers![i]
      row[5] = String(batch.spans[i] || Math.max(1, Math.round(Number(row[5]))))
    })
    if (!batch.act) table.sections = rows.map((row, i) => ({ start: i, title: '镜头 ' + row[0] }))
    return
  }
  const spans = batch?.spans ?? []
  const sections = table.sections ?? []
  if (spans.length && sections.length !== spans.length) throw Error('返回的切片数与脚本时间段不一致，请重新拆镜')
  const starts = spans.length ? sections.map(section => section.start) : [0]
  starts.forEach((start, i) => {
    const group = rows.slice(start, starts[i + 1] ?? rows.length)
    const target = spans[i] || (batch?.end ? batch.end - batch.start : undefined)
    const weights = group.map(row => Number(row[5]))
    if (target && target >= 10 && weights.reduce((a,b) => a + b, 0) < target * 0.6) {
      throw Error('返回的镜头时长明显不足，请检查是否漏镜后重试')
    }
    const seconds = wholeSeconds(weights, target)
    group.forEach((row, j) => { row[5] = String(seconds[j]) })
  })
}
