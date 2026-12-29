import type { Node } from '@xyflow/react'
import { estimateNodeSize, findNonOverlappingPosition } from '../canvasNavHelpers.ts'
import { canvasNodePosition } from '../graph/geometry.ts'
import type { StoryboardState } from '../video/canvasStoryboardModel'

export function arrangeDirectVideos(nodes: Node[], owner: string, story?: StoryboardState): Node[] {
  return arrangeWorkshop(nodes, owner, true, story)
}

export function arrangeWorkshop(nodes: Node[], owner: string, direct: boolean, story?: StoryboardState): Node[] {
  const source = nodes.find(node => node.id === owner)
  if (!source) return nodes
  const rows = (story ?? source.data.story as StoryboardState | undefined)?.modes?.film?.items
  if (!rows) return nodes
  const children = nodes.filter(n => !n.parentId && !n.hidden && n.data.workshopOwner === owner)
  const videos = new Map(children.filter(n => n.data.kind === 'video' && !!n.data.workshopDirect === direct)
    .map(n => [n.data.workshopRow, n]))
  const paints = new Map(children.filter(n => n.type === 'paintNode').map(n => [n.data.workshopRow, n]))
  const cards: Node[] = []
  for (const row of rows) {
    const video = videos.get(row.id)
    if (!video) continue
    if (!direct) {
      const paint = paints.get(row.id)
      if (!paint) continue
      // Leave manually moved pairs alone. Older automatic pairs used a 600px offset.
      const distance = video.position.x - paint.position.x
      if (paint.position.y !== video.position.y ||
        ![600, video.data.workshopColumnOffset].some(dx => typeof dx === 'number' && Math.abs(dx - distance) < 0.01)) continue
      cards.push(paint)
    }
    cards.push(video)
  }
  if (!cards.length) return nodes

  const sizes = cards.map(estimateNodeSize)
  const gap = direct ? 56 : 40
  const width = Math.max(420, ...sizes.filter((_, i) => direct || i % 2 === 0).map(size => size.width))
  const rightWidth = direct ? width : Math.max(420, ...sizes.filter((_, i) => i % 2).map(size => size.width))
  const offsets = new Map<string, { x: number; y: number }>()
  let height = 0
  for (let i = 0; i < cards.length; i += 2) {
    if (i) height += gap
    offsets.set(cards[i].id, { x: 0, y: height })
    if (cards[i + 1]) offsets.set(cards[i + 1].id, { x: width + gap, y: height })
    // The last row needs no trailing clearance once both cards are measured.
    const measuredLastPair = !direct && i + 2 === cards.length &&
      cards[i].measured?.height && cards[i + 1].measured?.height
    height += Math.max(measuredLastPair ? 0 : 400, sizes[i].height, sizes[i + 1]?.height ?? 0)
  }
  const origin = canvasNodePosition(source, nodes)
  const sourceSize = estimateNodeSize(source)
  const start = findNonOverlappingPosition(
    { x: origin.x + Math.max(1080, sourceSize.width) + 96,
      y: direct ? origin.y : origin.y + (sourceSize.height - height) / 2 },
    { width: cards.length > 1 ? width + rightWidth + gap : width, height },
    nodes.filter(n => !offsets.has(n.id)), { rightOnly: true, gap: 32 })
  return nodes.map(node => {
    const offset = offsets.get(node.id)
    if (!offset) return node
    const x = start.x + offset.x
    const y = start.y + offset.y
    if (!direct && offset.x && node.data.workshopColumnOffset !== offset.x) {
      return { ...node, position: { x, y }, data: { ...node.data, workshopColumnOffset: offset.x } }
    }
    return node.position.x === x && node.position.y === y ? node : { ...node, position: { x, y } }
  })
}
