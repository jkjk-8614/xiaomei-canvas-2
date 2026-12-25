import { api } from '../../api'
import type { VideoAssetGroup } from '../../types'
import type { useVideoWorkbenchViewState } from './useVideoWorkbenchViewState'

interface Inputs {
  videoWorkbenchViewState: ReturnType<typeof useVideoWorkbenchViewState>
}

export function useVideoGroupActions({ videoWorkbenchViewState }: Inputs) {
  const {
    setBusy, setError, loadAll, pushToast, newGroupName, groups, newGroupImages, setGroups,
    setSelectedGroupIds, setNewGroupName, setNewGroupImages, setNewGroupOpen,
  } = videoWorkbenchViewState

  async function refreshFromFolder() {
    setBusy(true)
    setError('')
    try {
      const added = await api.scanVideoGroups()
      await loadAll()
      pushToast({
        title: '已刷新视频素材',
        body: added > 0 ? `从本地目录同步了 ${added} 个素材组` : '素材组列表已是最新',
        tone: 'success',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateGroup() {
    const name = newGroupName.trim() || `商品素材组 ${groups.length + 1}`
    setBusy(true)
    setError('')
    try {
      const created = await api.createVideoGroup({ name, imagePaths: newGroupImages })
      setGroups((curr) => [created, ...curr])
      setSelectedGroupIds((curr) => [...new Set([...curr, created.id])])
      setNewGroupName('')
      setNewGroupImages([])
      setNewGroupOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function updateGroupImages(group: VideoAssetGroup, nextPaths: string[]) {
    try {
      const updated = await api.updateVideoGroup(group.id, {
        name: group.name,
        imagePaths: nextPaths,
      })
      setGroups((curr) => curr.map((item) => (item.id === group.id ? updated : item)))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function renameGroup(group: VideoAssetGroup, nextName: string) {
    const trimmed = nextName.trim()
    if (!trimmed || trimmed === group.name) return
    try {
      const updated = await api.updateVideoGroup(group.id, {
        name: trimmed,
        imagePaths: group.imagePaths,
      })
      setGroups((curr) => curr.map((item) => (item.id === group.id ? updated : item)))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function removeGroup(id: string) {
    try {
      await api.deleteVideoGroup(id)
      setGroups((curr) => curr.filter((g) => g.id !== id))
      setSelectedGroupIds((curr) => curr.filter((x) => x !== id))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return { refreshFromFolder, renameGroup, removeGroup, updateGroupImages, handleCreateGroup }
}
