import type { Edge, Node, XYPosition } from '@xyflow/react'

export interface CanvasNavPrefs {
  followDownstream: boolean
  alignGuides: boolean
  snapGrid: boolean
  autoAvoid: boolean
  showMap: boolean
}

export const DEFAULT_CANVAS_NAV_PREFS: CanvasNavPrefs = {
  followDownstream: false,
  alignGuides: true,
  snapGrid: true,
  autoAvoid: true,
  showMap: true,
}

const NAV_PREFS_STORAGE_KEY = 'xm_canvas_nav_prefs_v1'

export function loadCanvasNavPrefs(): CanvasNavPrefs {
  try {
    const raw = window.localStorage.getItem(NAV_PREFS_STORAGE_KEY)
    if (!raw) return DEFAULT_CANVAS_NAV_PREFS
    const parsed = JSON.parse(raw) as Partial<CanvasNavPrefs>
    return {
      followDownstream: typeof parsed.followDownstream === 'boolean' ? parsed.followDownstream : DEFAULT_CANVAS_NAV_PREFS.followDownstream,
      alignGuides: typeof parsed.alignGuides === 'boolean' ? parsed.alignGuides : DEFAULT_CANVAS_NAV_PREFS.alignGuides,
      snapGrid: typeof parsed.snapGrid === 'boolean' ? parsed.snapGrid : DEFAULT_CANVAS_NAV_PREFS.snapGrid,
      autoAvoid: typeof parsed.autoAvoid === 'boolean' ? parsed.autoAvoid : DEFAULT_CANVAS_NAV_PREFS.autoAvoid,
      showMap: typeof parsed.showMap === 'boolean' ? parsed.showMap : DEFAULT_CANVAS_NAV_PREFS.showMap,
    }
  } catch {
    return DEFAULT_CANVAS_NAV_PREFS
  }
}

