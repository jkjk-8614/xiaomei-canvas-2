import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { build } from 'vite'

const fixture = `
  import React from 'react'
  import { createRoot } from 'react-dom/client'
  import { mockIPC } from '@tauri-apps/api/mocks'
  import { CanvasCodex } from '/src/views/canvas/assistant/CanvasCodex.tsx'
  window.calls = []
  window.isTauri = true
  mockIPC((cmd, args) => {
    if (cmd === 'canvas_codex_history') return { active:'a', chats:[], messages:[], draft:'相框' }
    if (cmd === 'read_image_data_url') return document.createElement('canvas').toDataURL()
    if (args?.action === 'predict') {
      window.calls.push([args.text, args.images.length])
      args.channel.onmessage({type:'prediction', id:args.predictionId, text:args.text + '图'})
    }
  })
  const paths = Array.from({length:window.count}, (_,i) => i+'.png')
  createRoot(document.querySelector('main')).render(React.createElement(CanvasCodex, {
    id:'test', title:'test', selectedImages:paths.length ? [{ nodeId:'n', paths }] : []
  }))
`
const { output } = await build({
  configFile: false,
  logLevel: 'error',
  plugins: [{
    name: 'codex-test',
    resolveId: id => id === 'fixture' ? id : null,
    load: id => id === 'fixture' ? fixture : null,
  }],
  build: { write: false, rolldownOptions: { input: 'fixture' } },
})
const browser = await chromium.launch({ channel: 'chromium', timeout: 6000 })
try {
  for (const count of [3, 0]) {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    page.on('pageerror', console.error)
    await page.route('http://localhost/', route => route.fulfill({
      contentType: 'text/html',
      body: '<main class="canvas-fullscreen"></main>',
    }))
    await page.goto('http://localhost/')
    await page.evaluate(n => { window.count = n }, count)
    await page.addScriptTag({ type:'module', content:output.find(chunk => chunk.isEntry).code })
    await page.locator('.top-pill-btn').click()
    const input = page.locator('.xm-codex-editor textarea')
    const hint = page.locator('.xm-codex-prediction kbd')
    await hint.waitFor()
    for (let i = 1; i <= 2; i++) {
      await page.keyboard.press('Tab')
      await hint.waitFor()
      assert.equal(await input.inputValue(), '相框' + '图'.repeat(i))
    }
    await page.keyboard.press('Escape')
    await hint.waitFor({ state:'detached' })
    assert.deepEqual(await page.evaluate(() => window.calls), ['相框','相框图','相框图图'].map(t => [t,count]))
    await page.close()
  }
} finally {
  await browser.close()
}
