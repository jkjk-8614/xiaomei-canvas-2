import { createElement, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { CanvasAssetLibrary } from '../src/views/canvas/media/CanvasAssetLibrary.tsx'
import { api } from '../src/api.ts'
import { useWorkbench } from '../src/store.ts'

const actionsRef = createRef()
const saved = []
api.getCanvasWorkspace = async () => ({
  folders: ['人物', '风景'].map((title, id) => ({ title, id: String(id), deletedAt: null })),
  canvases: [],
})
api.pickAssetFiles = api.pickImageFiles = async () => ['一.png', '二.png']
api.saveCanvasAsset = async (name, folder, collectionProjectId) => {
  // Allow React to commit the busy state before the simulated disk write completes.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  const id = String(saved.length)
  const item = { id, path: 'C:/canvas-favorites/' + id + '.png', folder, collectionProjectId, name, deletedAt: null }
  saved.push(item)
  return item
}
useWorkbench.setState({
  scanAssets: async () => {},
  refreshAssets: async () => useWorkbench.setState({ assets: [...saved] }),
})
window.dropImage = selector => actionsRef.current.saveImages(['拖入.png'], document.querySelector(selector))
createRoot(document.getElementById('root')).render(createElement(CanvasAssetLibrary, {
  panelRef: createRef(), actionsRef, id: 'sample', dragOver: false,
}))
