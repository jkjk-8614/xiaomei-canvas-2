import test from 'node:test'
import assert from 'node:assert/strict'
import { planWithReferences, detailPaths, referenceLabel } from '../src/views/ecommerce/detailReferences.ts'
import { renderDetails } from '../src/views/ecommerce/detailPlanner.ts'

const references = ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg', 'e.jpg']
const products = ['bottle.jpg']
const settings = {
  name: '夜间精华', category: '自动识别', count: 6, language: '中文', font: '自动判断',
  ratio: '9:16', products: 1, refs: 5, richness: '中等', contrast: 2, alternate: true,
  models: 0, pose: '', copy: '需要文案', extra: '',
}

function fixture(numbers = [1, 2, 3, 4, 5, 0]) {
  const calls = []
  const args = {
    settings, products, references, model: { providerId: 'mock', model: 'vision' },
    cache: new Map(), userPrompt: '磨砂玻璃瓶', progress: () => {},
    chat: async (input, options) => {
      calls.push(input)
      assert.equal(options.batchPlanning, true)
      assert.equal(options.previewLargeImages, true)
      const study = input.imagePaths.map((path, i) => ({
        number: i + 1, composition: '分镜-' + path, lighting: '光线-' + path,
        palette: '色彩-' + path, typography: '顶部居中-' + path,
      }))
      const data = input.userPrompt.includes('磨砂玻璃瓶') ? {
        category: '护肤彩妆', art: '藏青哑光', studio: '冷光棚拍',
        screens: numbers.map((reference, i) => ({
          reference, arrangement: '布局' + i, title: '标题' + i, subject: '角度' + i,
          visible: i !== 1, tags: ['圆角瓶盖'], subtitle: '副题' + i, focus: '内部意图',
        })),
      } : { images: study.reverse() }
      return { reply: JSON.stringify(data) }
    },
  }
  return { args, calls }
}

test('五图分为 2+2+1，批内按编号复原，综合策划只送前三张预览与五份分析', async () => {
  const { args, calls } = fixture()
  const { items, studies } = await planWithReferences(args)
  assert.deepEqual(calls.map(x => x.imagePaths), [
    references.slice(0, 2), references.slice(2, 4), references.slice(4), [...products, ...references.slice(0, 3)],
  ])
  for (const path of references) assert.ok(calls[3].userPrompt.includes('分镜-' + path))
  assert.deepEqual(studies.map(s => s.path), references)
  const screens = renderDetails(items, { ...settings, studies })
  for (const [i, screen] of screens.entries()) {
    assert.deepEqual(detailPaths(screen.detail, products, references), i === 5 ? products : [...products, references[i]])
    assert.match(screen.prompt, /藏青哑光/)
    assert.match(screen.prompt, /冷光棚拍/)
    assert.doesNotMatch(screen.prompt, /左上对齐|明暗转折|明亮底调|柔和透射光/)
    assert.match(screen.prompt, /成分须有资料/)
    assert.ok(screen.prompt.includes('布局' + i))
    for (const path of references) {
      assert.equal(screen.prompt.includes('分镜-' + path), path === references[i])
    }
  }
  assert.match(screens[1].prompt, /均不得入镜/)
  assert.doesNotMatch(screens[5].prompt, /本屏视觉样本/)
})

test('手动换绑、参考图重排、断开与无图收尾', async () => {
  const { args, calls } = fixture()
  const { items, studies } = await planWithReferences(args)
  const d = items[0].detail
  Object.assign(d, { reference: references[4], arrangement: '' })
  assert.equal(referenceLabel(d, [...references].reverse()), '参考图 1')
  assert.deepEqual(detailPaths(d, products, [...references].reverse()), [...products, references[4]])
  assert.throws(() => detailPaths(d, products, ['new.jpg']), /断开/)
  const prompt = renderDetails(items, { ...settings, studies })[0].prompt
  assert.match(prompt, /分镜-e.jpg/)
  assert.doesNotMatch(prompt, /分镜-a.jpg|布局0/)
  d.reference = null
  assert.deepEqual(detailPaths(d, products, references), products)
  assert.equal(calls.length, 4)
  assert.deepEqual(detailPaths(undefined, products, references), [...products, ...references])
})

