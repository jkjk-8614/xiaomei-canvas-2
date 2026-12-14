import assert from 'node:assert/strict'
import test from 'node:test'
import { dismissOnMouseLeave } from '../src/components/dialogLightDismiss.ts'

function openPanel(t, modal = false) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const doc = new EventTarget()
  doc.documentElement = new EventTarget()
  const anchor = { getBoundingClientRect: () => ({ left: 60, right: 140, top: 208, bottom: 234 }) }
  const panel = {
    open: modal,
    ownerDocument: doc,
    getBoundingClientRect: () => ({ left: 0, right: 200, top: 0, bottom: 200 }),
    closest: () => panel,
    close: t.mock.fn(),
    hidePopover: t.mock.fn(),
  }
  const dispose = dismissOnMouseLeave(anchor, panel)
  t.after(dispose)
  const move = (clientY, pointerType = 'mouse') =>
    doc.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 100, clientY, pointerType }))
  return { panel, move, dispose, doc }
}

test('鼠标可在参数按钮和浮层间往返，移出后连续移动不会推迟关闭', t => {
  const { panel, move } = openPanel(t)
  for (const destination of [100, 220]) {
    move(204)
    t.mock.timers.tick(100)
    move(destination)
    t.mock.timers.tick(300)
    assert.equal(panel.hidePopover.mock.callCount(), 0)
  }
  move(300)
  t.mock.timers.tick(150)
  move(350)
  t.mock.timers.tick(50)
  assert.equal(panel.hidePopover.mock.callCount(), 1)
})

test('触屏操作不会关闭参数，关闭面板后不再响应移动或执行旧计时器', t => {
  const { panel, move, dispose } = openPanel(t)
  move(300, 'touch')
  t.mock.timers.tick(300)
  assert.equal(panel.hidePopover.mock.callCount(), 0)
  move(300)
  dispose()
  t.mock.timers.tick(300)
  move(100)
  move(310)
  t.mock.timers.tick(300)
  assert.equal(panel.hidePopover.mock.callCount(), 0)
})

test('移出窗口也能关闭兼容模式的参数对话框', t => {
  const { panel, doc } = openPanel(t, true)
  doc.documentElement.dispatchEvent(Object.assign(new Event('pointerleave'), { pointerType: 'mouse' }))
  t.mock.timers.tick(200)
  assert.equal(panel.close.mock.callCount(), 1)
  assert.equal(panel.hidePopover.mock.callCount(), 0)
})
