import type { Edge, Node } from '@xyflow/react'
import { canvasNodePosition } from './geometry.ts'

const layouts = [
  { top: -180, gap: 56, sizes: [{ width: 252, height: 448 }, { width: 512, height: 288 }] },
  { top: -132, gap: 40, sizes: [{ width: 180, height: 320 }, { width: 352, height: 198 }] },
]

function beside(source: Node, nodes: Node[], slot: 0 | 1, sibling?: Node) {
  const origin = canvasNodePosition(source, nodes)
  const left = origin.x + (source.measured?.width ?? source.width ?? 420) + 110
  const obstacles = nodes.filter(n => !n.hidden && !n.parentId && n.id !== source.id).map(n => ({
    ...n.position,
    width: n.measured?.width ?? n.width ?? (parseFloat(String(n.style?.width)) || 520),
    height: n.measured?.height ?? n.height ?? (parseFloat(String(n.style?.height)) || 520),
  }))
  // Keep each output beside its owner. Try a smaller pair before moving to the next column.
  const choices = sibling ? [layouts[sibling.data.characterCompact ? 1 : 0]] : layouts
  const candidates = choices.map(layout => {
    const [face, views] = layout.sizes
    const offset = face.height + layout.gap
    const y = sibling
      ? canvasNodePosition(sibling, nodes).y + (slot === 0 ? -offset : (sibling.measured?.height ?? sibling.height ?? face.height) + layout.gap)
      : origin.y + layout.top
    const box = sibling ? layout.sizes[slot] : { width: views.width, height: offset + views.height }
    let x = sibling ? Math.max(left, canvasNodePosition(sibling, nodes).x) : left
    const row = obstacles.filter(n => n.y < y + box.height + 24 && n.y + n.height + 24 > y)
    for (const n of row.sort((a, b) => a.x - b.x)) {
      if (n.x >= x + box.width + 32) break
      if (n.x + n.width + 32 > x) x = n.x + n.width + 32
    }
    return { position: { x, y: y + (!sibling && slot === 1 ? offset : 0) },
      ...layout.sizes[slot], compact: layout === layouts[1] }
  })
  return candidates.sort((a, b) => a.position.x - b.position.x)[0]
}

export function characterResult(source: Node, nodes: Node[], edges: Edge[], paths: string[], slot: 0 | 1) {
  const portrait = slot === 0
  const other = portrait ? 1 : 0
  const handle = portrait ? 'image:views' : 'image:portrait'
  const targets = new Set(edges.filter(edge => edge.source === source.id && edge.sourceHandle === handle)
    .map(edge => edge.target))
  const sibling = paths[other] ? nodes.findLast(node => targets.has(node.id) && node.data.path === paths[other]) : undefined
  const { compact, ...placement } = beside(source, nodes, slot, sibling)
  const node: Node = {
    id: crypto.randomUUID(), type: 'uploadNode', ...placement,
    data: {
      path: paths[slot], label: portrait ? '正面特写' : '全身三视图',
      characterResult: true, characterCompact: compact,
    },
  }
  const edge: Edge = {
    id: crypto.randomUUID(), type: 'removable', source: source.id, target: node.id,
    sourceHandle: portrait ? 'image:portrait' : 'image:views', targetHandle: 'image',
  }
  return { node, edge }
}

// Move previously inline results onto the canvas once. Deleted cards must stay deleted.
export function expandInlineCharacterResults(nodes: Node[], edges: Edge[]) {
  for (const source of nodes) {
    const { kind, characterPaths, characterExpanded } = source.data
    if (kind !== 'character_views' || characterExpanded || !Array.isArray(characterPaths)) continue
    const paths: string[] = []
    for (const path of characterPaths.slice(0, 2)) {
      if (typeof path !== 'string' || !path) break
      paths.push(path)
      const { node, edge } = characterResult(source, nodes, edges, paths, paths.length === 1 ? 0 : 1)
      nodes.push(node)
      edges.push(edge)
    }
    source.data.characterExpanded = true
  }
}

// Only repair an untouched pair that matches the previous downward collision offset.
export function repairDisplacedCharacterResults(nodes: Node[], edges: Edge[]) {
  const byId = new Map(nodes.map(node => [node.id, node]))
  for (const source of nodes) {
    const paths = source.data.characterPaths
    if (source.data.kind !== 'character_views' || source.parentId || !Array.isArray(paths) || !paths[0] || !paths[1]) continue
    const pair = ['image:portrait', 'image:views'].map((handle, index) => {
      const edge = edges.find(e => e.source === source.id && e.sourceHandle === handle && byId.get(e.target)?.data.path === paths[index])
      return edge && byId.get(edge.target)
    })
    const [face, views] = pair
    if (!face || !views || pair.some((node, index) => !node?.data.characterResult || node.parentId ||
      node.data.characterCompact !== undefined || node.width !== layouts[0].sizes[index].width ||
      node.height !== layouts[0].sizes[index].height)) continue
    const { x, y } = face.position
    const same = (a: number, b: number) => Math.abs(a - b) < 1
    if (!same(x, source.position.x + (source.width ?? 420) + 110) || !same(views.position.x, x) ||
      !same(views.position.y, y + 504) || y < source.position.y + 420) continue
    const others = nodes.filter(n => n !== face && n !== views)
    if (!others.some(n => n.data.characterResult && n.position.x < x + 512 && n.position.x + (n.width ?? 0) > x &&
      same(n.position.y + (n.height ?? 0) + 40, y))) continue
    const { compact, ...upper } = beside(source, others, 0)
    Object.assign(face, upper)
    face.data.characterCompact = compact
    const { compact: lowerCompact, ...lower } = beside(source, [...others, face], 1, face)
    Object.assign(views, lower)
    views.data.characterCompact = lowerCompact
  }
}
