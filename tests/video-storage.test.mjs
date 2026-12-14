import assert from 'node:assert/strict'
import test from 'node:test'
import { videoStorageStatus } from '../src/views/videoStorage.ts'

const r2 = { config: { publicBaseUrl: 'https://cdn.example.com' }, hasCredentials: true }
const saved = { provider: 'r2', autoUpload: true, profiles: { r2 } }

test('自动上传使用当前图床，优先于手填前缀', () => {
  const status = videoStorageStatus(saved, 'https://old.example.com')
  assert.equal(status.uploading, true)
  assert.match(status.label, /Cloudflare R2/)
  assert.ok(status.detail.includes(r2.config.publicBaseUrl))
  assert.doesNotMatch(status.detail, /old.example/)
})

test('保存凭据后仍尊重全局上传开关和手填前缀', () => {
  const manual = { ...saved, autoUpload: false }
  const status = videoStorageStatus(manual, '')
  assert.equal(status.uploading, false)
  assert.match(status.label, /已保存/)
  assert.match(status.detail, /直接发送/)
  assert.match(videoStorageStatus(manual, 'https://static.example.com').detail, /文件名/)
})

test('读取失败或切换到缺少凭据的图床，不沿用 R2 状态', () => {
  assert.match(videoStorageStatus(null, '').label, /失败/)
  assert.match(videoStorageStatus({ ...saved, provider: 'qiniu' }, '').label, /缺少凭据/)
})
