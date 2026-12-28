import { canvasFileKind } from '../graph/canvasNodePorts.ts'
import type { ResolvedItemRefs } from './storyboard/references'

export type WorkshopImageLabel = { path: string; name: string; role: string }

export function isGeneratedAssetName(raw: string) {
  const value = raw.trim()
  if (!value) return false
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[-_]\d+)?$/i.test(value)) return true
  if (/^[0-9a-f]{20,}$/i.test(value)) return true
  if (/^(?:img|image|task|gen|asset|output|result|upload|file|clip|frame|tmp|temp|shot|canvas)[-_]?[0-9a-f-]{8,}$/i.test(value)) return true
  if (/^\d{8,}$/.test(value)) return true
  return false
}

export function cleanAssetName(raw: string) {
  const value = raw.trim()
  return isGeneratedAssetName(value) ? '' : value
}

export function workshopLabels(refs: ResolvedItemRefs): WorkshopImageLabel[] {
  const labels = refs.matchedSubjects.flatMap(subject => {
    const parts = subject.name.split(' · ')
    const role = parts.length > 1 ? parts.shift()! : '人物'
    const name = parts.join(' · ').trim() || role
    return subject.imagePaths.map(path => ({ path, name, role }))
  })
  for (const path of refs.stylePaths) labels.push({ path, role:'画风', name:'画风' })
  return labels
}

// Count only images, in the order actually submitted by this video node.
export function workshopVideoPrompt(raw: string, labels: WorkshopImageLabel[], paths: string[]) {
  if (!raw.trim() || !labels.length) return raw
  const images = [...new Set(paths.filter(path => canvasFileKind(path) === 'image'))]
  const byName = new Map<string, Set<string>>()
  for (const { name, path } of labels) {
    if (!name.trim()) continue
    const group = byName.get(name) ?? new Set<string>()
    group.add(path)
    byName.set(name, group)
  }
  if (!byName.size) return raw
  const tags = new Map<string, string>()
  for (const [name, group] of byName) {
    tags.set(name, images.flatMap((path, i) => group.has(path) ? ['@图片' + (i + 1)] : []).join('、'))
  }
  // Match longer names first and consume any old numbering in the same pass.
  const names = [...byName.keys()].sort((a,b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'))
  const pattern = new RegExp('(' + names.join('|') + ')(?:[ \\t]*@图(?:片)?\\d+(?:[、,， \\t]*@图(?:片)?\\d+)*)?', 'gu')
  return raw.replace(pattern, (_, name: string) => name + tags.get(name))
}
