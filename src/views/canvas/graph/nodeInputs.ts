import { type Edge, type Node, type XYPosition } from '@xyflow/react'
import { useWorkbench } from '../../../store'
import { type CanvasSelectionMedia } from './CanvasNodeTools'
import { canvasFileKind, canvasPorts, canvasUploadImages, canvasUploadItems, fileName, portType } from './canvasNodePorts'

export function comfyCanvasNode(workflow: { id: string; title: string }, position: XYPosition): Node {
  return { id: crypto.randomUUID(), type: 'specialistNode', position,
    data: { kind: 'comfy_flow', title: workflow.title, workflowId: workflow.id } }
}

export function isTextInput(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable ||
    Boolean(target.closest('textarea, input:not([type=range]), select, [contenteditable=true]')))
}

export function canvasAcceptsGlobalInput(stage: HTMLElement | null) {
  const { tab, historyOpen } = useWorkbench.getState()
  return tab === 'canvas' && !historyOpen && !document.querySelector('.canvas-codex[open]') && Boolean(stage && !stage.closest('[hidden]'))
}

export function replaceUploadData(node: Node, path: string, label = fileName(path)): Node['data'] {
  return { ...node.data, path, label, importedMedia: undefined, uploadImages: undefined, uploadSelection: undefined, uploadFolded: undefined }
}

export function pruneUploadEdges(edges: Edge[], id: string, { inputs, outputs }: ReturnType<typeof canvasPorts>) {
  return edges.filter(edge => {
    if (edge.source === id && edge.sourceHandle !== 'archive' && !outputs.some(output => output === portType(edge.sourceHandle ?? 'image'))) return false
    return edge.target !== id || edge.targetHandle === 'archive' || inputs.includes(edge.targetHandle ?? 'image')
  })
}

export function isBatchLoopTarget(node: Node | undefined) {
  return node?.type === 'paintNode' || node?.type === 'generatorNode'
    || (node?.type === 'uploadNode' && node.data.batchLoopOutput === true)
}

export function acceptsReferenceFile(path: string, media: CanvasSelectionMedia) {
  const kind = canvasFileKind(path)
  if (media === 'media') return kind !== 'file'
  if (media === 'image-or-video') return kind === 'image' || kind === 'video'
  return kind === media
}

export function selectableCanvasPaths(node: Node, images: ReadonlyMap<string, string[]>, media: CanvasSelectionMedia) {
  const upload = node.type === 'uploadNode' || node.type === 'assetNode'
  const hasAsyncUpload = Boolean(node.data.cloneBatch || node.data.retouchTask)
  if (media === 'audio') {
    if (upload) return canvasUploadItems(node.data).map(item => item.path).filter(path => acceptsReferenceFile(path, media))
    const path = node.data.resultPath ?? node.data.path
    return typeof path === 'string' && acceptsReferenceFile(path, media) ? [path] : []
  }
  if (upload && media === 'media') {
    const items = canvasUploadItems(node.data).map(item => item.path).filter(path => acceptsReferenceFile(path, media))
    if (items.length || !hasAsyncUpload) return items
  }
  const uploaded = upload ? canvasUploadImages(node.data).map(item => item.path) : []
  const imagePaths = media === 'video' ? [] : upload && (uploaded.length || !hasAsyncUpload) ? uploaded : images.get(node.id) ?? []
  if (media === 'image') return imagePaths
  if (upload) return [...imagePaths, ...canvasUploadItems(node.data).filter(item => canvasFileKind(item.path) === 'video').map(item => item.path)]
  const path = node.data.resultPath ?? node.data.path
  return typeof path === 'string' && canvasFileKind(path) !== 'image' && acceptsReferenceFile(path, media) ? [...imagePaths, path] : imagePaths
}
