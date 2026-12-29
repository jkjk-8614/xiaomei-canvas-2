export const CANVAS_PREVIEW_PROTOCOL = 'xmpreview'
export const CANVAS_PREVIEW_THUMB_EDGE = 384
export const CANVAS_PREVIEW_FULL_EDGE = 1200

// Keep automatically displayed originals within one 64 MiB RGBA surface.
// Explicit preview, copy and export operations use the source file directly.
export function canDisplayCanvasOriginal(size?: { width?: number; height?: number }): boolean {
  const { width = 0, height = 0 } = size ?? {}
  return width > 0 && height > 0 && width * height <= 4096 * 4096
}

export type CanvasPreviewPriority = 'high' | 'normal' | 'low'

export interface CanvasPreviewPayload {
  dataUrl?: string
  previewToken?: string
  width?: number
  height?: number
  fileSizeBytes?: number
}

export interface ResolvedCanvasPreview {
  url: string
  maxEdge?: number
  thumbUrl?: string
  width?: number
  height?: number
  fileSizeBytes?: number
}

const PRIORITY_RANK: Record<CanvasPreviewPriority, number> = {
  low: 0,
  normal: 1,
  high: 2,
}

export function normalizeCanvasPreviewEdge(maxEdge?: number): number {
  if (typeof maxEdge === 'number' && Number.isFinite(maxEdge) && maxEdge <= CANVAS_PREVIEW_THUMB_EDGE) {
    return CANVAS_PREVIEW_THUMB_EDGE
  }
  return CANVAS_PREVIEW_FULL_EDGE
}

export function pickCanvasPreviewEdge(params: {
  displayWidth: number
  displayHeight: number
  zoom: number
  devicePixelRatio?: number
  selected?: boolean
}): number {
  if (params.selected) return CANVAS_PREVIEW_FULL_EDGE
  const zoom = Number.isFinite(params.zoom) && params.zoom > 0 ? params.zoom : 1
  const dpr = typeof params.devicePixelRatio === 'number' && Number.isFinite(params.devicePixelRatio) && params.devicePixelRatio > 0
    ? Math.min(params.devicePixelRatio, 2)
    : 1
  const displayEdge = Math.max(params.displayWidth, params.displayHeight)
  if (!Number.isFinite(displayEdge) || displayEdge <= 0) return CANVAS_PREVIEW_FULL_EDGE
  const physicalEdge = displayEdge * zoom * dpr
  return physicalEdge <= CANVAS_PREVIEW_THUMB_EDGE * 1.1
    ? CANVAS_PREVIEW_THUMB_EDGE
    : CANVAS_PREVIEW_FULL_EDGE
}

export function estimateInitialCanvasZoom(
  initialViewport: { zoom: number } | undefined,
  nodes: ReadonlyArray<{ position: { x: number; y: number }; width?: number; height?: number }>,
  viewportSize: { width: number; height: number },
  maxZoom = 1,
): number {
  if (initialViewport && Number.isFinite(initialViewport.zoom) && initialViewport.zoom > 0) {
    return initialViewport.zoom
  }
  if (!nodes.length || viewportSize.width <= 0 || viewportSize.height <= 0) return maxZoom
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const node of nodes) {
    const w = node.width && node.width > 0 ? node.width : 360
    const h = node.height && node.height > 0 ? node.height : 360
    if (node.position.x < minX) minX = node.position.x
    if (node.position.y < minY) minY = node.position.y
    if (node.position.x + w > maxX) maxX = node.position.x + w
    if (node.position.y + h > maxY) maxY = node.position.y + h
  }
  const spanX = maxX - minX
  const spanY = maxY - minY
  if (!Number.isFinite(spanX) || !Number.isFinite(spanY) || spanX <= 0 || spanY <= 0) return maxZoom
  const fit = Math.min(viewportSize.width / spanX, viewportSize.height / spanY) * 0.85
  return Math.max(0.01, Math.min(maxZoom, fit))
}

export function previewSatisfiesEdge(
  preview: { maxEdge?: number; width?: number; height?: number } | undefined,
  requiredEdge: number,
): boolean {
  if (!preview) return false
  const targetEdge = normalizeCanvasPreviewEdge(requiredEdge)
  const currentEdge = preview.maxEdge ?? CANVAS_PREVIEW_FULL_EDGE
  if (currentEdge >= targetEdge) return true
  if (preview.width && preview.height && Math.max(preview.width, preview.height) <= currentEdge) {
    return true
  }
  return false
}

export function mergeCanvasPreviewEntry<T extends { url: string; maxEdge?: number; thumbUrl?: string }>(
  existing: T | undefined,
  incoming: T,
): T {
  const incomingEdge = incoming.maxEdge ?? CANVAS_PREVIEW_FULL_EDGE
  const incomingThumb = incoming.thumbUrl ?? (incomingEdge <= CANVAS_PREVIEW_THUMB_EDGE ? incoming.url : undefined)
  if (!existing) {
    return incomingThumb && !incoming.thumbUrl ? { ...incoming, thumbUrl: incomingThumb } : incoming
  }
  const existingEdge = existing.maxEdge ?? CANVAS_PREVIEW_FULL_EDGE
  const mergedThumb = incomingThumb
    ?? existing.thumbUrl
    ?? (existingEdge <= CANVAS_PREVIEW_THUMB_EDGE ? existing.url : undefined)
  if (incomingEdge < existingEdge) {
    return mergedThumb && existing.thumbUrl !== mergedThumb
      ? { ...existing, thumbUrl: mergedThumb }
      : existing
  }
  return {
    ...existing,
    ...incoming,
    ...(mergedThumb ? { thumbUrl: mergedThumb } : {}),
  }
}

