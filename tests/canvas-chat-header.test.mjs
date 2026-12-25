import { test } from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'vite'
import { chromium } from 'playwright-core'

let cachedBundle
async function getBundle() {
  if (!cachedBundle) {
    cachedBundle = await build({
      configFile: false,
      define: { 'process.env.NODE_ENV': '"production"' },
      logLevel: 'error',
      build: {
        write: false,
        lib: {
          entry: 'tests/canvas-navigation-fixture.js',
          name: 'navigation',
          formats: ['iife'],
        },
      },
    })
  }
  return cachedBundle
}

async function openChatCanvas(t, { nodes, zoom = 1, fallbackPopover = false }) {
  const bundle = await getBundle()
  const browser = await chromium.launch({ executablePath: chromium.executablePath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(5000)
  await page.route('https://canvas.local/**', route => route.fulfill({
    contentType: 'text/html',
    body: '<!doctype html><html data-theme="dark"><body><div id="root" style="height:100vh"></div></body></html>',
  }))
  await page.addInitScript(({ testNodes, testZoom, fallback }) => {
    window.testNodes = testNodes
    window.testEdges = []
    window.testZoom = testZoom
    if (fallback) {
      delete HTMLElement.prototype.showPopover
      delete HTMLElement.prototype.hidePopover
      delete HTMLElement.prototype.togglePopover
    }
  }, { testNodes: nodes, testZoom: zoom, fallback: fallbackPopover })
  await page.goto('https://canvas.local/')
  const output = [bundle].flat()[0].output
  for (const item of output) {
    if (item.fileName.endsWith('.css')) await page.addStyleTag({ content: item.source })
  }
  await page.addStyleTag({ content: '.canvas-view-host, .canvas-fullscreen, .canvas-stage-full { height: 100vh; width: 100vw; }' })
  for (const item of output) {
    if (item.type === 'chunk') await page.addScriptTag({ content: item.code })
  }
  await page.waitForSelector('.chat-node-card')
  return page
}

test('智能对话节点生成后顶栏不溢出、不竖折标题，且对话设置浮层以 dialog 锚定展示', async t => {
  const page = await openChatCanvas(t, {
    nodes: [
      {
        id: 'done',
        type: 'chatNode',
        position: { x: 40, y: 40 },
        data: {
          title: '智能对话',
          outputText: '生成结果',
          chatRun: { status: 'succeeded', seconds: 9 },
        },
      },
      {
        id: 'long-wait',
        type: 'chatNode',
        position: { x: 520, y: 40 },
        data: {
          title: '智能对话',
          running: true,
          chatStartedAt: Date.now() - 12000,
          upstreamWaitingLabel: '等待上游「电商主图提示词生成专家节点」完成',
        },
      },
      {
        id: 'min-width',
        type: 'chatNode',
        position: { x: 1000, y: 40 },
        width: 360,
        height: 460,
        data: {
          title: '智能对话',
          cardSized: true,
          multiTurn: true,
          turns: [{ id: 't1', userPrompt: 'hi', reply: 'hello', model: 'gpt-5', seconds: 3 }],
          chatRun: { status: 'succeeded', seconds: 125 },
        },
      },
    ],
  })

  const metrics = await page.evaluate(() =>
    [...document.querySelectorAll('.chat-node-card')].map(card => {
      const id = card.closest('.react-flow__node')?.getAttribute('data-id')
      const hdr = card.querySelector('.nx-node-header')
      const left = card.querySelector('.chat-header-left')
      const right = card.querySelector('.chat-header-right')
      const heading = card.querySelector('.canvas-chat-heading')
      const pop = card.querySelector('.chat-params-popover')
      const cr = card.getBoundingClientRect()
      const hr = hdr.getBoundingClientRect()
      const lr = left.getBoundingClientRect()
      const rr = right.getBoundingClientRect()
      const hgr = heading.getBoundingClientRect()
      const sameRow = Math.abs(lr.top - rr.top) < Math.min(lr.height, rr.height)
      return {
        id,
        popTag: pop?.tagName ?? null,
        popDisplay: pop ? getComputedStyle(pop).display : null,
        hdrOverflowRight: Math.round(Math.max(hr.right, rr.right) - cr.right),
        headingHeight: Math.round(hgr.height),
        overlap: sameRow ? Math.max(0, Math.round(lr.right - rr.left)) : 0,
      }
    }),
  )

  for (const item of metrics) {
    assert.ok(item.hdrOverflowRight <= 0, `${item.id} 顶栏不得超出节点右边框 (${item.hdrOverflowRight}px)`)
    assert.ok(item.headingHeight <= 26, `${item.id} 标题不得被压成竖排 (${item.headingHeight}px)`)
    assert.equal(item.overlap, 0, `${item.id} 顶栏左右区域不得重叠`)
    if (item.popTag !== null) {
      assert.equal(item.popTag, 'DIALOG', `${item.id} 对话设置弹层应为 <dialog>`)
      assert.equal(item.popDisplay, 'none', `${item.id} 对话设置弹层默认必须隐藏`)
    }
  }

  const trigger = page.locator('.react-flow__node[data-id="done"] .chat-icon-btn')
  await trigger.click()
  const opened = await page.evaluate(() => {
    const card = document.querySelector('.react-flow__node[data-id="done"] .chat-node-card')
    const pop = card.querySelector('.chat-params-popover')
    const btn = card.querySelector('.chat-icon-btn')
    const cr = card.getBoundingClientRect()
    const pr = pop.getBoundingClientRect()
    const br = btn.getBoundingClientRect()
    return {
      isOpen: pop.matches(':popover-open'),
      insideCardHorizontal: pr.left >= cr.left && pr.right <= cr.right,
      belowTrigger: pr.top >= br.bottom,
    }
  })
  assert.equal(opened.isOpen, true)
  assert.equal(opened.insideCardHorizontal, true, '100% 缩放下弹层应保持在节点水平范围内')
  assert.equal(opened.belowTrigger, true, '弹层应在触发按钮下方展开')

  await page.locator('.react-flow__node[data-id="done"] .chat-params-close').click()
  const closedState = await page.evaluate(() => {
    const card = document.querySelector('.react-flow__node[data-id="done"] .chat-node-card')
    const pop = card.querySelector('.chat-params-popover')
    const btn = card.querySelector('.chat-icon-btn')
    return {
      isOpen: pop.matches(':popover-open'),
      focusReturned: document.activeElement === btn,
    }
  })
  assert.equal(closedState.isOpen, false)
  assert.equal(closedState.focusReturned, true, '关闭弹层后焦点应返回设置按钮')
})

test('不支持 showPopover 的环境中对话设置弹层仍默认隐藏且可降级以 showModal 打开', async t => {
  const page = await openChatCanvas(t, {
    fallbackPopover: true,
    nodes: [
      {
        id: 'fallback-done',
        type: 'chatNode',
        position: { x: 60, y: 60 },
        data: {
          title: '智能对话',
          outputText: '生成结果',
          chatRun: { status: 'succeeded', seconds: 9 },
        },
      },
    ],
  })

  const initial = await page.evaluate(() => {
    const card = document.querySelector('.chat-node-card')
    const hdr = card.querySelector('.nx-node-header')
    const pop = card.querySelector('.chat-params-popover')
    const cr = card.getBoundingClientRect()
    const hr = hdr.getBoundingClientRect()
    return {
      popDisplay: getComputedStyle(pop).display,
      hdrHeight: Math.round(hr.height),
      hdrOverflowRight: Math.round(hr.right - cr.right),
    }
  })
  assert.equal(initial.popDisplay, 'none', '无原生 Popover 支持时弹层不得暴露在文档流中')
  assert.ok(initial.hdrHeight <= 50, `顶栏高度不应被弹层撑开 (${initial.hdrHeight}px)`)
  assert.ok(initial.hdrOverflowRight <= 0, '顶栏不得超出节点右边框')

  await page.locator('.chat-icon-btn').click()
  const modalOpen = await page.evaluate(() => {
    const pop = document.querySelector('.chat-params-popover')
    return { open: pop.open, display: getComputedStyle(pop).display }
  })
  assert.equal(modalOpen.open, true)
  assert.equal(modalOpen.display, 'flex')

  await page.locator('.chat-params-close').click()
  const modalClosed = await page.evaluate(() => {
    const pop = document.querySelector('.chat-params-popover')
    return { open: pop.open, display: getComputedStyle(pop).display }
  })
  assert.equal(modalClosed.open, false)
  assert.equal(modalClosed.display, 'none')
})
