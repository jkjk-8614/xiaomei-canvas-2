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
  changeScriptRows,
  createScriptTable,
  scriptTiming,
  classifyTableColumn,
  computeMultiTableCardSize,
  computeTableColumnPixels,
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

test('compacts dense 13-column storyboard widths and adapts card size without right-edge clipping', () => {
  const columns = [
    '镜号', '景别与角度', '摄影机运动', '画面内容', '参考对白 / 音效 / BGM', '时长',
    '场景', '画面主体', '动作过程', '光线与色彩', '产品/道具', '特效', '转场方式',
  ]
  const rows = Array.from({ length: 7 }, (_, i) => [
    String(i + 1).padStart(2, '0'),
    '实验室中景，平视',
    '镜头缓慢推进至主体近景',
    '年轻男生站在浴室镜子前查看脸颊细节，全息皮肤模型在空气中缓缓浮现。',
    '外星博士：「可以了解一下点阵激光的分层微创修复原理。」',
    '10',
    '现代浴室与科幻实验室',
    '黑发男生与外星博士',
    '男生抬手触碰镜面，博士挥手展开三维皮肤模型',
    '顶部柔和冷白光搭配银蓝色全息轮廓光',
    '透明三维皮肤全息模型',
    '',
    '',
  ])
  const pixels = computeTableColumnPixels(columns, rows)
  const totalPx = pixels.reduce((sum, px) => sum + px, 0)
  // 镜号与短时长紧凑，不再虚胖占用 82px/132px；全空列按表头自然收敛
  assert.ok(pixels[0] <= 64, `镜号列应紧凑，实际 ${pixels[0]}`)
  assert.ok(pixels[5] <= 64, `短时长列应紧凑，实际 ${pixels[5]}`)
  assert.ok(pixels[11] <= 108, `空特效列应收敛，实际 ${pixels[11]}`)
  assert.ok(pixels[12] <= 108, `空转场列应收敛，实际 ${pixels[12]}`)
  assert.ok(totalPx <= 1720, `13 列总宽应紧凑可控，实际 ${totalPx}`)

  const cardSize = computeMultiTableCardSize({
    columns,
    rows,
    sections: rows.map((_, i) => ({ start: i, title: `镜头 0${i + 1}` })),
    shotRows: true,
  })
  // 卡片宽度应足以容纳全部 13 列，不出现右侧列截断；高度随多行内容舒展展开
  assert.ok(cardSize.width >= totalPx + 24, `自适应宽度 ${cardSize.width} 应覆盖全表自然宽度 ${totalPx} 与滚动槽`)
  assert.ok(cardSize.width <= 1760)
  assert.ok(cardSize.height >= 640 && cardSize.height <= 1180)

  // 2 列窄表与 6 列默认脚本表保持原有克制尺寸
  assert.equal(computeMultiTableCardSize({ columns: ['字段', '内容'], rows: [['', '']] }).width, 520)
  assert.equal(computeMultiTableCardSize(createScriptTable()).width, 860)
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

test('script sections survive saving, insertion, deletion and renumbering', () => {
  let table = normalizeMultiTable()
  assert.deepEqual(table.columns, ['镜号', '景别', '运镜', '画面内容', '参考对白 / 音效 / BGM', '时长'])
  table.rows[2][3] = '窗边'
  table = changeScriptRows(table, 2, 'insert')
  assert.equal(table.sections[1].start, 3)
  assert.equal(table.rows[3][3], '窗边')
  table = changeScriptRows(table, 5, 'appendSection')
  table = changeScriptRows(table, 5, 'remove')
  table = changeScriptRows(table, 0, 'remove')
  assert.deepEqual(table.sections, createScriptTable().sections)
  assert.deepEqual(table.rows.map(row => row[0]), ['1', '2', '3', '4'])
  assert.deepEqual(normalizeMultiTable(JSON.parse(JSON.stringify(table))), table)
})

test('script durations accumulate across minutes and stop at incomplete shots', () => {
  const table = createScriptTable()
  table.rows.forEach((row, i) => { row[5] = ['58秒', '2.5s', '1', '0.5'][i] })
  assert.deepEqual(scriptTiming(table).groups.map(g => g.range), ['0:00 – 1:00.5', '1:00.5 – 1:02'])
  assert.equal(scriptTiming(table).total, '1:02')
  table.rows[0][5] = '未知'
  assert.equal(scriptTiming(table).groups[1].range, '')
  assert.equal(scriptTiming(table).total, '')
})

test('script output keeps section names and omits blank shots', async () => {
  const { shotOutput } = await import('../src/views/canvas/video/videoBreakdownModel.ts')
  const table = createScriptTable()
  assert.equal(shotOutput('multi_table', table, ''), '')
  table.rows[2][3] = '推开窗'
  table.rows[2][5] = '2'
  assert.equal(shotOutput('multi_table', table, ''), '【切片 2 · 展开】\n镜号：3；画面内容：推开窗；时长：2秒')
})

const { parseScriptBreakdown } = await import('../src/views/canvas/graph/scriptBreakdown.ts')

test('口播无字幕允许空镜，拦截缺失口播和字幕指令，口播只传给视频', async () => {
  const { directorPrompt, validateVoiceover } = await import('../src/views/canvas/graph/scriptBreakdown.ts')
  const { readShotTable, tablePaintDrafts } = await import('../src/views/canvas/graph/tableStoryboard.ts')
  const { voiceoverRule, shotTextRule } = await import('../src/views/canvas/graph/scriptTextRules.ts')
  assert.match(directorPrompt('口播无字幕'), /全片必须有口播/)
  assert.doesNotMatch(directorPrompt('口播无字幕'), /指定字幕/)
  const { table } = parseScriptBreakdown(JSON.stringify({ sections: [{ shots: [
    { visual: '窗边', audio: '风声', seconds: 2 },
    { visual: '杯子近景', audio: '口播：早上好。', seconds: 2 },
  ] }] }))
  validateVoiceover(table.rows, '口播无字幕')
  assert.throws(() => validateVoiceover(table.rows.slice(0, 1), '口播无字幕'), /未识别到口播/)
  table.scriptSpecs = { voiceoverOnly: true }
  const { shots, refs } = readShotTable(table)
  const drafts = tablePaintDrafts(shots, refs)
  assert.match(shots[1].videoPrompt, /口播：早上好/)
  for (const draft of drafts) {
    assert.ok(draft.prompt.includes(voiceoverRule))
    assert.ok(!draft.prompt.includes(shotTextRule))
    assert.doesNotMatch(draft.prompt, /早上好/)
  }
  table.rows[1][11] = '指定字幕：早上好'
  assert.throws(() => validateVoiceover(table.rows, '口播无字幕'), /字幕指令/)
})

test('口播和字幕占位符不算实际台词，保留以无开头的完整句子', async () => {
  const { validateVoiceover } = await import('../src/views/canvas/graph/scriptBreakdown.ts')
  const row = Array(12).fill('')
  row[4] = '旁白：无。\n音效：风声'
  validateVoiceover([row], '纯动画无口播')
  assert.throws(() => validateVoiceover([row], '口播无字幕'), /未识别到口播/)
  row[4] = '口播：无论多远，都会到达。'
  validateVoiceover([row], '口播无字幕')
  row[11] = '指定字幕：无'
  assert.throws(() => validateVoiceover([row], '口播+字幕'), /缺少指定字幕/)
})

test('分镜原字保留，旁白仅进视频，指定字幕限对应镜头', async () => {
  const { directorPrompt, validateVoiceover } = await import('../src/views/canvas/graph/scriptBreakdown.ts')
  const { readShotTable, tablePaintDrafts } = await import('../src/views/canvas/graph/tableStoryboard.ts')
  const { shotTextRule, withShotTextRule } = await import('../src/views/canvas/graph/scriptTextRules.ts')
  assert.match(directorPrompt('口播+字幕'), /指定字幕/)
  assert.doesNotMatch(directorPrompt('纯动画无口播'), /全片必须有口播|口播：/)
  const { table } = parseScriptBreakdown(JSON.stringify({ sections: [{ shots: [
    { visual: '包装原字「春」', audio: '旁白：新的一天', seconds: 3 },
    { visual: '礼盒远景', effects: '指定字幕：再会，末秒显示', seconds: 2 },
  ] }] }))
  const row = [...table.rows[0]]
  assert.throws(() => validateVoiceover([row], '纯动画无口播'), /仍含台词/)
  assert.throws(() => validateVoiceover([row], '口播+字幕'), /缺少指定字幕/)
  row[11] = '指定字幕：新的一天，0至3秒'
  validateVoiceover([row], '口播+字幕')
  const promptFor = narrationMode => readShotTable({ ...table, rows: [row], scriptSpecs: { narrationMode } }).shots[0].videoPrompt
  assert.match(promptFor('口播+字幕'), /同步显示/)
  row[4] = '风声'
  row[11] = ''
  validateVoiceover([row], '纯动画无口播')
  assert.match(promptFor('纯动画无口播'), /纯动画无口播/)
  const { shots, refs } = readShotTable(table)
  const drafts = tablePaintDrafts(shots, refs)
  assert.match(drafts[0].prompt, /包装原字「春」/)
  assert.doesNotMatch(drafts[0].prompt, /新的一天|再会/)
  assert.match(shots[0].videoPrompt, /旁白：新的一天/)
  assert.match(shots[1].videoPrompt, /指定字幕：再会/)
  assert.match(drafts[1].prompt, /指定字幕：再会/)
  assert.match(shotTextRule, /保留产品.*默认禁止叠加字幕/)
  for (const draft of drafts) assert.equal(draft.prompt.split(shotTextRule).length, 2)
  assert.equal(withShotTextRule(''), '')
})

test('storyboards use 画面主体 and preserve legacy subject values', () => {
  for (const key of ['画面主体', '人物/主体', '产品/主体']) {
    const shot = { visual: '礼盒展示', [key]: '礼盒居中', seconds: 2 }
    const { table } = parseScriptBreakdown(JSON.stringify({ sections: [{ shots: [shot] }] }))
    assert.equal(table.columns[7], '画面主体')
    assert.equal(table.rows[0][7], '礼盒居中')
    table.columns = [...table.columns]
    table.columns[7] = key
    assert.equal(normalizeMultiTable(table).columns[7], '画面主体')
  }
})

test('AI breakdown maps ordered shots into editable sections with cumulative timing', () => {
  const sections = [
    { title: '开场', shots: [{ scale: '全景', movement: '平移', visual: '日出', audio: '鸟鸣', seconds: '2.5秒' }] },
    { title: '转场', shots: [{ visual: '开窗', seconds: 1 }, { visual: '远山', seconds: '3s' }] },
  ]
  const result = parseScriptBreakdown('<think>{}</think>\n' + '\x60\x60\x60json\n' + JSON.stringify({ sections }) + '\n\x60\x60\x60')
  assert.deepEqual(result.skipped, [])
  assert.deepEqual(result.incomplete, [1, 2, 3])
  assert.deepEqual(result.table.rows[0], ['1', '全景', '平移', '日出', '鸟鸣', '3', ...Array(7).fill('')])
  assert.deepEqual(result.table.rows[2], ['3', '', '', '远山', '', '3', ...Array(7).fill('')])
  assert.deepEqual(result.table.sections, [{ start: 0, title: '开场' }, { start: 1, title: '转场' }])
  assert.equal(scriptTiming(result.table).total, '0:07')
})

test('AI breakdown reports missing section 5 and keeps later shots in order', () => {
  const shot = { visual: '日出', seconds: 2 }
  const sections = [{ shots: [shot] }, { shots: shot }, { shot }, shot, { shots: [] },
    { title: '结尾', 镜头: [{ visual: '日落', seconds: 1 }] }, { title: '空段' }]
  const { table, skipped } = parseScriptBreakdown(JSON.stringify({ sections }))
  assert.deepEqual(skipped, [5, 7])
  assert.deepEqual(table.sections.at(-1), { start: 4, title: '结尾' })
  assert.deepEqual(table.rows.at(-1), ['5', '', '', '日落', '', '1', ...Array(7).fill('')])
  assert.equal(scriptTiming(table).total, '0:09')
})

test('AI breakdown rejects truncated replies, partial shots and excessive output', () => {
  const valid = { visual: '日出', seconds: 2 }
  const reply = shots => JSON.stringify({ sections: [{ shots }] })
  for (const bad of ['{"sections":[', '{}', reply([]), reply([valid, { seconds: 1 }]),
    reply([{ ...valid, seconds: -1 }]), reply(Array(501).fill(valid))]) {
    assert.throws(() => parseScriptBreakdown(bad))
  }
})

test('director details stay in separate cells and a shot port keeps its own section', async () => {
  const { shotOutput, shotHandle } = await import('../src/views/canvas/video/videoBreakdownModel.ts')
  const first = { visual: '晨光', seconds: 1, subject: '白纱', scene: '窗边', action: '轻扬后落下',
    scale: '近景平视', movement: '固定', lighting: '暖逆光', effects: '无', props: '—' }
  const next = { ...first, visual: '倒茶', scene: '餐厅', subject: '右手', action: '提壶倾斜',
    lighting: '冷侧光', props: '茶壶', transition: '淡出', effects: '粒子消散' }
  const { table, incomplete } = parseScriptBreakdown(JSON.stringify({ sections: [
    { title: '起', shots: [first] }, { title: '落', shots: [next] },
  ] }))
  assert.deepEqual(incomplete, [])
  assert.deepEqual(table.rows[0].slice(6), ['窗边', '白纱', '轻扬后落下', '暖逆光', '', '', ''])
  assert.deepEqual(table.rows[1].slice(10), ['茶壶', '粒子消散', '淡出'])
  const output = shotOutput('multi_table', normalizeMultiTable(table), '', shotHandle(1))
  assert.match(output, /切片 2 · 落/)
  assert.match(output, /时长：1秒.*画面主体：右手.*动作过程：提壶倾斜.*光线与色彩：冷侧光.*转场方式：淡出/)
  assert.doesNotMatch(output, /切片 1|晨光/)
  assert.equal(scriptTiming(table).total, '0:02')
})

const { scriptBatches, wholeSeconds } = await import('../src/views/canvas/graph/scriptTiming.ts')

test('按幕保留无时间码分镜，跨批次不重复建幕，漏镜时拒绝写入', async () => {
  const { finishActTiming } = await import('../src/views/canvas/graph/scriptTiming.ts')
  const source = '**第1幕：进站**\r\n' + Array.from({ length: 13 }, (_, i) => '### 分镜 ' + (i + 1)).join('\r\n')
    + '\r\n## 第2幕 到达\r\n列车到站'
  const batches = scriptBatches(source)
  assert.deepEqual(batches.map(b => b.numbers?.length), [12, 1, undefined])
  const reply = n => JSON.stringify({ sections: [{ shots: Array.from({ length: n }, () => ({ visual: '列车', seconds: 2 })) }] })
  assert.throws(() => parseScriptBreakdown(reply(11), batches[0]), /漏镜/)
  assert.deepEqual(parseScriptBreakdown(reply(1), batches[1]).table.sections, [])
  const { table } = parseScriptBreakdown(reply(2), batches[2])
  assert.deepEqual(table.sections, [{ start: 0, title: '第2幕 到达' }])
  finishActTiming(table, [0, 0], '时长：10秒')
  assert.deepEqual(table.rows.map(r => r[5]), ['5', '5'])
})

test('3 分钟脚本按时间码分批，保留各切片边界并严格合计 180 秒', () => {
  const source = '**时长：3分钟**\n' + ['00:00—00:12','00:12—00:25','00:25—00:40','00:40—00:55',
    '00:55—01:25','01:25—01:55','01:55—02:25','02:25—02:50','02:50—03:00'].join('\n')
  const plan = scriptBatches(source)
  assert.deepEqual(plan.flatMap(b => b.spans), [12, 13, 15, 15, 30, 30, 30, 25, 10])
  let elapsed = 0
  for (const batch of plan) {
    assert.equal(batch.start, elapsed)
    const sections = batch.spans.map(n => ({ shots: Array.from({ length: 4 }, () => ({ visual: '画面', seconds: n / 4 })) }))
    const { table } = parseScriptBreakdown(JSON.stringify({ sections }), batch)
    for (const row of table.rows) {
      assert.match(row[5], /^[1-9]\d*$/)
      elapsed += Number(row[5])
    }
    assert.equal(elapsed, batch.end)
  }
  assert.equal(elapsed, 180)
  assert.deepEqual(wholeSeconds([3, 2.5, 3, 3.5]), [3, 3, 3, 3])
})

test('缺段不能靠拉长少数镜头填满，补充要求可以覆盖原时长', () => {
  const batches = scriptBatches('总时长 55 秒', '总共3分钟，时长整数')
  assert.equal(batches.length, 1)
  assert.equal(scriptBatches('总时长：3分钟', '每镜时长3秒').at(-1).end, 180)
  assert.equal(batches.at(-1).end, 180)
  const reply = JSON.stringify({ sections: [{ shots: [{ visual: '开门', seconds: 3 }] }] })
  assert.throws(() => parseScriptBreakdown(reply, batches[0]), /不足/)
  assert.throws(() => wholeSeconds([1, 1, 1], 2), /超过/)
})

test('按原始镜号和时间码逐镜整理，保留画幅和风格', async () => {
  const { scriptSpecs } = await import('../src/views/canvas/graph/scriptTiming.ts')
  const { readShotTable, buildTableStory } = await import('../src/views/canvas/graph/tableStoryboard.ts')
  const source = '**视频规格**\n- 时长：1分钟\n- 比例：9:16\n- 风格：都市写实\n### 镜头01｜00:00—00:12\n开门\n### 镜头02｜00:12—01:00\n长镜头'
  const [batch] = scriptBatches(source)
  assert.deepEqual(batch.numbers, ['01','02'])
  const shots = [{ visual: '开门', seconds: 2.5 }, { visual: '长镜头', seconds: 3 }]
  const { table } = parseScriptBreakdown(JSON.stringify({ sections: [{ shots }] }), batch)
  assert.deepEqual(table.rows.map(row => [row[0], row[5]]), [['01','12'],['02','48']])
  const draft = readShotTable(normalizeMultiTable({ ...table, scriptSpecs: scriptSpecs(source) }))
  const story = buildTableStory(draft.shots, [])
  assert.equal(story.ratio, '9:16')
  assert.match(story.modes.film.items[0].prompt, /都市写实/)
  const extended = scriptBatches(source.replace('1分钟','3分钟'))
  assert.deepEqual(extended[0], batch)
  assert.deepEqual(extended[1], { start: 60, end: 180, spans: [], afterNumber: '02' })
  assert.throws(() => parseScriptBreakdown(JSON.stringify({ sections: [{ shots: shots.slice(1) }] }), batch), /漏镜/)
})

test('3 分钟无时间码提纲按内容配时，完整时间码混用镜号时保留后半段', async () => {
  const { planBatches } = await import('../src/views/canvas/graph/scriptTiming.ts')
  const [target] = scriptBatches('清晨到傍晚', '我的要求是3分钟')
  const shots = Array.from({ length: 24 }, (_, j) => ({ visual: '提纲' + j, seconds: j < 12 ? 5 : 10 }))
  const plan = planBatches(JSON.stringify({ shots }), target)
  assert.deepEqual(plan.map(b => [b.start, b.end]), [[0,60],[60,180]])
  const mixed = scriptBatches('时长：3分钟\n镜头01｜00:00—00:55\n00:55—01:30\n01:30—03:00')
  assert.deepEqual(mixed[0].spans, [55,35,90])
  assert.equal(mixed.length, 1)
})