export function isCanvasPreviewProtocolUrl(url: string | undefined): boolean {
  if (!url) return false
  return url.startsWith(`${CANVAS_PREVIEW_PROTOCOL}://`)
    || url.startsWith(`http://${CANVAS_PREVIEW_PROTOCOL}.localhost/`)
    || url.startsWith(`https://${CANVAS_PREVIEW_PROTOCOL}.localhost/`)
}

export function decodePreviewDataUrl(dataUrl: string): { url: string; bytes?: number } {
  if (!dataUrl.startsWith('data:') || typeof URL.createObjectURL !== 'function') return { url: dataUrl }
  const comma = dataUrl.indexOf(',')
  if (comma < 0) return { url: dataUrl }
  const header = dataUrl.slice(5, comma)
  if (!header.includes(';base64')) return { url: dataUrl }
  try {
    const mime = header.split(';')[0] || 'image/jpeg'
    const binary = atob(dataUrl.slice(comma + 1))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return { url: URL.createObjectURL(new Blob([bytes], { type: mime })), bytes: bytes.length }
  } catch {
    return { url: dataUrl }
  }
}

export function resolveCanvasPreviewPayload(
  payload: CanvasPreviewPayload,
  convertToken?: (token: string) => string,
  decodeDataUrl: (dataUrl: string) => { url: string; bytes?: number } = decodePreviewDataUrl,
): ResolvedCanvasPreview | null {
  if (payload.previewToken && convertToken) {
    return {
      url: convertToken(payload.previewToken),
      width: payload.width,
      height: payload.height,
      fileSizeBytes: payload.fileSizeBytes,
    }
  }
  if (payload.dataUrl) {
    const { url, bytes } = decodeDataUrl(payload.dataUrl)
    return {
      url,
      width: payload.width,
      height: payload.height,
      fileSizeBytes: payload.fileSizeBytes ?? bytes,
    }
  }
  return null
}

export function isFlowRectInViewport(
  rect: { x: number; y: number; width: number; height: number },
  transform: readonly [number, number, number],
  viewportSize: { width: number; height: number },
  marginPx = 220,
): boolean {
  const [tx, ty, zoom] = transform
  if (!Number.isFinite(zoom) || zoom <= 0 || viewportSize.width <= 0 || viewportSize.height <= 0) {
    return true
  }
  const left = rect.x * zoom + tx
  const top = rect.y * zoom + ty
  const right = (rect.x + rect.width) * zoom + tx
  const bottom = (rect.y + rect.height) * zoom + ty
  return right >= -marginPx
    && left <= viewportSize.width + marginPx
    && bottom >= -marginPx
    && top <= viewportSize.height + marginPx
}

interface PendingEntry {
  groupKey: string
  path: string
  kind: 'image' | 'video'
  maxEdge: number
  priority: CanvasPreviewPriority
  started: boolean
  invalidated?: boolean
  promise: Promise<void>
  resolve: () => void
}

export interface CanvasPreviewSchedulerOptions<TResult> {
  maxConcurrent?: number
  batchDelayMs?: number
  maxBatchSize?: number
  hasCached: (path: string, maxEdge: number) => boolean
  load: (path: string, kind: 'image' | 'video', maxEdge: number) => Promise<TResult | null>
  commitBatch: (entries: ReadonlyArray<readonly [string, TResult]>) => void
  discard?: (result: TResult) => void
  scheduleFlush?: (callback: () => void) => () => void
}

