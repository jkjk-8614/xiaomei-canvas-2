import test from 'node:test'
import assert from 'node:assert/strict'
import { needsPrediction, predictionContext, predictionText } from '../src/views/canvas/assistant/codexPrediction.ts'

test('only images renew a consumed suggestion and an empty result stops retries', () => {
  const cached = { draft: '把这个', text: '把这个数字换成2', partial: false }
  assert.equal(needsPrediction(cached, '把这个数字', true), false)
  assert.equal(needsPrediction(cached, cached.text, true), true)
  assert.equal(needsPrediction(cached, cached.text, false), false)
  assert.equal(needsPrediction({ ...cached, draft: cached.text, text: '' }, cached.text, true), false)
})

test('context keeps recent conversation in order, excludes tools and caps long turns', () => {
  const history = predictionContext([
    { from: 'assistant', text: '过时内容' },
    ...Array.from({length: 4}, () => ({from: 'user', text: '图'.repeat(2000)})),
    { from: 'tool', text: 'tool result' },
    { from: 'assistant', text: '配色已选好' },
  ])
  assert.equal(history.map(m => m.text).join('').length, 4000)
  assert.equal(history.at(-1).text, '配色已选好')
  assert.ok(history.slice(0,-1).every(m => m.from === 'user' && m.text.length <= 1400))
})

test('model text must extend the draft verbatim and stay on one line', () => {
  assert.equal(predictionText('帮我做个效果图。', '帮我'), '帮我做个效果图。')
  assert.equal(predictionText('试试暖色调', ''), '试试暖色调')
  for (const text of ['NONE', '帮我', '换个风格', '帮我\n做图', '帮我'+'画'.repeat(81)]) {
    assert.equal(predictionText(text, '帮我'), '')
  }
  assert.equal(predictionText('NONE', ''), '')
  const draft = '把这个数字换成2。'
  const continuation = draft + '保留原来的红色描边。'
  assert.equal(predictionText(continuation, draft), continuation)
  assert.equal(predictionText(draft, draft), '')
})
