import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { api } from '../src/api.ts'
import { tasksStatePatch, useWorkbench } from '../src/store.ts'
import { HistoryView } from '../src/views/HistoryView.tsx'
import { AssetsView } from '../src/views/AssetsView.tsx'
import { GenerateView } from '../src/views/GenerateView.tsx'
import { trackOpenCanvas } from '../src/views/assetWorkspaceIndex.ts'

const root = createRoot(document.getElementById('root'))
window.app = {
  api, store: useWorkbench, tasksStatePatch, trackOpenCanvas,
  show(page) {
    root.render(createElement({ history: HistoryView, assets: AssetsView, generate: GenerateView }[page]))
  },
}
api.listVideoJobs = api.listChatSessions = async () => []
api.getCanvasWorkspace = async () => ({ folders: [], canvases: [] })
useWorkbench.setState({ scanAssets: async () => {} })
