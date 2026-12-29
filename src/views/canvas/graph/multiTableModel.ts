import { type Table } from './canvasNodeData'
import { breakdownToMultiTable, parseVideoBreakdownMarkdown, shotColumnLabels } from '../video/videoBreakdownModel'

export const EMPTY_MULTI_TABLE: Table = { columns: ['字段', '内容'], rows: [['', '']] }

export type TableColumnRole = 'index' | 'time' | 'primary' | 'medium' | 'compact'

/**
 * 识别列的语义角色，用于智能分配列宽与分段视图排版。
 */
export function classifyTableColumn(name: string, index: number, totalColumns: number): TableColumnRole {
  const normalized = name.trim()
  if (/^(镜号|镜头|镜头号|编号|序号|场次|分镜|id|#)$/i.test(normalized)) return 'index'
  if (/时间|时长|时间码|区间/.test(normalized)) return 'time'
  if (normalized === '画面主体') return 'medium'
  if (/画面|动作|内容|描述|提示词|文案|概括|说明|台词|细节|正文|备注|要求/.test(normalized)) return 'primary'
  if (/景别|角度|运镜|摄影机|特效|转场|状态|类型|标签|比例|分级/.test(normalized)) return 'compact'
  if (/场景|人物|主体|服装|外观|产品|道具|光线|色彩|音频|音乐|声音|风格/.test(normalized)) return 'medium'
  if (index === 0 && totalColumns >= 4) return 'compact'
  return 'medium'
}

/**
 * 计算多列（>= 3 列）表格各列的合理像素宽度，供表格列宽分配与节点自适应尺寸共用。
 * - 区分短「时长」（如 3s、10s）与长「时间范围」（如 00:00.00—00:02.30），避免时长列虚胖。
 * - 全空列按表头自然收缩，不浪费水平空间。
 * - 8 列以上的宽分镜表（如 AI 拆镜 13 列、视频拉片 12-13 列）采用更紧凑均衡的阅读列宽，
 *   让整张分镜表在合理画布宽度内即可一眼看全，避免横向裁切。
 */
export function computeTableColumnPixels(columns: string[], rows: string[][]): number[] {
  const count = columns.length
  if (count <= 0) return []
  const denseStoryboard = count >= 8

  return columns.map((name, colIndex) => {
    const role = classifyTableColumn(name, colIndex, count)
    const headerLen = name.trim().length
    let maxCellLen = 0
    const sampleLimit = Math.min(rows.length, 40)
    for (let r = 0; r < sampleLimit; r++) {
      const value = (rows[r]?.[colIndex] ?? '').trim()
      if (!value) continue
      for (const line of value.split(/\r?\n/)) {
        if (line.length > maxCellLen) maxCellLen = line.length
      }
    }
    const maxLen = Math.max(headerLen, maxCellLen)

    if (role === 'index') {
      if (denseStoryboard && maxCellLen <= 4) {
        return Math.max(54, Math.min(64, headerLen * 13 + 26))
      }
      return Math.max(82, Math.min(116, maxLen * 11 + 36))
    }

    if (role === 'time') {
      const isShortDuration = /时长/.test(name) && maxCellLen <= 6
      if (isShortDuration) {
        return denseStoryboard ? 58 : 68
      }
      return Math.max(132, Math.min(168, maxLen * 8 + 28))
    }

    if (denseStoryboard) {
      if (maxCellLen === 0) {
        return Math.max(72, Math.min(100, headerLen * 13 + 24))
      }
      if (role === 'primary') {
        if (maxCellLen <= 12) return 138
        if (maxCellLen <= 28) return 158
        return 174
      }
      if (role === 'compact') {
        if (maxCellLen <= 6) return 88
        if (maxCellLen <= 16) return 106
        return 120
      }
      if (maxCellLen <= 8) return 98
      if (maxCellLen <= 20) return 118
      return 134
    }

    if (role === 'primary') {
      if (maxLen <= 14) return 196
      if (maxLen <= 32) return 240
      return 272
    }
    if (role === 'compact') {
      if (maxLen <= 8) return 132
      if (maxLen <= 20) return 164
      return 196
    }
    if (maxLen <= 10) return 148
    if (maxLen <= 24) return 192
    return 220
  })
}

/**
 * 根据列名、总列数与单元格实测字符长度，计算更适合阅读的列宽。
 * - 列数 <= 2：采用百分比撑满容器，避免窄表右侧出现空白。
 * - 列数 >= 3：给出合理的像素宽度，配合弹性最小宽避免列被挤压成单字截断。
 */
export function computeTableColumnWidths(columns: string[], rows: string[][]): string[] {
  const count = columns.length
  if (count <= 1) return ['100%']
  if (count === 2) {
    const firstRole = classifyTableColumn(columns[0], 0, count)
    if (firstRole === 'index') return ['22%', '78%']
    if (firstRole === 'time') return ['30%', '70%']
    return ['34%', '66%']
  }

  return computeTableColumnPixels(columns, rows).map(px => `${px}px`)
}

/**
 * 根据表格列宽与单元格真实段落折行，计算画布多格表格节点的自适应推荐尺寸。
 * 让 6 列手工脚本、12-13 列拉片/AI 拆镜分镜表一生成即可完整展开呈现，无需反复手动拉宽。
 */
export function computeMultiTableCardSize(table?: Table): { width: number; height: number } {
  const normalized = normalizeMultiTable(table)
  const colCount = normalized.columns.length
  const hasSections = Boolean(normalized.sections?.length)

  if (colCount <= 2) {
    const height = Math.max(320, Math.min(540, 128 + normalized.rows.length * 46))
    return { width: 520, height }
  }

  const colPixels = hasSections && colCount === 6
    ? [60, 95, 105, 300, 215, 85]
    : computeTableColumnPixels(normalized.columns, normalized.rows)
  const totalColPx = colPixels.reduce((sum, px) => sum + px, 0)

  const minCardWidth = colCount === 3 ? 560 : 760
  const maxCardWidth = colCount >= 8 ? 1760 : 1280
  // 额外预留 28px 覆盖节点 2px 边框与 scrollbar-gutter 滚动槽，避免末列被轻微裁切
  const width = hasSections && colCount === 6
    ? 860
    : Math.max(minCardWidth, Math.min(maxCardWidth, totalColPx + 28))

  // 若卡片宽度大于列像素和，按等比放大后的实际列宽估算折行，高度更贴合真实渲染
  const availableTableWidth = Math.max(1, width - 24)
  const effectiveScale = availableTableWidth > totalColPx && totalColPx > 0 ? availableTableWidth / totalColPx : 1
  const denseStoryboard = colCount >= 8
  const charWidth = denseStoryboard ? 12.1 : 13.2
  const lineHeight = denseStoryboard ? 20.5 : 21.5
  const cellPadY = denseStoryboard ? 20 : 22

  let bodyHeight = 0
  if (normalized.rows.length === 0) {
    bodyHeight = 84
  } else {
    const sectionStarts = new Set((normalized.sections ?? []).map(s => s.start))
    const sampleRows = normalized.rows.slice(0, 60)
    for (let r = 0; r < sampleRows.length; r++) {
      if (sectionStarts.has(r)) bodyHeight += 38
      const row = sampleRows[r]
      let maxLines = 1
      for (let c = 0; c < colCount; c++) {
        const raw = (row[c] ?? '').trim()
        if (!raw) continue
        const colPx = Math.max(46, (colPixels[c] ?? 120) * effectiveScale - 20)
        const charsPerLine = Math.max(3, Math.floor(colPx / charWidth))
        const blocks = splitCellParagraphs(raw)
        let lines = 0
        for (const block of blocks) {
          lines += Math.max(1, Math.ceil(block.text.length / charsPerLine))
          if (block.spacer) lines += 0.45
        }
        if (blocks.length > 1) lines += (blocks.length - 1) * 0.35
        if (lines > maxLines) maxLines = lines
      }
      const clampedLines = Math.min(maxLines, 12)
      bodyHeight += Math.max(44, Math.ceil(clampedLines * lineHeight + cellPadY))
    }
    if (normalized.rows.length > sampleRows.length) {
      bodyHeight += (normalized.rows.length - sampleRows.length) * 68
    }
  }

  // 顶栏 42 + 表头 36 + 底栏 36 + 缓冲 18
  const chromeHeight = 132
  const minCardHeight = hasSections && normalized.rows.length <= 4 && colCount === 6 ? 380 : 400
  const maxCardHeight = colCount >= 8 || normalized.shotRows ? 1180 : 680
  const height = Math.max(minCardHeight, Math.min(maxCardHeight, chromeHeight + bodyHeight))

  return { width: Math.round(width), height: Math.round(height) }
}

export interface CellParagraphBlock {
  text: string
  spacer?: boolean
}

/**
 * 将单元格纯文本整理为阅读态段落数组（绝不修改原始数据）。
 * 1. 严格尊重真实换行：保留用户分段与空行呼吸感。
 * 2. 若单元格无显式换行，但由全角分号「；」拼接了多段较长独立短句（例如分镜中的“主体；服装外观”或重复字段合并），
 *    在阅读态拆分为独立段落行，让文字层次一目了然。
 */
export function splitCellParagraphs(raw: string): CellParagraphBlock[] {
  const normalized = raw.replace(/\r\n?/g, '\n').trim()
  if (!normalized) return []

  const rawLines = normalized.split('\n')
  if (rawLines.length > 1) {
    const blocks: CellParagraphBlock[] = []
    let pendingSpacer = false
    for (const line of rawLines) {
      const trimmed = line.trim()
      if (!trimmed) {
        if (blocks.length > 0) pendingSpacer = true
        continue
      }
      blocks.push({ text: trimmed, spacer: pendingSpacer })
      pendingSpacer = false
    }
    return blocks
  }

  if (normalized.includes('；') && normalized.length >= 24) {
    const clauses = normalized
      .split('；')
      .map(part => part.trim())
      .filter(Boolean)
    if (clauses.length >= 2 && clauses.every(part => part.length >= 5)) {
      return clauses.map((part, index) => ({
        text: index < clauses.length - 1 && !/[。！？；.!?]$/.test(part) ? `${part}；` : part,
      }))
    }
  }

  return [{ text: normalized }]
}

/**
 * 解析 Markdown 管道表格（| 列1 | 列2 |）。
 */
function parseMarkdownPipeTable(text: string): Table | null {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
  if (lines.length < 2) return null

  const dividerIndex = lines.findIndex((line, idx) =>
    idx > 0
    && line.includes('|')
    && /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(line),
  )
  if (dividerIndex < 1) return null

  const splitRow = (line: string) => {
    const trimmed = line.replace(/^\|/, '').replace(/\|$/, '')
    return trimmed.split('|').map(cell => cell.trim().replace(/<br\s*\/?>/gi, '\n'))
  }

  const columns = splitRow(lines[dividerIndex - 1]).slice(0, 30).map((col, i) => col || `列 ${i + 1}`)
  if (columns.length < 2) return null

  const rows: string[][] = []
  for (let i = dividerIndex + 1; i < lines.length && rows.length < 500; i++) {
    if (!lines[i].includes('|')) break
    const cells = splitRow(lines[i])
    rows.push(columns.map((_, colIndex) => cells[colIndex] ?? ''))
  }
  return { columns, rows: rows.length ? rows : [columns.map(() => '')] }
}

/**
 * 解析上游导入内容：依次支持逐帧拉片分镜 Markdown、Markdown 管道表、TSV/CSV（支持引号内多行）及普通文本。
 */
export function parseMultiTableText(text: string): Table {
  const trimmed = text.trim()
  if (!trimmed) return { columns: ['内容'], rows: [['']] }

  const breakdown = parseVideoBreakdownMarkdown(trimmed)
  if (breakdown.shots.length > 0) {
    return breakdownToMultiTable(breakdown, trimmed)
  }

  const pipeTable = parseMarkdownPipeTable(trimmed)
  if (pipeTable) return pipeTable

  const first = text.split(/\r?\n/, 1)[0]
  const delimiter = first.includes('\t') ? '\t' : first.includes(',') ? ',' : null
  if (!delimiter) {
    const paragraphs = trimmed
      .split(/\r?\n+/)
      .map(line => line.trim())
      .filter(Boolean)
      .slice(0, 500)
    return {
      columns: ['内容'],
      rows: paragraphs.length ? paragraphs.map(line => [line]) : [['']],
    }
  }

  const matrix: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"'
        index++
      } else if (quoted || cell === '') {
        quoted = !quoted
      } else {
        cell += char
      }
    } else if (char === delimiter && !quoted) {
      row.push(cell)
      cell = ''
    } else if (char === '\n' && !quoted) {
      matrix.push([...row, cell.replace(/\r$/, '')])
      row = []
      cell = ''
    } else {
      cell += char
    }
  }
  if (quoted) throw new Error('表格中的引号未闭合，请检查 CSV 或 TSV 文件')
  if (row.length || cell) matrix.push([...row, cell.replace(/\r$/, '')])
  const columns = (matrix.shift() ?? ['内容']).slice(0, 30).map((column, index) => column.trim() || `列 ${index + 1}`)
  const rows = matrix.slice(0, 500).map(cells => columns.map((_, index) => cells[index] ?? ''))
  return { columns, rows: rows.length ? rows : [columns.map(() => '')] }
}

