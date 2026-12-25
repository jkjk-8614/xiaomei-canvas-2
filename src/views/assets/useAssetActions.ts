import { useCallback } from 'react'
import { api } from '../../api'
import { useWorkbench } from '../../store'
import type { Asset } from '../../types'
import { LIBRARY_IDS_KEY, detectMediaKind, normalizeFsPath, stripBucketFolderPrefix, type AssetBucket } from './assetWorkspaceIndex'
import {
  META_KEY, COLLECTIONS_KEY, saveJsonStorage, BUCKET_META, type NavScope, type AssetExtraMeta,
  type SmartCollection,
} from './assetCollections'
import type { useAssetsViewState } from './useAssetsViewState'
import type { useAssetFilterState } from './useAssetFilterState'
import type { useAssetLibraryState } from './useAssetLibraryState'
import type { useAssetDialogs } from './useAssetDialogs'
import type { useAssetFilters } from './useAssetFilters'

interface Inputs {
  assetsViewState: ReturnType<typeof useAssetsViewState>
  assetFilterState: ReturnType<typeof useAssetFilterState>
  assetLibraryState: ReturnType<typeof useAssetLibraryState>
  assetDialogs: ReturnType<typeof useAssetDialogs>
  assetFilters: ReturnType<typeof useAssetFilters>
}

