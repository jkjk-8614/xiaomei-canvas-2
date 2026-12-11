import assert from 'node:assert/strict'
import test from 'node:test'
import { imageTaskFailureReason } from '../src/imageTaskFailure.ts'

test('stored transport errors display a Chinese reason without the request URL', () => {
  const reason = imageTaskFailureReason(
    '请求失败：error sending request for url (https://images.example/v1beta/models/gemini-nano-banana-3:generateContent)',
  )
  assert.equal(reason, '无法连接图片服务，请检查网络和 API 请求地址后重试。')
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