/**
 * 规整表格数据，确保至少存在 1 列且每行长度与列数对齐。
 */
export function normalizeMultiTable(table?: Table): Table {
  if (!table) return createScriptTable()
  if (!Array.isArray(table.columns) || table.columns.length === 0) {
    return EMPTY_MULTI_TABLE
  }
  const columns = shotColumnLabels(table).map((col, idx) => (typeof col === 'string' ? col : `列 ${idx + 1}`))
  const rows = Array.isArray(table.rows)
    ? table.rows.map(cells => columns.map((_, idx) => (typeof cells?.[idx] === 'string' ? cells[idx] : '')))
    : []
  return {
    columns,
    rows,
    ...(table.sections?.[0]?.start === 0 && columns.length >= 6 && rows.length ? { sections: table.sections } : {}),
    ...(table.scriptSpecs ? { scriptSpecs: table.scriptSpecs } : {}),
    ...(table.shotRows ? { shotRows: true } : {}),
  }
}

export function createScriptTable(): Table {
  const columns = ['镜号', '景别', '运镜', '画面内容', '参考对白 / 音效 / BGM', '时长']
  return {
    columns,
    rows: Array.from({ length: 4 }, (_, i) => columns.map((_, j) => j ? '' : String(i + 1))),
    sections: [{ start: 0, title: '开场' }, { start: 2, title: '展开' }],
  }
}

