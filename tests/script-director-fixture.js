import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { ReactFlowProvider } from '@xyflow/react'
import { api } from '../src/api'
import { useWorkbench } from '../src/store'
import { CanvasMultiTableCard } from '../src/views/canvas/graph/CanvasMultiTable'
import { createScriptTable } from '../src/views/canvas/graph/multiTableModel'
import '../src/theme.css'
import '../src/App.css'
import '../src/index.css'

useWorkbench.setState({ ensureCanvasPreview: async () => {}, providers: [{
  id: 'test', name: 'Test', transport: 'http', hasKey: true, models: ['gemini-4-argon'],
  modelKinds: { 'gemini-4-argon': 'chat' },
}] })
window.requests = []
window.patches = []
api.runCanvasChatStream = ({ runId, userPrompt, systemPrompt, imagePaths }) => new Promise(resolve => {
  window.requests.push({ runId, userPrompt, systemPrompt, imagePaths, resolve })
})
api.cancelCanvasChat = async id => { window.cancelled = id; return true }
const data = window.directorData = {
  table: createScriptTable(), upstreamText: '日出', imagePaths: [], connected: {},
  onEnsureUpstream: () => window.ready ? data : new Promise(resolve => {
    window.release = () => resolve(data)
  }),
}
const card = createElement(CanvasMultiTableCard, {
  data, title: '多维表格', table: data.table, upstreamText: data.upstreamText, files: [],
  patch: value => window.patches.push(value),
})
createRoot(document.getElementById('root')).render(createElement(ReactFlowProvider, null, card))
