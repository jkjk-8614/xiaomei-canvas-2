import assert from 'node:assert/strict'
import test from 'node:test'
import { characterInput, characterOutput, generateCharacterViews } from '../src/views/canvas/graph/characterViews.ts'
import { canvasPorts, canvasPortMatches } from '../src/views/canvas/graph/canvasNodePorts.ts'

const model = { providerId: 'test', model: 'test-image' }
function setup() {
  const controller = new AbortController()
  const requests = [], updates = [], cancelled = []
  const mock = {
    exists: () => true, track() {}, update: paths => updates.push(paths),
    async createTask(request) {
      requests.push(request)
      return { status: 'succeeded', resultPaths: [requests.length === 1 ? 'face.png' : 'views.png'] }
    },
    async cancelTask(id) { cancelled.push(id) },
  }
  const run = (input, data = {}) => generateCharacterViews(input, model, data, controller.signal, mock)
  return { run, requests, updates, mock, controller, cancelled }
}

test('纯文字先生成头肩特写，再将特写传给全身三视图', async () => {
  const { run, requests } = setup()
  const paths = await run(characterInput({ request: '短发' }, ['米色风衣'], []))
  assert.deepEqual(paths, ['face.png', 'views.png'])
  assert.deepEqual(requests.map(t => t.kind), ['text2image', 'image2image'])
  assert.deepEqual(requests[1].referencePaths, ['face.png'])
  assert.match(requests[0].prompt, /默认|未指定画风/)
  assert.match(requests[1].prompt, /以原脸为准/)
  assert.match(requests[0].prompt, /头肩/)
  assert.match(requests[1].prompt, /正面、严格90度侧面、背面/)
  assert.ok(requests.every(t => t.params.n === 1 && t.prompt.includes('米色风衣\n短发')))
})

test('只给图片时两次都带原图，连线优先于本地选图', async () => {
  const { run, requests } = setup()
  const data = { slotPaths: { image: ['local.png'] } }
  assert.equal(characterInput(data, [], []).reference, 'local.png')
  await run(characterInput(data, [], ['ref.png']))
  assert.deepEqual(requests.map(t => t.referencePaths), [['ref.png'], ['ref.png']])
  for (const { prompt } of requests) {
    assert.match(prompt, /以原脸为准/)
    assert.match(prompt, /眉眼形状与间距/)
    assert.match(prompt, /沿用参考图画风/)
    assert.doesNotMatch(prompt, /短剧风格/)
  }
  assert.match(requests[1].prompt, /同一个人原地转身/)
  assert.match(requests[1].prompt, /头发和鞋底完整入画/)
})

test('有图和纯文字的特写都要求证件照正姿，三视图仍保留侧背面', async () => {
  for (const images of [[], ['tilted.png']]) {
    const { run, requests } = setup()
    await run(characterInput({ request: '短发，歪头' }, [], images))
    const [portrait, views] = requests
    assert.match(portrait.prompt, /标准证件照/)
    assert.match(portrait.prompt, /忽略参考图或描述中的倾斜和转头姿势/)
    assert.match(portrait.prompt, /脸和双肩都正对镜头/)
    assert.match(portrait.prompt, /双眼连线水平.*面部中线沿画面竖直中轴.*双肩放平/)
    assert.doesNotMatch(views.prompt, /标准证件照|不侧脸/)
    assert.match(views.prompt, /严格90度侧面、背面/)
  }
})

test('抹除只改变三视图，切换和失败重试均复用特写', async () => {
  for (const refs of [[], ['ref.png']]) {
    const input = eraseViewsFace => characterInput({ request: '短发', eraseViewsFace }, [], refs)
    const normal = setup(), erased = setup()
    await normal.run(input(false))
    await erased.run(input(true))
    assert.deepEqual(normal.requests[0], erased.requests[0])
    assert.match(erased.requests[1].prompt, /人脸抹除/)
    assert.doesNotMatch(erased.requests[1].prompt, /保留清晰可辨的五官|以原脸为准/)
    for (const enabled of [true, false]) {
      const saved = { characterSignature: input(!enabled).signature, characterPaths: ['face.png', 'old.png'] }
      const failed = setup()
      failed.mock.createTask = async () => { throw Error('提交失败') }
      await assert.rejects(failed.run(input(enabled), saved), /提交失败/)
      const retry = setup()
      await retry.run(input(enabled), saved)
      assert.deepEqual(retry.requests, [(enabled ? erased : normal).requests[1]])
    }
  }
})

