import assert from 'node:assert/strict'
import test from 'node:test'
import { linkedGalleryPaths } from '../src/views/canvas/graph/canvasNodePorts.ts'
import { detachPaintReferences, moveReferenceImage, resolveOrderedReferenceImages, restoreLinkedReferences } from '../src/views/canvas/paint/canvasReferenceImages.ts'

test('removing three paint thumbnails disconnects only their links and batch reconnect restores all three', () => {
  const target = { id: 'paint', type: 'paintNode', data: {} }
  const paths = ['front.png', 'side.png', 'scene.png']
  const links = paths.map(source => ({ id: source, source, target: target.id, sourceHandle: 'image' }))
  const other = { ...links[1], id: 'other', target: 'second' }
  let edges = [...links, other]
  const imagesFor = edge => linkedGalleryPaths({ type: 'uploadNode', data: { path: edge.source } }, target)
  for (const path of [...paths].reverse()) {
    const removal = detachPaintReferences(edges, target, [path], imagesFor)
    edges = edges.filter(edge => !removal.disconnect.has(edge.id))
    target.data.excludedLinkedPaths = removal.excludedLinkedPaths
    assert.deepEqual(removal.excludedLinkedPaths, [])
  }
  assert.deepEqual(edges, [other])
  const [restored] = restoreLinkedReferences([target], links, imagesFor)
  assert.deepEqual(resolveOrderedReferenceImages(links.flatMap(imagesFor), [], [], restored.data.excludedLinkedPaths), paths)
})

test('gallery and mixed inputs retain the link and suppress only the removed image', () => {
  const target = { id: 'paint', data: { excludedLinkedPaths: ['old.png'] } }
  const links = ['image', 'mixed', 'image'].map((sourceHandle, id) => ({ id: String(id), target: target.id, sourceHandle }))
  const removal = detachPaintReferences(links, target, ['old.png', 'a.png', 'b.png'], edge =>
    edge.id === '0' ? ['a.png', 'keep.png'] : ['b.png'])
  assert.deepEqual([...removal.disconnect], ['2'])
  assert.deepEqual(removal.excludedLinkedPaths, ['old.png', 'a.png', 'b.png'])
})

test('reconnecting restores only images from new links on the intended node', () => {
  const data = { excludedLinkedPaths: ['a.png', 'b.png', 'c.png'], imageOrder: ['c.png', 'a.png'] }
  const nodes = [{ id: 'paint', data }, { id: 'other', data }]
  const links = ['a', 'b', 'c'].map(source => ({ source, target: 'paint' }))
  const imagesFor = edge => [edge.source + '.png']
  const single = restoreLinkedReferences(nodes, links.slice(0, 1), imagesFor)
  assert.deepEqual(single[0].data.excludedLinkedPaths, ['b.png', 'c.png'])
  assert.equal(single[1], nodes[1])
  assert.equal(restoreLinkedReferences(single, [], imagesFor), single)
  const batch = restoreLinkedReferences(single, links.slice(1), imagesFor)
  const restored = batch[0].data
  assert.deepEqual(resolveOrderedReferenceImages(links.flatMap(imagesFor), [], restored.imageOrder,
    restored.excludedLinkedPaths), ['c.png', 'a.png', 'b.png'])
  assert.deepEqual(data.excludedLinkedPaths, ['a.png', 'b.png', 'c.png'])
})

test('chat disconnects a gallery on its last removal and restores all images on relink', () => {
  const target = { id: 'chat', type: 'chatNode', data: {} }
  const paths = ['front.png', 'side.png', 'back.png']
  const source = { type: 'uploadNode', data: { uploadImages: paths.map(path => ({ path, label: path })) } }
  const gallery = { id: 'gallery', target: target.id, sourceHandle: 'image' }
  const edges = [gallery, { ...gallery, id: 'scene' }]
  const imagesFor = edge => edge === gallery ? linkedGalleryPaths(source, target) : ['scene.png']
  for (const [index, path] of paths.entries()) {
    const removal = detachPaintReferences(edges, target, [...(target.data.excludedLinkedPaths ?? []), path], imagesFor)
    target.data.excludedLinkedPaths = removal.excludedLinkedPaths
    assert.deepEqual([...removal.disconnect], index === paths.length - 1 ? ['gallery'] : [])
    const linked = edges.filter(edge => !removal.disconnect.has(edge.id)).flatMap(imagesFor)
    assert.deepEqual(resolveOrderedReferenceImages(linked, [], [], removal.excludedLinkedPaths),
      [...paths.slice(index + 1), 'scene.png'])
  }
  assert.deepEqual(target.data.excludedLinkedPaths, [])
  assert.deepEqual(resolveOrderedReferenceImages(edges.flatMap(imagesFor)), [...paths, 'scene.png'])
})

test('chat and painting receive all product views alongside a separate scene reference', () => {
  const products = ['front.jpg', 'side.png', 'back.webp']
  const data = {
    uploadImages: [...products, 'video.mp4'].map(path => ({ path, label: path })),
    uploadSelection: ['side.png'],
  }
  for (const type of ['uploadNode', 'assetNode']) {
    for (const target of ['chatNode', 'paintNode', 'generatorNode']) {
      const gallery = linkedGalleryPaths({ type, data }, { type: target, data: {} })
      const linked = ['scene.jpg', ...gallery]
      assert.deepEqual(resolveOrderedReferenceImages(linked), ['scene.jpg', ...products])
      assert.deepEqual(resolveOrderedReferenceImages(linked, [], ['back.webp'], ['side.png']),
        ['back.webp', 'scene.jpg', 'front.jpg'])
    }
  }
})

test('one-click clone receives both gallery images in order even when only one is selected', () => {
  const target = { type: 'specialistNode', data: { kind: 'one_click_clone' } }
  const data = {
    uploadImages: ['main.jpg', 'video.mp4', 'detail.jpg'].map(path => ({ path, label: path })),
    uploadSelection: ['detail.jpg'],
  }
  for (const type of ['uploadNode', 'assetNode']) {
    assert.deepEqual(linkedGalleryPaths({ type, data }, target), ['main.jpg', 'detail.jpg'])
    assert.equal(linkedGalleryPaths({ type, data: {} }, target), undefined)
  }
})

test('empty uploads and single-image tools retain their normal output lookup', () => {
  assert.equal(linkedGalleryPaths({ type: 'uploadNode', data: {} }, { type: 'paintNode', data: {} }), undefined)
  assert.equal(linkedGalleryPaths({ type: 'assetNode', data: { path: 'front.png' } },
    { type: 'specialistNode', data: { kind: 'camera_control' } }), undefined)
})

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
