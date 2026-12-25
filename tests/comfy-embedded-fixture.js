import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { ComfyView } from '../src/views/comfy/ComfyView.tsx'
import { api } from '../src/api.ts'
import '../src/App.css'

window.isTauri = true
window.editorCalls = []
api.listComfyModels = async () => {
  if (window.failModels) throw new Error('连接失败')
  return { groups: { vae: ['ae.safetensors'], diffusion_models: ['Z-Image.safetensors'] }, skipped: [] }
}
api.displayComfyEditor = async (url, bounds) => { window.editorCalls.push({ url, bounds }) }
api.getAppPreferences = async () => ({})
api.listComfyWorkflows = async () => [{
  id: 'a', title: 'Z-Image', graph: { 1: { class_type: 'KSampler', inputs: { steps: 8 } } },
  formFields: [{ nodeId: '1', input: 'steps', label: '步数' }],
}]
api.renameComfyWorkflow = async (id, title) => {
  if (title === '写入失败') throw new Error('保存失败')
  window.renameCall = { id, title }
}
api.probeComfy = async () => ({ ok: true, detail: 'ready' })
createRoot(document.getElementById('root')).render(createElement(ComfyView))
