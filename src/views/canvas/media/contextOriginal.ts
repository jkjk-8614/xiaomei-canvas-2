import { api } from '../../../api'
import { useWorkbench } from '../../../store'

// Native WebView2 image copy reads the target <img> source. Canvas nodes show
// cached previews, so resolve the original file before the native menu copies it.
const contextOriginals = new Map<string, string>()
const pendingContextOriginals = new Map<string, Promise<string>>()
export function cachedContextOriginal(path: string) {
  const original = contextOriginals.get(path) ?? useWorkbench.getState().imageCache[path]
  if (original) {
    contextOriginals.delete(path)
    contextOriginals.set(path, original)
    if (contextOriginals.size > 8) contextOriginals.delete(contextOriginals.keys().next().value!)
  }
  return original
}
export function loadContextOriginal(path: string) {
  const original = cachedContextOriginal(path)
  if (original) return Promise.resolve(original)
  const pending = pendingContextOriginals.get(path)
  if (pending) return pending
  const task = api.canvasOriginalUrl(path).then(url => {
    contextOriginals.set(path, url)
    if (contextOriginals.size > 8) contextOriginals.delete(contextOriginals.keys().next().value!)
    return url
  }).finally(() => pendingContextOriginals.delete(path))
  pendingContextOriginals.set(path, task)
  return task
}
