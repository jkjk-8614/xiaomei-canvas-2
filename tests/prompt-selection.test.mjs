import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('Prompt cards switch details on click and keep selection when reordered', async t => {
  const bundle = await build({
    configFile: false, logLevel: 'error', define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: { entry: 'tests/prompt-selection-fixture.js', name: 'promptFixture', formats: ['iife'] } },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(4000)
  await page.route('http://prompts.local/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><div id="root"></div>',
  }))
  await page.goto('http://prompts.local/')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }

  async function selectCard(selector, detail, index) {
    const card = page.locator(selector).nth(index)
    const title = await card.locator('strong').innerText()
    await card.click()
    assert.equal(await card.getAttribute('aria-pressed'), 'true')
    assert.equal(await page.locator(detail).innerText(), title)
    return title
  }

  const detail = '.cpl-detail-head h3'
  await selectCard('.cpl-card-main', detail, 1)
  const selected = await selectCard('.cpl-card-main', detail, 2)
  const cards = page.locator('.cpl-card-main')
  const first = await cards.first().boundingBox()
  const second = await cards.nth(1).boundingBox()
  const moved = await cards.first().locator('strong').innerText()
  await page.mouse.move(first.x + 20, first.y + 15)
  await page.mouse.down()
  await page.mouse.move(second.x + 20, second.y + second.height - 5, { steps: 8 })
  await page.mouse.up()
  assert.equal(await cards.nth(1).locator('strong').innerText(), moved)
  assert.equal(await page.locator(detail).innerText(), selected)
  await selectCard('.cpl-card-main', detail, 0)

  await page.evaluate(() => window.showChat())
  await page.getByText('提示词助手', { exact: true }).click()
  await selectCard('.canvas-chat-template-card-main', '.canvas-chat-template-detail header strong', 1)
})
