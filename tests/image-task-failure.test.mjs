import assert from 'node:assert/strict'
import test from 'node:test'
import { imageTaskFailureReason } from '../src/imageTaskFailure.ts'
import { api } from '../src/api.ts'

test('单次查询和历史列表均转换生图错误，保留原始记录', async () => {
  const task = { kind: 'image2image', status: 'failed', error: '接口返回 500：upstream error: do request failed' }
  const invoke = async cmd => cmd === 'list_tasks' ? [task] : task
  globalThis.isTauri = true
  globalThis.window = { __TAURI_INTERNALS__: { invoke } }
  try {
    const current = await api.getTask('example')
    assert.match(current.error, /上游服务.*500/)
    assert.equal((await api.listTasks())[0].error, current.error)
    assert.match(task.error, /upstream error/)
  } finally {
    delete globalThis.window
    delete globalThis.isTauri
  }
})

test('上游请求失败时只展示中文原因、错误码和建议', () => {
  for (const prefix of ['接口返回 500：', 'HTTP 500: ']) {
    const reason = imageTaskFailureReason(prefix + 'upstream error: do request failed\n(request id: example)')
    assert.match(reason, /上游服务.*500.*稍后重试/)
    assert.doesNotMatch(reason, /[a-z]/i)
    assert.equal(imageTaskFailureReason(reason), reason)
  }
  assert.equal(imageTaskFailureReason('接口返回 400：参考图过大 (request id: example)'), '接口返回 400：参考图过大')
})

test('Flow reference upload failures are distinguished from post-generation failures', () => {
  assert.match(imageTaskFailureReason('fileChooser.setFiles: Protocol error (DOM.setFileInputFiles): Not allowed'), /参考图上传.*尚未提交/)
  assert.equal(imageTaskFailureReason('Flow 未能接收素材文件，未提交生成'), 'Flow 未能接收素材文件，未提交生成')
})

test('Flow download permission errors direct users to the existing project', () => {
  assert.match(imageTaskFailureReason('browserContext.newCDPSession: Protocol error (Target.attachToBrowserTarget): Not allowed'), /Flow 项目.*避免重复生成/)
})

test('stored transport errors display a Chinese reason without the request URL', () => {
  const reason = imageTaskFailureReason(
    '请求失败：error sending request for url (https://images.example/v1beta/models/gemini-nano-banana-3:generateContent)',
  )
  assert.equal(reason, '无法连接图片服务，请检查网络和 API 请求地址后重试。')
})

test('image responses with no result distinguish saved parse failures from upstream errors', () => {
  const saved = imageTaskFailureReason('响应格式无法解析：missing field `data` at line 1 column 243')
  assert.match(saved, /缺少图片数据.*原任务结果/)
  assert.doesNotMatch(saved, /502|missing field/)
  for (const detail of ['生成服务返回 HTTP 502 错误响应', '502 Bad Gateway']) {
    const reason = imageTaskFailureReason(`接口返回 202：${detail}`)
    assert.match(reason, /HTTP 502.*避免重复生成/)
  }
  assert.match(imageTaskFailureReason('接口返回 202：queued'), /原任务状态.*202/)
})

test('HTTP failures preserve specific reasons or explain the status in Chinese', () => {
  assert.match(imageTaskFailureReason('接口返回 401：invalid api key'), /检查密钥.*401/)
  assert.match(imageTaskFailureReason('接口返回 429：insufficient_quota'), /额度不足/)
  assert.match(imageTaskFailureReason('接口返回 503：Service Unavailable'), /图片服务暂时不可用.*503/)
  assert.match(imageTaskFailureReason('接口返回 504：Gateway Timeout'), /响应超时.*504/)
  assert.equal(imageTaskFailureReason('接口返回 400：参考图格式不支持'), '接口返回 400：参考图格式不支持')
  assert.match(imageTaskFailureReason('模型未返回图片（finishReason: IMAGE_SAFETY）'), /内容审核/)
})

test('the direct API permission error explains how to check the image provider', () => {
  const reason = imageTaskFailureReason('接口返回 403：Direct language-model API access is not enabled for this user')
  assert.match(reason, /生图密钥和模型权限.*403/)
})

test('the platform upload-size error tells users to compress reference images', () => {
  const reason = imageTaskFailureReason(
    '接口返回 400：Platform HTTP: 400 | The image upload field exceeds the 20 MiB (20,971,520 bytes) limit. Check the request parameters or contact support.',
  )
  assert.equal(reason, '参考图超过平台的 20 MiB 上传上限，请压缩参考图后重试（HTTP 400）。')
})
test('saved HTML failures never show page markup or Chinese page titles', () => {
  const page = '<!doctype html> <html> <head> <title>网站防火墙</title> <style>body{margin:0'
  const blocked = imageTaskFailureReason('接口返回 403：' + page)
  assert.match(blocked, /拦截.*403.*API 地址.*模型权限/)
  assert.equal(imageTaskFailureReason(blocked), blocked)
  assert.match(imageTaskFailureReason('接口返回 503: <HTML>服务异常'), /暂时不可用.*503/)
  for (const message of [blocked, imageTaskFailureReason(page), imageTaskFailureReason('接口返回 502：' + page)]) {
    assert.doesNotMatch(message, /<|网站防火墙|margin/)
  }
})
