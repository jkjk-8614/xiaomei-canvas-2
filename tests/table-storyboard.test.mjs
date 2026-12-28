import assert from 'node:assert/strict'
import test from 'node:test'
import { readShotTable, buildTableStory } from '../src/views/canvas/graph/tableStoryboard.ts'
import { normalizeStoryboardState } from '../src/views/canvas/video/storyboard/normalize.ts'
import { resolveItemReferences } from '../src/views/canvas/video/storyboard/references.ts'

test('分镜按行绑定人物和场景，保存恢复后不串图', () => {
  const { shots, refs } = readShotTable({
    columns: ['镜号','画面内容','人物参考图','场景参考图','运镜','参考对白 / 音效 / BGM','时长'],
    rows: [['07','开门','甲、乙','客厅','推近','你好','1.5s'],['08'],['09','回头','乙','花园','摇镜','鸟鸣','2秒']],
  })
  assert.equal(shots.length, 2)
  assert.equal(refs.length, 4)
  const story = buildTableStory(shots, refs.map(ref => ({ ...ref, paths: [ref.name + '.png'] })))
  const saved = normalizeStoryboardState(JSON.parse(JSON.stringify(story)))
  const [first, second] = saved.modes.film.items
  assert.equal(first.title, '镜头 07')
  assert.equal(first.duration, 2)
  assert.equal(second.duration, 2)
  assert.equal(first.prompt, '画面内容：开门')
  assert.match(first.videoPrompt, /推近/)
  assert.match(first.videoPrompt, /你好/)
  assert.deepEqual(resolveItemReferences(saved, first, [], []).allPaths, ['人物 · 甲.png','人物 · 乙.png','场景 · 客厅.png'])
  assert.deepEqual(resolveItemReferences(saved, second, [], []).allPaths, ['人物 · 乙.png','场景 · 花园.png'])
})

test('直接使用表内两套提示词，参考路径仅作待匹配名称', () => {
  const { shots, refs } = readShotTable({
    columns: ['镜头','生图提示词','视频提示词','参考图','时间范围'],
    rows: [['特写','小猫','眨眼','cat.png','00:00–00:02']],
  })
  assert.equal(shots[0].prompt,'小猫')
  assert.equal(shots[0].videoPrompt,'眨眼')
  assert.equal(shots[0].title,'特写')
  assert.deepEqual(refs[0].paths, [])
})

test('同名文件有歧义时留空，示例表按文件名批量配图', async () => {
  const { readFileSync } = await import('node:fs')
  const { registerHooks } = await import('node:module')
  registerHooks({ resolve(specifier, context, next) {
    try { return next(specifier, context) } catch { return next(specifier + '.ts', context) }
  } })
  const { parseMultiTableText } = await import('../src/views/canvas/graph/multiTableModel.ts')
  const { matchShotFiles } = await import('../src/views/canvas/graph/tableStoryboard.ts')
  const csv = readFileSync(new URL('../docs/分镜导入示例.csv', import.meta.url), 'utf8')
  const { shots, refs } = readShotTable(parseMultiTableText(csv))
  assert.equal(shots.length, 2)
  assert.equal(refs.length, 3)
  assert.deepEqual(matchShotFiles(refs, ['a/小夏.png','b/小夏.png'])[0].paths, [])
  const matched = matchShotFiles(refs, ['a/小夏.PNG','花店.jpg','花园.jpg'])
  assert.deepEqual(matched.map(r => r.paths), [['a/小夏.PNG'],['花店.jpg'],['花园.jpg']])
})

test('12 镜分别输出绘画草稿，保留角色多视图、顺序和画幅，单镜沿用原行号', async () => {
  const { tablePaintDrafts } = await import('../src/views/canvas/graph/tableStoryboard.ts')
  const { shots, refs } = readShotTable({
    columns: ['镜号', '画面内容', '人物参考图', '对白'],
    rows: Array.from({ length: 12 }, (_, i) => [String(i + 1), '画面' + i, i === 0 ? '甲、乙' : '乙', '不入画']),
    scriptSpecs: { ratio: '9:16', style: '写实' },
  })
  refs[0].paths = ['甲头像', '甲三视图']
  refs[1].paths = ['乙头像', '乙头像']
  const drafts = tablePaintDrafts(shots, refs)
  assert.equal(drafts.length, 12)
  assert.deepEqual(drafts[0].referencePaths, ['甲头像', '甲三视图', '乙头像'])
  assert.match(drafts[0].prompt, /图3：人物 · 乙/)
  assert.equal(drafts[11].title, '镜头 12')
  assert.equal(drafts[11].ratio, '9:16')
  assert.match(drafts[11].prompt, /写实/)
  assert.doesNotMatch(drafts[11].prompt, /甲|不入画/)
  assert.deepEqual(tablePaintDrafts([shots[11]], refs), [drafts[11]])
  assert.deepEqual(drafts[11].referencePaths, ['乙头像'])
})
