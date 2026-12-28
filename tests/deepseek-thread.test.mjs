import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './chatPreferences' && context.parentURL?.endsWith('/chatThread.ts')) {
      return next(specifier + '.ts', context)
    }
    if (specifier === '../../types') return next(specifier + '.ts', context)
    return next(specifier, context)
  },
})

const { appendDeltas, emptyThread, loadThread, selectThread, updateMessages } =
  await import('../src/views/deepseek/chatThread.ts')

const running = appendDeltas(emptyThread('A'), 'A', { reply: 'hello ' }, 1)
const done = { ...running.messages[0], status: 'done', content: 'hello world' }
const finished = updateMessages(running, 'A', () => [done])

test('a queued animation frame cannot repeat the end of a completed or stopped reply', () => {
  for (const status of ['done', 'cancelled', 'failed']) {
    const final = { ...done, status }
    const thread = updateMessages(running, 'A', () => [final])
    assert.deepEqual(appendDeltas(thread, 'A', { reply: 'world' }, 2).messages, [final])
  }
  assert.equal(appendDeltas(running, 'A', { reply: 'world' }, 2).messages[0].content, done.content)
})

test('switching sessions clears exportable messages and usage before a load can fail', () => {
  const previous = { ...finished, usage: { totalTokens: 42 } }
  const next = selectThread(previous, 'B')
  assert.deepEqual(next.messages, [])
  assert.equal(next.usage.totalTokens, 0)
  assert.equal(selectThread(next, 'B'), next)
  assert.deepEqual(selectThread(next, 'A').messages, [])
})

test('late frame, send and history responses from A cannot alter B or block sending', () => {
  const next = selectThread(running, 'B')
  assert.equal(appendDeltas(next, 'A', { reply: 'world' }, 2), next)
  assert.equal(updateMessages(next, 'A', () => [done]), next)
  assert.equal(loadThread(next, 'A', [done], running.usage), next)
  assert.deepEqual(loadThread(next, 'B', [done], running.usage).messages, [])
})

test('a pending history request cannot turn a finished message back into streaming', () => {
  const result = loadThread(finished, 'A', running.messages, running.usage)
  assert.deepEqual(result.messages, [done])
})
