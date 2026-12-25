import { type Table } from './canvasNodeData'
import { breakdownToMultiTable, parseVideoBreakdownMarkdown } from '../video/videoBreakdownModel'

export const EMPTY_MULTI_TABLE: Table = { columns: ['字段', '内容'], rows: [['', '']] }

export type TableColumnRole = 'index' | 'time' | 'primary' | 'medium' | 'compact'

/**
 * 识别列的语义角色，用于智能分配列宽与分段视图排版。
 */
export function classifyTableColumn(name: string, index: number, totalColumns: number): TableColumnRole {
  const normalized = name.trim()
  if (/^(镜头|编号|序号|场次|分镜|id|#)$/i.test(normalized)) return 'index'
  if (/时间|时长|时间码|区间/.test(normalized)) return 'time'
  if (/画面|动作|内容|描述|提示词|文案|概括|说明|台词|细节|正文|备注|要求/.test(normalized)) return 'primary'
  if (/景别|角度|运镜|摄影机|特效|转场|状态|类型|标签|比例|分级/.test(normalized)) return 'compact'
  if (/场景|人物|主体|服装|外观|产品|道具|光线|色彩|音频|音乐|声音|风格/.test(normalized)) return 'medium'
  if (index === 0 && totalColumns >= 4) return 'compact'
  return 'medium'
}

/**
 * 根据列名、总列数与单元格实测字符长度，计算更适合阅读的列宽。
 * - 列数 <= 2：采用百分比撑满容器，避免窄表右侧出现空白。
 * - 列数 >= 3：给出合理的像素宽度，配合 table width: max-content; min-width: 100% 防止列被挤压成单字截断。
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

  return columns.map((name, colIndex) => {
    const role = classifyTableColumn(name, colIndex, count)
    let maxLen = name.trim().length
    const sampleLimit = Math.min(rows.length, 40)
    for (let r = 0; r < sampleLimit; r++) {
      const value = (rows[r]?.[colIndex] ?? '').trim()
      if (!value) continue
      for (const line of value.split(/\r?\n/)) {
        if (line.length > maxLen) maxLen = line.length
      }
    }

    if (role === 'index') return `${Math.max(82, Math.min(116, maxLen * 11 + 36))}px`
    if (role === 'time') return `${Math.max(132, Math.min(168, maxLen * 8 + 28))}px`
    if (role === 'primary') {
      if (maxLen <= 14) return '196px'
      if (maxLen <= 32) return '240px'
      return '272px'
    }
    if (role === 'compact') {
      if (maxLen <= 8) return '132px'
      if (maxLen <= 20) return '164px'
      return '196px'
    }
    if (maxLen <= 10) return '148px'
    if (maxLen <= 24) return '192px'
    return '220px'
  })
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
  if (!table || !Array.isArray(table.columns) || table.columns.length === 0) {
    return EMPTY_MULTI_TABLE
  }
  const columns = table.columns.map((col, idx) => (typeof col === 'string' ? col : `列 ${idx + 1}`))
  const rows = Array.isArray(table.rows)
    ? table.rows.map(cells => columns.map((_, idx) => (typeof cells?.[idx] === 'string' ? cells[idx] : '')))
    : []
  return {
    columns,
    rows,
    ...(table.shotRows ? { shotRows: true } : {}),
  }
}
