import { useEffect, useId, useRef, useState } from 'react'
import { api, type MediaStorageImage, type MediaStorageImagePage } from '../../api'
import { IconCheck, IconExternal, IconImage, IconLink, IconRefresh, IconTrash, IconUpload, IconX } from '../../components/NavIcons'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import { formatAssetSize } from './assetWorkspaceIndex'

function imageName(image: MediaStorageImage): string {
  return image.key.split('/').pop() || image.key
}

function RemoteImage({ image, preview = false, first = false }: {
  image: MediaStorageImage
  preview?: boolean
  first?: boolean
}) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return <span className={preview ? 'am-cloud-preview-unavailable' : 'am-cloud-thumbnail-unavailable'}>
      <IconImage size={preview ? 30 : 20} />
      <span>公网图片无法读取</span>
    </span>
  }
  return <img
    className={preview ? 'am-lightbox-img' : undefined}
    src={image.url}
    alt={preview ? imageName(image) : ''}
    loading={preview || first ? undefined : 'lazy'}
    fetchPriority={first ? 'high' : undefined}
    decoding="async"
    referrerPolicy="no-referrer"
    onError={() => setFailed(true)}
  />
}

export function MediaStorageGallery() {
  const [page, setPage] = useState<MediaStorageImagePage>()
  const [request, setRequest] = useState<{ cursor?: string }>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<MediaStorageImage>()
  const [linkFeedback, setLinkFeedback] = useState('')
  const [selection, setSelection] = useState<{ storageId: string; keys: Set<string> }>()
  const [deleting, setDeleting] = useState(false)
  const [deleteFeedback, setDeleteFeedback] = useState('')
  const previewDialog = useRef<HTMLDialogElement>(null)
  const deleteDialog = useRef<HTMLDialogElement>(null)
  const deleteDialogTitle = useId()
  const deleteDialogDescription = useId()
  const selectionPanelId = useId()
  const lightDismiss = useDialogLightDismiss()
  const checkedKeys = page?.provider === 'r2' && selection?.storageId === page.storageId
    ? selection.keys
    : undefined
  const [uploadProgress, setUploadProgress] = useState('')
  const [uploadFeedback, setUploadFeedback] = useState('')
  const busy = loading || deleting || Boolean(uploadProgress)

  useEffect(() => {
    let active = true
    void api.listMediaStorageImages(request.cursor).then(result => {
      if (!active) return
      setSelection(previous => previous?.storageId === result.storageId ? previous : undefined)
      setPage(previous => {
        if (!request.cursor || previous?.storageId !== result.storageId) {
          return result
        }
        const images = new Map(previous.images.map(image => [image.key, image]))
        for (const image of result.images) images.set(image.key, image)
        return { ...result, images: [...images.values()] }
      })
    }).catch((err: unknown) => {
      if (active) setError(String(err))
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [request])

  useEffect(() => {
    const dialog = previewDialog.current
    if (selected && dialog && !dialog.open) dialog.showModal()
  }, [selected])

  function load(cursor?: string) {
    setUploadFeedback('')
    setError('')
    setDeleteFeedback('')
    if (!cursor) setSelection(undefined)
    setLoading(true)
    setRequest({ cursor })
  }

  async function uploadImages() {
    if (!page || busy || checkedKeys) return
    setUploadProgress('选择图片…')
    try {
      const paths = await api.pickImageFiles(true)
      if (!paths.length) return
      setError('')
      setDeleteFeedback('')
      setUploadFeedback('')
      const failures: string[] = []
      for (const [index, path] of paths.entries()) {
        setUploadProgress(`上传中 ${index + 1}/${paths.length}`)
        try {
          const image = await api.uploadMediaStorageImage(page.storageId, path)
          setPage(previous => previous?.storageId === page.storageId
            ? { ...previous, images: [image, ...previous.images.filter(item => item.key !== image.key)] }
            : previous)
        } catch (err: unknown) {
          failures.push(`${path.split(/[\\/]/).pop()}：${String(err)}`)
        }
      }
      const count = paths.length - failures.length
      if (count) setUploadFeedback(`已上传 ${count} 张图片`)
      if (failures.length) setError(`${failures.length} 张上传失败。${failures[0]}`)
    } catch (err: unknown) {
      setError(String(err))
    } finally {
      setUploadProgress('')
    }
  }

  function toggleChecked(key: string) {
    setSelection(previous => {
      if (!previous) return previous
      const keys = new Set(previous.keys)
      if (keys.has(key)) keys.delete(key)
      else keys.add(key)
      return { ...previous, keys }
    })
  }

  async function deleteChecked() {
    if (!page || !checkedKeys?.size || busy) return
    deleteDialog.current?.close()
    setDeleting(true)
    setUploadFeedback('')
    setError('')
    setDeleteFeedback('')
    try {
      const result = await api.deleteMediaStorageImages(page.storageId, [...checkedKeys])
      const deleted = new Set(result.deletedKeys)
      setPage(previous => previous?.storageId === page.storageId
        ? { ...previous, images: previous.images.filter(image => !deleted.has(image.key)) }
        : previous)
      setSelection(previous => previous?.storageId === page.storageId
        ? { ...previous, keys: new Set([...previous.keys].filter(key => !deleted.has(key))) }
        : previous)
      if (deleted.size > 0) setDeleteFeedback(`已删除 ${deleted.size} 张图片`)
      if (result.error) setError(`${checkedKeys.size - deleted.size} 张图片未确认删除。${result.error}`)
    } catch (err: unknown) {
      setError(String(err))
    } finally {
      setDeleting(false)
    }
  }

  async function copyLink(image: MediaStorageImage) {
    try {
      await navigator.clipboard.writeText(image.url)
      setLinkFeedback('已复制公网链接')
    } catch {
      setLinkFeedback('复制失败，请在浏览器中打开图片后复制地址。')
    }
  }

  function openLink(image: MediaStorageImage) {
    setLinkFeedback('')
    void api.openExternalUrl(image.url).catch(() => {
      setLinkFeedback('无法打开浏览器，可以复制公网链接后手动打开。')
    })
  }

  return (
    <section id="am-cloud-gallery-panel" className="card am-main-pane am-cloud-gallery"
      role="tabpanel" aria-labelledby="am-cloud-gallery-tab" aria-busy={busy}>
      <header className="am-main-header">
        <div className="am-main-title-block">
          <h2 id="am-cloud-gallery-title">图床素材</h2>
          {page && <small>{page.providerName} / {page.location}</small>}
        </div>
        <div className="am-main-controls">
          {!checkedKeys && (
            <button type="button" className="btn small primary" disabled={!page || busy}
              onClick={() => void uploadImages()}>
              <IconUpload size={14} /> {uploadProgress || '上传图片'}
            </button>
          )}
          {page?.provider === 'r2' && (
            <button type="button" className="btn small" aria-expanded={Boolean(checkedKeys)}
              aria-controls={checkedKeys ? selectionPanelId : undefined}
              disabled={busy || (!checkedKeys && page.images.length === 0)}
              onClick={() => setSelection(checkedKeys ? undefined : { storageId: page.storageId, keys: new Set() })}>
              {checkedKeys ? '完成' : '管理'}
            </button>
          )}
          <button type="button" className="btn small" onClick={() => load()} disabled={busy}>
            <IconRefresh size={14} /> {loading ? '正在读取' : '刷新'}
          </button>
        </div>
      </header>

      {page && checkedKeys && (
        <div className="am-batch-panel" id={selectionPanelId}>
          <div className="am-batch-row">
            <span className="am-batch-caption">已选 {checkedKeys.size} 张图片</span>
            <div className="am-batch-actions">
              <button type="button" className="btn small" disabled={busy || checkedKeys.size === page.images.length}
                onClick={() => setSelection({ storageId: page.storageId, keys: new Set(page.images.map(image => image.key)) })}>
                <IconCheck size={12} /> 全选已加载
              </button>
              <button type="button" className="btn small" disabled={busy || checkedKeys.size === 0}
                onClick={() => setSelection({ storageId: page.storageId, keys: new Set() })}>
                清空
              </button>
              <button type="button" className="btn small danger" disabled={busy || checkedKeys.size === 0}
                onClick={() => deleteDialog.current?.showModal()}>
                <IconTrash size={12} /> {deleting ? '正在删除…' : '删除所选'}
              </button>
            </div>
          </div>
        </div>
      )}

      {(uploadFeedback || deleteFeedback) && <p className="am-cloud-gallery-message" role="status">{uploadFeedback || deleteFeedback}</p>}
      {error && <p className="am-cloud-gallery-message" role="alert">{error}</p>}
      <div className="am-main-scroll">
        {page && page.images.length > 0 ? (
          <div className="am-card-grid density-large">
            {page.images.map((image, index) => {
              const checked = checkedKeys?.has(image.key) ?? false
              const card = <>
                <span className="am-asset-card-media">
                  {checkedKeys && <span className="am-card-checkbox">
                    <input type="checkbox" aria-label={`选择 ${image.key}`} checked={checked} disabled={busy}
                      onChange={() => toggleChecked(image.key)} />
                  </span>}
                  <RemoteImage key={image.url} image={image} first={index === 0} />
                </span>
                <span className="am-asset-card-body">
                  <strong>{imageName(image)}</strong>
                  <span className="am-asset-card-sub">{formatAssetSize(image.size)}</span>
                </span>
              </>
              return checkedKeys ? (
                <label key={image.key} className={`am-asset-card am-cloud-card${checked ? ' is-selected' : ''}`} title={image.key}>
                  {card}
                </label>
              ) : (
                <button key={image.key} type="button" className="am-asset-card am-cloud-card"
                  aria-label={`预览 ${imageName(image)}`} title={image.key} onClick={() => setSelected(image)}>
                  {card}
                </button>
              )
            })}
          </div>
        ) : !error && (
          <p className="am-cloud-gallery-message muted" role="status">
            {loading ? '正在读取图床图片…' : page?.nextCursor ? '这一批未找到图片，可以继续加载。' : '图床里暂无可浏览的图片。'}
          </p>
        )}
      </div>

      {page?.nextCursor && (
        <footer className="am-pagination">
          <button type="button" className="btn small" disabled={busy} onClick={() => load(page.nextCursor ?? undefined)}>
            {loading ? '加载中…' : '加载更多'}
          </button>
        </footer>
      )}

      <dialog ref={deleteDialog} className="settings-dialog am-cloud-delete-dialog"
        aria-labelledby={deleteDialogTitle} aria-describedby={deleteDialogDescription}>
        <form method="dialog">
          <h1 id={deleteDialogTitle}>删除 {checkedKeys?.size ?? 0} 张图床图片？</h1>
          <p id={deleteDialogDescription}>
            图片将从存储桶「{page?.location}」永久删除，已引用的公网链接可能失效。
          </p>
          <div className="am-batch-actions">
            <button type="submit" className="btn small" autoFocus>取消</button>
            <button type="button" className="btn small danger" onClick={() => void deleteChecked()}>永久删除</button>
          </div>
        </form>
      </dialog>

      <dialog
        ref={previewDialog}
        className="am-lightbox-dialog"
        aria-label={selected ? `预览 ${imageName(selected)}` : '图床图片预览'}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          setSelected(undefined)
          setLinkFeedback('')
        }}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        {selected && (
          <div className="am-lightbox-stage">
            <div className="am-lightbox-top-actions">
              <button type="button" className="am-lightbox-copy-btn" onClick={() => void copyLink(selected)}>
                <IconLink size={14} /> 复制公网链接
              </button>
              <button type="button" className="am-lightbox-copy-btn" onClick={() => openLink(selected)}>
                <IconExternal size={14} /> 在浏览器打开
              </button>
              <button type="button" className="am-lightbox-close-btn" aria-label="关闭预览" onClick={() => previewDialog.current?.close()}>
                <IconX size={16} />
              </button>
            </div>
            <RemoteImage key={selected.url} image={selected} preview />
            <p className="am-cloud-link-feedback" role="status">{linkFeedback}</p>
          </div>
        )}
      </dialog>
    </section>
  )
}