export function useAssetActions({ assetsViewState, assetFilterState, assetLibraryState, assetDialogs, assetFilters }: Inputs) {
  const {
    setBucketOverride, setNavScope, setPage, setCheckedIds, query, navScope, pushToast, setQuery,
    refreshAssets, pickImageFiles, importAsset, setSelectedId, updateAsset, clearError, assets,
    trashAsset,
  } = assetsViewState
  const {
    setAppliedType, draftType, setAppliedOrientation, draftOrientation, setAppliedTone, draftTone,
    setAppliedStyle, draftStyle, setAppliedAllScopes, draftAllScopes, setDraftType, setDraftOrientation,
    setDraftTone, setDraftStyle, setDraftAllScopes, appliedType, appliedOrientation, appliedTone,
    appliedStyle, appliedAllScopes, setFolderTreeOpen, setCollapsedFolders,
  } = assetFilterState
  const {
    setExtraMeta, collections, setCollections, folderInput, pathInput, nameInput, setPathInput,
    setNameInput, setShowImport, extraMeta, libraryIds, setLibraryIds,
  } = assetLibraryState
  const {
    setEditing, setEditMode, setEditName, setEditFolder, setEditTagsText, setEditToneText,
    setEditStyleText, setEditError, editDialog, editing, savingEdit, editMode, editTagsText,
    editToneText, editStyleText, setSavingEdit, editName, editFolder,
  } = assetDialogs
  const { workspaceIndex, bucket, setFolderRevision, bucketAssets, checkedIds } = assetFilters

  const updateMetaForAsset = useCallback((assetId: string, patch: Partial<AssetExtraMeta>) => {
    setExtraMeta((curr) => {
      const next = { ...curr, [assetId]: { ...curr[assetId], ...patch } }
      saveJsonStorage(META_KEY, next)
      return next
    })
  }, [setExtraMeta])

  const pathToProjectLabel = useCallback(
    (asset: Asset) => {
      const links = workspaceIndex.pathToCanvases.get(normalizeFsPath(asset.path))
      if (links && links.length > 0) return links[0].folderTitle
      const inferred = workspaceIndex.inferred.get(normalizeFsPath(asset.path))
      if (inferred) return inferred.title
      const rel = stripBucketFolderPrefix(asset.folder, bucket)
      return rel || (bucket === 'local' ? '根目录' : BUCKET_META[bucket].label)
    },
    [workspaceIndex, bucket],
  )

  function switchBucket(next: AssetBucket) {
    setBucketOverride(next)
    setNavScope({ kind: 'all' })
    setPage(1)
    setCheckedIds([])
  }

  function applyFilterPanel() {
    setAppliedType(draftType)
    setAppliedOrientation(draftOrientation)
    setAppliedTone(draftTone)
    setAppliedStyle(draftStyle)
    setAppliedAllScopes(draftAllScopes)
    setPage(1)
  }

  function resetFilterPanel() {
    setDraftType('all')
    setDraftOrientation('all')
    setDraftTone('')
    setDraftStyle('')
    setDraftAllScopes(false)
    setAppliedType('all')
    setAppliedOrientation('all')
    setAppliedTone('')
    setAppliedStyle('')
    setAppliedAllScopes(false)
    setPage(1)
  }

  function saveCurrentCollection() {
    const defaultName =
      query.trim()
      || (navScope.kind === 'folder' ? navScope.folderKey : '')
      || BUCKET_META[bucket].label
    const label = window.prompt('为当前筛选合集命名', defaultName)
    if (!label?.trim()) return
    const next: SmartCollection = {
      id: `${Date.now()}`,
      name: label.trim(),
      bucket,
      mediaKind: appliedType,
      orientation: appliedOrientation,
      tone: appliedTone,
      style: appliedStyle,
      folder: navScope.kind === 'folder' ? navScope.folderFull : null,
      projectId: navScope.kind === 'project' ? navScope.projectId : null,
      canvasId: navScope.kind === 'project' ? (navScope.canvasId ?? null) : null,
      query,
      favoritesOnly: navScope.kind === 'favorites',
      libraryOnly: navScope.kind === 'library',
      allScopes: appliedAllScopes,
    }
    const updated = [next, ...collections]
    setCollections(updated)
    saveJsonStorage(COLLECTIONS_KEY, updated)
    pushToast({ title: '已保存智能合集', body: next.name, tone: 'success' })
  }

  function applyCollection(col: SmartCollection) {
    setBucketOverride(col.bucket)
    setQuery(col.query)
    setDraftType(col.mediaKind)
    setAppliedType(col.mediaKind)
    setDraftOrientation(col.orientation)
    setAppliedOrientation(col.orientation)
    setDraftTone(col.tone)
    setAppliedTone(col.tone)
    setDraftStyle(col.style)
    setAppliedStyle(col.style)
    setDraftAllScopes(col.allScopes)
    setAppliedAllScopes(col.allScopes)
    if (col.favoritesOnly) setNavScope({ kind: 'favorites' })
    else if (col.libraryOnly) setNavScope({ kind: 'library' })
    else if (col.projectId) setNavScope({ kind: 'project', projectId: col.projectId, canvasId: col.canvasId ?? undefined })
    else if (col.folder) setNavScope({ kind: 'folder', folderKey: stripBucketFolderPrefix(col.folder, col.bucket), folderFull: col.folder })
    else setNavScope({ kind: 'all' })
    setPage(1)
  }

  async function saveFolder(previous?: Extract<NavScope, { kind: 'folder' }>) {
    const input = previous
      ? window.prompt('重命名当前文件夹', previous.folderKey)
      : window.prompt('在「本地素材」下输入新文件夹名称')
    if (!input?.trim()) return
    const folderKey = input.replaceAll('/', '\\').split('\\').map(part => part.trim()).filter(Boolean).join('\\')
    if (!folderKey || folderKey === previous?.folderKey) return
    const folderFull = `本地素材\\${folderKey}`
    try {
      await api.saveAssetFolder(folderFull, previous?.folderFull)
      if (previous) await refreshAssets()
      else setFolderRevision(revision => revision + 1)
      setNavScope({ kind: 'folder', folderKey, folderFull })
      setPage(1)
      setFolderTreeOpen(true)
      setCollapsedFolders(new Set())
      pushToast({ title: previous ? '已重命名文件夹' : '已新建文件夹', body: folderKey, tone: 'success' })
    } catch (error) {
      pushToast({ title: '保存文件夹失败', body: String(error), tone: 'error' })
    }
  }

  async function deleteCurrentFolder() {
    if (navScope.kind !== 'folder') return
    const full = navScope.folderFull.replaceAll('/', '\\')
    const ids = bucketAssets.filter(asset => {
      const folder = asset.folder.replaceAll('/', '\\')
      return folder === full || folder.startsWith(full + '\\')
    }).map(asset => asset.id)
    const question = ids.length
      ? `移除文件夹「${navScope.folderKey}」和子文件夹，并将其中 ${ids.length} 项素材移入回收站吗？`
      : `移除空文件夹「${navScope.folderKey}」和子文件夹吗？`
    if (!window.confirm(question)) return
    try {
      await api.trashAssetFolder(full, ids)
      setNavScope({ kind: 'all' })
      setPage(1)
      await refreshAssets()
    } catch (error) {
      pushToast({ title: '移除文件夹失败', body: String(error), tone: 'error' })
    }
  }

  async function uploadFiles() {
    const paths = await pickImageFiles(true)
    if (!paths.length) return
    const targetFolder =
      navScope.kind === 'folder'
        ? navScope.folderFull
        : BUCKET_META[bucket].label
    let lastImported: Asset | null = null
    for (const p of paths) {
      const imported = await importAsset({ path: p, folder: targetFolder })
      if (imported) lastImported = imported
    }
    if (lastImported) {
      setPage(1)
      setSelectedId(lastImported.id)
      pushToast({ title: '上传完成', body: `已导入 ${paths.length} 个文件到「${BUCKET_META[bucket].label}」`, tone: 'success' })
    }
  }

  async function handleImportByPath(e: React.FormEvent) {
    e.preventDefault()
    const folder = folderInput.trim() || BUCKET_META[bucket].label
    const ok = await importAsset({
      path: pathInput,
      name: nameInput.trim() || undefined,
      folder,
    })
    if (ok) {
      setPathInput('')
      setNameInput('')
      setShowImport(false)
      setSelectedId(ok.id)
    }
  }

  function openEditDialog(asset: Asset, mode: 'rename' | 'move' | 'tags') {
    const meta = extraMeta[asset.id]
    setEditing(asset)
    setEditMode(mode)
    setEditName(asset.name)
    setEditFolder(asset.folder)
    setEditTagsText((meta?.tags ?? []).join('、'))
    setEditToneText(meta?.tone ?? '')
    setEditStyleText(meta?.style ?? '')
    setEditError('')
    editDialog.current?.showModal()
  }

  async function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!editing || savingEdit) return
    if (editMode === 'tags') {
      const tags = editTagsText
        .split(/[\n,，、\s]+/)
        .map((s) => s.trim())
        .filter(Boolean)
      updateMetaForAsset(editing.id, {
        tags,
        tone: editToneText.trim(),
        style: editStyleText.trim(),
      })
      editDialog.current?.close()
      pushToast({ title: '已更新分类与标签', body: editing.name, tone: 'success' })
      return
    }
    setSavingEdit(true)
    setEditError('')
    const ok = await updateAsset(editing.id, {
      name: editName.trim() || editing.name,
      folder: editFolder.trim(),
      favorite: editing.favorite,
    })
    setSavingEdit(false)
    if (ok) {
      editDialog.current?.close()
    } else {
      setEditError(useWorkbench.getState().bannerError || '保存失败，请重试。')
      clearError()
    }
  }

  async function toggleFavorite(asset: Asset) {
    await updateAsset(asset.id, {
      name: asset.name,
      folder: asset.folder,
      favorite: !asset.favorite,
    })
  }

  function addAssetsToImageLibrary(ids: string[]) {
    if (!ids.length) return
    const next = [...new Set([...libraryIds, ...ids])]
    setLibraryIds(next)
    saveJsonStorage(LIBRARY_IDS_KEY, next)
    pushToast({ title: '已加入图片资产库', body: `共 ${ids.length} 项素材`, tone: 'success' })
  }

  async function copySelectedToCanvas(targetAssets: Asset[]) {
    const imagePaths = targetAssets.filter((a) => detectMediaKind(a.path) === 'image').map((a) => a.path)
    if (!imagePaths.length) {
      pushToast({ title: '没有可发送的图片', body: '请至少选择 1 张图片素材', tone: 'error' })
      return
    }
    const created = await api
      .createCanvas({
        title: `素材画布 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`,
        graphJson: JSON.stringify({
          nodes: imagePaths.map((path, idx) => ({
            id: crypto.randomUUID(),
            type: 'uploadNode',
            position: { x: 80 + (idx % 3) * 340, y: 80 + Math.floor(idx / 3) * 340 },
            data: { path, label: path.split(/[\\/]/).pop() ?? '素材' },
          })),
          edges: [],
        }),
      })
      .catch(() => null)
    if (created) {
      useWorkbench.setState({ requestedCanvas: created, tab: 'canvas' })
      pushToast({ title: '已复制到画布', body: `已在画布中打开 ${imagePaths.length} 张素材`, tone: 'success' })
    }
  }

  async function bulkMoveSelected() {
    if (!checkedIds.length) return
    const target = window.prompt('输入目标文件夹名称', `${BUCKET_META[bucket].label}\\新分类`)
    if (!target?.trim()) return
    for (const id of checkedIds) {
      const a = assets.find((item) => item.id === id)
      if (a) {
        await updateAsset(a.id, { name: a.name, folder: target.trim(), favorite: a.favorite })
      }
    }
    setCheckedIds([])
    pushToast({ title: '已移动所选素材', body: `共移动 ${checkedIds.length} 项到「${target.trim()}」`, tone: 'success' })
  }

  async function bulkTrashSelected() {
    if (!checkedIds.length) return
    if (!window.confirm(`确定将选中的 ${checkedIds.length} 项素材移入回收站吗？`)) return
    for (const id of checkedIds) {
      await trashAsset(id)
    }
    setCheckedIds([])
  }

  return {
    updateMetaForAsset, switchBucket, saveFolder, deleteCurrentFolder, applyCollection, uploadFiles,
    saveCurrentCollection, resetFilterPanel, applyFilterPanel, copySelectedToCanvas,
    addAssetsToImageLibrary, bulkMoveSelected, bulkTrashSelected, handleImportByPath,
    pathToProjectLabel, toggleFavorite, openEditDialog, handleSaveEdit,
  }
}
