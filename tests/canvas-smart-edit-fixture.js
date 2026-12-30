import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/theme.css'
import { CanvasSmartEdit } from '../src/views/canvas/images/CanvasSmartEdit'
import { useWorkbench } from '../src/store'

useWorkbench.setState({ providers: [{
  id: 'fixture', transport: 'http', name: '测试', hasKey: true,
  models: ['gpt-image-2'], modelKinds: { 'gpt-image-2': 'image' },
}] })

const source = document.createElement('canvas')
source.width = 300
source.height = 400
const ctx = source.getContext('2d')
ctx.fillStyle = '#deab76'
ctx.fillRect(0, 0, source.width, source.height)
createRoot(document.querySelector('#root')).render(createElement(CanvasSmartEdit, {
  sourceUrl: source.toDataURL(),
  onClose() {},
  async onSubmit(options) { window.edited = options },
}))
