import { useEffect, useState } from 'react'
import { api } from '../../api'
import { IconDownload, IconFolderMove, IconImage, IconImageTool, IconMusic, IconStar, IconUpload } from '../../components/NavIcons'
import { type Asset } from '../../types'
import { detectMediaKind, formatAssetSize as formatSize, type AssetBucket } from './assetWorkspaceIndex'
import { BUCKET_META, type GridDensity } from './assetCollections'

export function AssetCardGrid({
  assets,
  bucket,
  density,
  selectedId,
  manageMode,
  checkedIds,
  showUploadSlot,
  pathToProjectLabel,
  onUpload,
  onSelect,
  onToggleCheck,
  onToggleFavorite,
  onPreview,
  onDownload,
  onMove,
}: {
  assets: Asset[]
  bucket: AssetBucket
  density: GridDensity
  selectedId: string
  manageMode: boolean
  checkedIds: string[]
  showUploadSlot: boolean
  pathToProjectLabel: (asset: Asset) => string
  onUpload: () => void
  onSelect: (asset: Asset) => void
  onToggleCheck: (id: string) => void
  onToggleFavorite: (asset: Asset) => void
  onPreview: (asset: Asset) => void
  onDownload: (asset: Asset) => void
  onMove: (asset: Asset) => void
}) {
  const [thumbnails, setThumbnails] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    const imageAssets = assets.filter((asset) => detectMediaKind(asset.path || asset.name) === 'image')
    let cursor = 0
    const concurrency = 6

    async function worker() {
      while (!cancelled) {
        const currentIndex = cursor++
        if (currentIndex >= imageAssets.length) return
        const asset = imageAssets[currentIndex]
        const preview = await api.readAssetPreview(asset.id, true).catch(() => null)
        if (!cancelled && preview) {
          setThumbnails((current) => ({ ...current, [asset.id]: preview.dataUrl }))
        }
      }
    }

    const workers = Array.from({ length: Math.min(concurrency, imageAssets.length) }, () => worker())
    void Promise.all(workers)
    return () => {
      cancelled = true
    }
  }, [assets])

  const meta = BUCKET_META[bucket]

  return (
    <div className={`am-card-grid density-${density}`}>
      {showUploadSlot && (
        <button
          type="button"
          className="am-upload-slot-card"
          onClick={onUpload}
        >
          <span className="am-upload-slot-media">
            <IconUpload size={density === 'small' ? 20 : 22} />
          </span>
          <span className="am-upload-slot-body">
            <strong>{meta.uploadTitle}</strong>
            <small>{meta.uploadHint}</small>
          </span>
        </button>
      )}

      {assets.map((asset, index) => {
        const checked = checkedIds.includes(asset.id)
        const active = manageMode ? checked : asset.id === selectedId
        const mediaKind = detectMediaKind(asset.path || asset.name)
        const thumbUrl = thumbnails[asset.id]
        const projectOrFolder = pathToProjectLabel(asset)
        const deferClass = index >= 18 ? 'am-card-deferred' : ''

        return (
          <article
            key={asset.id}
            className={`am-asset-card ${active ? 'is-selected' : ''} ${deferClass}`}
            onClick={() => (manageMode ? onToggleCheck(asset.id) : onSelect(asset))}
          >
            <div className={`am-asset-card-media kind-${mediaKind}`}>
              {manageMode && (
                <label
                  className="am-card-checkbox"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    aria-label={`选择 ${asset.name}`}
                    onChange={() => onToggleCheck(asset.id)}
                  />
                </label>
              )}

              {asset.deletedAt === null && (
                <button
                  type="button"
                  className={`am-card-star ${asset.favorite ? 'is-fav' : ''}`}
                  aria-label={asset.favorite ? '取消收藏' : '收藏'}
                  title={asset.favorite ? '取消收藏' : '收藏'}
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggleFavorite(asset)
                  }}
                >
                  <IconStar size={12} filled={Boolean(asset.favorite)} />
                </button>
              )}

              <div className="am-asset-card-media-actions">
                <button
                  type="button"
                  className="am-card-mini-btn"
                  title="放大预览"
                  aria-label={`预览 ${asset.name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onPreview(asset)
                  }}
                >
                  <IconImageTool tool="expand" size={12} />
                </button>
                <button
                  type="button"
                  className="am-card-mini-btn"
                  title="下载"
                  aria-label={`下载 ${asset.name}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    onDownload(asset)
                  }}
                >
                  <IconDownload size={12} />
                </button>
              </div>

              {mediaKind === 'image' ? (
                thumbUrl ? (
                  <img
                    src={thumbUrl}
                    alt={asset.name}
                    decoding="async"
                    title="双击放大预览"
                    onDoubleClick={() => onPreview(asset)}
                  />
                ) : (
                  <span className="am-media-placeholder"><IconImage size={20} /></span>
                )
              ) : mediaKind === 'video' ? (
                <span className="am-media-placeholder is-video">
                  <span className="am-video-play-circle">▶</span>
                  <small>视频</small>
                </span>
              ) : (
                <span className="am-media-placeholder is-audio">
                  <IconMusic size={20} />
                  <small>音频</small>
                </span>
              )}
            </div>

            <div className="am-asset-card-body">
              <strong title={asset.name}>{asset.name}</strong>
              {density !== 'small' && (
                <div className="am-asset-card-sub">
                  <span>{formatSize(asset.size)}</span>
                  <span className="am-asset-card-origin" title={projectOrFolder}>{projectOrFolder}</span>
                </div>
              )}
              {bucket === 'local' && asset.deletedAt === null && density !== 'small' && (
                <button
                  type="button"
                  className="am-card-move-row"
                  onClick={(e) => {
                    e.stopPropagation()
                    onMove(asset)
                  }}
                >
                  <IconFolderMove size={11} /> 移动
                </button>
              )}
            </div>
          </article>
        )
      })}
    </div>
  )
}
