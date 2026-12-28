import { HistoryView } from '../src/views/history/HistoryView'
import { createRoot } from 'react-dom/client'
import { api } from '../src/api'
import { useWorkbench } from '../src/store'
import { HistoryMedia } from '../src/views/history/HistoryMedia'

const path = '4k-original.png'
const item = { kind: 'image_task', mediaType: 'image', task: { resultPaths: [path] },
  thumbPath: path, status: 'succeeded', source: 'canvas' }
window.received = []
const url = document.createElement('canvas').toDataURL()
useWorkbench.setState({ historyOpen: true, canvasPreviewCache: { [path]: { url } } })
api.dragHistoryImage = async file => {
  window.received.push([file, !!document.querySelector('.history-visual-media')])
  if (window.failDrag) throw new Error('missing file')
}

export function Drawer() {
  const open = useWorkbench(state => state.historyOpen)
  const toasts = useWorkbench(state => state.toasts)
  return open
    ? <HistoryMedia item={item} selecting={false} onActivate={() => window.received.push('click')} />
    : <output>{toasts.at(-1)?.title}</output>
}

const root = createRoot(document.getElementById('root'))
if (location.search === '?video') {
  api.listChatSessions = async () => []
  api.getCanvasWorkspace = async () => null
  api.listVideoJobs = async () => ['succeeded', 'failed'].map((status, id) => ({
    id, status, imagePaths: [path], groupName: 'video', prompt: status, model: 'test', createdAt: Date.now(),
    resultPath: id ? null : 'output.mp4',
  }))
  api.openCanvasFile = async file => window.received.push(file)
  useWorkbench.setState({ ensureCanvasPreview: async (file, kind) => {
    window.received.push([file, kind])
    useWorkbench.setState({ canvasPreviewCache: { [file]: { url } } })
  } })
  root.render(<HistoryView onClose={() => {}} />)
} else root.render(<Drawer />)
