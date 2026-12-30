import assert from 'node:assert/strict'
import test from 'node:test'
import { vector, presets, relightPrompt } from '../src/views/canvas/images/relighting.ts'

test('lighting presets have distinct instructions and valid directions', () => {
  const entries = Object.entries(presets)
  assert.equal(entries.length, 18)
  const prompts = new Set()
  for (const [name, scene] of entries) {
    assert.equal(scene.lamps[0].name, '主光源')
    assert.ok(relightPrompt(scene, name).includes(name))
    prompts.add(relightPrompt(scene, ''))
    for (const light of scene.lamps) {
      assert.ok(Math.abs(Math.hypot(...vector(light.yaw, light.pitch)) - 1) < 1e-8)
    }
  }
  assert.equal(prompts.size, entries.length)
})

test('custom lighting transfers each active light and omits the previous style', () => {
  const scene = presets.三点布光
  const prompt = relightPrompt({ ...scene, lamps: scene.lamps.slice(0, 2) }, '')
  assert.match(prompt, /5600K.*主光源从左前上方.*补光从右前上方.*35%/)
  assert.doesNotMatch(prompt, /轮廓光|三点布光/)
  assert.match(relightPrompt(presets.剪影, ''), /正后方/)
})
