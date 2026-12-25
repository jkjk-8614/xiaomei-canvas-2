import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeStructuredReviews } from '../src/views/commerce/commerceFeedbackUtils.ts'

const preview = {
  id: 'preview', author: '京东买家', vipTag: '', date: '', sku: '', rating: '',
  content: '质地很清爽，用后也不会紧绷。', appendContent: '', merchantReply: '', images: [],
}
const detailed = {
  ...preview, id: 'review-42', author: '京***户', date: '2026-12-02', sku: '120ml',
  images: ['https://img10.360buyimg.com/jfs/review.png'],
}

test('enriches a JD preview with the dated review and keeps other dated records distinct', () => {
  const another = { ...detailed, id: 'review-43', author: '买***户', date: '2026-12-03' }
  const merged = mergeStructuredReviews([preview], [detailed, another], [])
  assert.deepEqual(merged, [detailed, another])
  assert.deepEqual(mergeStructuredReviews(merged, [preview, detailed], []), [detailed, another])
})