export function changeScriptRows(table: Table, index: number, operation: 'insert' | 'remove' | 'appendSection'): Table {
  const sections = table.sections
  if (!sections) return table
  const rows = [...table.rows]
  let next = sections
  if (operation === 'remove') {
    if (rows.length <= 1 || !rows[index]) return table
    rows.splice(index, 1)
    next = sections.filter(({ start }, i) =>
      start !== index || (sections[i + 1]?.start ?? table.rows.length) > index + 1,
    ).map(section => section.start > index ? { ...section, start: section.start - 1 } : section)
  } else {
    if (rows.length >= 500) return table
    if (operation === 'appendSection') {
      index = rows.length
      next = [...sections, { start: index, title: '' }]
    } else {
      next = sections.map(section => section.start >= index ? { ...section, start: section.start + 1 } : section)
    }
    rows.splice(index, 0, table.columns.map(() => ''))
  }
  return { ...table, sections: next, rows: rows.map((row, i) => [String(i + 1), ...row.slice(1)]) }
}

export function durationMs(value: string) {
  const match = /^(\d+(?:\.\d{1,3})?)\s*(?:s|秒)?$/i.exec(value.trim())
  const ms = match ? Math.round(Number(match[1]) * 1000) : 0
  return Number.isSafeInteger(ms) && ms > 0 ? ms : 0
}

function timeLabel(ms: number) {
  const seconds = (ms % 60000) / 1000
  return Math.floor(ms / 60000) + ':' + (seconds < 10 ? '0' : '') + seconds
}

export function scriptTiming(table: Table) {
  let elapsed = 0
  let complete = true
  const sections = table.sections ?? []
  const durations = table.rows.map(row => durationMs(row[5] ?? ''))
  const groups = sections.map(({ start, title }, i) => {
    const end = sections[i + 1]?.start ?? table.rows.length
    const from = elapsed
    for (let j = start; j < end; j++) {
      if (!durations[j]) complete = false
      elapsed += durations[j]
    }
    return { start, title, end, range: complete ? timeLabel(from) + ' – ' + timeLabel(elapsed) : '' }
  })
  return { groups, durations, total: complete ? timeLabel(elapsed) : '' }
}
