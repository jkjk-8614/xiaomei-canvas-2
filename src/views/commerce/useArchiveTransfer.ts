import { useCallback } from 'react'
import { api } from '../../api'
import type { CanvasProject } from '../../types'
import { LAST_CANVAS_KEY } from './archiveModel'
import type { useCommerceArchiveSectionState } from './useCommerceArchiveSectionState'
import type { CommerceArchiveSection } from './CommerceArchiveSection'

type SourceProps = Parameters<typeof CommerceArchiveSection>[0]

interface Inputs {
  commerceArchiveSectionState: ReturnType<typeof useCommerceArchiveSectionState>
  tab: SourceProps['tab']
}

export function useArchiveTransfer({ commerceArchiveSectionState, tab }: Inputs) {
  const {
    setCanvases, setSelectedCanvasId, selectedCanvasId, canvases, pushToast, productTitle, itemId,
    category, snap, downloadingKey, setDownloadingKey, sendingToCanvas, setSendingToCanvas,
    setLastSentCanvas,
  } = commerceArchiveSectionState

  const loadAvailableCanvases = useCallback(async (): Promise<CanvasProject[]> => {
    try {
      const { canvases: allCanvases, folders } = await api.getCanvasWorkspace()
      const activeFolderIds = new Set(folders.filter((f) => !f.deletedAt).map((f) => f.id))
      const available = allCanvases.filter(
        (c) => !c.deletedAt && (activeFolderIds.size === 0 || activeFolderIds.has(c.folderId)),
      )
      setCanvases(available)
      setSelectedCanvasId((prev) => {
        if (prev && available.some((c) => c.id === prev)) return prev
        const fallback = available[0]?.id ?? ''
        if (fallback) {
          try {
            localStorage.setItem(LAST_CANVAS_KEY, fallback)
          } catch {
            // 忽略存储限制
          }
        }
        return fallback
      })
      return available
    } catch {
      return []
    }
  }, [setCanvases, setSelectedCanvasId])

  function handleSelectCanvasId(nextId: string) {
    setSelectedCanvasId(nextId)
    try {
      localStorage.setItem(LAST_CANVAS_KEY, nextId)
    } catch {
      // 忽略存储限制
    }
  }

  async function resolveTargetCanvasId(): Promise<string> {
    if (selectedCanvasId && canvases.some((c) => c.id === selectedCanvasId)) {
      return selectedCanvasId
    }
    const available = await loadAvailableCanvases()
    if (available.length > 0) {
      const hit = available.find((c) => c.id === selectedCanvasId) ?? available[0]
      handleSelectCanvasId(hit.id)
      return hit.id
    }
    // 若还没有任何画布，自动新建一个「商品分析素材」画布，保证一键发送到画布零阻断
    const created = await api.createCanvas({ title: '商品分析素材' })
    setCanvases([created])
    handleSelectCanvasId(created.id)
    return created.id
  }

  function copyValue(label: string, value: string) {
    if (!value || value === '未返回' || value === '未识别') {
      pushToast({ title: `当前暂无可复制的${label}`, body: '', tone: 'error' })
      return
    }
    void navigator.clipboard?.writeText(value).then(() => {
      pushToast({ title: `已复制${label}`, body: value.slice(0, 48), tone: 'success' })
    })
  }

  function buildInfoMarkdown(): string {
    return [
      `# ${productTitle}`,
      `- 商品链接：${tab.url}`,
      `- 商品ID：${itemId}`,
      `- 类目：${category}`,
      snap?.price ? `- 价格：¥${snap.price}` : '',
      snap?.sales ? `- 销量：${snap.sales}` : '',
      snap?.params?.length ? `\n## 参数信息\n${snap.params.map((p) => `- ${p}`).join('\n')}` : '',
      snap?.description ? `\n## 页面摘要\n${snap.description}` : '',
      tab.materials['商品信息']?.trim() ? `\n## 补充说明\n${tab.materials['商品信息'].trim()}` : '',
    ].filter(Boolean).join('\n')
  }

  async function handleDownload(
    key: string,
    label: string,
    payload: Parameters<typeof api.exportCommerceMaterials>[0],
  ) {
    if (downloadingKey) return
    setDownloadingKey(key)
    try {
      const res = await api.exportCommerceMaterials(payload)
      pushToast({
        title: `已导出${label}（${res.count} 项）`,
        body: res.dirPath,
        tone: 'success',
      })
      void api.openFolder(res.dirPath).catch(() => undefined)
    } catch (err) {
      pushToast({ title: `导出${label}失败`, body: String(err), tone: 'error' })
    } finally {
      setDownloadingKey(null)
    }
  }

  async function sendPayloadToCanvas({
    title,
    imageUrls = [],
    localImagePaths = [],
    stitchLong = false,
    groupAsGallery = true,
    promptText,
  }: {
    title: string
    imageUrls?: string[]
    localImagePaths?: string[]
    stitchLong?: boolean
    groupAsGallery?: boolean
    promptText?: string
  }) {
    if (sendingToCanvas) return
    setSendingToCanvas(true)
    try {
      const canvasId = await resolveTargetCanvasId()
      const updated = await api.sendCommerceAssetsToCanvas({
        canvasId,
        title,
        imageUrls,
        localImagePaths,
        stitchLong,
        groupAsGallery,
        promptText,
      })
      setLastSentCanvas(updated)
      pushToast({
        title: `已发送到画布「${updated.title}」`,
        body: stitchLong
          ? '高清详情长图已添加到画布'
          : promptText && imageUrls.length === 0 && localImagePaths.length === 0
            ? '已作为文本节点添加到画布'
            : `已添加 ${imageUrls.length + localImagePaths.length} 张商品图${groupAsGallery && imageUrls.length + localImagePaths.length > 1 ? '（已打包多图合集）' : ''}`,
        tone: 'success',
      })
    } catch (err) {
      pushToast({ title: '发送到画布失败', body: String(err), tone: 'error' })
    } finally {
      setSendingToCanvas(false)
    }
  }

  return {
    loadAvailableCanvases, copyValue, handleDownload, buildInfoMarkdown, sendPayloadToCanvas,
    handleSelectCanvasId,
  }
}
