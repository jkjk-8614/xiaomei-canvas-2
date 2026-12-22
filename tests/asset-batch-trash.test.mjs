import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('batch trash keeps management active until explicitly finished', async t => {
  const bundle = await build({
    configFile: false, logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: {
      entry: 'tests/asset-batch-trash-fixture.js', name: 'batchTrash', formats: ['iife'],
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
  const button = name => page.getByRole('button', { name, exact: true })
  const trash = page.locator('.am-batch-actions').getByRole('button', { name: '移入回收站' })
  await button('批量管理').click()
  const checks = page.locator('.am-card-checkbox input')
  await checks.first().check()
  await checks.nth(1).check()
  page.once('dialog', d => d.dismiss())
  await trash.click()
  assert.equal(await page.locator('.am-card-checkbox input:checked').count(), 2)
  for (const remaining of [2, 1]) {
    page.once('dialog', d => d.accept())
    await trash.click()
    await page.locator('.am-asset-card').nth(remaining).waitFor({ state: 'detached' })
    assert.equal(await checks.count(), remaining)
    assert.equal(await trash.isDisabled(), true)
    await checks.first().check()
  }
  await button('完成管理').click()
  assert.equal(await checks.count(), 0)
})
