import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../../../imageTaskFailure' && context.parentURL?.endsWith('/batchLoopPlan.ts')) {
      return next(specifier + '.ts', context)
    }
    if (['../paint/canvasReferenceImages', '../chat/canvasChatUtils', '../batch/batchLoopPlan'].includes(specifier) && context.parentURL?.endsWith('/canvasUpstreamRun.ts')) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})

const { chatNodeInputSignature, shouldRunUpstreamNode, pendingUpstreamDisplayNames } = await import('../src/views/canvas/workflow/canvasUpstreamRun.ts')

const context = {
  promptParts: ['linked product brief'],
  imagePaths: [],
  connectedFiles: [],
  pathsByNode: new Map(),
  taskById: new Map(),
}
const signature = data => chatNodeInputSignature(data, context.promptParts, [], [])
const needsRun = (data, inputs = context) => shouldRunUpstreamNode({ id: 'chat', type: 'chatNode', data }, inputs)

test('a loop displays both completed images while the third is running', async () => {
  const { batchGalleryUpdate } = await import('../src/views/canvas/batch/batchLoopPlan.ts')
  const tasks = new Map([
    ['a', { status: 'succeeded', resultPaths: ['1.jpg'] }],
    ['b', { status: 'succeeded', resultPaths: ['2.jpg'] }],
    ['c', { status: 'running', resultPaths: [] }],
  ])
  const ids = ['a', 'b', 'c']
  const pair = ['1.jpg', '2.jpg']
  assert.deepEqual(batchGalleryUpdate(ids.slice(0, 2), tasks, true, ['1.jpg']).activeTaskIds, ['a', 'b'])
  const update = batchGalleryUpdate(ids, tasks, false, ['1.jpg'])
  assert.deepEqual(update.paths, pair)
  assert.equal(update.activeTaskIds, ids)
  assert.equal(batchGalleryUpdate(ids, tasks, true, pair), undefined)
  const output = { type: 'uploadNode', data: { batchLoopOutput: true, activeTaskIds: ids } }
  assert.equal(shouldRunUpstreamNode(output, { ...context, taskById: tasks }), true)
  tasks.set('c', { status: 'failed', resultPaths: [] })
  assert.deepEqual(batchGalleryUpdate(ids, tasks, false, pair), { paths: pair, unchanged: true, activeTaskIds: undefined })
  tasks.set('c', { status: 'succeeded', resultPaths: ['3.jpg'] })
  assert.deepEqual(batchGalleryUpdate(ids, tasks, false, pair).paths, [...pair, '3.jpg'])
})

test('a loop waits for earlier tasks and never replays the last job over the collection', async () => {
  const { batchPaintPaths } = await import('../src/views/canvas/batch/batchLoopPlan.ts')
  const ids = ['a', 'b', 'c', 'd', 'e']
  const node = { id: 'paint', type: 'paintNode', data: { activeTaskIds: ids, lastTaskId: 'e' } }
  const tasks = new Map([...ids, 'old'].reverse().map(id => [id, { status: 'succeeded', resultPaths: [id] }]))
  const inputs = { ...context, taskById: tasks, pathsByNode: new Map([['paint', ids]]), paintNeedsRefresh: () => true }
  tasks.set('a', { status: 'running', resultPaths: [] })
  assert.equal(shouldRunUpstreamNode(node, inputs), true)
  tasks.set('a', { status: 'succeeded', resultPaths: ['a'] })
  assert.equal(shouldRunUpstreamNode(node, inputs), false)
  assert.deepEqual(batchPaintPaths(ids, tasks), ids)
  tasks.set('e', { status: 'failed', resultPaths: [] })
  tasks.delete('c')
  assert.deepEqual(batchPaintPaths(ids, tasks, { b: 'edited' }), ['a', 'edited', 'd'])
  assert.deepEqual(batchPaintPaths(['e'], tasks), [])
})

const { chatReplyText, splitStreamingThinkContent, buildChatHistoryPayload } = await import('../src/views/canvas/chat/canvasChatUtils.ts')

test('image data cannot become a cached prompt or leak from a partial stream', () => {
  const image = '![image]\n(data:image/jpeg;base64,/9j/AAA==)'
  assert.equal(needsRun({ outputText: image }), true)
  assert.equal(splitStreamingThinkContent(image.slice(0, -1)).content, '')
  assert.equal(chatReplyText('前' + image + '后' + image), '前后')
  assert.equal(chatReplyText('![图](https://example.com/a.jpg)'), '![图](https://example.com/a.jpg)')
  assert.deepEqual(buildChatHistoryPayload([
    { userPrompt: '图', reply: image }, { userPrompt: '写文案', reply: image + '相框' },
  ], true), [{ role: 'user', content: '写文案' }, { role: 'assistant', content: '相框' }])
})

test('image generation refreshes stale chat output but keeps manual edits and unchanged replies', () => {
  const data = { userPrompt: '修改草坪', outputText: '保留梯子' }
  const saved = signature(data)
  for (const targetType of ['paintNode', 'generatorNode']) {
    const chat = { id: 'chat', type: 'chatNode', data: { ...data, chatRunSignature: saved } }
    const target = { id: 'paint', type: targetType, data: {} }
    const check = (inputs, expected) => {
      assert.equal(needsRun(chat.data, { ...inputs, targetType }), expected)
      assert.deepEqual(pendingUpstreamDisplayNames(target.id, [chat, target],
        [{ source: chat.id, target: target.id }], new Map(), new Map(), () => inputs), expected ? ['智能对话'] : [])
    }
    check(context, false)
    check({ ...context, imagePaths: ['new.jpg'] }, true)
    check({ ...context, promptParts: ['new brief'] }, true)
    chat.data.userPrompt = '更换背景'
    check(context, true)
    chat.data = { ...data, outputText: '手动编辑' }
    check(context, false)
    chat.data.outputText = ''
    check(context, true)
  }
})

test('a completed multi-turn reply is reused until the inputs change', () => {
  const data = {
    multiTurn: true,
    userPrompt: '',
    turns: [{ userPrompt: 'Show the texture', reply: 'First response' }],
    outputText: 'First response',
  }
  data.chatRunSignature = signature(data)
  assert.equal(needsRun(data), false)
  assert.equal(needsRun({ ...data, userPrompt: 'Make the texture finer' }), true)
  assert.equal(needsRun({ ...data, maxContextTurns: 2 }), true)
})

test('older multi-turn replies already stored with a pre-run signature remain reusable', () => {
  const before = { multiTurn: true, userPrompt: 'Show the texture', turns: [] }
  const { maxContextTurns: _contextLimit, ...legacySignature } = JSON.parse(signature(before))
  const completed = {
    ...before,
    userPrompt: '',
    turns: [{ userPrompt: before.userPrompt, reply: 'First response' }],
    outputText: 'First response',
    chatRunSignature: JSON.stringify(legacySignature),
  }
  assert.equal(needsRun(completed), false)
  assert.equal(needsRun(completed, { ...context, promptParts: ['updated product brief'] }), true)
})
