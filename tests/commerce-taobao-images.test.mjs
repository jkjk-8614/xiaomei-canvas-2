import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const script = readFileSync(new URL('../src-tauri/src/commerce/commerce_taobao_images.js', import.meta.url), 'utf8')
const cdn = 'https://img.alicdn.com/photos/'
const numbered = (prefix, length) => Array.from({ length }, (_, index) => `${cdn}${prefix}${index + 1}.jpg`)

function image(src, { thumbnail = false, excluded = false, lazy, alt, declaration = false, width = 500 } = {}) {
  return {
    tagName: 'IMG',
    currentSrc: src,
    naturalWidth: width,
    naturalHeight: width,
    getAttribute: (name) => ({ 'data-ks-lazyload': lazy, alt })[name] ?? null,
    closest: (selector) => (selector.includes('thumb') && thumbnail)
      || (selector.includes('recommend') && excluded)
      || (selector.includes('.descV8-declaration-image') && declaration),
  }
}

function fixture({
  gallery,
  galleryClassName = 'PicGallery',
  detail,
  outside = [],
  socialPreview = `${cdn}social-preview.jpg`,
  location = 'https://detail.tmall.com/item.htm?id=123',
}) {
  const galleryRoot = { querySelectorAll: () => gallery }
  const detailRoot = { contains: (node) => detail.includes(node), closest: () => null }
  const document = {
    baseURI: location,
    querySelectorAll(selector) {
      if (selector.includes('J-detail-content')) return detail.length ? [detailRoot] : []
      if (selector.startsWith('img,')) return [...gallery, ...outside, ...detail]
      const matchesGallery = [...selector.matchAll(/\[class\*="([^"]+)"( i)?\]/g)]
        .some(([, fragment, insensitive]) => insensitive
          ? galleryClassName.toLowerCase().includes(fragment.toLowerCase())
          : galleryClassName.includes(fragment))
      return gallery.length && matchesGallery ? [galleryRoot] : []
    },
    querySelector: (selector) => socialPreview && selector.includes('og:image')
      ? { getAttribute: () => socialPreview }
      : null,
  }
  const reader = runInNewContext(script, { URL, document, location: new URL(location) })
  return { ...reader, read: () => JSON.parse(JSON.stringify(reader.read())) }
}

test('keeps five ordered gallery images and eighteen detail images with unloaded sections', () => {
  const mains = numbered('main-', 5)
  const details = numbered('detail-', 18)
  const reader = fixture({
    gallery: [
      image(`${cdn}selected-sku.jpg`),
      ...mains.map((src) => image(`${src}_80x80q90.jpg_.webp`, { thumbnail: true })),
      image(`${mains[0]}_q50.jpg_.webp`, { thumbnail: true }),
    ],
    detail: [
      image(mains[0]),
      ...details.map((src) => image('data:image/gif;base64,R0lGODlh', { lazy: src, width: 1 })),
      image(details[0].replace('img.alicdn.com', 'gw.alicdn.com') + '_q50.jpg_.webp'),
      image(`${cdn}recommendation.jpg`, { excluded: true }),
    ],
    outside: [image(`${cdn}outside.jpg`)],
  })

  assert.equal(reader.isProductPage, true)
  assert.deepEqual(reader.read(), { mainImages: mains, detailImages: details })
})

test('does not count unrelated large images while waiting for the detail section', () => {
  const main = `${cdn}main.jpg`
  const reader = fixture({
    gallery: [image(main, { thumbnail: true })],
    detail: [],
    outside: [image(`${cdn}unscoped.jpg`)],
    location: 'https://item.taobao.com/item.htm?id=123',
  })

  assert.equal(reader.isProductPage, true)
  assert.deepEqual(reader.read(), { mainImages: [main], detailImages: [] })
})

test('reads the Tmall picGallery class without a social preview', () => {
  const mains = numbered('main-', 5)
  const details = numbered('detail-', 19)
  const reader = fixture({
    galleryClassName: 'picGalleryEle picGallery--qY53_w0u',
    gallery: mains.map((src) => image(`${src}_q50.jpg_.webp`, { thumbnail: true })),
    detail: details.map((src) => image(src)),
    outside: [image(`${cdn}shop-logo.jpg`)],
    socialPreview: null,
  })

  assert.deepEqual(reader.read(), { mainImages: mains, detailImages: details })
})

test('omits platform price declarations while keeping merchant detail images in order', () => {
  const intro = `${cdn}intro.jpg`
  const afterSales = `${cdn}after-sales.jpg`
  const reader = fixture({
    gallery: [],
    socialPreview: null,
    detail: [
      image(intro, { alt: '商品价格说明与规格' }),
      image('data:image/gif;base64,R0lGODlh', { lazy: `${cdn}footer-1.png`, alt: ' 价格说明 ' }),
      image(afterSales, { alt: '退换货说明' }),
      image(`${cdn}footer-2.png`, { declaration: true }),
    ],
  })

  assert.deepEqual(reader.read(), { mainImages: [], detailImages: [intro, afterSales] })
})
