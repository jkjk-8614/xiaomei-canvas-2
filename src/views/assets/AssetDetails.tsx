import { api, type AssetPreview } from '../../api'
import { IconDownload, IconEdit, IconFolderMove, IconImage, IconImageTool, IconMusic, IconStar, IconTrash } from '../../components/NavIcons'
import { useWorkbench, type Toast } from '../../store'
import { type Asset } from '../../types'
import {
  formatAssetSize as formatSize, mediaKindLabel, stripBucketFolderPrefix, type AssetBucket,
  type MediaKind, type CanvasPathLink,
} from './assetWorkspaceIndex'
import { BUCKET_META, formatDateTime, type AssetExtraMeta } from './assetCollections'
import { type Dispatch, type SetStateAction } from 'react'

interface Props {
  bucketMeta: typeof BUCKET_META[AssetBucket]
  selected: Asset
  selectedKind: MediaKind
  openEditDialog: (asset: Asset, mode: "rename" | "move" | "tags") => void
  trashAsset: (id: string) => Promise<void>
  restoreAsset: (id: string) => Promise<void>
  purgeAsset: (id: string) => Promise<void>
  detailPreview: AssetPreview | null
  openAssetLightbox: (asset: Asset) => void
  detailPreviewLoading: boolean
  toggleFavorite: (asset: Asset) => Promise<void>
  bucket: AssetBucket
  attachAssetAsReference: (asset: Asset) => void
  selectedMeta: AssetExtraMeta | undefined
  reverseBusy: boolean
  runReversePrompt: (targetAssets: Asset[], customHint?: string) => Promise<void>
  reverseDraft: string
  pushToast: (toast: Omit<Toast, "id">) => void
  updateMetaForAsset: (assetId: string, patch: Partial<AssetExtraMeta>) => void
  setReverseDraftState: Dispatch<SetStateAction<{ assetId: string; text: string; } | null>>
  selectedLinks: CanvasPathLink[]
}

