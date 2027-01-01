import assert from 'node:assert/strict'
import test from 'node:test'
import { commerceHistoryTitle, loadCommerceHistory, saveCommerceHistory, updateCommerceHistory } from '../src/views/commerce/commerceStorage.ts'

const url = 'https://detail.tmall.com/item.htm?id=123'
const other = 'https://www.taobao.com/'

test('old URLs get Chinese labels and new titles survive reload', () => {
  let stored = JSON.stringify([url, null, 'javascript:void(0)', { url: 42 }])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => stored,
    setItem: (_, value) => { stored = value },
  } })
  const visits = loadCommerceHistory()
  assert.equal(visits.length, 1)
  assert.equal(commerceHistoryTitle(visits[0], '淘宝网'), '天猫商品详情 · 123')
  assert.equal(commerceHistoryTitle({ url: 'https://passport.taobao.com/login' }, '淘宝网'), '淘宝登录')
  saveCommerceHistory(updateCommerceHistory(visits, url, '纯棉短袖'))
  assert.equal(commerceHistoryTitle(loadCommerceHistory()[0], '淘宝网'), '纯棉短袖')
})

test('late titles only update matching visits without reordering or undoing a clear', () => {
  const visits = updateCommerceHistory(updateCommerceHistory([], url), other)
  const updated = updateCommerceHistory(visits, url, '纯棉短袖')
  assert.deepEqual(updated, [{ url: other }, { url, title: '纯棉短袖' }])
  for (const title of ['', url, 'detail.tmall.com']) {
    assert.equal(updateCommerceHistory(updated, url, title), updated)
  }
  assert.deepEqual(updateCommerceHistory(updated, url), [updated[1], updated[0]])
  assert.deepEqual(updateCommerceHistory([], url, '延迟标题'), [])
})
