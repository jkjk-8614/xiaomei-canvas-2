import test from 'node:test'
import assert from 'node:assert/strict'
import { planningBrief, parseDetailPlan, renderDetails } from '../src/views/ecommerce/detailPlanner.ts'

const settings = {
  category: '自动识别', count: 6, copy: '需要文案', name: '雪松洁面',
  language: '中文', font: '自动判断', richness: '中等', models: 0, pose: '',
  contrast: -1, ratio: '9:16', extra: '', products: 1, refs: 1,
}
const scenes = ['封面', '需求', '亮点', '细节', '原料', '收束']
const raw = {
  category: '护肤彩妆', art: '柔雾蓝，窗光自左侧进入',
  screens: scenes.map((topic, i) => ({
    topic, layout: '封面', visible: i !== 1, subject: i === 1 ? '晨间洗手台' : '瓶口的透明边缘',
    title: '清晨|轻轻洗净' + i, subtitle: '清新的开始', tags: ['细腻', '轻盈', '细腻'],
    focus: '购买疑问' + i, person: i === 3, specs: ['净含量 100 ml'],
  })),
}
const read = (input = raw, options = settings) => parseDetailPlan(JSON.stringify(input), options)

test('品类锁定、风格隔离与手动覆盖', () => {
  const s = { ...settings, category: '数码电器' }
  assert.match(planningBrief(s), /数码电器/)
  assert.doesNotMatch(planningBrief(s), /护肤彩妆/)
  assert.match(planningBrief(s), /其后 1 张仅供风格参考/)
  assert.match(renderDetails(read(raw, s), s)[0].prompt, /端口/)
  assert.equal(read({ ...raw, category: '__proto__' })[0].detail.category, '通用商品')
})

test('六屏从重复版式恢复，固定首尾，按主题和出镜情况重新布局', () => {
  const plan = renderDetails(read(), settings)
  assert.deepEqual(plan.map(x => x.detail.layout), ['封面', '情境', '分区', '微距', '环绕', '收束'])
  assert.match(plan[1].prompt, /均不得入镜/)
  assert.doesNotMatch(plan[1].prompt, /雪松洁面/)
  assert.deepEqual(plan.map(x => x.prompt.includes('明暗转折')), [false,false,false,false,true,false])
  assert.ok(plan.every(x => x.prompt.includes('柔雾蓝') && x.prompt.includes('9:16')))
  assert.match(plan[2].prompt, /2个信息区/)
  assert.match(plan[2].prompt, /「清晨」，「轻轻洗净2」/)
  assert.equal(plan[2].prompt.match(/细腻/g).length, 1)
})

test('仅更改单屏、手动覆盖、旧草稿和恢复自动组合', () => {
  const rows = read()
  rows[1].title = '改稿'
  rows[1].detail.subtitle = '副题改稿'
  rows[1].detail.tags = '卖点甲、卖点乙'
  rows.push({ id: 'legacy', prompt: '已有提示词' })
  let result = renderDetails(rows, settings)
  assert.match(result[1].prompt, /「改稿」.*「副题改稿」.*「卖点甲」/)
  assert.doesNotMatch(result[0].prompt, /改稿/)
  assert.equal(result.at(-1).prompt, '已有提示词')
  rows[1].detail.manual = true
  rows[1].prompt = '我的镜头'
  result = renderDetails(rows, settings)
  assert.equal(result[1].prompt, '我的镜头')
  rows[1].detail.manual = false
  assert.match(renderDetails(rows, settings)[1].prompt, /副题改稿/)
})

test('文字策略互斥', () => {
  for (const copy of ['无文案纯海报', '全部无文字', '预留文案区域', '每屏只标参数', '每屏可加短标题']) {
    const p = renderDetails(read(), { ...settings, copy })[2].prompt
    assert.equal(p.includes('轻轻洗净'), copy === '每屏可加短标题')
    assert.equal(p.includes('净含量 100 ml'), copy === '每屏只标参数')
    assert.doesNotMatch(p, /轻盈/)
    assert.equal(p.includes('后期排版'), copy === '预留文案区域')
    assert.doesNotMatch(p, /清新的开始/)
  }
})

test('模特预算、自动判断和明暗交替', () => {
  for (const [models, expected] of [[0, 0], [-1, 1], [2, 2], [6, 5]]) {
    const plan = renderDetails(read(), { ...settings, models, alternate: true })
    assert.equal(plan.filter(x => x.prompt.includes('人物自然参与')).length, expected)
    assert.equal(plan.filter(x => x.prompt.includes('明暗转折')).length, 3)
  }
})

test('单屏与长方案', () => {
  for (const count of [1, 2, 7, 11, 20]) {
    const options = { ...settings, count }
    const screens = Array.from({ length: count }, (_, i) => raw.screens[i % 6])
    const plan = renderDetails(read({ ...raw, screens }, options), options)
    assert.equal(plan.length, count)
    assert.equal(plan[0].detail.layout, '封面')
    if (count > 1) assert.equal(plan.at(-1).detail.layout, '收束')
    assert.equal(plan.filter(x => x.prompt.includes('明暗转折')).length, Math.floor(count / 5))
  }
})

test('兼容代码围栏，拒绝截断和缺失字段', () => {
  assert.equal(parseDetailPlan('```json\n' + JSON.stringify(raw) + '\n```', settings).length, 6)
  assert.throws(() => parseDetailPlan('{"screens":[', settings), /JSON/)
  assert.throws(() => read({ ...raw, screens: [] }), /需要 6 屏/)
  assert.throws(() => read({ ...raw, art: '' }), /美术方向/)
  assert.throws(() => read({ ...raw, screens: Array(6).fill(null) }), /标题或镜头/)
})
test('连续两屏需求或细节改用对页', () => {
  for (const topic of ['需求', '细节']) {
    const screens = raw.screens.map(row => ({ ...row, topic, visible: true }))
    assert.equal(read({ ...raw, screens })[2].detail.layout, '对页')
  }
})