test('纯文字特写失败时不单独设计三视图人物', async () => {
  const { run, mock, requests } = setup()
  mock.createTask = async request => {
    requests.push(request)
    return { status: 'failed', error: '特写失败' }
  }
  await assert.rejects(run(characterInput({ request: '短发' }, [], [])), /特写失败/)
  assert.equal(requests.length, 1)
})

test('两个图片端口各自只输出对应的图', () => {
  const ports = canvasPorts({ type: 'specialistNode', data: { kind: 'character_views' } })
  assert.deepEqual(ports.inputs, ['image', 'prompt'])
  assert.ok(ports.outputs.every(port => canvasPortMatches(port, 'paint-input')))
  assert.deepEqual(ports.outputs.map(port => characterOutput(['a', 'b'], port)), [['a'], ['b']])
  assert.deepEqual(characterOutput(['a'], ports.outputs[1]), [])
})

test('缺少输入时不提交，取消时停止当前任务和下一步', async () => {
  const { run, requests, mock, controller, cancelled } = setup()
  await assert.rejects(run(characterInput({}, [], [])), /人物描述/)
  assert.equal(requests.length, 0)
  mock.createTask = async () => { controller.abort(); return { status: 'queued', id: 'job' } }
  await assert.rejects(run(characterInput({ request: '短发' }, [], [])), /取消/)
  assert.deepEqual(cancelled, ['job'])
})

test('第二张失败保留特写，同输入续跑只补三视图', async () => {
  const { run, mock, updates } = setup()
  const input = characterInput({}, [], ['ref.png'])
  mock.createTask = async request => request.params.size === '4096x2304'
    ? { status: 'failed', error: '失败' } : { status: 'succeeded', resultPaths: ['face.png'] }
  await assert.rejects(run(input), /失败/)
  const saved = { characterSignature: input.signature, characterPaths: updates.at(-1) }
  assert.deepEqual(saved.characterPaths, ['face.png'])
  const retry = setup()
  await retry.run(input, saved)
  assert.equal(retry.requests.length, 1)
  assert.deepEqual(retry.requests[0].referencePaths, ['ref.png'])
  const changed = setup()
  await changed.run(characterInput({}, [], ['other.png']), saved)
  assert.equal(changed.requests.length, 2)
})

test('默认 4K，所有档位均固定竖版特写和横版全身图，换档后不复用旧特写', async () => {
  const base = characterInput({}, [], ['ref.png'])
  assert.equal(base.resolution, '4K')
  for (const [renderResolution, edge] of [['1K', 1024], ['2K', 2048], ['4K', 4096]]) {
    const { run, requests } = setup()
    const input = characterInput({ renderResolution }, [], ['ref.png'])
    await run(input, renderResolution === '4K' ? {} : { characterSignature: base.signature, characterPaths: ['face.png'] })
    const short = edge * 9 / 16
    assert.deepEqual(requests.map(t => t.params.size), [short + 'x' + edge, edge + 'x' + short])
    assert.match(requests[0].prompt, /9:16/)
    assert.match(requests[1].prompt, /16:9/)
  }
})

test('旧画布中的内嵌结果只展开一次，用户移除结果后不会重建', async () => {
  const { expandInlineCharacterResults } = await import('../src/views/canvas/graph/characterResults.ts')
  const source = { id: 'source', position: { x: 0, y: 0 }, data: { kind: 'character_views', characterPaths: ['face.png', 'views.png'] } }
  const nodes = [source], edges = []
  expandInlineCharacterResults(nodes, edges)
  assert.deepEqual(nodes.slice(1).map(n => n.data.path), ['face.png', 'views.png'])
  assert.deepEqual(edges.map(e => e.sourceHandle), ['image:portrait', 'image:views'])
  nodes.pop()
  edges.pop()
  expandInlineCharacterResults(nodes, edges)
  assert.equal(nodes.length, 2)
  assert.equal(edges.length, 1)
})

