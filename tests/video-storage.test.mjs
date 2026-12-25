import assert from 'node:assert/strict'
import test from 'node:test'
import { videoStorageStatus } from '../src/views/video/videoStorage.ts'

const r2 = { config: { publicBaseUrl: 'https://cdn.example.com' }, hasCredentials: true }
const saved = { provider: 'r2', autoUpload: true, profiles: { r2 } }

test('自动上传使用当前图床，优先于手填前缀', () => {
  const status = videoStorageStatus(saved, 'https://old.example.com')
  assert.equal(status.uploading, true)
  assert.match(status.label, /Cloudflare R2/)
  assert.ok(status.detail.includes(r2.config.publicBaseUrl))
  assert.doesNotMatch(status.detail, /old.example/)
})

test('关闭全局上传后视频仍使用已存图床，不拼接旧前缀', () => {
  const manual = { ...saved, autoUpload: false }
  const status = videoStorageStatus(manual, 'https://static.example.com')
  assert.equal(status.uploading, true)
  assert.match(status.detail, /cdn.example.com/)
  assert.doesNotMatch(status.detail, /static.example.com/)
  assert.equal(videoStorageStatus({ ...manual, profiles: {} }, '').uploading, false)
})

test('读取失败或切换到缺少凭据的图床，不沿用 R2 状态', () => {
  assert.match(videoStorageStatus(null, '').label, /失败/)
  assert.match(videoStorageStatus({ ...saved, provider: 'qiniu' }, '').label, /缺少凭据/)
})

test('6789 关闭全局上传后仍上传视频参考图', () => {
  const temp6789 = { config: { endpoint: '' }, hasCredentials: false }
  const settings = { provider: 'temp6789', autoUpload: true, profiles: { temp6789 } }
  const active = videoStorageStatus(settings, 'https://old.example.org')
  assert.equal(active.uploading, true)
  assert.match(active.label, /6789/)
  assert.match(active.detail, /72 小时/)
  assert.doesNotMatch(active.detail, /old.example/)
  const off = { ...settings, autoUpload: false }
  assert.equal(videoStorageStatus(off, '').uploading, true)
  assert.equal(videoStorageStatus(off, 'https://cdn.example.org').uploading, true)
  assert.equal(videoStorageStatus({ ...settings, profiles: {} }, '').uploading, false)
})

test('自有公网优先于已开启的图床且不会上传原图', () => {
  const status = videoStorageStatus(saved, 'https://images.example.org/files', 'publicUrl')
  assert.equal(status.uploading, false)
  assert.equal(status.label, '自有公网')
  for (const prefix of ['', 'file:///local', 'https://user@cdn.example', 'https://cdn.example/?token']) {
    assert.equal(videoStorageStatus(saved, prefix, 'publicUrl').blocked, true)
  }
})

test('选择临时图床无需个人域名，不沿用自有公网或其他图床', () => {
  const ready = videoStorageStatus(saved, 'https://images.example.org', 'temp6789')
  assert.equal(ready.uploading, true)
  assert.match(ready.label, /6789/)
  assert.doesNotMatch(ready.detail, /images.example.org|R2/)
})
