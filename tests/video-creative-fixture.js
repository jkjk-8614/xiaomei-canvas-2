import { createElement as h, useEffect, useReducer } from 'react'
import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import { ReactFlowProvider } from '@xyflow/react'
import { api } from '../src/api'
import { useWorkbench } from '../src/store'
import { DubNode } from '../src/views/canvas/video/DubNode'
import { LongRemixNode } from '../src/views/canvas/video/LongRemixNode'
import { ChatNodeCard } from '../src/views/canvas/chat/ChatNodeCard'
import { mediaInputSignature } from '../src/views/canvas/video/mediaInputs'
import { selectableCanvasPaths } from '../src/views/canvas/graph/nodeInputs'
import { readCanvasGraph, serializeCanvasGraph } from '../src/views/canvas/graph/serialization'
import { NODE_CATALOG } from '../src/views/canvas/graph/nodeCatalog'
import { useNodeExecution } from '../src/views/canvas/stage/useNodeExecution'
import { useUpstreamInputs } from '../src/views/canvas/stage/useUpstreamInputs'
import { creativeDefaults, creativeKinds } from '../src/views/canvas/video/videoCreative'
import '../src/theme.css'
import '../src/App.css'
import '../src/index.css'
import '../src/views/canvas/CanvasEditor.css'

const providers = [{ id: 'own', name: '自有接口', transport: 'http', baseUrl: 'https://test.invalid', hasKey: true,
  models: ['vision-test', 'image-test'], modelKinds: { 'vision-test': 'chat', 'image-test': 'image' } }]
useWorkbench.setState({ providers })
const graph = window.graph = { edges: [], nodes: creativeKinds.map((kind, i) => {
  const entry = NODE_CATALOG.find(item => item.kind === kind)
  return { id: kind, type: entry.engineType, position: { x: 0, y: i * 800 },
    data: { title: entry.title, creativeKind: kind, creative: { ...creativeDefaults }, userPrompt: '', outputText: '',
      downstreamMode: i ? 'text_and_image' : 'text_only' } }
}) }
graph.nodes.push({ id: 'long', type: 'specialistNode', position: { x: 0, y: 4000 }, data: { title: '长视频复刻', kind: 'long_remix' } })
graph.nodes.push({ id: 'dub', type: 'specialistNode', position: { x: 0, y: 5000 }, data: { title: '视频配音', kind: 'video_dub' } })
window.selectable = (node, media) => selectableCanvasPaths(node, new Map(), media)
window.signature = mediaInputSignature
window.runners = new Map()
window.reloadGraph = () => readCanvasGraph(serializeCanvasGraph(graph.nodes, graph.edges))
window.media = []
api.canvasMediaModels = async () => ['gpt-4o-mini-tts', 'tts-1', 'whisper-1', 'speech-2.8-hd', 'runware/controlnet-preprocess-depth', 'vision-test'].map(id => ({ id }))
api.canvasProcessVideo = async input => {
  window.media.push(input)
  return input.operation === 'transcribe' ? '台词' : input.operation + '.mp4'
}
const requests = window.requests = []
const reply = async input => { requests.push(input); return { reply: '分镜稿 ' + requests.length } }
Object.assign(api, {
  canvasVideoProbe: async path => ({ path, width: 1920, height: 1080, durationSeconds: 45 }),
  canvasVideoCuts: async () => [0, 20, 45],
  canvasVideoSegment: async (_, times, mode) => mode + '-' + times.join('-') + (mode === 'still' ? '.jpg' : '.mp4'),
  createTask: async input => { window.editTask = input; return { id: 'redraw' } },
  getTask: async () => ({ status: 'succeeded', resultPaths: ['edit.png'] }),
  pickCanvasFiles: async () => ['demo.mp4'],
  pickImageFiles: async () => ['product.png'],
  canvasVideoSheet: async () => ({ path: 'sheet.jpg', times: [0, 1], seconds: 2, columns: 2 }),
  runCanvasChatStream: reply, runCanvasVideoBreakdownStream: reply,
})
const ref = current => ({ current })
window.paintApi = api
const options = { workflowRunners: window.runners, setMountWorkflow() {}, providers, graphRef: ref(graph), activeCodexRun: ref(null), runningNodes: ref(new Set()),
  imageProviders: providers, refreshTasks: useWorkbench.getState().refreshTasks,
  imagePathsByNodeRef: ref(new Map()), taskByIdRef: ref(new Map()), chatStreamBuffersRef: ref(new Map()),
  activeChatRunIdsRef: ref(new Map()), runningNodePromises: ref(new Map()), recordEdit() {}, pushToast() {},
  setNodes(fn) { graph.nodes = fn(graph.nodes) }, setEdges(fn) { graph.edges = fn(graph.edges) } }
function App() {
  const [, redraw] = useReducer(n => n + 1, 0)
  const patchNodeData = (id, patch) => {
    const node = graph.nodes.find(n => n.id === id)
    if (!node) return
    node.data = { ...node.data, ...(typeof patch === 'function' ? patch(node.data) : patch) }
    redraw()
  }
  const inputs = useUpstreamInputs({ ...options, patchNodeData })
  const actions = useNodeExecution({ ...options, patchNodeData, ...inputs })
  useEffect(() => {
    window.upstream = inputs.collectUpstreamForNode
    window.patchNodeData = patchNodeData
    window.ensure = actions.ensureUpstreamExecuted
    window.paint = actions.runPaintNode
    window.prepare = actions.ensureUpstreamForInteractiveNode
  }, [inputs, actions])
  return graph.nodes.slice(0, creativeKinds.length + 2).map(n =>
    h(n.id === 'dub' ? DubNode : n.id === 'long' ? LongRemixNode : ChatNodeCard, { key: n.id, id: n.id, data: { ...n.data, connected: inputs.collectUpstreamForNode(n.id).connected,
      onEnsureUpstream: () => actions.ensureUpstreamForInteractiveNode(n.id), onDub: actions.executeDubOnly,
      onRunChat: actions.runChatNode, onExpandRemix: actions.expandRemix, onChange: patchNodeData, onSpawnVideoFromCreative: actions.spawnVideoFromCreative } }))
}
createRoot(document.getElementById('root')).render(h(ReactFlowProvider, {}, h(App)))