test('参考图并发提交，三视图先完成，特写失败后只重试特写', async () => {
  const { run, mock, updates } = setup()
  const input = characterInput({ request: '黑色外套' }, [], ['ref.png'])
  const jobs = []
  mock.createTask = request => new Promise(resolve => jobs.push({ request, resolve }))
  const done = run(input)
  assert.equal(jobs.length, 2)
  assert.ok(jobs.every(({ request }) => request.params.concurrentBatch && request.referencePaths[0] === 'ref.png'))
  jobs[1].resolve({ status: 'succeeded', resultPaths: ['views.png'] })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(characterOutput(updates[0], 'image:views'), ['views.png'])
  assert.deepEqual(characterOutput(updates[0], 'image:portrait'), [])
  jobs[0].resolve({ status: 'failed', error: '特写失败' })
  await assert.rejects(done, /特写失败/)
  const retry = setup()
  assert.deepEqual(await retry.run(input, { characterSignature: input.signature, characterPaths: updates[0] }),
    ['face.png', 'views.png'])
  assert.equal(retry.requests.length, 1)
  assert.equal(retry.requests[0].params.size, '2304x4096')
})

test('并发任务中一项提交失败不阻断另一项出图', async () => {
  const { run, mock, updates } = setup()
  mock.createTask = async request => {
    if (request.params.size === '2304x4096') throw Error('提交失败')
    return { status: 'succeeded', resultPaths: ['views.png'] }
  }
  await assert.rejects(run(characterInput({}, [], ['ref.png'])), /提交失败/)
  assert.deepEqual(updates, [['', 'views.png']])
})

function stackedCharacters() {
  const source = { id: 'top', type: 'specialistNode', position: { x: 0, y: 0 },
    data: { kind: 'character_views', characterPaths: ['face.png', 'views.png'] } }
  const lower = { id: 'lower', position: { x: 12, y: 642 }, data: { kind: 'character_views' } }
  const image = (id, x, y, width, height) => ({
    id, type: 'uploadNode', position: { x, y }, width, height, data: { characterResult: true },
  })
  return { source, nodes: [source, lower, image('a', 620, 462, 252, 448), image('b', 600, 920, 512, 288)] }
}

test('上下两个人物节点，先完成任一张都留在本组右侧', async () => {
  const { characterResult } = await import('../src/views/canvas/graph/characterResults.ts')
  for (const first of [0, 1]) {
    const { source, nodes } = stackedCharacters()
    const paths = ['', '']
    const edges = []
    const results = []
    for (const slot of [first, 1 - first]) {
      paths[slot] = source.data.characterPaths[slot]
      const { node, edge } = characterResult(source, nodes, edges, paths, slot)
      nodes.push(node)
      edges.push(edge)
      results[slot] = node
    }
    const [face, views] = results
    assert.equal(face.position.x, 530)
    assert.equal(views.position.x, 530)
    assert.ok(face.position.y + face.height < views.position.y)
    assert.ok(views.position.y + views.height < nodes[2].position.y)
    assert.equal(face.width / face.height, 9 / 16)
    assert.equal(views.width / views.height, 16 / 9)
  }
})

test('右侧完全被占用时向右换列，不向下堆叠', async () => {
  const { characterResult } = await import('../src/views/canvas/graph/characterResults.ts')
  const { source, nodes } = stackedCharacters()
  nodes.push({ id: 'block', position: { x: 500, y: -200 }, width: 700, height: 1800, data: {} })
  const { node } = characterResult(source, nodes, [], ['face.png'], 0)
  assert.ok(node.position.x > 1200)
  assert.equal(node.position.y, -180)
  const { node: views } = characterResult(source, [...nodes, node], [
    { source: source.id, sourceHandle: 'image:portrait', target: node.id },
  ], ['face.png', 'views.png'], 1)
  assert.equal(views.position.x, node.position.x)
})

test('修复历史自动下移的结果，保留用户移动过的节点', async () => {
  const { repairDisplacedCharacterResults } = await import('../src/views/canvas/graph/characterResults.ts')
  for (const moved of [true, false]) {
    const { source, nodes } = stackedCharacters()
    const edges = ['image:portrait', 'image:views'].map((sourceHandle, i) => {
      const target = 'result' + i
      nodes.push({ id: target, type: 'uploadNode', position: { x: 530, y: 1248 + 504 * i + (moved ? 80 : 0) },
        width: i ? 512 : 252, height: i ? 288 : 448, data: { path: source.data.characterPaths[i], characterResult: true } })
      return { source: source.id, target, sourceHandle }
    })
    repairDisplacedCharacterResults(nodes, edges)
    assert.equal(nodes[4].position.y, moved ? 1328 : -132)
    assert.equal(nodes[5].position.y, moved ? 1832 : 228)
  }
})
