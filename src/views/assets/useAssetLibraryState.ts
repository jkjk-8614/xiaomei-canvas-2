import { useState } from 'react'
import { LIBRARY_IDS_KEY } from './assetWorkspaceIndex'
import { loadJsonStorage, META_KEY, COLLECTIONS_KEY, type AssetExtraMeta, type SmartCollection } from './assetCollections'

export function useAssetLibraryState() {

  // 扩展元数据、图片资产库、智能合集（localStorage 持久化）
  const [extraMeta, setExtraMeta] = useState<Record<string, AssetExtraMeta>>(() =>
    loadJsonStorage<Record<string, AssetExtraMeta>>(META_KEY, {}),
  )
  const [libraryIds, setLibraryIds] = useState<string[]>(() =>
    loadJsonStorage<string[]>(LIBRARY_IDS_KEY, []),
  )
  const [collections, setCollections] = useState<SmartCollection[]>(() =>
    loadJsonStorage<SmartCollection[]>(COLLECTIONS_KEY, []),
  )

  // 按路径导入
  const [showImport, setShowImport] = useState(false)
  const [pathInput, setPathInput] = useState('')
  const [nameInput, setNameInput] = useState('')
  const [folderInput, setFolderInput] = useState('')

  return {
    libraryIds, extraMeta, setExtraMeta, collections, setCollections, folderInput, pathInput, nameInput,
    setPathInput, setNameInput, setShowImport, setLibraryIds, showImport, setFolderInput,
  }
}