test('模型重排与越界兜底，超过参考数量后不循环', async () => {
  const { args } = fixture([3, 1, 99, undefined, -1, 0])
  const { items } = await planWithReferences(args)
  assert.deepEqual(items.map(x => x.detail.reference), ['c.jpg', 'a.jpg', 'b.jpg', 'd.jpg', 'e.jpg', null])
  assert.equal(items[2].detail.arrangement, '')
})

test('参考足够时补齐跳过或重复的屏，保留其他屏的绑定', async () => {
  const { args } = fixture([1, 2, 0, 5, 0, 2])
  const { items } = await planWithReferences(args)
  assert.deepEqual(items.map(x => x.detail.reference), ['a.jpg','b.jpg','c.jpg','e.jpg','d.jpg',null])
  assert.equal(items[2].detail.arrangement, '')
})

test('无文案和预留模式不复用样本印刷文字规则', async () => {
  const { args } = fixture()
  const { items, studies } = await planWithReferences(args)
  for (const copy of ['无文案纯海报', '预留文案区域', '全部无文字']) {
    const prompt = renderDetails(items, { ...settings, studies, copy })[0].prompt
    assert.doesNotMatch(prompt, /顶部居中|标题0|副题0|左上保留/)
    assert.match(prompt, /光线-a.jpg/)
  }
})

test('同模型复用分析，模型切换后重新分析', async () => {
  const { args, calls } = fixture()
  await planWithReferences(args)
  await planWithReferences(args)
  assert.equal(calls.length, 5)
  await planWithReferences({ ...args, model: { ...args.model, model: 'new' } })
  assert.equal(calls.length, 9)
  await planWithReferences({ ...args, forceAnalysis: true })
  assert.equal(calls.length, 13)
})

test('工作台预览数受限时仍保留三个参考位置，生图恢复完整商品组', async () => {
  const { args, calls } = fixture([undefined, 1, 0, 4, 5, 0])
  const goods = ['1.png', '2.png', '3.png', '4.png', '5.png']
  const { items } = await planWithReferences({ ...args, products: goods, previewLimit: 6 })
  assert.deepEqual(calls.at(-1).imagePaths, [...goods.slice(0, 3), ...references.slice(0, 3)])
  assert.deepEqual(detailPaths(items[0].detail, goods, references), [...goods, references[1]])
  assert.deepEqual(detailPaths(items[1].detail, goods, references), [...goods, references[0]])
})

test('第二批缺失分析即停止，重试可复用完整批次', async () => {
  const { args, calls } = fixture()
  let attempts = 0
  await assert.rejects(planWithReferences({
    ...args, chat: (...values) => ++attempts === 2 ? { reply: '{"images":[]}' } : args.chat(...values),
  }), /3、4.*数量不匹配/)
  assert.equal(attempts, 2)
  assert.equal(args.cache.size, 2)
  await planWithReferences(args)
  assert.equal(calls.length, 4)
})

test('详情切主图复用读图结果，独立策划每张主图并绑定对应参考', async () => {
  const { args, calls } = fixture()
  await planWithReferences(args)
  const main = { ...settings, mainImage: true, ratio: '1:1', copy: '每屏可加短标题' }
  const { items, studies } = await planWithReferences({ ...args, settings: main })
  assert.equal(calls.length, 5)
  assert.match(calls.at(-1).systemPrompt, /独立展示的商品主图/)
  assert.doesNotMatch(calls.at(-1).systemPrompt, /首尾分别使用|visible=false/)
  assert.notEqual(items.at(-1).detail.layout, '收束')
  for (const [i, item] of renderDetails(items, { ...main, studies }).entries()) {
    assert.equal(item.detail.visible, true)
    assert.match(item.prompt, /主图，1:1/)
    assert.doesNotMatch(item.prompt, /详情图|副题「|短语「/)
    assert.deepEqual(detailPaths(item.detail, products, references), i < 5 ? [...products, references[i]] : products)
  }
})
