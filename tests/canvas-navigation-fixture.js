import { collectOutputImages } from '../src/views/canvas/batch/batchOutputs'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { CanvasView } from '../src/views/canvas/CanvasView.tsx'
import { api } from '../src/api.ts'
import { useWorkbench } from '../src/store.ts'
import '../src/theme.css'
import '../src/App.css'
import '../src/index.css'

import { mockIPC, mockWindows } from '@tauri-apps/api/mocks'
import { emit, TauriEvent } from '@tauri-apps/api/event'
if (window.mockClose) {
  window.isTauri = true
  mockWindows('main')
  mockIPC(command => {
    if (command === 'plugin:window|destroy') window.destroyed = true
  }, { shouldMockEvents: true })
  api.protectCanvasImages = async items => items.map(({ path }) => ({ path, missing: false }))
  window.requestClose = () => emit(TauriEvent.WINDOW_CLOSE_REQUESTED)
}
const canvas = document.createElement('canvas')
canvas.width = 600
canvas.height = 1200
const preview = { url: canvas.toDataURL(), width: 600, height: 1200 }
const nodes = window.testNodes ?? Array.from({ length: 81 }, (_, i) => ({
  id: String(i), type: 'uploadNode', data: { path: 'sample.png' },
  position: { x: i % 9 * 600, y: Math.floor(i / 9) * 600 },
}))
if (window.testPreviewLoading === 'long') {
  window.previewReads = []
  window.originalReads = []
  api.readCanvasImagePreview = async (path, edge) => {
    window.previewReads.push({ path, edge })
    if (window.failDetail && edge > 1200) throw new Error('detail unavailable')
    canvas.width = Math.round(edge * 1603 / 39900)
    canvas.height = edge
    return { dataUrl: canvas.toDataURL(), width: 1603, height: 39900 }
  }
  api.readImageDataUrl = async path => {
    window.originalReads.push(path)
    throw new Error('unexpected full-size read')
  }
} else if (window.testPreviewLoading) {
  window.previewReads = []
  window.originalReads = []
  for (const node of nodes) {
    node.position.x += 10000
    node.data.path = node.id + '.png'
  }
  nodes.push({ id: 'large', type: 'uploadNode', data: { path: 'large.png' }, position: { x: 50, y: 50 } })
  const task = { id: 'batch-result', status: 'succeeded', resultPaths: ['batch.png'], referencePaths: [], params: {} }
  nodes.push({
    id: 'batch', type: 'specialistNode', position: { x: 1800, y: 80 },
    data: { kind: 'batch_gen', title: 'Batch', screens: [{ headline: 'One', prompt: 'Test', taskId: task.id }] },
  })
  useWorkbench.setState({ tasks: [task], tasksById: { [task.id]: task } })
  api.readCanvasImagePreview = async (path, edge) => {
    window.previewReads.push({ path, edge })
    if (path.startsWith('failed')) throw new Error('preview unavailable')
    return { dataUrl: preview.url, width: 9480, height: 11283 }
  }
  api.canvasImageSize = async path => path === 'failed-small.png' ? [600, 1200] : [9480, 11283]
  api.readImageDataUrl = async path => {
    window.originalReads.push(path)
    return preview.url
  }
}
window.collectOutputImages = collectOutputImages
window.workbench = useWorkbench
window.api = api
api.updateCanvasGraph = async (_, json) => { window.savedGraph = JSON.parse(json) }
localStorage.setItem('xiaomei-canvas-viewport:test', JSON.stringify({ x: 10, y: 60, zoom: window.testZoom ?? 1 }))
useWorkbench.setState({
  tab: 'canvas', canvasPreviewCache: { 'sample.png': preview, 'second.png': preview },
  requestedCanvas: { id: 'test', title: 'Test', graphJson: JSON.stringify({ nodes, edges: window.testEdges ?? [] }) },
})
createRoot(document.getElementById('root')).render(createElement(CanvasView))
