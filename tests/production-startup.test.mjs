import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'

test('生产分包加载后主界面正常挂载', async t => {
  const outDir = await mkdtemp(join(tmpdir(), 'xiaomei-startup-'))
  const config = { build: { outDir, copyPublicDir: false }, logLevel: 'error' }
  let server, browser
  t.after(async () => {
    await browser?.close()
    await server?.close()
    await rm(outDir, { recursive: true, force: true })
  })
  await build(config)
  server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0, strictPort: false } })
  const executablePath = chromium.executablePath()
  browser = await chromium.launch(existsSync(executablePath) ? { executablePath } : { channel: 'msedge' })
  const page = await browser.newPage()
  const errors = []
  const scripts = []
  page.on('request', request => {
    if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname)
  })
  page.on('pageerror', error => errors.push(error.stack))
  await page.goto(server.resolvedUrls.local[0])
  assert.deepEqual(errors, [])
  await page.locator('#root').getByText('资产管理', { exact: true }).first().waitFor({ timeout: 10000 })
  await page.getByRole('region', { name: '画布项目' }).waitFor()
  assert.deepEqual(scripts.filter(path => /\/(?:CanvasStage|vision_bundle)-.*\.js$/.test(path)), [])
  assert.deepEqual(errors, [])
})
