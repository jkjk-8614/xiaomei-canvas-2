import test from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { setImmediate } from 'node:timers/promises'
import { runPanel } from '../src-tauri/src/canvas/canvas_panel.mjs'

test('warm-up shares initialization, pending model refresh never gates turns', async t => {
  const source = new PassThrough()
  const server = Object.assign(new PassThrough(), {
    stdout: new PassThrough(), stdin: new PassThrough(), kill() {},
  })
  t.after(() => source.end())
  const requests = [], events = []
  server.stdin.on('data', line => requests.push(JSON.parse(line)))
  runPanel([], null, e => events.push(e), server, source)
  const images = Array.from({length:12}, (_,i) => 'data:image/jpeg;base64,test' + i)
  const send = (action, chatId = 'first') => source.write(JSON.stringify({
    action, chatId, refresh: true, images: action === 'send' ? images : [], history: [], text: action === 'send' ? 'hello' : '',
  }) + '\n')
  const reply = async (method, result, error) => {
    const req = requests.findLast(r => r.method === method)
    assert.ok(req, method)
    server.stdout.write(JSON.stringify({ id: req.id, result, error }) + '\n')
    await setImmediate()
  }
  send('warm')
  send('send')
  send('models')
  await setImmediate()
  await reply('initialize', {})
  await reply('thread/start', { thread: { id: 'A' } })
  assert.equal(requests.at(-1).method, 'turn/start')
  assert.equal(requests.at(-1).params.threadId, 'A')
  assert.deepEqual(requests.at(-1).params.input.slice(1), images.map(url=>({type:'image',url})))
  await reply('turn/start', { turn: { id: '1' } })
  await reply('model/list', null, { message: 'offline' })
  server.stdout.write('{"method":"turn/completed","params":{"threadId":"A","turn":{"status":"completed"}}}\n')
  assert.deepEqual(events.map(e => e.type), ['models', 'done'])
  send('warm', 'second')
  await setImmediate()
  await reply('thread/unsubscribe', {})
  await reply('thread/start', { thread: { id: 'B' } })
  assert.equal(requests.filter(r => r.method === 'initialize').length, 1)
  assert.equal(requests.filter(r => r.method === 'thread/start').length, 2)
  assert.equal(requests.filter(r => r.method === 'model/list').length, 2)
  assert.equal(requests.filter(r => r.method === 'turn/start').length, 1)
})

test('prediction has no tools, never writes into chat and cancels independently', async t => {
  const source = new PassThrough()
  const server = Object.assign(new PassThrough(), {
    stdout: new PassThrough(), stdin: new PassThrough(), kill() {},
  })
  t.after(() => source.end())
  const requests = [], events = []
  server.stdin.on('data', line => requests.push(JSON.parse(line)))
  runPanel([], () => assert.fail('unexpected canvas call'), e => events.push(e), server, source)
  const write = (stream, msg) => stream.write(JSON.stringify(msg) + '\n')
  const reply = async (method, result) => {
    const req = requests.findLast(r => r.method === method)
    assert.ok(req, method)
    write(server.stdout, { id: req.id, result })
    await setImmediate()
  }
  const start = async (id, text = '帮我', images = ['data:image/jpeg;base64,test']) => {
    write(source, {action:'predict', predictionId:id, model:'chosen', history:[], text, images})
    await setImmediate()
    if(id === 'first') await reply('initialize', {})
    assert.deepEqual(requests.at(-1).params.dynamicTools, [])
    const instructions = requests.at(-1).params.baseInstructions
    if (images.length) {
      assert.match(instructions, /即使草稿已完整，也要结合图中可见细节续写/)
      assert.doesNotMatch(instructions, /草稿已完整或无建议/)
    } else assert.match(instructions, /草稿已完整或无建议/)
    await reply('thread/start', {thread:{id}})
    assert.equal(requests.at(-1).params.model, 'chosen')
    assert.equal(JSON.parse(requests.at(-1).params.input[0].text).draft, text)
    assert.deepEqual(requests.at(-1).params.input.slice(1), images.map(url => ({type:'image',url})))
    await reply('turn/start', {turn:{id:'turn'}})
  }
  const complete = threadId => {
    write(server.stdout, {method:'item/completed',params:{threadId,item:{type:'agentMessage',text:'帮我生成效果图'}}})
    write(server.stdout, {method:'turn/completed',params:{threadId,turn:{status:'completed'}}})
  }
  await start('first', '帮我', [])
  write(source, {action:'cancelPrediction',predictionId:'first'})
  assert.ok(requests.some(r=>r.method==='turn/interrupt'))
  await start('second', '帮我生成')
  complete('first')
  assert.deepEqual(events, [])
  write(server.stdout,{method:'item/agentMessage/delta',params:{threadId:'second',delta:'帮我生成'}})
  assert.deepEqual(events.shift(),{type:'prediction',id:'second',text:'帮我生成',partial:true})
  complete('second')
  assert.deepEqual(events, [{type:'prediction',id:'second',text:'帮我生成效果图'}])
})
