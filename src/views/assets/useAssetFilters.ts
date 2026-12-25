import { useCallback, useRef, useEffect, useMemo, useState } from 'react'
import { api } from '../../api'
import {
  buildCanvasWorkspaceIndex, buildFolderTree, indexSliceProjects, isInternalAssetFolder,
  classifyAssetBucket, detectMediaKind, detectOrientation, normalizeFsPath, stripBucketFolderPrefix,
  type AssetBucket,
} from './assetWorkspaceIndex'
import { ASSETS_PER_PAGE } from './assetCollections'
import type { useAssetsViewState } from './useAssetsViewState'
import type { useAssetFilterState } from './useAssetFilterState'
import type { useAssetLibraryState } from './useAssetLibraryState'
import type { useAssetDialogs } from './useAssetDialogs'

interface Inputs {
  assetsViewState: ReturnType<typeof useAssetsViewState>
  assetFilterState: ReturnType<typeof useAssetFilterState>
  assetLibraryState: ReturnType<typeof useAssetLibraryState>
  assetDialogs: ReturnType<typeof useAssetDialogs>
}

export function useAssetFilters({ assetsViewState, assetFilterState, assetLibraryState, assetDialogs }: Inputs) {
  const workspaceRequest = useRef(0)
  const {
    setWorkspace, scanAssets, workspace, assets, bucketOverride, pushToast, navScope, query, selection,
    page, selectedId,
  } = assetsViewState
  const {
    setSavedFolders, savedFolders, appliedAllScopes, appliedType, appliedOrientation, appliedTone,
    appliedStyle,
  } = assetFilterState
  const { libraryIds, extraMeta } = assetLibraryState
  const {
    resultsBody, detailPreviewState, lightboxAsset, reverseDraftState,
    setDetailPreviewState, lightboxDialog,
  } = assetDialogs

  const refreshWorkspace = useCallback(() => {
    const request = ++workspaceRequest.current
    void api.getCanvasWorkspace().then(next => {
      if (request === workspaceRequest.current) setWorkspace(next)
    }).catch(() => {})
  }, [setWorkspace])

  useEffect(() => {
    void scanAssets()
    window.addEventListener('xiaomei:canvas-graph-saved', refreshWorkspace)
    refreshWorkspace()
    return () => window.removeEventListener('xiaomei:canvas-graph-saved', refreshWorkspace)
  }, [scanAssets, refreshWorkspace])

  const references = useMemo(() => buildCanvasWorkspaceIndex(workspace), [workspace])
  const workspaceIndex = useMemo(() => indexSliceProjects(references, assets), [references, assets])

  const activeAssets = useMemo(() => assets.filter((a) => a.deletedAt === null), [assets])
  const trashedAssets = useMemo(() => assets.filter((a) => a.deletedAt !== null), [assets])

  const bucket: AssetBucket = useMemo(() => {
    if (bucketOverride) return bucketOverride
    if (activeAssets.length === 0 || activeAssets.some((a) => classifyAssetBucket(a) === 'uploaded')) {
      return 'uploaded'
    }
    return activeAssets.some((a) => classifyAssetBucket(a) === 'generated') ? 'generated' : 'local'
  }, [bucketOverride, activeAssets])

  const bucketAssets = useMemo(
    () => activeAssets.filter((a) => classifyAssetBucket(a) === bucket),
    [activeAssets, bucket],
  )

  const [folderRevision, setFolderRevision] = useState(0)
  useEffect(() => {
    if (bucket !== 'local') return
    let active = true
    void api.listAssetFolders().then(names => {
      if (active) setSavedFolders(names)
    }, error => {
      if (active) pushToast({ title: '读取文件夹失败', body: String(error), tone: 'error' })
    })
    return () => { active = false }
  }, [setSavedFolders, bucket, assets, folderRevision, pushToast])

  const folders = useMemo(() => {
    const counts = new Map<string, number>()
    if (bucket === 'local') {
      for (const name of savedFolders) {
        if (/^(本地素材|local)[\\/]/.test(name)) counts.set(name, 0)
      }
    }
    for (const { folder, path } of bucketAssets) {
      if (!folder || /^(?:[a-z]:|[\\/])/i.test(folder) || isInternalAssetFolder(folder, path)) continue
      counts.set(folder, (counts.get(folder) ?? 0) + 1)
    }
    return buildFolderTree(counts, bucket)
  }, [bucket, bucketAssets, savedFolders])

  const bucketCounts = useMemo(() => {
    const counts = { image: 0, video: 0, audio: 0, favorites: 0, library: 0 }
    const libSet = new Set(libraryIds)
    for (const a of bucketAssets) {
      const k = detectMediaKind(a.path || a.name)
      counts[k] += 1
      if (a.favorite) counts.favorites += 1
      if (libSet.has(a.id)) counts.library += 1
    }
    return counts
  }, [bucketAssets, libraryIds])

  // 项目统计（当前分区内属于各项目的素材数）
  const projectMetrics = useMemo(() => {
    const bucketPathSet = new Map<string, number>()
    for (const a of bucketAssets) {
      const norm = normalizeFsPath(a.path)
      bucketPathSet.set(norm, (bucketPathSet.get(norm) ?? 0) + 1)
    }
    const items = workspaceIndex.projects.map((proj) => {
      let total = 0
      const canvasCounts = proj.canvases.map((c) => {
        let count = 0
        for (const p of c.paths) {
          count += bucketPathSet.get(p) ?? 0
        }
        return { ...c, count }
      })
      for (const p of proj.paths) {
        total += bucketPathSet.get(p) ?? 0
      }
      return { ...proj, count: total, canvases: canvasCounts }
    })
    let unassignedCount = 0
    for (const a of bucketAssets) {
      if (!workspaceIndex.allReferencedPaths.has(normalizeFsPath(a.path))) {
        unassignedCount += 1
      }
    }
    return { items, unassignedCount }
  }, [bucketAssets, workspaceIndex])

  // 所有已记录的色调和风格标签，供筛选下拉使用
  const availableTones = useMemo(() => {
    const set = new Set<string>()
    for (const m of Object.values(extraMeta)) {
      if (m.tone?.trim()) set.add(m.tone.trim())
    }
    return [...set]
  }, [extraMeta])

  const availableStyles = useMemo(() => {
    const set = new Set<string>()
    for (const m of Object.values(extraMeta)) {
      if (m.style?.trim()) set.add(m.style.trim())
    }
    return [...set]
  }, [extraMeta])

  const visible = useMemo(() => {
    if (navScope.kind === 'trash') {
      const q = query.trim().toLowerCase()
      return trashedAssets.filter(
        (a) => !q || a.name.toLowerCase().includes(q) || a.folder.toLowerCase().includes(q),
      )
    }

    const baseSource = appliedAllScopes ? activeAssets : bucketAssets
    const q = query.trim().toLowerCase()
    const libSet = new Set(libraryIds)

    return baseSource.filter((a) => {
      const mediaKind = detectMediaKind(a.path || a.name)
      const normPath = normalizeFsPath(a.path)

      if (!appliedAllScopes) {
        if (navScope.kind === 'favorites' && !a.favorite) return false
        if (navScope.kind === 'library' && !libSet.has(a.id)) return false
        if (navScope.kind === 'type' && mediaKind !== navScope.mediaKind) return false
        if (navScope.kind === 'unassigned' && workspaceIndex.allReferencedPaths.has(normPath)) {
          return false
        }
        if (navScope.kind === 'project') {
          const proj = workspaceIndex.projects.find((p) => p.id === navScope.projectId)
          if (!proj) return false
          if (navScope.canvasId) {
            const c = proj.canvases.find((item) => item.id === navScope.canvasId)
            if (!c || !c.paths.has(normPath)) return false
          } else if (!proj.paths.has(normPath)) {
            return false
          }
        }
        if (navScope.kind === 'folder') {
          const rel = stripBucketFolderPrefix(a.folder, bucket)
          const matchExact = rel === navScope.folderKey || a.folder === navScope.folderFull
          const matchChild = rel.startsWith(`${navScope.folderKey}\\`)
          if (!matchExact && !matchChild) return false
        }
      }

      if (appliedType !== 'all' && mediaKind !== appliedType) return false
      if (appliedOrientation !== 'all' && detectOrientation(a.width, a.height) !== appliedOrientation) {
        return false
      }
      const meta = extraMeta[a.id]
      if (appliedTone && meta?.tone !== appliedTone) return false
      if (appliedStyle && meta?.style !== appliedStyle) return false

      if (!q) return true
      return (
        a.name.toLowerCase().includes(q)
        || a.folder.toLowerCase().includes(q)
        || a.path.toLowerCase().includes(q)
        || (meta?.tags ?? []).some((t) => t.toLowerCase().includes(q))
      )
    })
  }, [
    navScope,
    query,
    trashedAssets,
    appliedAllScopes,
    activeAssets,
    bucketAssets,
    libraryIds,
    workspaceIndex,
    bucket,
    appliedType,
    appliedOrientation,
    appliedTone,
    appliedStyle,
    extraMeta,
  ])

  const checkedAssets = useMemo(() => {
    const ids = new Set(selection)
    return visible.filter((asset) => ids.has(asset.id))
  }, [visible, selection])
  const checkedIds = useMemo(() => checkedAssets.map((asset) => asset.id), [checkedAssets])
  const totalPages = Math.max(1, Math.ceil(visible.length / ASSETS_PER_PAGE))
  const currentPage = Math.min(page, totalPages)
  const pageAssets = useMemo(() => {
    const start = (currentPage - 1) * ASSETS_PER_PAGE
    return visible.slice(start, start + ASSETS_PER_PAGE)
  }, [currentPage, visible])

  // 默认自动选中当前页第一条素材，右侧详情栏始终丰满不空洞
  const selected = useMemo(
    () => visible.find((a) => a.id === selectedId) ?? pageAssets[0] ?? null,
    [visible, selectedId, pageAssets],
  )

  useEffect(() => {
    resultsBody.current?.scrollTo(0, 0)
  }, [resultsBody, currentPage, navScope, query, bucket, appliedType, appliedOrientation, appliedTone, appliedStyle])

  // 读取右侧详情高清预览图（派生 loading，避免在 effect 内同步 setState）
  const detailPreview =
    selected && detailPreviewState?.assetId === selected.id ? detailPreviewState.preview : null
  const lightboxUrl = lightboxAsset && lightboxAsset.id === selected?.id ? detailPreview?.dataUrl : null
  const detailPreviewLoading = Boolean(
    selected
      && detectMediaKind(selected.path || selected.name) === 'image'
      && detailPreviewState?.assetId !== selected.id,
  )
  const reverseDraft =
    selected && reverseDraftState?.assetId === selected.id
      ? reverseDraftState.text
      : (selected ? (extraMeta[selected.id]?.reversePrompt ?? '') : '')

  useEffect(() => {
    if (!selected || detectMediaKind(selected.path || selected.name) !== 'image') return
    let cancelled = false
    const targetId = selected.id
    void api
      .readAssetPreview(targetId, false)
      .then((res) => {
        if (!cancelled) setDetailPreviewState({ assetId: targetId, preview: res })
      })
      .catch(() => {
        if (!cancelled) setDetailPreviewState({ assetId: targetId, preview: null })
      })
    return () => {
      cancelled = true
    }
  }, [setDetailPreviewState, selected])

  // 控制大图灯箱原生 <dialog> 打开关闭
  useEffect(() => {
    const dlg = lightboxDialog.current
    if (!dlg) return
    if (lightboxAsset && !dlg.open) dlg.showModal()
    if (!lightboxAsset && dlg.open) dlg.close()
  }, [lightboxDialog, lightboxAsset])

  return {
    workspaceIndex, bucket, setFolderRevision, bucketAssets, checkedIds, selected, checkedAssets,
    bucketCounts, projectMetrics, folders, trashedAssets, visible, refreshWorkspace, availableTones,
    availableStyles, pageAssets, totalPages, currentPage, detailPreview, detailPreviewLoading,
    reverseDraft, lightboxUrl,
  }
}
