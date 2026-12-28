import test from 'node:test'
import assert from 'node:assert/strict'
import { dubInput } from '../src/views/canvas/video/dub.ts'
import { creativeDefaults, creativeInput, depthRequest } from '../src/views/canvas/video/videoCreative.ts'

test('台词合成只取合成平台，连线视频优先，本地改稿覆盖上游', () => {
  const d = { source: 'old.mp4', speech: { model: 'voice', providerId: 'p' }, reference: 'secret.wav',
    dubbing: { model: 'unused' }, text: '改稿', prompt: '慢读' }
  const input = dubInput(d, ['latest.mp4'], ['ref.wav'], ['旧稿'])
  assert.equal(input.video, 'latest.mp4')
  assert.equal(input.model, 'voice')
  assert.equal(input.text, '改稿')
  assert.equal(input.reference, undefined)
  assert.equal(dubInput({ ...d, text: '' }, [], [], ['上游', '上游']).text, '上游')
  assert.throws(() => dubInput(d, ['a','b']), /原片/)
})
test('整片配音独立平台与音频输入', () => {
  const d = { mode: 'dubbing', prompt: '语气', dubbing: { providerId: 'own', model: 'dub' } }
  const input = dubInput(d, ['a.mp4'], ['voice.wav'], ['对白'])
  assert.equal(input.prompt, '对白\n语气')
  assert.equal(input.reference, 'voice.wav')
  assert.equal(input.providerId, 'own')
  assert.equal(input.voice, undefined)
  assert.throws(() => dubInput(d, [], ['a','b']), /参考音频/)
})
test('深度模式拒绝过期结果，手动模式不请求，API 模式不会回退到普通视频', () => {
  const s = { ...creativeDefaults, strategy: '深度复刻', depth: 'depth.mp4', depthSource: 'a.mp4' }
  assert.throws(() => creativeInput('video_remix', s, ['b.mp4'], 0), /当前原片/)
  assert.doesNotThrow(() => creativeInput('video_remix', s, ['a.mp4'], 0))
  assert.throws(() => depthRequest({ ...s, depthMode: 'manual' }, 'b.mp4', 'run'), /导入/)
  assert.throws(() => depthRequest({ ...s, depthMode: 'api' }, 'b.mp4', 'run'), /模型/)
  const depthService = { model: 'depth', providerId: 'api' }
  assert.equal(depthRequest({ ...s, depthMode: 'api', depthService }, 'b.mp4', 'run').model, 'depth')
  assert.equal(depthRequest({ ...s, depthService }, 'b.mp4', 'run').providerId, undefined)
})
