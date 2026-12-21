import type { Asset, CanvasProject, CanvasWorkspace } from '../types'

export type MediaKind = 'image' | 'video' | 'audio'
export type OrientationKind = 'landscape' | 'portrait' | 'square' | 'unknown'
export type AssetBucket = 'uploaded' | 'generated' | 'local'

export function formatAssetSize(bytes: number, decimals = 1): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(decimals)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(decimals)} MB`
}

export interface CanvasPathLink {
  folderId: string
  folderTitle: string
  canvasId: string
  canvasTitle: string
  canvas: CanvasProject
}

export interface ProjectCanvasEntry {
  id: string
  title: string
  canvas: CanvasProject
  paths: Set<string>
}

export interface WorkspaceProjectGroup {
  id: string
  title: string
  canvases: ProjectCanvasEntry[]
  paths: Set<string>
}

export interface WorkspaceReferenceIndex {
  projects: WorkspaceProjectGroup[]
  pathToCanvases: Map<string, CanvasPathLink[]>
  allReferencedPaths: Set<string>
}

export interface FolderTreeNode {
  key: string
  label: string
  fullPath: string
  directCount: number
  totalCount: number
  children: FolderTreeNode[]
}

const VIDEO_EXT = /\.(mp4|mov|webm|mkv|avi|m4v)$/i
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i
const MEDIA_EXT = /\.(png|jpe?g|webp|gif|bmp|avif|svg|mp4|mov|webm|mkv|avi|m4v|mp3|wav|m4a|aac|ogg|flac|opus)$/i

export function normalizeFsPath(raw: string): string {
  return raw.trim().replaceAll('/', '\\').toLowerCase()
}

export function detectMediaKind(pathOrName: string): MediaKind {
  if (VIDEO_EXT.test(pathOrName)) return 'video'
  if (AUDIO_EXT.test(pathOrName)) return 'audio'
  return 'image'
}

export function mediaKindLabel(kind: MediaKind): string {
  if (kind === 'video') return '视频'
  if (kind === 'audio') return '音频'
  return '图片'
}

export function detectOrientation(
  width: number | null | undefined,
  height: number | null | undefined,
): OrientationKind {
  if (!width || !height || width <= 0 || height <= 0) return 'unknown'
  const ratio = width / height
  if (ratio > 1.08) return 'landscape'
  if (ratio < 0.92) return 'portrait'
  return 'square'
}

export function classifyAssetBucket(asset: Pick<Asset, 'folder' | 'path'>): AssetBucket {
  const f = asset.folder.replaceAll('/', '\\').toLowerCase()
  const p = asset.path.replaceAll('/', '\\').toLowerCase()
  if (
    f === '本地素材'
    || f.startsWith('本地素材\\')
    || p.includes('\\本地素材\\')
    || f.startsWith('local\\')
    || f === 'local'
  ) {
    return 'local'
  }
  if (
    f === '上传素材'
    || f.startsWith('上传素材\\')
    || p.includes('\\上传素材\\')
    || p.includes('\\upload\\')
    || p.includes('\\uploads\\')
    || f.startsWith('upload')
  ) {
    return 'uploaded'
  }
  if (
    f === '生成素材'
    || f.startsWith('生成素材\\')
    || p.includes('\\生成素材\\')
    || p.includes('\\generated\\')
    || p.includes('\\outputs\\')
    || p.includes('\\output\\')
  ) {
    return 'generated'
  }
  return 'generated'
}

const SYSTEM_INTERNAL_ROOTS = new Set([
  '6789studio',
  'accounts',
  'commerce_cache',
  'commerce_exports',
  'canvas-preview',
  'canvas-favorites',
  'media-storage-cache',
  'cloud-cache',
  'temp',
  'tmp',
  '.trash',
  'trash',
])

const UUID_SEGMENT_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 判断单个目录段是否为系统生成的 UUID / 哈希 / 临时切片等无业务意义的乱码目录名 */
export function isOpaqueFolderSegment(segment: string): boolean {
  const low = segment.trim().toLowerCase()
  if (!low) return true
  if (SYSTEM_INTERNAL_ROOTS.has(low)) return true
  if (low.startsWith('workflow_import_') || low.startsWith('long-slices-')) return true
  if (low === 'originals') return true
  if (UUID_SEGMENT_RE.test(low)) return true
  if (/^[0-9a-f]{24,}$/.test(low)) return true
  return false
}

const CONTAINER_ONLY_FOLDERS = new Set([
  '本地素材',
  'local',
  '上传素材',
  'upload',
  'uploads',
  '生成素材',
  'generated',
  'outputs',
  'output',
  '图片',
  'images',
])

/** 判断文件夹路径是否属于应用内部缓存、账号数据或工作流自动导入临时目录 */
export function isInternalAssetFolder(rawFolder: string, rawPath = ''): boolean {
  const normFolder = rawFolder.trim().replaceAll('/', '\\').replace(/^\\+|\\+$/g, '')
  const normPath = rawPath.trim().replaceAll('/', '\\').toLowerCase()
  if (
    normPath.includes('\\6789studio\\')
    || normPath.includes('\\commerce_cache\\')
    || normPath.includes('\\commerce_exports\\')
    || normPath.includes('\\canvas-preview\\')
    || normPath.includes('\\media-storage-cache\\')
    || normPath.includes('\\workflow_import_')
  ) {
    return true
  }
  if (!normFolder) return false
  const segments = normFolder.split('\\').map((s) => s.trim()).filter(Boolean)
  if (segments.length === 0) return false
  if (SYSTEM_INTERNAL_ROOTS.has(segments[0].toLowerCase())) return true
  return segments.some((seg) => isOpaqueFolderSegment(seg))
}

export type FavoriteLibrarySource = 'local' | 'uploaded' | 'generated' | 'favorite'

/**
 * 将原始嵌套目录路径归并为画布「收藏库」下拉框中的干净一级分类名称：
 * - 过滤掉 6789studio / workflow_import_* / 哈希缓存目录等系统路径
 * - 按当前来源（本地素材 / 上传素材 / 生成素材 / 我的收藏）精准剥离桶前缀并提取一级目录名
 * - 过滤掉纯容器目录名（本地素材 / 上传素材 / 生成素材 / 图片）
 * 返回 `null` 表示该目录不属于当前来源分类；返回 `""` 表示属于当前来源的根级。
 */
export function resolveFavoriteFolderCategory(
  rawFolder: string,
  source: FavoriteLibrarySource,
  rawPath = '',
): string | null {
  if (isInternalAssetFolder(rawFolder, rawPath)) return null
  const norm = rawFolder.trim().replaceAll('/', '\\').replace(/^\\+|\\+$/g, '')
  if (!norm) return ''
  const segments = norm.split('\\').map((s) => s.trim()).filter(Boolean)
  if (segments.length === 0) return ''
  const headLow = segments[0].toLowerCase()
  const isLocalHead = headLow === '本地素材' || headLow === 'local'
  const isUploadedHead = headLow === '上传素材' || headLow === 'upload' || headLow === 'uploads'
  const isGeneratedHead = headLow === '生成素材' || headLow === 'generated' || headLow === 'outputs' || headLow === 'output'

  const extractSub = () => {
    if (segments.length === 1) return ''
    const firstCat = segments[1]
    return CONTAINER_ONLY_FOLDERS.has(firstCat.toLowerCase()) ? '' : firstCat
  }

  if (source === 'favorite') {
    if (isLocalHead || isUploadedHead || isGeneratedHead) return extractSub()
    if (CONTAINER_ONLY_FOLDERS.has(headLow)) return ''
    return segments[0]
  }

  if (source === 'local') {
    if (isLocalHead) return extractSub()
    if (isUploadedHead || isGeneratedHead) return null
    if (CONTAINER_ONLY_FOLDERS.has(headLow)) return ''
    return segments[0]
  }

  if (source === 'uploaded') {
    if (isUploadedHead) return extractSub()
    if (isLocalHead || isGeneratedHead) return null
    if (CONTAINER_ONLY_FOLDERS.has(headLow)) return ''
    return segments[0]
  }

  if (isGeneratedHead) return extractSub()
  if (isLocalHead || isUploadedHead) return null
  if (CONTAINER_ONLY_FOLDERS.has(headLow)) return ''
  return segments[0]
}

export function stripBucketFolderPrefix(folder: string, bucket: AssetBucket): string {
  const normalized = folder.trim().replaceAll('/', '\\').replace(/^\\+|\\+$/g, '')
  if (!normalized) return ''
  const prefixes =
    bucket === 'uploaded'
      ? ['上传素材', 'upload', 'uploads']
      : bucket === 'local'
        ? ['本地素材', 'local']
        : ['生成素材', 'generated', 'outputs']
  const lower = normalized.toLowerCase()
  for (const prefix of prefixes) {
    const pLower = prefix.toLowerCase()
    if (lower === pLower) return ''
    if (lower.startsWith(`${pLower}\\`)) {
      return normalized.slice(prefix.length + 1)
    }
  }
  return normalized
}

export function buildFolderTree(
  rawCounts: Map<string, number>,
  bucket: AssetBucket,
): FolderTreeNode[] {
  interface MutableNode {
    key: string
    label: string
    fullPath: string
    directCount: number
    totalCount: number
    children: Map<string, MutableNode>
  }

  const roots = new Map<string, MutableNode>()

  for (const [rawFolder, count] of rawCounts.entries()) {
    const relative = stripBucketFolderPrefix(rawFolder, bucket)
    if (!relative) continue
    const segments = relative.split('\\').map((s) => s.trim()).filter(Boolean)
    if (segments.length === 0) continue

    let cursor = roots
    let accRel = ''
    segments.forEach((seg, idx) => {
      accRel = accRel ? `${accRel}\\${seg}` : seg
      let node = cursor.get(seg)
      if (!node) {
        node = {
          key: accRel,
          label: seg,
          fullPath: idx === segments.length - 1 ? rawFolder : accRel,
          directCount: 0,
          totalCount: 0,
          children: new Map(),
        }
        cursor.set(seg, node)
      }
      if (idx === segments.length - 1) {
        node.directCount += count
        node.fullPath = rawFolder
      }
      cursor = node.children
    })
  }

  function finalize(map: Map<string, MutableNode>): FolderTreeNode[] {
    const list: FolderTreeNode[] = []
    for (const item of map.values()) {
      const children = finalize(item.children)
      const childSum = children.reduce((acc, c) => acc + c.totalCount, 0)
      list.push({
        key: item.key,
        label: item.label,
        fullPath: item.fullPath,
        directCount: item.directCount,
        totalCount: item.directCount + childSum,
        children,
      })
    }
    return list.sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'))
  }

  return finalize(roots)
}

function collectMediaStrings(value: unknown, out: Set<string>, depth = 0) {
  if (depth > 8 || value == null) return
  if (typeof value === 'string') {
    if (value.length >= 5 && value.length < 520 && (value.includes('\\') || value.includes('/')) && MEDIA_EXT.test(value)) {
      out.add(normalizeFsPath(value))
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectMediaStrings(item, out, depth + 1)
    return
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) {
      collectMediaStrings(v, out, depth + 1)
    }
  }
}

// 同批切片可以归入同一个项目，但只有实际出现在画布上的文件才建立画布链接。
export function indexSliceProjects(index: WorkspaceReferenceIndex, assets: Pick<Asset, 'path'>[]) {
  const batches = new Map<string, WorkspaceProjectGroup | null>()
  const batchPattern = /^(.*\\long-slices-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\\[^\\]+_\d{2,}\.(?:png|jpg)$/
  for (const project of index.projects) {
    for (const path of project.paths) {
      const batch = batchPattern.exec(path)?.[1]
      if (!batch) continue
      const previous = batches.get(batch)
      batches.set(batch, previous === undefined || previous === project ? project : null)
    }
  }
  const inferred = new Map<string, WorkspaceProjectGroup>()
  if (batches.size) {
    for (const asset of assets) {
      const path = normalizeFsPath(asset.path)
      if (index.allReferencedPaths.has(path)) continue
      const batch = batchPattern.exec(path)?.[1]
      const project = batch && batches.get(batch)
      if (project) inferred.set(path, project)
    }
  }
  const projects = index.projects.map(project => ({ ...project, paths: new Set(project.paths) }))
  const byId = new Map(projects.map(project => [project.id, project]))
  const allReferencedPaths = new Set(index.allReferencedPaths)
  for (const [path, project] of inferred) {
    byId.get(project.id)?.paths.add(path)
    allReferencedPaths.add(path)
  }
  return { ...index, projects, allReferencedPaths, inferred }
}

export function buildCanvasWorkspaceIndex(workspace: CanvasWorkspace | null): WorkspaceReferenceIndex {
  const pathToCanvases = new Map<string, CanvasPathLink[]>()
  const allReferencedPaths = new Set<string>()
  if (!workspace) {
    return { projects: [], pathToCanvases, allReferencedPaths }
  }

  const activeFolders = workspace.folders.filter((f) => f.deletedAt === null)
  const folderById = new Map(activeFolders.map((f) => [f.id, f]))
  const projectMap = new Map<string, WorkspaceProjectGroup>()

  for (const f of activeFolders) {
    projectMap.set(f.id, { id: f.id, title: f.title, canvases: [], paths: new Set() })
  }

  const activeCanvases = workspace.canvases.filter((c) => c.deletedAt === null)
  for (const canvas of activeCanvases) {
    const paths = new Set<string>()
    try {
      const parsed = JSON.parse(canvas.graphJson) as unknown
      collectMediaStrings(parsed, paths)
    } catch {
      // ignore malformed graph json
    }

    const folder = folderById.get(canvas.folderId)
    const folderId = folder?.id ?? 'default'
    const folderTitle = folder?.title ?? '默认项目'
    let group = projectMap.get(folderId)
    if (!group) {
      group = { id: folderId, title: folderTitle, canvases: [], paths: new Set() }
      projectMap.set(folderId, group)
    }

    group.canvases.push({ id: canvas.id, title: canvas.title, canvas, paths })
    for (const p of paths) {
      group.paths.add(p)
      allReferencedPaths.add(p)
      const existing = pathToCanvases.get(p) ?? []
      if (!existing.some((item) => item.canvasId === canvas.id)) {
        existing.push({
          folderId,
          folderTitle,
          canvasId: canvas.id,
          canvasTitle: canvas.title,
          canvas,
        })
        pathToCanvases.set(p, existing)
      }
    }
  }

  const projects = [...projectMap.values()].sort((a, b) => b.paths.size - a.paths.size || a.title.localeCompare(b.title, 'zh-CN'))
  return { projects, pathToCanvases, allReferencedPaths }
}

export async function copyImageDataUrlToClipboard(dataUrl: string): Promise<boolean> {
  try {
    const res = await fetch(dataUrl)
    const blob = await res.blob()
    const pngBlob =
      blob.type === 'image/png'
        ? blob
        : await new Promise<Blob>((resolve, reject) => {
            const img = new Image()
            img.onload = () => {
              const canvas = document.createElement('canvas')
              canvas.width = img.naturalWidth || 1
              canvas.height = img.naturalHeight || 1
              const ctx = canvas.getContext('2d')
              if (!ctx) {
                reject(new Error('无法创建画布上下文'))
                return
              }
              ctx.drawImage(img, 0, 0)
              canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('PNG 编码失败'))), 'image/png')
            }
            img.onerror = () => reject(new Error('图片解码失败'))
            img.src = dataUrl
          })
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })])
    return true
  } catch {
    return false
  }
}
