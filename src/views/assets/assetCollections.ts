import { type AssetBucket, type MediaKind, type OrientationKind } from './assetWorkspaceIndex'

export const ASSETS_PER_PAGE = 48
export const COLLECTIONS_KEY = 'xiaomei-asset-smart-collections-v2'
export const META_KEY = 'xiaomei-asset-extra-meta-v1'
export const GRID_DENSITY_KEY = 'xiaomei-asset-grid-density-v1'

export type GridDensity = 'small' | 'medium' | 'large'

export interface SmartCollection {
  id: string
  name: string
  bucket: AssetBucket
  mediaKind: 'all' | MediaKind
  orientation: 'all' | Exclude<OrientationKind, 'unknown'>
  tone: string
  style: string
  folder: string | null
  projectId: string | null
  canvasId: string | null
  query: string
  favoritesOnly: boolean
  libraryOnly: boolean
  allScopes: boolean
}

export interface AssetExtraMeta {
  tags?: string[]
  tone?: string
  style?: string
  reversePrompt?: string
}

export type NavScope =
  | { kind: 'all' }
  | { kind: 'favorites' }
  | { kind: 'library' }
  | { kind: 'type'; mediaKind: MediaKind }
  | { kind: 'project'; projectId: string; canvasId?: string }
  | { kind: 'unassigned' }
  | { kind: 'folder'; folderKey: string; folderFull: string }
  | { kind: 'trash' }

export const BUCKET_META: Record<AssetBucket, { label: string; allLabel: string; uploadTitle: string; uploadHint: string; detailTitle: string }> = {
  uploaded: {
    label: '上传素材',
    allLabel: '全部上传',
    uploadTitle: '上传到此项目/画布',
    uploadHint: '拖入文件或点击上传',
    detailTitle: '素材详情',
  },
  generated: {
    label: '生成素材',
    allLabel: '全部生成',
    uploadTitle: '上传到生成素材',
    uploadHint: '拖入图片、视频或音频',
    detailTitle: '素材详情',
  },
  local: {
    label: '本地素材',
    allLabel: '全部本地素材',
    uploadTitle: '上传本地素材',
    uploadHint: '拖入文件或点击上传',
    detailTitle: '素材预览',
  },
}

export function formatDateTime(ts: number): string {
  if (!ts) return '—'
  const d = new Date(ts * 1000)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const h = String(d.getHours()).padStart(2, '0')
  const mi = String(d.getMinutes()).padStart(2, '0')
  return `${y}/${m}/${day} ${h}:${mi}`
}

export function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

export function saveJsonStorage(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore storage quota errors
  }
}
