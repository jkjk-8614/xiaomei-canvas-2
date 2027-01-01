import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { api } from '../src/api.ts'
import { tasksStatePatch, useWorkbench } from '../src/store.ts'
import { DeepSeekView } from '../src/views/deepseek/DeepSeekView.tsx'
import { HistoryView } from '../src/views/history/HistoryView.tsx'
import { AssetsView } from '../src/views/assets/AssetsView.tsx'
import { AssetPicker } from '../src/views/retouch/LayerControls.tsx'
import { GenerateView } from '../src/views/generate/GenerateView.tsx'
import { trackOpenCanvas } from '../src/views/assets/assetWorkspaceIndex.ts'

const root = createRoot(document.getElementById('root'))
window.app = {
  api, store: useWorkbench, tasksStatePatch, trackOpenCanvas,
  showLayerPicker() {
    root.render(createElement(AssetPicker, { onPick: path => { window.picked = path } }))
  },
  show(page) {
    root.render(createElement({ history: HistoryView, deepseek: DeepSeekView, assets: AssetsView, generate: GenerateView }[page], { onClose: useWorkbench.getState().closeHistory }))
  },
}
api.listVideoJobs = api.listChatSessions = async () => []
api.getCanvasWorkspace = async () => ({ folders: [], canvases: [] })
useWorkbench.setState({ scanAssets: async () => {} })
