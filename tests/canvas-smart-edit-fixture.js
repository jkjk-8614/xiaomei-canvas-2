import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import '../src/theme.css'
import { CanvasSmartEdit } from '../src/views/canvas/images/CanvasSmartEdit'

const source = document.createElement('canvas')
source.width = 300
source.height = 400
const ctx = source.getContext('2d')
ctx.fillStyle = '#deab76'
ctx.fillRect(0, 0, source.width, source.height)
createRoot(document.querySelector('#root')).render(createElement(CanvasSmartEdit, {
  sourceUrl: source.toDataURL(),
  onClose() {},
  async onSubmit() {},
}))