export function saveCanvasNavPrefs(prefs: CanvasNavPrefs): void {
  try {
    window.localStorage.setItem(NAV_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // 忽略存储配额限制
  }
}

export interface NodeBox {
  id: string
  x: number
  y: number
  width: number
  height: number
}

export function estimateNodeSize(node: Node): { width: number; height: number } {
  const styleW = typeof node.style?.width === 'number' ? node.style.width : undefined
  const styleH = typeof node.style?.height === 'number' ? node.style.height : undefined
  const width = node.measured?.width ?? node.width ?? styleW ?? (node.type === 'group' ? 460 : 300)
  const height = node.measured?.height ?? node.height ?? styleH ?? (node.type === 'group' ? 320 : 220)
  return { width: Math.max(80, width), height: Math.max(60, height) }
}

/** BFS 收集某个节点及其全部下游连线节点（不含起始节点自身，自动防环） */
export function collectDownstreamNodeIds(sourceId: string, edges: Edge[]): Set<string> {
  const visited = new Set<string>()
  const queue = [sourceId]
  while (queue.length > 0) {
    const current = queue.shift()!
    for (const edge of edges) {
      if (edge.source === current && edge.target !== sourceId && !visited.has(edge.target)) {
        visited.add(edge.target)
        queue.push(edge.target)
      }
    }
  }
  return visited
}

export interface AlignmentGuideLine {
  orientation: 'vertical' | 'horizontal'
  position: number
  start: number
  end: number
}

export interface AlignmentResult {
  snapX: number | null
  snapY: number | null
  lines: AlignmentGuideLine[]
}

/** 计算拖动节点与画布上其他顶级节点的左/中/右、顶/中/底对齐辅助线与磁吸坐标 */
export function computeAlignmentGuides(
  dragged: Node,
  allNodes: Node[],
  ignoreIds: Set<string>,
  threshold = 8,
): AlignmentResult {
  const { width: dw, height: dh } = estimateNodeSize(dragged)
  const dx = dragged.position.x
  const dy = dragged.position.y
  const dLeft = dx
  const dCenterX = dx + dw / 2
  const dRight = dx + dw
  const dTop = dy
  const dCenterY = dy + dh / 2
  const dBottom = dy + dh

  let bestXDiff = threshold + 1
  let snapX: number | null = null
  let bestXLine: AlignmentGuideLine | null = null

  let bestYDiff = threshold + 1
  let snapY: number | null = null
  let bestYLine: AlignmentGuideLine | null = null

  for (const other of allNodes) {
    if (other.id === dragged.id || other.hidden || other.parentId || ignoreIds.has(other.id)) continue
    const { width: ow, height: oh } = estimateNodeSize(other)
    const ox = other.position.x
    const oy = other.position.y
    const oLeft = ox
    const oCenterX = ox + ow / 2
    const oRight = ox + ow
    const oTop = oy
    const oCenterY = oy + oh / 2
    const oBottom = oy + oh

    const xCandidates: Array<[number, number, number]> = [
      [dLeft, oLeft, oLeft],
      [dCenterX, oCenterX, oCenterX - dw / 2],
      [dRight, oRight, oRight - dw],
      [dLeft, oRight, oRight],
      [dRight, oLeft, oLeft - dw],
    ]
    for (const [dragAnchor, targetAnchor, nextX] of xCandidates) {
      const diff = Math.abs(dragAnchor - targetAnchor)
      if (diff <= threshold && diff < bestXDiff) {
        bestXDiff = diff
        snapX = nextX
        bestXLine = {
          orientation: 'vertical',
          position: targetAnchor,
          start: Math.min(dTop, oTop) - 24,
          end: Math.max(dBottom, oBottom) + 24,
        }
      }
    }

    const yCandidates: Array<[number, number, number]> = [
      [dTop, oTop, oTop],
      [dCenterY, oCenterY, oCenterY - dh / 2],
      [dBottom, oBottom, oBottom - dh],
      [dTop, oBottom, oBottom],
      [dBottom, oTop, oTop - dh],
    ]
    for (const [dragAnchor, targetAnchor, nextY] of yCandidates) {
      const diff = Math.abs(dragAnchor - targetAnchor)
      if (diff <= threshold && diff < bestYDiff) {
        bestYDiff = diff
        snapY = nextY
        bestYLine = {
          orientation: 'horizontal',
          position: targetAnchor,
          start: Math.min(dLeft, oLeft) - 24,
          end: Math.max(dRight, oRight) + 24,
        }
      }
    }
  }

  const lines: AlignmentGuideLine[] = []
  if (bestXLine) lines.push(bestXLine)
  if (bestYLine) lines.push(bestYLine)
  return { snapX, snapY, lines }
}

/** 自动避让：为新建节点寻找距离目标点最近且不与已有节点重叠的空位 */
export function findNonOverlappingPosition(
  desired: XYPosition,
  size: { width: number; height: number },
  existingNodes: Node[],
  options?: { excludeId?: string; gap?: number; snapStep?: number; rightOnly?: boolean },
): XYPosition {
  const gap = options?.gap ?? 28
  const snapStep = options?.snapStep ?? 0
  const align = (val: number) => (snapStep > 0 ? Math.round(val / snapStep) * snapStep : val)

  const obstacles: NodeBox[] = existingNodes
    .filter((n) => !n.hidden && !n.parentId && n.id !== options?.excludeId)
    .map((n) => {
      const est = estimateNodeSize(n)
      return { id: n.id, x: n.position.x, y: n.position.y, width: est.width, height: est.height }
    })

  const overlapsBox = (x: number, y: number, box: NodeBox) =>
    x < box.x + box.width + gap &&
    x + size.width + gap > box.x &&
    y < box.y + box.height + gap &&
    y + size.height + gap > box.y
  const overlaps = (x: number, y: number) => obstacles.some(box => overlapsBox(x, y, box))

  const baseX = align(desired.x)
  const baseY = align(desired.y)
  if (!overlaps(baseX, baseY)) return { x: baseX, y: baseY }
  if (options?.rightOnly) {
    let x = baseX
    for (const box of obstacles.sort((a, b) => a.x - b.x)) {
      if (overlapsBox(x, baseY, box)) x = box.x + box.width + gap
    }
    return { x, y: baseY }
  }

  const stepX = Math.max(size.width + gap, 220)
  const stepY = Math.max(size.height + gap, 180)

  // 优先向右、向下、右下、上方、左侧分层螺旋探测，寻找距离最近的空位
  const candidates: XYPosition[] = []
  for (let ring = 1; ring <= 6; ring += 1) {
    for (let dx = 0; dx <= ring; dx += 1) {
      candidates.push({ x: baseX + dx * stepX, y: baseY + (ring - dx) * stepY })
    }
    for (let dy = 1; dy <= ring; dy += 1) {
      candidates.push({ x: baseX + ring * stepX, y: baseY - dy * stepY })
      candidates.push({ x: baseX - dy * stepX, y: baseY + ring * stepY })
    }
    candidates.push({ x: baseX, y: baseY - ring * stepY })
    candidates.push({ x: baseX - ring * stepX, y: baseY })
  }

  let best: XYPosition | null = null
  let bestDist = Infinity
  for (const pt of candidates) {
    const cx = align(pt.x)
    const cy = align(pt.y)
    if (overlaps(cx, cy)) continue
    const dist = Math.hypot(cx - baseX, cy - baseY)
    if (dist < bestDist) {
      bestDist = dist
      best = { x: cx, y: cy }
    }
  }

  return best ?? { x: align(baseX + stepX), y: align(baseY + gap) }
}

export interface EdgePolyline {
  id: string
  points: XYPosition[]
  minX: number
  maxX: number
  minY: number
  maxY: number
}

function pointToSegmentDistanceSq(p: XYPosition, a: XYPosition, b: XYPosition): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  if (lenSq <= 1e-6) {
    const px = p.x - a.x
    const py = p.y - a.y
    return px * px + py * py
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq))
  const projX = a.x + t * dx
  const projY = a.y + t * dy
  const px = p.x - projX
  const py = p.y - projY
  return px * px + py * py
}

