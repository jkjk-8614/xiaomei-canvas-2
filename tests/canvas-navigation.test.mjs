import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('canvas keeps image nodes stable through pan and zoom and updates resolution after navigation', async t => {
  const bundle = await build({ configFile: false, define: { 'process.env.NODE_ENV': '"production"' },
    logLevel: 'error', build: { write: false, lib: {
      entry: 'tests/canvas-navigation-fixture.js', name: 'navigation', formats: ['iife'],
    } } })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } })
  page.setDefaultTimeout(5000)
  await page.route('http://canvas.local/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><div id="root" style="height:100vh"></div>',
  }))
  await page.goto('http://canvas.local/')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.addStyleTag({ content: '.canvas-view-host, .canvas-fullscreen, .canvas-stage-full { height: 100vh }' })
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__minimap-node').length === 81)
  const count = await page.locator('.react-flow__node').count()
  assert.equal(count, 81)
  const original = await page.locator('.react-flow__node[data-id="0"] img').first().elementHandle()
  const zoom = page.locator('.canvas-nav-slider')
  async function setZoom(value, height) {
    await zoom.fill(String(value))
    await page.waitForFunction(h => document.querySelector('.react-flow__node[data-id="0"] .upload-preview-img')?.naturalHeight === h, height)
  }
  await setZoom(35, 320)
  await zoom.fill('20')
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 81)
  await setZoom(100, 1200)
  const first = page.locator('.react-flow__node[data-id="0"]')
  await first.waitFor()
  const map = page.locator('.react-flow__minimap-svg')
  const before = await map.getAttribute('viewBox')
  await page.mouse.move(510, 320)
  await page.mouse.down()
  await page.mouse.move(80, 320, { steps: 18 })
  await page.mouse.up()
  assert.ok(await original.evaluate(img => img.isConnected && img.getBoundingClientRect().right < 0))
  await page.waitForFunction(previous => document.querySelector('.react-flow__minimap-svg').getAttribute('viewBox') !== previous, before)
  await page.mouse.move(80, 320)
  await page.mouse.down()
  await page.mouse.move(510, 320, { steps: 18 })
  await page.mouse.up()
  await first.waitFor()
  assert.ok(await original.evaluate(img => img.isConnected && img.getBoundingClientRect().right > 0))
  await map.hover()
  await page.mouse.wheel(0, 120)
  await page.waitForFunction(() => Number(document.querySelector('.canvas-nav-slider').value) < 100)
  assert.equal(await page.locator('.react-flow__minimap-node').count(), 81)
})
