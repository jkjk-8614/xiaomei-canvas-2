import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../../../providerCapabilities' && context.parentURL?.endsWith('/canvasPaintParams.ts')) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})

const { buildPaintParamPatch, newCanvasPaintDefaults, paintCapabilities, resolvePaintParams, saveCanvasPaintDefaults, smartEditDimensions } =
  await import('../src/views/canvas/paint/canvasPaintParams.ts')

const seedream = { id: 'test', transport: 'http', models: ['seedream-5.5'] }
const banana = { ...seedream, models: ['gemini-nano-banana-3'] }

test('彦祖 nano-banana-3 支持 8K，保留上游型号名', () => {
  const provider = { ...banana, baseUrl: 'https://api.yanzuai.xyz/v1', models: ['nano-banana-3'] }
  assert.equal(paintCapabilities(provider, 'nano-banana-3').supports8K, true)
  assert.equal(paintCapabilities(provider, 'nano-banana-2.1').supports8K, false)
  assert.equal(paintCapabilities({ ...provider, baseUrl: 'https://example.test/v1' }, 'nano-banana-3').supports8K, false)
})

function useStorage(t) {
  const localStorage = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { localStorage: { getItem: key => localStorage.get(key), setItem: (key, value) => localStorage.set(key, value) } },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else delete globalThis.window
  })
  return localStorage
}

test('new canvas paint nodes inherit the saved resolution and ratio', t => {
  useStorage(t)
  const initial = newCanvasPaintDefaults(seedream)
  assert.equal(initial.size, '1024x1024')

  const selected = buildPaintParamPatch({ resolution: '4K', ratio: '9:16' }, resolvePaintParams(initial, seedream, initial.model))
  saveCanvasPaintDefaults(selected)
  const next = newCanvasPaintDefaults(seedream)
  assert.equal(next.paintResolution, '4K')
  assert.equal(next.paintRatio, '9:16')
  assert.equal(next.size, selected.size)
  assert.equal(initial.size, '1024x1024')
})

test('the saved custom size and custom ratio values survive reopening', t => {
  useStorage(t)
  saveCanvasPaintDefaults({
    paintResolution: 'custom', paintRatio: 'custom', paintCustomWidth: 1856, paintCustomHeight: 2368,
    paintRatioW: 5, paintRatioH: 7,
  })
  const next = newCanvasPaintDefaults(seedream)
  assert.equal(next.size, '1856x2368')
  assert.equal(next.paintRatio, 'custom')
  assert.equal(next.paintRatioW, 5)
  assert.equal(next.paintRatioH, 7)
})

test('new nodes handle incompatible defaults without replacing the saved preference', t => {
  useStorage(t)
  saveCanvasPaintDefaults({ paintResolution: '8K', paintRatio: 'match_input', size: '12244x5248' })

  const seedreamNode = newCanvasPaintDefaults(seedream)
  assert.equal(seedreamNode.paintResolution, '4K')
  assert.equal(seedreamNode.size, '4096x4096')
  const bananaNode = newCanvasPaintDefaults(banana)
  assert.equal(bananaNode.paintResolution, '8K')
  assert.equal(bananaNode.paintRatio, 'match_input')
  const resolved = resolvePaintParams(bananaNode, banana, bananaNode.model, { width: 900, height: 1600 })
  assert.equal(resolved.size, '6120x10880')
})

test('new nodes use 1K square when the saved defaults cannot be read', t => {
  const localStorage = useStorage(t)
  saveCanvasPaintDefaults({ paintResolution: '4K', paintRatio: '9:16' })
  const [key] = localStorage.keys()
  for (const value of ['{', 'null', '{"paintResolution":"unknown"}']) {
    localStorage.set(key, value)
    assert.equal(newCanvasPaintDefaults(seedream).size, '1024x1024')
  }
})

test('smart edit keeps the input ratio and resolution in the result parameters', () => {
  for (const [sourceSize, expected] of [
    [{ width: 2070, height: 1553 }, '3312x2480'],
    [{ width: 1553, height: 2070 }, '2480x3312'],
  ]) {
    const fields = { smartEdit: { sourceSize }, paintRatio: 'match_input', paintResolution: '4K' }
    const resolved = resolvePaintParams(fields, banana, banana.models[0])
    assert.equal(smartEditDimensions('4K', sourceSize).size, expected)
    assert.equal(resolved.ratio, 'match_input')
    assert.equal(resolved.size, expected)
    assert.equal(buildPaintParamPatch({ resolution: '2K' }, resolved, sourceSize, true).size,
      smartEditDimensions('2K', sourceSize).size)
    assert.equal(buildPaintParamPatch({ resolution: 'auto', ratio: '1:1' }, resolved, sourceSize, true).size, 'auto')
  }
})

test('smart edit recognizes legacy automatic sizes and preserves exact source dimensions', () => {
  const sourceSize = { width: 6001, height: 3399 }
  const fields = { smartEdit: { sourceSize }, size: 'auto' }
  const automatic = resolvePaintParams(fields, banana, banana.models[0])
  assert.equal(automatic.ratio, 'match_input')
  assert.equal(automatic.size, 'auto')
  assert.equal(resolvePaintParams({ ...fields, paintResolution: 'source' }, banana, banana.models[0]).size, '6001x3399')
})

test('Flow exposes all 14 image ratios and preserves dimensions on reload', async () => {
  const { paintCapabilities } = await import('../src/views/canvas/paint/canvasPaintParams.ts')
  const provider = { id: 'flow', transport: 'flow' }
  const ratios = paintCapabilities(provider, 'Nano Banana 3').ratios.map(o => o.key)
  assert.deepEqual(ratios, ['8:1', '1:8', '4:1', '1:4', '21:9', '9:16', '16:9', '2:3', '3:2', '3:4', '4:3', '4:5', '5:4', '1:1'])
  for (const key of ratios) {
    const { size } = resolvePaintParams({ paintRatio: key }, provider, 'Nano Banana 3')
    const [w, h] = size.split('x').map(Number)
    const [a, b] = key.split(':').map(Number)
    assert.ok(Math.abs(w * b / (h * a) - 1) < 0.025, key)
    assert.equal(resolvePaintParams({ size }, provider, 'Nano Banana 3').ratio, key)
  }
})