function cross2d(o: XYPosition, a: XYPosition, b: XYPosition): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

function segmentsIntersectOrNear(
  a: XYPosition,
  b: XYPosition,
  c: XYPosition,
  d: XYPosition,
  tolerancePx: number,
): boolean {
  const minABX = Math.min(a.x, b.x) - tolerancePx
  const maxABX = Math.max(a.x, b.x) + tolerancePx
  const minABY = Math.min(a.y, b.y) - tolerancePx
  const maxABY = Math.max(a.y, b.y) + tolerancePx
  if (
    Math.max(c.x, d.x) < minABX ||
    Math.min(c.x, d.x) > maxABX ||
    Math.max(c.y, d.y) < minABY ||
    Math.min(c.y, d.y) > maxABY
  ) {
    return false
  }
  const d1 = cross2d(a, b, c)
  const d2 = cross2d(a, b, d)
  const d3 = cross2d(c, d, a)
  const d4 = cross2d(c, d, b)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true
  }
  const tolSq = tolerancePx * tolerancePx
  return (
    pointToSegmentDistanceSq(a, c, d) <= tolSq ||
    pointToSegmentDistanceSq(b, c, d) <= tolSq ||
    pointToSegmentDistanceSq(c, a, b) <= tolSq ||
    pointToSegmentDistanceSq(d, a, b) <= tolSq
  )
}

/** 采样当前画布上所有可见连线的 SVG 路径到屏幕 client 坐标折线，供擦除手势做高精度相交判定 */
export function collectCanvasEdgePolylines(container: Element): EdgePolyline[] {
  const polylines: EdgePolyline[] = []
  const edgeEls = container.querySelectorAll<SVGGElement>('.react-flow__edge')
  for (const edgeEl of edgeEls) {
    const id = edgeEl.getAttribute('data-id')
    if (!id) continue
    const pathEl = edgeEl.querySelector<SVGPathElement>('path.react-flow__edge-path') ?? edgeEl.querySelector<SVGPathElement>('path')
    if (!pathEl) continue
    let totalLen = 0
    try {
      totalLen = pathEl.getTotalLength()
    } catch {
      continue
    }
    if (!Number.isFinite(totalLen) || totalLen <= 0.5) continue
    const ctm = pathEl.getScreenCTM()
    if (!ctm) continue
    const samples = Math.max(12, Math.min(48, Math.ceil(totalLen / 16)))
    const points: XYPosition[] = []
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (let i = 0; i <= samples; i += 1) {
      const pt = pathEl.getPointAtLength((totalLen * i) / samples)
      const sx = ctm.a * pt.x + ctm.c * pt.y + ctm.e
      const sy = ctm.b * pt.x + ctm.d * pt.y + ctm.f
      points.push({ x: sx, y: sy })
      if (sx < minX) minX = sx
      if (sx > maxX) maxX = sx
      if (sy < minY) minY = sy
      if (sy > maxY) maxY = sy
    }
    if (points.length >= 2) {
      polylines.push({ id, points, minX, maxX, minY, maxY })
    }
  }
  return polylines
}

/** 检测用户擦除线段 (p1 -> p2) 是否穿过或擦中某条连线折线 */
export function segmentHitsPolyline(
  p1: XYPosition,
  p2: XYPosition,
  polyline: EdgePolyline,
  tolerancePx = 7,
): boolean {
  const segMinX = Math.min(p1.x, p2.x) - tolerancePx
  const segMaxX = Math.max(p1.x, p2.x) + tolerancePx
  const segMinY = Math.min(p1.y, p2.y) - tolerancePx
  const segMaxY = Math.max(p1.y, p2.y) + tolerancePx
  if (polyline.maxX < segMinX || polyline.minX > segMaxX || polyline.maxY < segMinY || polyline.minY > segMaxY) {
    return false
  }
  for (let i = 0; i < polyline.points.length - 1; i += 1) {
    if (segmentsIntersectOrNear(p1, p2, polyline.points[i], polyline.points[i + 1], tolerancePx)) {
      return true
    }
  }
  return false
}
