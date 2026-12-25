import assert from 'node:assert/strict'
import test from 'node:test'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'

test('canvas batch selection checks crossed cards once and preserves single clicks', async t => {
  const server = await createServer({
    cacheDir: 'node_modules/.vite-tests/canvas-workspace-selection',
    plugins: [{
      name: 'workspace-test',
      resolveId(id) { if (id === '/fixture.js') return id },
      load(id) {
        if (id === '/fixture.js') return `
          import { createElement } from 'react'
          import { createRoot } from 'react-dom/client'
          export { createElement, createRoot }
        `
      },
    }],
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
  })
  await server.listen()
  t.after(() => server.close())
  const browser = await chromium.launch(existsSync(chromium.executablePath())
    ? { executablePath: chromium.executablePath() } : { channel: 'msedge' })
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  await page.route('**/fixture.html', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }))
  await page.goto(server.resolvedUrls.local[0] + 'fixture.html')
  await page.evaluate(async () => {
    const { createElement, createRoot } = await import('/fixture.js')
    const { api } = await import('/src/api.ts')
    const { CanvasWorkspace } = await import('/src/views/canvas/CanvasWorkspace.tsx')
    api.getCanvasWorkspace = async () => ({
      folders: [{ id: 'default', title: 'Project', deletedAt: null }],
      canvases: Array.from({ length: 6 }, (_, i) => ({
        id: String(i), folderId: 'default', title: 'Test ' + i, graphJson: '{}', updatedAt: 1, deletedAt: null,
      })),
    })
    createRoot(document.querySelector('main')).render(createElement(CanvasWorkspace, { folderId: 'default' }))
  })
  await page.getByText('批量删除', { exact: true }).click()
  const cards = page.locator('.workspace-selectable')
  const checked = page.locator('.workspace-selectable input:checked')
  const move = async i => {
    const box = await cards.nth(i).boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  }
  await move(0)
  await page.mouse.down()
  await move(3)
  assert.equal(await checked.count(), 4)
  await move(0)
  await page.mouse.up()
  await move(4)
  assert.equal(await checked.count(), 4)
  await cards.nth(1).click()
  assert.equal(await checked.count(), 3)
  await cards.nth(1).locator('input').click()
  assert.equal(await checked.count(), 4)
  await move(3)
  await page.mouse.down({ button: 'right' })
  await move(4)
  await page.mouse.up({ button: 'right' })
  assert.equal(await checked.count(), 4)
})
