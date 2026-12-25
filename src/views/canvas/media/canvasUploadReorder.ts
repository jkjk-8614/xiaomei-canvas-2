import type { CanvasUploadItem } from '../graph/canvasNodePorts'

export type GalleryLayoutMode = 'grid' | 'horizontal' | 'vertical'

export interface GalleryRect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface GalleryTileRect extends GalleryRect {
  path: string
}

export interface GalleryDropMarker {
  orientation: 'vertical' | 'horizontal'
  x: number
  y: number
  width: number
  height: number
}

export interface GalleryReorderPlan {
  insertBefore: number
  targetPosition: number
  marker: GalleryDropMarker
  nextItems: CanvasUploadItem[]
}

export const GALLERY_EXTRACT_MARGIN_PX = 18
const MARKER_THICKNESS_PX = 3
const DEFAULT_GAP_PX = 8

/**
 * 判断指针是否已离开多图合集容器（带防误触缓冲容差，避免拖到首尾边缘时误触发移出）。
 */
export function isPointerOutsideGallery(
  pointerX: number,
  pointerY: number,
  containerRect: Pick<GalleryRect, 'left' | 'top' | 'right' | 'bottom'>,
  margin = GALLERY_EXTRACT_MARGIN_PX,
): boolean {
  return (
    pointerX < containerRect.left - margin
    || pointerX > containerRect.right + margin
    || pointerY < containerRect.top - margin
    || pointerY > containerRect.bottom + margin
  )
}

/**
 * 将一组路径移动至目标插入点之前（保持被移动项在原数组中的相对顺序）。
 * 若结果与原顺序完全一致（no-op）则返回 null。
 */
export function reorderUploadItems(
  items: readonly CanvasUploadItem[],
  movingPaths: readonly string[],
  insertBefore: number,
): CanvasUploadItem[] | null {
  if (items.length < 2 || movingPaths.length === 0) return null
  const clampedInsert = Math.max(0, Math.min(items.length, Math.trunc(insertBefore)))
  const movingSet = new Set(movingPaths)
  const movingInOrder = items.filter(item => movingSet.has(item.path))
  if (movingInOrder.length === 0 || movingInOrder.length >= items.length) return null

  const remainingBefore = items
    .slice(0, clampedInsert)
    .filter(item => !movingSet.has(item.path)).length
  const remaining = items.filter(item => !movingSet.has(item.path))
  const next = [
    ...remaining.slice(0, remainingBefore),
    ...movingInOrder,
    ...remaining.slice(remainingBefore),
  ]

  let changed = false
  for (let i = 0; i < items.length; i += 1) {
    if (items[i].path !== next[i].path) {
      changed = true
      break
    }
  }
  return changed ? next : null
}

/**
 * 将单个索引位置的项移动到目标索引位置（用于键盘微调排序）。
 */
export function moveUploadItemByIndex(
  items: readonly CanvasUploadItem[],
  fromIndex: number,
  toIndex: number,
): CanvasUploadItem[] | null {
  if (items.length < 2) return null
  if (fromIndex < 0 || fromIndex >= items.length) return null
  if (toIndex < 0 || toIndex >= items.length || fromIndex === toIndex) return null
  const next = [...items]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}

/**
 * 计算键盘 Alt + 方向键重排后的目标索引。
 */
export function computeKeyboardReorderTarget(
  index: number,
  count: number,
  columns: number,
  layout: GalleryLayoutMode,
  key: string,
): number | null {
  if (count < 2 || index < 0 || index >= count) return null
  const safeColumns = Math.max(1, Math.trunc(columns))
  if (layout === 'vertical') {
    if (key === 'ArrowUp') return index > 0 ? index - 1 : null
    if (key === 'ArrowDown') return index < count - 1 ? index + 1 : null
    return null
  }
  if (layout === 'horizontal') {
    if (key === 'ArrowLeft') return index > 0 ? index - 1 : null
    if (key === 'ArrowRight') return index < count - 1 ? index + 1 : null
    return null
  }
  if (key === 'ArrowLeft') return index > 0 ? index - 1 : null
  if (key === 'ArrowRight') return index < count - 1 ? index + 1 : null
  if (key === 'ArrowUp') return index - safeColumns >= 0 ? index - safeColumns : null
  if (key === 'ArrowDown') return index + safeColumns < count ? index + safeColumns : null
  return null
}

interface IndexedTile {
  index: number
  rect: GalleryTileRect
}

interface VisualRow {
  top: number
  bottom: number
  midY: number
  tiles: IndexedTile[]
}

