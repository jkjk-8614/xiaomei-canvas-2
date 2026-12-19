import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { CanvasView } from '../src/views/CanvasView.tsx'
import { useWorkbench } from '../src/store.ts'
import '../src/theme.css'
import '../src/App.css'
import '../src/index.css'

const canvas = document.createElement('canvas')
canvas.width = 600
canvas.height = 1200
const preview = { url: canvas.toDataURL(), width: 600, height: 1200 }
const nodes = Array.from({ length: 81 }, (_, i) => ({
  id: String(i), type: 'uploadNode', data: { path: 'sample.png' },
  position: { x: i % 9 * 600, y: Math.floor(i / 9) * 600 },
}))
localStorage.setItem('xiaomei-canvas-viewport:test', JSON.stringify({ x: 10, y: 60, zoom: 1 }))
useWorkbench.setState({
  tab: 'canvas', canvasPreviewCache: { 'sample.png': preview },
  requestedCanvas: { id: 'test', title: 'Test', graphJson: JSON.stringify({ nodes, edges: [] }) },
})
createRoot(document.getElementById('root')).render(createElement(CanvasView))
