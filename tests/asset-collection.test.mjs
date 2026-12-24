import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('uploads and canvas drops respect the active or targeted collection project', async t => {
  const bundle = await build({
    configFile: false, logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: {
      entry: 'tests/asset-collection-fixture.js', name: 'batchTrash', formats: ['iife'],
    } },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  await page.route('http://tauri.localhost/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><div id="root"></div>',
  }))
  await page.goto('http://tauri.localhost/')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
  }
  const people = page.locator('button[title="人物"]')
  const thumbs = page.locator('.canvas-asset-thumbnail')
  await people.click()
  await page.getByRole('button', { name: '上传' }).click()
  await thumbs.nth(1).waitFor()
  await page.locator('button.canvas-assets-upload:enabled').waitFor()
  await page.evaluate(() => window.dropImage('.canvas-assets-drop'))
  await thumbs.nth(2).waitFor()
  await page.locator('button.canvas-assets-upload:enabled').waitFor()
  await page.evaluate(() => window.dropImage('button[title="风景"] span'))
  await page.locator('button[title="风景"][aria-current=true]').waitFor()
  assert.equal(await thumbs.count(), 1)
  await people.click()
  assert.equal(await thumbs.count(), 3)
  assert.equal(await page.locator('button[title="未归属项目"] .canvas-favorites-cat-count').textContent(), '0')
})