function groupTilesIntoRows(tiles: readonly IndexedTile[]): VisualRow[] {
  const rows: VisualRow[] = []
  for (const tile of tiles) {
    const height = Math.max(1, tile.rect.height)
    const lastRow = rows[rows.length - 1]
    if (lastRow && Math.abs(tile.rect.top - lastRow.top) <= height * 0.5) {
      lastRow.tiles.push(tile)
      lastRow.top = Math.min(lastRow.top, tile.rect.top)
      lastRow.bottom = Math.max(lastRow.bottom, tile.rect.bottom)
      lastRow.midY = (lastRow.top + lastRow.bottom) / 2
    } else {
      rows.push({
        top: tile.rect.top,
        bottom: tile.rect.bottom,
        midY: (tile.rect.top + tile.rect.bottom) / 2,
        tiles: [tile],
      })
    }
  }
  return rows
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

function buildVerticalMarker(
  rawX: number,
  top: number,
  bottom: number,
  containerRect: Pick<GalleryRect, 'left' | 'top' | 'right' | 'bottom'>,
): GalleryDropMarker {
  const clippedTop = Math.max(containerRect.top + 4, top)
  const clippedBottom = Math.min(containerRect.bottom - 4, bottom)
  const height = Math.max(18, clippedBottom - clippedTop)
  const y = clippedBottom > clippedTop ? clippedTop : clamp(top, containerRect.top + 4, Math.max(containerRect.top + 4, containerRect.bottom - height - 4))
  const x = clamp(rawX - MARKER_THICKNESS_PX / 2, containerRect.left + 2, Math.max(containerRect.left + 2, containerRect.right - MARKER_THICKNESS_PX - 2))
  return {
    orientation: 'vertical',
    x: Math.round(x),
    y: Math.round(y),
    width: MARKER_THICKNESS_PX,
    height: Math.round(height),
  }
}

function buildHorizontalMarker(
  rawY: number,
  left: number,
  right: number,
  containerRect: Pick<GalleryRect, 'left' | 'top' | 'right' | 'bottom'>,
): GalleryDropMarker {
  const clippedLeft = Math.max(containerRect.left + 4, left)
  const clippedRight = Math.min(containerRect.right - 4, right)
  const width = Math.max(24, clippedRight - clippedLeft)
  const x = clippedRight > clippedLeft ? clippedLeft : clamp(left, containerRect.left + 4, Math.max(containerRect.left + 4, containerRect.right - width - 4))
  const y = clamp(rawY - MARKER_THICKNESS_PX / 2, containerRect.top + 2, Math.max(containerRect.top + 2, containerRect.bottom - MARKER_THICKNESS_PX - 2))
  return {
    orientation: 'horizontal',
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: MARKER_THICKNESS_PX,
  }
}

function estimateHorizontalGap(tiles: readonly IndexedTile[]): number {
  for (let i = 1; i < tiles.length; i += 1) {
    const gap = tiles[i].rect.left - tiles[i - 1].rect.right
    if (gap > 0) return gap
  }
  return DEFAULT_GAP_PX
}

function estimateVerticalGap(tiles: readonly IndexedTile[]): number {
  for (let i = 1; i < tiles.length; i += 1) {
    const gap = tiles[i].rect.top - tiles[i - 1].rect.bottom
    if (gap > 0) return gap
  }
  return DEFAULT_GAP_PX
}

/**
 * 基于当前合集 DOM 布局几何中点计算拖拽排序的目标落点与视口插入线。
 * 支持 grid（多行多列宫格）、horizontal（单行水平）、vertical（单列垂直）三种布局。
 */
export function computeGalleryReorderPlan(params: {
  items: readonly CanvasUploadItem[]
  tileRects: readonly GalleryTileRect[]
  movingPaths: readonly string[]
  layout: GalleryLayoutMode
  pointerX: number
  pointerY: number
  containerRect: Pick<GalleryRect, 'left' | 'top' | 'right' | 'bottom'>
}): GalleryReorderPlan | null {
  const { items, tileRects, movingPaths, layout, pointerX, pointerY, containerRect } = params
  if (items.length < 2 || movingPaths.length === 0) return null

  const rectByPath = new Map(tileRects.map(rect => [rect.path, rect]))
  const indexed: IndexedTile[] = []
  for (let index = 0; index < items.length; index += 1) {
    const rect = rectByPath.get(items[index].path)
    if (rect && rect.width > 0 && rect.height > 0) {
      indexed.push({ index, rect })
    }
  }
  if (indexed.length < 2) return null

  let insertBefore: number
  let marker: GalleryDropMarker

  if (layout === 'vertical') {
    const clampedY = clamp(pointerY, containerRect.top, containerRect.bottom)
    let slot = indexed.length
    for (let i = 0; i < indexed.length; i += 1) {
      const { top, height } = indexed[i].rect
      if (clampedY < top + height / 2) {
        slot = i
        break
      }
    }
    const gap = estimateVerticalGap(indexed)
    if (slot === 0) {
      const first = indexed[0]
      insertBefore = first.index
      marker = buildHorizontalMarker(first.rect.top - gap / 2, first.rect.left, first.rect.right, containerRect)
    } else if (slot >= indexed.length) {
      const last = indexed[indexed.length - 1]
      insertBefore = last.index + 1
      marker = buildHorizontalMarker(last.rect.bottom + gap / 2, last.rect.left, last.rect.right, containerRect)
    } else {
      const prev = indexed[slot - 1]
      const next = indexed[slot]
      insertBefore = next.index
      marker = buildHorizontalMarker(
        (prev.rect.bottom + next.rect.top) / 2,
        Math.min(prev.rect.left, next.rect.left),
        Math.max(prev.rect.right, next.rect.right),
        containerRect,
      )
    }
  } else if (layout === 'horizontal') {
    const clampedX = clamp(pointerX, containerRect.left, containerRect.right)
    let slot = indexed.length
    for (let i = 0; i < indexed.length; i += 1) {
      const { left, width } = indexed[i].rect
      if (clampedX < left + width / 2) {
        slot = i
        break
      }
    }
    const gap = estimateHorizontalGap(indexed)
    if (slot === 0) {
      const first = indexed[0]
      insertBefore = first.index
      marker = buildVerticalMarker(first.rect.left - gap / 2, first.rect.top, first.rect.bottom, containerRect)
    } else if (slot >= indexed.length) {
      const last = indexed[indexed.length - 1]
      insertBefore = last.index + 1
      marker = buildVerticalMarker(last.rect.right + gap / 2, last.rect.top, last.rect.bottom, containerRect)
    } else {
      const prev = indexed[slot - 1]
      const next = indexed[slot]
      insertBefore = next.index
      marker = buildVerticalMarker(
        (prev.rect.right + next.rect.left) / 2,
        Math.min(prev.rect.top, next.rect.top),
        Math.max(prev.rect.bottom, next.rect.bottom),
        containerRect,
      )
    }
  } else {
    // 2D 宫格布局：先定位所在视觉行，再按行内几何中点决定横向插入位置
    const rows = groupTilesIntoRows(indexed)
    if (!rows.length) return null
    let targetRow = rows[0]
    if (pointerY <= rows[0].top) {
      targetRow = rows[0]
    } else if (pointerY >= rows[rows.length - 1].bottom) {
      targetRow = rows[rows.length - 1]
    } else {
      let bestDist = Infinity
      for (const row of rows) {
        if (pointerY >= row.top && pointerY <= row.bottom) {
          targetRow = row
          break
        }
        const dist = Math.abs(pointerY - row.midY)
        if (dist < bestDist) {
          bestDist = dist
          targetRow = row
        }
      }
    }

    const rowTiles = targetRow.tiles
    let slot = rowTiles.length
    for (let i = 0; i < rowTiles.length; i += 1) {
      const { left, width } = rowTiles[i].rect
      if (pointerX < left + width / 2) {
        slot = i
        break
      }
    }
    const gap = estimateHorizontalGap(rowTiles)
    if (slot === 0) {
      const first = rowTiles[0]
      insertBefore = first.index
      marker = buildVerticalMarker(first.rect.left - gap / 2, targetRow.top, targetRow.bottom, containerRect)
    } else if (slot >= rowTiles.length) {
      const last = rowTiles[rowTiles.length - 1]
      insertBefore = last.index + 1
      marker = buildVerticalMarker(last.rect.right + gap / 2, targetRow.top, targetRow.bottom, containerRect)
    } else {
      const prev = rowTiles[slot - 1]
      const next = rowTiles[slot]
      insertBefore = next.index
      marker = buildVerticalMarker(
        (prev.rect.right + next.rect.left) / 2,
        targetRow.top,
        targetRow.bottom,
        containerRect,
      )
    }
  }

  const nextItems = reorderUploadItems(items, movingPaths, insertBefore)
  if (!nextItems) return null

  const movingSet = new Set(movingPaths)
  const firstMovedIdx = nextItems.findIndex(item => movingSet.has(item.path))
  return {
    insertBefore,
    targetPosition: firstMovedIdx >= 0 ? firstMovedIdx + 1 : 1,
    marker,
    nextItems,
  }
}
