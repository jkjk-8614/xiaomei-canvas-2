import { useState } from 'react'
import { useWorkbench } from '../../store'
import { useAssetRefreshOnFocus } from './useAssetRefreshOnFocus'
import type { CanvasWorkspace } from '../../types'
import type { AssetBucket } from './assetWorkspaceIndex'
import { GRID_DENSITY_KEY, type NavScope, type GridDensity } from './assetCollections'

export function useAssetsViewState() {

  useAssetRefreshOnFocus()
  const {
    assets,
    assetScan,
    providers,
    importAsset,
    updateAsset,
    refreshAssets,
    trashAsset,
    restoreAsset,
    purgeAsset,
    clearError,
    attachAssetAsReference,
    pickImageFiles,
    scanAssets,
    pushToast,
    runMultimodalChat,
  } = useWorkbench()

  const [bucketOverride, setBucketOverride] = useState<AssetBucket | null>(null)
  const [showMediaGallery, setShowMediaGallery] = useState(false)
  const [navScope, setNavScope] = useState<NavScope>({ kind: 'all' })
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState('')
  const [manageMode, setManageMode] = useState(false)
  const [selection, setCheckedIds] = useState<string[]>([])
  const [gridDensity, setGridDensity] = useState<GridDensity>(() => {
    try {
      const raw = localStorage.getItem(GRID_DENSITY_KEY)
      if (raw === 'small' || raw === 'medium' || raw === 'large') return raw
    } catch {
      // ignore storage error
    }
    return 'medium'
  })
  const updateGridDensity = (next: GridDensity) => {
    setGridDensity(next)
    try {
      localStorage.setItem(GRID_DENSITY_KEY, next)
    } catch {
      // ignore storage error
    }
  }
  const [workspace, setWorkspace] = useState<CanvasWorkspace | null>(null)

  return {
    providers, setWorkspace, scanAssets, workspace, assets, bucketOverride, pushToast, navScope, query,
    selection, page, selectedId, setBucketOverride, setNavScope, setPage, setCheckedIds, setQuery,
    refreshAssets, pickImageFiles, importAsset, setSelectedId, updateAsset, clearError, trashAsset,
    runMultimodalChat, assetScan, showMediaGallery, setShowMediaGallery, manageMode, setManageMode,
    gridDensity, updateGridDensity, restoreAsset, purgeAsset, attachAssetAsReference,
  }
}
