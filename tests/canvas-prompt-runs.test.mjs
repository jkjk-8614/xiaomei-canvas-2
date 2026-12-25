import assert from 'node:assert/strict'
import test from 'node:test'
import { createPromptRuns } from '../src/views/canvas/paint/canvasPromptRuns.ts'

const prepare = async () => ({ input: { userPrompt: 'test' }, signature: 'sig' })

test('cancel targets only the active run and discards its late reply after retry', async () => {
  const calls = []
  const cancelled = []
  const runs = createPromptRuns({
    runCanvasChatStream: ({ runId }) => new Promise(resolve => calls.push({ runId, resolve })),
    cancelCanvasChat: async id => { cancelled.push(id); return false },
  })
  const first = runs.run('a', prepare)
  const other = runs.run('b', prepare)
  await new Promise(resolve => setImmediate(resolve))
  runs.cancel('a')
  assert.equal(await first, null)
  assert.deepEqual(cancelled, [calls[0].runId])
  const retry = runs.run('a', prepare)
  await new Promise(resolve => setImmediate(resolve))
  assert.notEqual(calls[2].runId, calls[0].runId)
  calls[0].resolve({ reply: 'late' })
  calls[1].resolve({ reply: 'other' })
  calls[2].resolve({ reply: 'new' })
  assert.equal((await other).text, 'other')
  assert.deepEqual(await retry, { text: 'new', promptRunSignature: 'sig' })
})

test('cancel during upstream work prevents submission', async () => {
  let calls = 0
  const runs = createPromptRuns({
    runCanvasChatStream: () => { calls++ },
    cancelCanvasChat: async () => { calls++ },
  })
  const upstream = Promise.withResolvers()
  const pending = runs.run('a', () => upstream.promise)
  runs.cancel('a')
  assert.equal(await pending, null)
  upstream.resolve(await prepare())
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(calls, 0)
})

test('errors propagate and backend cancellation never commits partial text', async () => {
  const runs = createPromptRuns({
    runCanvasChatStream: async () => ({ cancelled: true, reply: 'partial' }),
    cancelCanvasChat: async () => true,
  })
  await assert.rejects(runs.run('a', async () => { throw Error('invalid') }), /invalid/)
  assert.equal(await runs.run('a', prepare), null)
})
