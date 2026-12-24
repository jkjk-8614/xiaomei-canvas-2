import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

registerHooks({
  resolve(specifier, context, next) {
    if ((context.parentURL?.endsWith('/store.ts') || context.parentURL?.endsWith('/globalSettings.ts')) && specifier.startsWith('./')) {
      return next(`${specifier}.ts`, context)
    }
    return next(specifier, context)
  },
})

const { resolveFontBase } = await import('../src/store.ts')

test('appearance keeps each saved font size in pixels', () => {
  for (const size of [14, 16, 18, 20]) assert.equal(resolveFontBase(size), size)
})

test('legacy percentages select the closest font size', () => {
  for (const [percent, size] of [[90, 14], [100, 16], [110, 18], [125, 20]]) {
    assert.equal(resolveFontBase(percent), size)
  }
})

test('invalid font sizes fall back to standard', () => {
  for (const value of [undefined, NaN, Infinity, 0, -1]) assert.equal(resolveFontBase(value), 16)
})
