import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ReactFlowProvider } from '@xyflow/react'
import { api } from '../src/api'
import { useWorkbench } from '../src/store'
import { DramaNode } from '../src/views/canvas/video/DramaNode'
import { DramaOutput, dramaGraph } from '../src/views/canvas/video/dramaGraph'
import { NODE_CATALOG } from '../src/views/canvas/graph/nodeCatalog'
import { executeWorkflow } from '../src/views/canvas/workflow/canvasWorkflowRun'
import '../src/theme.css'
import '../src/App.css'
import '../src/index.css'
import '../src/views/canvas/CanvasEditor.css'

const providers = [{ id:'own', name:'自有平台', baseUrl:'https://test.invalid', transport:'http', hasKey:true,
  models:['vision-test','seedance2.5'], modelKinds:{'vision-test':'chat','seedance2.5':'video'} }]
useWorkbench.setState({ providers })
window.calls = []
window.runs = []
let seq = 0
Object.assign(api, {
  pickImageFiles: async () => ['ref'+(++seq)+'.png'],
  pickCanvasFiles: async () => ['test.mp4'],
  canvasVideoProbe: async () => ({ durationSeconds:45, fileSizeBytes:200, hasAudio:true }),
  canvasDialoguePauses: async () => [20],
  canvasVideoSheet: async () => ({ path:'frames.jpg', seconds:45, columns:1, times:[0,20] }),
  runCanvasChatStream: async input => {
    window.calls.push(input)
    return { reply:JSON.stringify({summary:'店铺',shots:[1,2].map(i => ({ picture:'场景'+i, lineCount:1, dialogue:'改写' }))}) }
  }
})
async function deliver(id, delivery, signal, report) {
  const graph = dramaGraph(delivery, { x:0, y:0 })
  window.latest = graph
  if (delivery.automatic) await executeWorkflow(graph.nodes,signal,report,async n => { window.runs.push(n.data.kind) })
}
function Fixture({kind}) {
  const [data, set] = useState({ kind, title:NODE_CATALOG.find(n => n.kind===kind).title, connected:{} })
  return h(DramaNode, {id:kind, data:{ ...data, onChange:(_,patch) => set(prev => ({ ...prev,...patch })) }})
}
createRoot(document.getElementById('root')).render(h(ReactFlowProvider, {}, h(DramaOutput, { value:deliver },
  h(Fixture,{kind:'drama_sell'}), h(Fixture,{kind:'drama_remake'}))))
