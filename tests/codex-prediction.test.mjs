import test from 'node:test'
import assert from 'node:assert/strict'
import { predictionContext, predictionText } from '../src/views/codexPrediction.ts'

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
})
