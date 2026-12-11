import assert from 'node:assert/strict'
import test from 'node:test'
import { moveReferenceImage, resolveOrderedReferenceImages } from '../src/views/canvasReferenceImages.ts'

test('a canvas saved without a custom order keeps its default reference priority', () => {
  const linked = ['linked.png', 'overlap.png']
  const selected = ['selected.png', 'overlap.png']

  assert.deepEqual(resolveOrderedReferenceImages(linked, selected, null, null, 'selected-first'),
    ['selected.png', 'overlap.png', 'linked.png'])
  assert.deepEqual(resolveOrderedReferenceImages(linked, selected),
    ['linked.png', 'overlap.png', 'selected.png'])
})

test('a saved move controls reference numbering while new upstream images join at the end', () => {
  const initial = ['selected.png', 'linked.png', 'previous.png']
  const order = moveReferenceImage(initial, 1, 0)
  assert.equal(initial[0], 'selected.png')
  assert.deepEqual(resolveOrderedReferenceImages(['linked.png', 'new.png'], ['selected.png'], order, [], 'selected-first'),
    ['linked.png', 'selected.png', 'new.png'])
})

test('a removed linked reference stays excluded until it is selected again', () => {
  const linked = ['removed.png', 'kept.png']
  const order = ['removed.png', 'kept.png']
  const excluded = ['removed.png']

  assert.deepEqual(resolveOrderedReferenceImages(linked, [], order, excluded, 'selected-first'), ['kept.png'])
  assert.deepEqual(resolveOrderedReferenceImages(linked, ['removed.png'], order, excluded, 'selected-first'),
    ['removed.png', 'kept.png'])
})