export function AssetDetails({
  bucketMeta,
  selected,
  selectedKind,
  openEditDialog,
  trashAsset,
  restoreAsset,
  purgeAsset,
  detailPreview,
  openAssetLightbox,
  detailPreviewLoading,
  toggleFavorite,
  bucket,
  attachAssetAsReference,
  selectedMeta,
  reverseBusy,
  runReversePrompt,
  reverseDraft,
  pushToast,
  updateMetaForAsset,
  setReverseDraftState,
  selectedLinks,
}: Props) {
  return (
    <aside className="card am-detail-pane" aria-labelledby="am-detail-heading">
      <header className="am-detail-header">
        <div>
          <h2 id="am-detail-heading">{bucketMeta.detailTitle}</h2>
          <small>{selected ? mediaKindLabel(selectedKind) : '未选择素材'}</small>
        </div>

        {selected && (
          <div className="am-detail-top-actions">
            {selected.deletedAt === null ? (
              <>
                <button
                  type="button"
                  className="am-icon-sq-btn"
                  title="重命名"
                  aria-label="重命名素材"
                  onClick={() => openEditDialog(selected, 'rename')}
                >
                  <IconEdit size={13} />
                </button>
                <button
                  type="button"
                  className="am-icon-sq-btn"
                  title="移动到文件夹"
                  aria-label="移动到文件夹"
                  onClick={() => openEditDialog(selected, 'move')}
                >
                  <IconFolderMove size={13} />
                </button>
                <button
                  type="button"
                  className="am-icon-sq-btn"
                  title="下载"
                  aria-label="下载素材"
                  onClick={() => void api.saveCanvasFiles([selected.path])}
                >
                  <IconDownload size={13} />
                </button>
                <button
                  type="button"
                  className="am-icon-sq-btn is-danger"
                  title="移入回收站"
                  aria-label="移入回收站"
                  onClick={() => void trashAsset(selected.id)}
                >
                  <IconTrash size={13} />
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn small" onClick={() => void restoreAsset(selected.id)}>
                  恢复
                </button>
                <button
                  type="button"
                  className="btn small danger"
                  onClick={() => {
                    if (window.confirm('永久移除这条素材索引？')) void purgeAsset(selected.id)
                  }}
                >
                  移除
                </button>
              </>
            )}
          </div>
        )}
      </header>

      {selected ? (
        <div className="am-detail-scroll">
          {/* 大图预览框 */}
          <div className="am-detail-preview-box">
            {selectedKind === 'image' ? (
              detailPreview?.dataUrl ? (
                <>
                  <img src={detailPreview.dataUrl} alt={selected.name} title="双击放大预览"
                    onDoubleClick={() => openAssetLightbox(selected)} />
                  <button
                    type="button"
                    className="am-detail-zoom-btn"
                    title="点击放大预览"
                    aria-label="点击放大预览"
                    onClick={() => openAssetLightbox(selected)}
                  >
                    <IconImageTool tool="expand" size={14} />
                  </button>
                </>
              ) : (
                <small className="muted">{detailPreviewLoading ? '正在加载预览…' : '无法预览此图片'}</small>
              )
            ) : selectedKind === 'video' ? (
              <div className="am-media-placeholder is-video">
                <span className="am-video-play-circle">▶</span>
                <small>视频文件</small>
              </div>
            ) : (
              <div className="am-media-placeholder is-audio">
                <IconMusic size={28} />
                <small>音频文件</small>
              </div>
            )}
          </div>

          {/* 文件名框 + 快捷操作 */}
          <div className="am-detail-name-box" title={selected.name}>
            <span>{selected.name}</span>
            {selected.deletedAt === null && (
              <button
                type="button"
                className={`star-btn ${selected.favorite ? 'active' : ''}`}
                title={selected.favorite ? '取消收藏' : '收藏'}
                aria-label={selected.favorite ? '取消收藏' : '收藏'}
                onClick={() => void toggleFavorite(selected)}
              >
                <IconStar size={14} filled={Boolean(selected.favorite)} />
              </button>
            )}
          </div>

          {/* 2×2 独立描边属性卡片 */}
          <div className="am-meta-grid-2x2">
            <div className="am-meta-cell">
              <small>类型</small>
              <strong>{mediaKindLabel(selectedKind)}</strong>
            </div>
            <div className="am-meta-cell">
              <small>大小</small>
              <strong>{formatSize(selected.size)}</strong>
            </div>
            <div className="am-meta-cell">
              <small>修改时间</small>
              <strong>{formatDateTime(selected.updatedAt || selected.importedAt)}</strong>
            </div>
            <div className="am-meta-cell">
              <small>文件夹</small>
              <strong title={selected.folder || '根目录'}>
                {stripBucketFolderPrefix(selected.folder, bucket) || '根目录'}
              </strong>
            </div>
          </div>

          {/* 完整路径等宽信息框 */}
          <div className="am-meta-path-box" title={selected.path}>
            <span className="mono">{selected.path}</span>
            <div className="am-meta-path-actions">
              {(detailPreview?.width ?? selected.width) && (detailPreview?.height ?? selected.height) ? (
                <small className="muted">
                  {detailPreview?.width ?? selected.width} × {detailPreview?.height ?? selected.height} px
                </small>
              ) : (
                <small className="muted">本地索引</small>
              )}
              <button
                type="button"
                className="am-inline-link-btn"
                onClick={() => {
                  const parent = selected.path.replace(/[\\/][^\\/]+$/, '')
                  if (parent) void api.openFolder(parent)
                }}
              >
                打开位置
              </button>
            </div>
          </div>

          {/* 设为参考图快捷按钮 */}
          {selected.deletedAt === null && selectedKind === 'image' && (
            <button
              type="button"
              className="btn small am-detail-ref-btn"
              onClick={() => attachAssetAsReference(selected)}
            >
              设为图生图参考
            </button>
          )}

          {/* 分类与标签卡片 */}
          <div className="am-detail-section-card">
            <div className="row between">
              <strong>分类与标签</strong>
              <button
                type="button"
                className="btn small"
                onClick={() => openEditDialog(selected, 'tags')}
              >
                编辑
              </button>
            </div>
            {selectedMeta?.tone || selectedMeta?.style || (selectedMeta?.tags && selectedMeta.tags.length > 0) ? (
              <div className="am-tag-chips">
                {selectedMeta.tone && <span className="chip">色调：{selectedMeta.tone}</span>}
                {selectedMeta.style && <span className="chip">风格：{selectedMeta.style}</span>}
                {(selectedMeta.tags ?? []).map((t) => (
                  <span key={t} className="chip">{t}</span>
                ))}
              </div>
            ) : (
              <p className="am-detail-hint">暂无分类，可手动填写或使用智能分类。</p>
            )}
          </div>

          {/* 反推提示词卡片 */}
          {selectedKind === 'image' && (
            <div className="am-detail-section-card">
              <div className="row between">
                <strong>反推提示词</strong>
                <div className="row" style={{ gap: '0.3rem' }}>
                  <button
                    type="button"
                    className="btn small"
                    disabled={reverseBusy}
                    onClick={() => void runReversePrompt([selected])}
                  >
                    {reverseBusy ? '反推中…' : '反推'}
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    disabled={!reverseDraft.trim()}
                    onClick={() => {
                      void navigator.clipboard.writeText(reverseDraft.trim()).then(() => {
                        pushToast({ title: '已复制反推提示词', body: '', tone: 'success' })
                      })
                    }}
                  >
                    复制
                  </button>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      updateMetaForAsset(selected.id, { reversePrompt: reverseDraft.trim() })
                      pushToast({ title: '已保存反推提示词', body: selected.name, tone: 'success' })
                    }}
                  >
                    保存
                  </button>
                </div>
              </div>
              <textarea
                rows={3}
                className="am-reverse-textarea"
                value={reverseDraft}
                onChange={(e) => setReverseDraftState({ assetId: selected.id, text: e.target.value })}
                placeholder="点击“反推”自动识别画面提示词，或手动记录后保存。"
              />
            </div>
          )}

          {/* 关联画布卡片 */}
          <div className="am-detail-section-card">
            <strong>关联画布</strong>
            {selectedLinks.length > 0 ? (
              <div className="am-linked-canvases">
                {selectedLinks.map((link) => (
                  <button
                    key={link.canvasId}
                    type="button"
                    className="am-linked-canvas-item"
                    onClick={() => useWorkbench.setState({ requestedCanvas: link.canvas, tab: 'canvas' })}
                  >
                    {link.folderTitle} · {link.canvasTitle}
                  </button>
                ))}
              </div>
            ) : (
              <p className="am-detail-hint">暂未在画布节点中引用。</p>
            )}
          </div>
        </div>
      ) : (
        <div className="asset-detail-empty">
          <IconImage size={26} />
          <small>暂无可预览素材</small>
        </div>
      )}
    </aside>
  )
}
