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

test('partial chat replies cannot satisfy downstream requests after a failed or cancelled stream', () => {
  const data = { userPrompt: 'describe', outputText: 'partial' }
  data.chatRunSignature = signature(data)
  for (const status of ['failed', 'cancelled']) {
    assert.equal(needsRun({ ...data, chatRun: { status } }), true)
  }
  assert.equal(needsRun({ ...data, chatRun: { status: 'succeeded' } }), false)
  assert.equal(needsRun({ userPrompt: 'describe', outputText: 'manually edited' }), false)
})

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

const { executeExpertTeam } = await import('../src/views/canvas/graph/expertExecution.ts')
const { pickDefaultBreakdownSelection } = await import('../src/views/canvas/video/breakdownSelection.ts')
const { videoBreakdownInputSignature } = await import('../src/views/canvas/video/videoBreakdownModel.ts')

function teamFixture() {
  const calls = []
  const data = {
    kind: 'expert_team', upstreamText: context.promptParts.join('\n'), referencePaths: ['local.png'],
    experts: [
      { id: 'a', name: 'A', instructions: 'write', model: { providerId: 'p1', model: 'first' } },
      { id: 'b', name: 'B', instructions: 'plan', review: true, deliverable: 'brief', model: { providerId: 'p2', model: 'second' } },
    ],
    expertLinks: [{ source: 'input', target: 'b' }, { source: 'b', target: 'a' }, { source: 'a', target: 'output' }],
  }
  const inputs = { ...context, imagePaths: ['linked.png'], connectedFiles: ['notes.txt'] }
  const run = (resume = false, signal) => executeExpertTeam(
    data, ['linked.png', 'local.png'], inputs.connectedFiles, [], model => model,
    {
      readCanvasTableFile: async () => 'file contents',
      runMultimodalChat: async request => {
        calls.push(request)
        return { reply: 'result ' + calls.length }
      },
    }, update => Object.assign(data, update), resume, signal,
  )
  const stale = (changes = {}) => shouldRunUpstreamNode({ type: 'specialistNode', data }, { ...inputs, ...changes })
  return { data, calls, run, stale }
}

test('expert execution follows links, pauses in workflow mode and resumes with edited review and individual models', async () => {
  const { data, calls, run, stale } = teamFixture()
  const paused = await run(false, new AbortController().signal)
  assert.equal(paused.id, 'b')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].providerId, 'p2')
  assert.equal(calls[0].model, 'second')
  assert.match(calls[0].systemPrompt, /brief/)
  assert.match(calls[0].userPrompt, /file contents/)
  assert.deepEqual(calls[0].imagePaths, ['linked.png', 'local.png'])
  assert.equal(data.expertReview.next, 1)
  assert.ok(data.expertReview.signature)
  assert.equal(data.expertResults[0].inputText, calls[0].userPrompt)
  assert.equal(stale(), true)
  data.expertResults[0].text = 'edited review'
  await run(true)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].model, 'first')
  assert.match(calls[1].userPrompt, /edited review/)
  assert.equal(data.expertReview, null)
  assert.equal(data.outputText, 'result 2')
  assert.deepEqual(data.expertRuns[0].results, data.expertResults)
  assert.equal(stale(), false)
})

test('expert results expire on changed prompt, references, files or plan and stay blocked while under review', async () => {
  const { data, run, stale } = teamFixture()
  await run()
  await run(true)
  assert.equal(stale(), false)
  assert.equal(stale({ promptParts: ['new'] }), true)
  assert.equal(stale({ imagePaths: ['new.png'] }), true)
  assert.equal(stale({ connectedFiles: [] }), true)
  data.experts[0].instructions = 'revised'
  assert.equal(stale(), true)
  await run()
  assert.equal(stale(), true)
  data.upstreamText = 'changed'
  await assert.rejects(run(true), /工作流或上游素材已变更/)
})

test('invalid expert wiring fails before any request', async () => {
  const { data, calls, run } = teamFixture()
  data.expertLinks = []
  await assert.rejects(run(), /连成一条流程/)
  assert.equal(calls.length, 0)
})

const videoProvider = {
  id: 'p', name: 'test', baseUrl: 'https://example.invalid', transport: 'http',
  models: ['gpt-4o', 'gemini-2.5-pro'], modelKinds: { 'gpt-4o': 'chat', 'gemini-2.5-pro': 'chat' },
}
test('video breakdown skips empty defaults while preserving an explicit platform', () => {
  const empty = { ...videoProvider, id: 'empty', models: [], modelKinds: {} }
  const configured = { ...videoProvider, models: ['gpt-4o'] }
  const providers = [empty, configured]
  assert.deepEqual(pickDefaultBreakdownSelection(providers).selection, { providerId: 'p', model: 'gpt-4o' })
  assert.deepEqual(pickDefaultBreakdownSelection(providers, { providerId: 'empty' }).selection,
    { providerId: 'empty', model: '' })
})

