import { useState } from 'react'
import type { MediaKind, OrientationKind } from './assetWorkspaceIndex'

export function useAssetFilterState() {

  // 目录树折叠状态
  const [typeTreeOpen, setTypeTreeOpen] = useState(true)
  const [projectTreeOpen, setProjectTreeOpen] = useState(true)
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(() => new Set())
  const [folderTreeOpen, setFolderTreeOpen] = useState(true)
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set())
  const [savedFolders, setSavedFolders] = useState<string[]>([])

  // 筛选展开栏
  const [filterOpen, setFilterOpen] = useState(false)
  const [draftType, setDraftType] = useState<'all' | MediaKind>('all')
  const [draftOrientation, setDraftOrientation] = useState<'all' | Exclude<OrientationKind, 'unknown'>>('all')
  const [draftTone, setDraftTone] = useState('')
  const [draftStyle, setDraftStyle] = useState('')
  const [draftAllScopes, setDraftAllScopes] = useState(false)

  const [appliedType, setAppliedType] = useState<'all' | MediaKind>('all')
  const [appliedOrientation, setAppliedOrientation] = useState<'all' | Exclude<OrientationKind, 'unknown'>>('all')
  const [appliedTone, setAppliedTone] = useState('')
  const [appliedStyle, setAppliedStyle] = useState('')
  const [appliedAllScopes, setAppliedAllScopes] = useState(false)

  return {
    setSavedFolders, savedFolders, appliedAllScopes, appliedType, appliedOrientation, appliedTone,
    appliedStyle, setAppliedType, draftType, setAppliedOrientation, draftOrientation, setAppliedTone,
    draftTone, setAppliedStyle, draftStyle, setAppliedAllScopes, draftAllScopes, setDraftType,
    setDraftOrientation, setDraftTone, setDraftStyle, setDraftAllScopes, setFolderTreeOpen,
    setCollapsedFolders, collapsedFolders, setTypeTreeOpen, typeTreeOpen, setProjectTreeOpen,
    projectTreeOpen, expandedProjects, setExpandedProjects, folderTreeOpen, filterOpen, setFilterOpen,
  }
}
