import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch {
      return next(`${specifier}.ts`, context)
    }
  },
})

const {
  classifyTableColumn,
  computeTableColumnWidths,
  normalizeMultiTable,
  parseMultiTableText,
  splitCellParagraphs,
} = await import('../src/views/canvas/graph/multiTableModel.ts')

test('classifies column roles and computes readable non-cramped widths', () => {
  const columns = ['镜头', '时间范围', '画面内容', '场景', '景别与角度']
  const rows = [
    ['镜头1', '00:00.00—00:02.30', '光头男子紧握木柄尖刀，在暖色串灯下缓缓抬头看向镜头。', '绿白墙室内烧烤摊角落', '双人近景，正面'],
  ]
  assert.equal(classifyTableColumn('镜头', 0, 5), 'index')
  assert.equal(classifyTableColumn('时间范围', 1, 5), 'time')
  assert.equal(classifyTableColumn('画面内容', 2, 5), 'primary')
  assert.equal(classifyTableColumn('场景', 3, 5), 'medium')
  assert.equal(classifyTableColumn('景别与角度', 4, 5), 'compact')

  const widths = computeTableColumnWidths(columns, rows)
  assert.equal(widths.length, 5)
  assert.ok(Number.parseInt(widths[0], 10) >= 82)
  assert.ok(Number.parseInt(widths[1], 10) >= 132)
  assert.ok(Number.parseInt(widths[2], 10) >= 240)

  assert.deepEqual(computeTableColumnWidths(['字段', '内容'], [['A', 'B']]), ['34%', '66%'])
})

test('splits explicit newlines and multi-clause semicolon descriptions into clear paragraphs', () => {
  assert.deepEqual(splitCellParagraphs(''), [])
  assert.deepEqual(splitCellParagraphs('第一段内容\n\n第二段内容\n第三行'), [
    { text: '第一段内容', spacer: false },
    { text: '第二段内容', spacer: true },
    { text: '第三行', spacer: false },
  ])

  assert.deepEqual(
    splitCellParagraphs('扎双麻花辫的小女孩坐在木桌前；身穿浅粉色长袖家居服与白色棉袜'),
    [
      { text: '扎双麻花辫的小女孩坐在木桌前；' },
      { text: '身穿浅粉色长袖家居服与白色棉袜' },
    ],
  )

  // 短句不随意拆碎
  assert.deepEqual(splitCellParagraphs('木桌；气球'), [{ text: '木桌；气球' }])
})

test('parses breakdown markdown, markdown pipe tables, and quoted multiline CSV safely', () => {
  const breakdown = `#### 镜头1｜00:00.00—00:03.00\n* 画面内容：开场全景\n* 场景：夜间街道`
  const fromBreakdown = parseMultiTableText(breakdown)
  assert.equal(fromBreakdown.shotRows, true)
  assert.equal(fromBreakdown.columns[0], '镜头')
  assert.equal(fromBreakdown.rows[0][2], '开场全景')

  const mdTable = `| 镜号 | 画面描述 |\n| --- | --- |\n| S01 | 第一句<br>第二句 |`
  const fromMd = parseMultiTableText(mdTable)
  assert.deepEqual(fromMd.columns, ['镜号', '画面描述'])
  assert.deepEqual(fromMd.rows, [['S01', '第一句\n第二句']])

  const csv = `标题,详细说明\n"镜头 1","第一段描述\n第二段描述，含逗号"`
  const fromCsv = parseMultiTableText(csv)
  assert.deepEqual(fromCsv.columns, ['标题', '详细说明'])
  assert.deepEqual(fromCsv.rows, [['镜头 1', '第一段描述\n第二段描述，含逗号']])
})

test('normalizes incomplete or empty tables defensively', () => {
  const normalized = normalizeMultiTable({ columns: ['列A', '列B'], rows: [['仅一格']] })
  assert.deepEqual(normalized, { columns: ['列A', '列B'], rows: [['仅一格', '']] })
})