for (const [label, saved, expected] of [
  ['default', undefined, 'gemini-2.5-pro'],
  ['removed', { providerId: 'p', model: 'removed' }, 'gpt-4o'],
]) {
  test('video breakdown reuses the displayed ' + label + ' selection until effective inputs change', () => {
    const providers = [videoProvider]
    const { selection } = pickDefaultBreakdownSelection(providers, saved)
    assert.deepEqual(selection, { providerId: 'p', model: expected })
    const data = { kind: 'video_breakdown', textModel: saved, outputText: 'shot one', breakdownRun: { status: 'succeeded' } }
    data.breakdownRunSignature = videoBreakdownInputSignature({ ...data, textModel: selection }, 'clip.mp4')
    const ctx = { ...context, promptParts: [], connectedFiles: ['clip.mp4'], providers }
    const node = { type: 'specialistNode', data }
    assert.equal(shouldRunUpstreamNode(node, ctx), false)
    assert.equal(shouldRunUpstreamNode(node, { ...ctx, connectedFiles: ['other.mp4'] }), true)
    const other = videoProvider.models.filter(model => model !== expected)
    assert.equal(shouldRunUpstreamNode(node, { ...ctx, providers: [{ ...videoProvider, models: other }] }), true)
  })
}

test('产品锁跟随首尾帧位置，切换产品或开启锁定使旧视频失效', async () => {
  const { resolveVideoSettings, videoChoices } = await import('../src/views/canvas/video/videoSettings.ts')
  const { mediaInputSignature, matchesVideoSignature, legacyMediaSignature } = await import('../src/views/canvas/video/mediaInputs.ts')
  const providers = [{ id:'yanzu', transport:'http', baseUrl:'https://api.yanzuai.xyz/v1', hasKey:true,
    models:['M-HappyWan'], modelKinds:{'M-HappyWan':'video'} }]
  const data = { kind:'video', request:'推进', videoMode:'keyframes', videoKeyframes:['a.png','b.png'], connected:{} }
  const locked = { ...data, videoProductPath:'b.png' }
  const prompt = input => resolveVideoSettings(input, videoChoices(providers)).productPrompt
  assert.match(prompt(locked), /尾帧/)
  assert.match(prompt({ ...locked, videoFramesReversed:true }), /首帧/)
  assert.equal(prompt(data), '')
  for (const old of [legacyMediaSignature(data,'',{}), mediaInputSignature(data,'',{},providers)]) {
    assert.equal(matchesVideoSignature(old, locked, '', {}, providers), false)
    assert.equal(matchesVideoSignature(old, { ...data, videoProductPath:null }, '', {}, providers), true)
  }
  const saved = mediaInputSignature(locked,'',{},providers)
  assert.equal(matchesVideoSignature(saved, { ...locked, videoProductPath:'a.png' }, '', {}, providers), false)
})

test('视频复用仅比较当前模式实际使用的图片', async () => {
  const { mediaInputSignature, legacyMediaSignature } = await import('../src/views/canvas/video/mediaInputs.ts')
  const provider = { id:'yanzu', transport:'http', baseUrl:'https://api.yanzuai.xyz/v1', hasKey:true,
    models:['M-HappyWan'], modelKinds:{'M-HappyWan':'video'} }
  for (const videoMode of ['text','image','auto','keyframes']) {
    const data = { kind:'video', request:'推进', videoMode, resultPath:'ok.mp4', videoStatus:'SUCCEEDED',
      imageModel:{providerId:provider.id,model:'M-HappyWan'}, excludedLinkedPaths:['x.png','y.png'] }
    data.mediaSignature = mediaInputSignature(data, '', {image:['a.png','x.png']}, [provider])
    const stale = image => shouldRunUpstreamNode({type:'specialistNode',data},
      {...context,providers:[provider],promptParts:[],connected:{image,visual:image}})
    assert.equal(stale(['a.png','y.png']), videoMode === 'keyframes', videoMode)
    assert.equal(stale(['b.png','x.png']), videoMode !== 'text', videoMode)
    data.mediaSignature = legacyMediaSignature(data, '', {image:['a.png','x.png']})
    assert.equal(stale(['a.png','y.png']), videoMode === 'keyframes', videoMode)
    assert.equal(stale(['b.png','x.png']), videoMode !== 'text', videoMode)
    data.request = '后退'
    assert.equal(stale(['a.png','x.png']), true)
  }
})

test('只连特写时第一张即可供下游使用，两个端口都连接时仍等待三视图', async () => {
  const { characterInput } = await import('../src/views/canvas/graph/characterViews.ts')
  const data = { kind: 'character_views', running: true, title: '人物', request: '短发' }
  data.characterSignature = characterInput(data, [], []).signature
  const nodes = [{ id: 'src', type: 'specialistNode', data }, { id: 'dst', type: 'paintNode', data: {} }]
  const paths = new Map([['src', ['portrait.png']]])
  const pending = handles => pendingUpstreamDisplayNames('dst', nodes,
    handles.map(sourceHandle => ({ source: 'src', target: 'dst', sourceHandle })), paths, new Map(),
    () => ({ promptParts: [], imagePaths: [], connectedFiles: [] }))
  assert.deepEqual(pending(['image:portrait']), [])
  assert.deepEqual(pending(['image:views']), ['人物'])
  assert.deepEqual(pending(['image:portrait', 'image:views']), ['人物'])
  paths.set('src', ['', 'views.png'])
  assert.deepEqual(pending(['image:portrait']), ['人物'])
  assert.deepEqual(pending(['image:views']), [])
  assert.deepEqual(pending(['image:views', 'image:portrait']), ['人物'])
  paths.set('src', ['portrait.png'])
  data.eraseViewsFace = true
  assert.deepEqual(pending(['image:portrait']), [])
  assert.deepEqual(pending(['image:views']), ['人物'])
  data.request = '长发'
  assert.deepEqual(pending(['image:portrait']), ['人物'])
})
