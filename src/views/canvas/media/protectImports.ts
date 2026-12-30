import { api } from '../../../api'
import { canvasFileKind, fileName } from '../graph/canvasNodePorts'

export async function protectImports(paths: string[]) {
  const images = [...new Set(paths.filter(path => canvasFileKind(path) === 'image'))]
  if (!images.length) return paths
  const copies = await api.protectCanvasImages(images.map(path => ({ path })))
  const saved = new Map(images.map((path, i) => {
    const copy = copies[i]
    if (!copy?.path) throw new Error(`${fileName(path)} · ${copy?.error ?? '无法保存画布副本'}`)
    return [path, copy.path]
  }))
  return paths.map(path => saved.get(path) ?? path)
}
