import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { build } from 'vite'
import { chromium } from 'playwright-core'

test('豆包 CLI 未安装时能打开说明、重试安装并自动检测后登录', async t => {
  const bundle = await build({
    configFile: false, define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'error',
    build: { write: false, lib: { entry: 'tests/web-provider-fixture.js', name: 'fixtureApp', formats: ['iife'] } },
  })
  const browser = await chromium.launch(existsSync(chromium.executablePath())
    ? { executablePath: chromium.executablePath() } : { channel: 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.setContent('<main class="main api-settings-main"></main>')
  for (const item of [bundle].flat()[0].output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
    else if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.evaluate(() => {
    const { api, react, dom, SettingsView } = window.fixture
    let attempts = 0
    Object.assign(api, {
      detectCli: async () => {
        if (attempts < 2) throw '未安装'
        return { version: '2.41.1', environment: '本机', loggedIn: false }
      },
      openExternalUrl: async url => { window.openedUrl = url },
      installDoubaoCli: async () => { if (++attempts === 1) throw '缺少 Node.js' },
      openCliLogin: async kind => { window.loginKind = kind },
    })
    dom.createRoot(document.querySelector('main')).render(react.createElement(SettingsView))
  })
  await page.locator('.api-provider-nav').filter({ hasText: '豆包 CLI' }).click()
  await page.getByText('安装与更新说明 ↗').click()
  assert.equal(await page.evaluate(() => window.openedUrl), 'https://www.npmjs.com/package/@bytedance/doubao-cli')
  const install = page.getByRole('button', { name: '下载安装豆包 CLI' })
  await install.click()
  await page.getByText('缺少 Node.js').waitFor()
  await page.getByText('下载 Node.js ↗').click()
  assert.equal(await page.evaluate(() => window.openedUrl), 'https://nodejs.org/zh-cn/download')
  await install.click()
  await page.getByRole('button', { name: '打开登录窗口' }).click()
  assert.equal(await page.evaluate(() => window.loginKind), 'doubao_cli')
  assert.equal(await install.count(), 0)
})
