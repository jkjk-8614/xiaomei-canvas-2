import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { build } from 'vite'

test('history handles original image drags and previews only generated video outputs', async t => {
  const bundle = await build({
    configFile: false, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error',
    build: { write: false, lib: { entry: 'tests/history-drag-fixture.jsx', name: 'historyDrag', formats: ['iife'] } },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.route('https://canvas.local/**', route => route.fulfill({
    contentType: 'text/html', body: '<div id="root"></div>',
  }))
  for (const fail of [false, true]) {
    await page.goto('https://canvas.local/')
    await page.evaluate(value => { window.failDrag = value }, fail)
    await page.addScriptTag({ content: [bundle].flat()[0].output[0].code })
    const image = page.locator('img')
    await image.click()
    await image.hover()
    await page.mouse.down()
    await page.mouse.move(500, 400, { steps: 10 })
    await page.mouse.up()
    assert.deepEqual(await page.evaluate(() => window.received), ['click', ['4k-original.png', false]])
    if (fail) await page.getByText('拖出原图失败').waitFor()
  }

  await page.goto('https://canvas.local/?video')
  await page.addScriptTag({ content: [bundle].flat()[0].output[0].code })
  const play = page.getByRole('button', { name: '播放视频' })
  await play.locator('img').click()
  assert.deepEqual(await page.evaluate(() => window.received), [['output.mp4', 'video'], 'output.mp4'])
  assert.equal(await page.locator('.history-visual-media:disabled .history-media-state').innerText(), '失败')
  assert.equal(await page.locator('.history-visual-media img').count(), 1)
})
