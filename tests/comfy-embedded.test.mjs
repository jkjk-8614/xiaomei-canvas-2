import assert from 'node:assert/strict'
import test from 'node:test'
import { build } from 'vite'
import { chromium } from 'playwright-core'

async function openWorkbench(t) {
  const bundle = await build({
    configFile: false, logLevel: 'error',
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, lib: {
      entry: 'tests/comfy-embedded-fixture.js', name: 'comfy', formats: ['iife'],
    } },
  })
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(15000)
  await page.route('http://tauri.localhost/**', route => route.fulfill({
    contentType: 'text/html', body: '<!doctype html><div id="root"></div>',
  }))
  await page.goto('http://tauri.localhost/')
  for (const item of [bundle].flat()[0].output) {
    if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
  }
  await page.waitForFunction(() => window.editorCalls?.at(-1)?.bounds)
  return page
}

test('local models opens from more settings above the editor and supports search, filtering and retry in quick mode', async t => {
  const page = await openWorkbench(t)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('更多设置').click()
  await page.waitForFunction(() => window.editorCalls.at(-1).bounds === null)
  await button('本地模型').click()
  const dialog = page.getByRole('dialog', { name: '本地模型' })
  await dialog.getByText('ae.safetensors', { exact: true }).waitFor()
  await page.waitForFunction(() => window.editorCalls.at(-1).bounds === null)
  await dialog.getByRole('searchbox').fill('z-image')
  assert.equal(await dialog.getByRole('listitem').count(), 1)
  await dialog.getByRole('combobox').selectOption('vae')
  await dialog.getByText('没有匹配的模型').waitFor()
  await button('关闭').click()
  await page.waitForFunction(() => window.editorCalls.at(-1).bounds)
  await button('快捷模式').click()
  await page.evaluate(() => { window.failModels = true })
  await button('更多设置').click()
  await button('本地模型').click()
  await dialog.getByRole('alert').waitFor()
  await page.evaluate(() => { window.failModels = false })
  await button('刷新').click()
  await dialog.getByText('Z-Image.safetensors').waitFor()
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '开始生成', exact: true }).waitFor()
})

test('rename from the workflow item keeps unsaved inputs and handles cancel and failure', async t => {
  const page = await openWorkbench(t)
  const button = name => page.getByRole('button', { name, exact: true })
  await button('快捷模式').click()
  const steps = page.getByRole('spinbutton')
  await steps.fill('16')
  const row = page.getByRole('listitem').filter({ hasText: 'Z-Image' })
  await row.hover()
  const name = page.getByRole('textbox', { name: '工作流名称' })
  await button('重命名「Z-Image」').click()
  await name.fill('   ')
  assert.equal(await button('保存').isDisabled(), true)
  await name.press('Escape')
  await row.hover()
  await button('重命名「Z-Image」').click()
  await name.fill('写入失败')
  await name.press('Enter')
  await page.getByRole('alert').waitFor()
  await name.fill('  商品图  ')
  await name.press('Enter')
  await page.getByRole('listitem').filter({ hasText: '商品图' }).hover()
  await button('重命名「商品图」').waitFor()
  await page.getByRole('heading', { name: '商品图' }).waitFor()
  assert.equal(await steps.inputValue(), '16')
  assert.deepEqual(await page.evaluate(() => window.renameCall), { id: 'a', title: '商品图' })
})

test('ComfyUI opens inside the workbench and survives switching modes', async t => {
  const page = await openWorkbench(t)
  const first = await page.evaluate(() => window.editorCalls.at(-1))
  assert.equal(first.url, 'http://127.0.0.1:8188')
  assert.ok(first.bounds[1] > 0 && first.bounds[3] > 200)
  assert.equal(await page.locator('iframe').count(), 0)
  await page.getByRole('button', { name: '快捷模式', exact: true }).click()
  await page.waitForFunction(() => window.editorCalls.at(-1).bounds === null)
  await page.getByRole('button', { name: '专业界面', exact: true }).click()
  await page.waitForFunction(() => window.editorCalls.at(-1).bounds)
  assert.deepEqual(await page.evaluate(() => window.editorCalls.at(-1)), first)
  assert.equal(page.context().pages().length, 1)
  if (process.env.COMFY_LIVE_TEST) {
    // Exercise the same top-level navigation as the native child webview.
    await page.goto(first.url)
    await page.locator('#graph-canvas').waitFor()
  }
})