export function createCanvasPreviewScheduler<TResult>({
  maxConcurrent = 4,
  batchDelayMs = 20,
  maxBatchSize = 16,
  hasCached,
  load,
  commitBatch,
  discard,
  scheduleFlush,
}: CanvasPreviewSchedulerOptions<TResult>) {
  const limit = Math.max(1, Math.floor(maxConcurrent))
  const inFlightByGroup = new Map<string, Set<PendingEntry>>()
  const queues: Record<CanvasPreviewPriority, PendingEntry[]> = {
    high: [],
    normal: [],
    low: [],
  }
  const stagedCommits: Array<readonly [string, TResult]> = []
  const stagedEntries: PendingEntry[] = []
  let activeCount = 0
  let pumpScheduled = false
  let cancelFlushTimer: (() => void) | null = null

  const defaultScheduleFlush = (callback: () => void) => {
    const timer = setTimeout(callback, batchDelayMs)
    return () => clearTimeout(timer)
  }
  const schedule = scheduleFlush ?? defaultScheduleFlush

  function totalQueued() {
    return queues.high.length + queues.normal.length + queues.low.length
  }

  function removeInFlight(entry: PendingEntry) {
    const group = inFlightByGroup.get(entry.groupKey)
    if (!group) return
    group.delete(entry)
    if (group.size === 0) inFlightByGroup.delete(entry.groupKey)
  }

  function promoteEntryPriority(entry: PendingEntry, priority: CanvasPreviewPriority) {
    if (entry.started || PRIORITY_RANK[priority] <= PRIORITY_RANK[entry.priority]) return
    const oldQueue = queues[entry.priority]
    const index = oldQueue.indexOf(entry)
    if (index >= 0) oldQueue.splice(index, 1)
    entry.priority = priority
    queues[priority].push(entry)
  }

  function flushStaged() {
    if (cancelFlushTimer) {
      cancelFlushTimer()
      cancelFlushTimer = null
    }
    if (!stagedEntries.length) return
    const entries = stagedEntries.splice(0, stagedEntries.length)
    const batch = stagedCommits.splice(0, stagedCommits.length).filter(([, result], index) => {
      if (!entries[index].invalidated) return true
      discard?.(result)
      return false
    })
    if (batch.length > 0) {
      commitBatch(batch)
    }
    for (const entry of entries) {
      removeInFlight(entry)
      entry.resolve()
    }
  }

  function maybeScheduleFlush() {
    if (!stagedEntries.length) return
    if (
      stagedCommits.length >= maxBatchSize
      || (activeCount === 0 && totalQueued() === 0)
    ) {
      flushStaged()
      return
    }
    if (!cancelFlushTimer) {
      cancelFlushTimer = schedule(() => {
        cancelFlushTimer = null
        flushStaged()
      })
    }
  }

  function takeNext(): PendingEntry | undefined {
    if (queues.high.length) return queues.high.shift()
    if (queues.normal.length) return queues.normal.shift()
    if (queues.low.length) return queues.low.shift()
    return undefined
  }

  function pump() {
    while (activeCount < limit) {
      const next = takeNext()
      if (!next) break
      if (next.invalidated || hasCached(next.path, next.maxEdge)) {
        removeInFlight(next)
        next.resolve()
        continue
      }
      next.started = true
      activeCount += 1
      void Promise.resolve()
        .then(() => load(next.path, next.kind, next.maxEdge))
        .then(
          (result) => {
            activeCount -= 1
            if (result !== null) {
              stagedCommits.push([next.path, result])
              stagedEntries.push(next)
              maybeScheduleFlush()
            } else {
              removeInFlight(next)
              next.resolve()
              if (activeCount === 0 && totalQueued() === 0) flushStaged()
            }
            pump()
          },
          () => {
            activeCount -= 1
            removeInFlight(next)
            next.resolve()
            if (activeCount === 0 && totalQueued() === 0) flushStaged()
            pump()
          },
        )
    }
  }

  return {
    enqueue(
      path: string,
      kind: 'image' | 'video' = 'image',
      priority: CanvasPreviewPriority = 'normal',
      maxEdge: number = CANVAS_PREVIEW_FULL_EDGE,
    ): Promise<void> {
      const edge = kind === 'video' ? CANVAS_PREVIEW_THUMB_EDGE : normalizeCanvasPreviewEdge(maxEdge)
      if (!path || hasCached(path, edge)) return Promise.resolve()

      const groupKey = `${kind}:${path}`
      const existingGroup = inFlightByGroup.get(groupKey)
      if (existingGroup) {
        // 1. 已有满足目标清晰度的在途任务：直接复用并按需提权
        for (const existing of existingGroup) {
          if (existing.maxEdge >= edge) {
            promoteEntryPriority(existing, priority)
            return existing.promise
          }
        }
        // 2. 仅有尚未启动的低档排队任务：原地升级档位与优先级，省掉无效低档请求
        for (const existing of existingGroup) {
          if (!existing.started) {
            existing.maxEdge = edge
            promoteEntryPriority(existing, priority)
            return existing.promise
          }
        }
      }

      let resolve!: () => void
      const promise = new Promise<void>((res) => {
        resolve = res
      })
      const entry: PendingEntry = {
        groupKey,
        path,
        kind,
        maxEdge: edge,
        priority,
        started: false,
        promise,
        resolve,
      }
      if (existingGroup) existingGroup.add(entry)
      else inFlightByGroup.set(groupKey, new Set([entry]))
      queues[priority].push(entry)
      // Collect the current mount's requests before assigning the first slots.
      // Otherwise offscreen cards earlier in the graph always start first.
      if (!pumpScheduled) {
        pumpScheduled = true
        queueMicrotask(() => {
          pumpScheduled = false
          pump()
        })
      }
      return promise
    },
    invalidate(path: string) {
      for (const kind of ['image', 'video']) {
        const key = `${kind}:${path}`
        const group = inFlightByGroup.get(key)
        if (!group) continue
        for (const entry of group) entry.invalidated = true
        inFlightByGroup.delete(key)
      }
    },
    flush: flushStaged,
    stats() {
      return {
        active: activeCount,
        queued: totalQueued(),
        staged: stagedCommits.length,
      }
    },
  }
}
