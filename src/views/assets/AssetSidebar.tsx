import {
  IconBookmark, IconChevronDown, IconChevronRight, IconEdit, IconFilm, IconFolder, IconFolderAdd,
  IconImage, IconLibrary, IconMusic, IconStar, IconTrash, IconX,
} from '../../components/NavIcons'
import { type Asset } from '../../types'
import { type AssetBucket, type FolderTreeNode, type WorkspaceProjectGroup, type ProjectCanvasEntry } from './assetWorkspaceIndex'
import { COLLECTIONS_KEY, saveJsonStorage, BUCKET_META, type NavScope, type SmartCollection } from './assetCollections'
import { type Dispatch, type SetStateAction, type JSX } from 'react'

interface Props {
  bucketMeta: typeof BUCKET_META[AssetBucket]
  bucket: AssetBucket
  saveFolder: (previous?: Extract<NavScope, { kind: "folder"; }>) => Promise<void>
  editableFolder: { kind: "folder"; folderKey: string; folderFull: string; } | undefined
  deleteCurrentFolder: () => Promise<void>
  navScope: NavScope
  setNavScope: Dispatch<SetStateAction<NavScope>>
  setPage: Dispatch<SetStateAction<number>>
  bucketCounts: { image: number; video: number; audio: number; favorites: number; library: number; }
  setTypeTreeOpen: Dispatch<SetStateAction<boolean>>
  typeTreeOpen: boolean
  bucketAssets: Asset[]
  setProjectTreeOpen: Dispatch<SetStateAction<boolean>>
  projectTreeOpen: boolean
  projectMetrics: {
    items: (Omit<WorkspaceProjectGroup, 'canvases'> & {
      count: number
      canvases: (ProjectCanvasEntry & { count: number })[]
    })[]
    unassignedCount: number
  }
  expandedProjects: Set<string>
  setExpandedProjects: Dispatch<SetStateAction<Set<string>>>
  folders: FolderTreeNode[]
  folderTreeOpen: boolean
  setFolderTreeOpen: Dispatch<SetStateAction<boolean>>
  renderFolder: (folder: FolderTreeNode) => JSX.Element
  collections: SmartCollection[]
  applyCollection: (col: SmartCollection) => void
  setCollections: Dispatch<SetStateAction<SmartCollection[]>>
  trashedAssets: Asset[]
}

export function AssetSidebar({
  bucketMeta,
  bucket,
  saveFolder,
  editableFolder,
  deleteCurrentFolder,
  navScope,
  setNavScope,
  setPage,
  bucketCounts,
  setTypeTreeOpen,
  typeTreeOpen,
  bucketAssets,
  setProjectTreeOpen,
  projectTreeOpen,
  projectMetrics,
  expandedProjects,
  setExpandedProjects,
  folders,
  folderTreeOpen,
  setFolderTreeOpen,
  renderFolder,
  collections,
  applyCollection,
  setCollections,
  trashedAssets,
}: Props) {
  return (
    <aside className="card am-sidebar" aria-labelledby="am-sidebar-heading">
      <div className="am-sidebar-top">
        <div>
          <h2 id="am-sidebar-heading">{bucketMeta.label}</h2>
          <small>资产管理 / {bucketMeta.label}</small>
        </div>
        {bucket === 'local' && (
          <div className="am-sidebar-folder-ops">
            <button type="button" className="am-icon-sq-btn" title="新建文件夹" onClick={() => void saveFolder()}>
              <IconFolderAdd size={13} />
            </button>
            <button
              type="button"
              className="am-icon-sq-btn"
              title="重命名当前文件夹"
              disabled={!editableFolder}
              onClick={() => void saveFolder(editableFolder)}
            >
              <IconEdit size={13} />
            </button>
            <button
              type="button"
              className="am-icon-sq-btn"
              title="将当前文件夹移入回收站"
              disabled={!editableFolder}
              onClick={() => void deleteCurrentFolder()}
            >
              <IconTrash size={13} />
            </button>
          </div>
        )}
      </div>

      <div className="am-sidebar-scroll">
        {/* 快捷入口 */}
        <div className="am-tree-section">
          <button
            type="button"
            className={`am-tree-pill-row ${navScope.kind === 'favorites' ? 'is-active' : ''}`}
            onClick={() => {
              setNavScope({ kind: 'favorites' })
              setPage(1)
            }}
          >
            <span className="am-tree-row-left">
              <IconStar size={14} filled={navScope.kind === 'favorites'} />
              <span>我的收藏</span>
            </span>
            <span className={`am-tree-badge ${navScope.kind === 'favorites' ? 'is-active' : ''}`}>
              {bucketCounts.favorites}
            </span>
          </button>

          {bucket === 'uploaded' && (
            <button
              type="button"
              className={`am-tree-pill-row ${navScope.kind === 'library' ? 'is-active' : ''}`}
              onClick={() => {
                setNavScope({ kind: 'library' })
                setPage(1)
              }}
            >
              <span className="am-tree-row-left">
                <IconLibrary size={14} />
                <span>图片资产库</span>
              </span>
              {bucketCounts.library > 0 && (
                <span className={`am-tree-badge ${navScope.kind === 'library' ? 'is-active' : ''}`}>
                  {bucketCounts.library}
                </span>
              )}
            </button>
          )}
        </div>

        {/* 按类型 */}
        <div className="am-tree-section">
          <button
            type="button"
            className="am-tree-section-head"
            onClick={() => setTypeTreeOpen((v) => !v)}
          >
            <span>按类型</span>
            {typeTreeOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
          </button>

          {typeTreeOpen && (
            <div className="am-tree-group">
              <button
                type="button"
                className={`am-tree-root-card ${navScope.kind === 'all' ? 'is-active' : ''}`}
                onClick={() => {
                  setNavScope({ kind: 'all' })
                  setPage(1)
                }}
              >
                <span className="am-tree-row-left">
                  <IconImage size={14} />
                  <span>{bucketMeta.allLabel}</span>
                </span>
                <span className={`am-tree-badge ${navScope.kind === 'all' ? 'is-active' : ''}`}>
                  {bucketAssets.length}
                </span>
              </button>

              {(
                [
                  ['image', '图片', bucketCounts.image, <IconImage key="i" size={13} />],
                  ['video', '视频', bucketCounts.video, <IconFilm key="v" size={13} />],
                  ['audio', '音频', bucketCounts.audio, <IconMusic key="a" size={13} />],
                ] as const
              ).map(([kind, label, count, icon]) => {
                const active = navScope.kind === 'type' && navScope.mediaKind === kind
                return (
                  <button
                    key={kind}
                    type="button"
                    className={`am-tree-sub-row ${active ? 'is-active' : ''}`}
                    onClick={() => {
                      setNavScope({ kind: 'type', mediaKind: kind })
                      setPage(1)
                    }}
                  >
                    <span className="am-tree-row-left">
                      {icon}
                      <span>{label}</span>
                    </span>
                    <span className={`am-tree-badge ${active ? 'is-active' : ''}`}>{count}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* 按项目 */}
        <div className="am-tree-section">
          <button
            type="button"
            className="am-tree-section-head"
            onClick={() => setProjectTreeOpen((v) => !v)}
          >
            <span>按项目</span>
            {projectTreeOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
          </button>

          {projectTreeOpen && (
            <div className="am-tree-group">
              <button
                type="button"
                className={`am-tree-root-card ${navScope.kind === 'all' ? 'is-active' : ''}`}
                onClick={() => {
                  setNavScope({ kind: 'all' })
                  setPage(1)
                }}
              >
                <span className="am-tree-row-left">
                  <IconFolder size={14} />
                  <span>{bucketMeta.allLabel}</span>
                </span>
                <span className={`am-tree-badge ${navScope.kind === 'all' ? 'is-active' : ''}`}>
                  {bucketAssets.length}
                </span>
              </button>

              {projectMetrics.items.map((proj) => {
                const expanded = expandedProjects.has(proj.id)
                const active = navScope.kind === 'project' && navScope.projectId === proj.id && !navScope.canvasId
                return (
                  <div key={proj.id} className="am-tree-branch">
                    <div className={`am-tree-row ${active ? 'is-active' : ''}`}>
                      <button
                        type="button"
                        className="am-tree-caret"
                        aria-label={expanded ? `收起项目 ${proj.title}` : `展开项目 ${proj.title}`}
                        onClick={() =>
                          setExpandedProjects((curr) => {
                            const next = new Set(curr)
                            if (next.has(proj.id)) next.delete(proj.id)
                            else next.add(proj.id)
                            return next
                          })
                        }
                      >
                        {expanded ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
                      </button>
                      <button
                        type="button"
                        className="am-tree-item-btn"
                        onClick={() => {
                          setNavScope({ kind: 'project', projectId: proj.id })
                          setPage(1)
                        }}
                      >
                        <IconFolder size={13} />
                        <span className="am-tree-label" title={proj.title}>{proj.title}</span>
                        <span className={`am-tree-badge ${active ? 'is-active' : ''}`}>{proj.count}</span>
                      </button>
                    </div>

                    {expanded && proj.canvases.length > 0 && (
                      <div className="am-tree-children">
                        {proj.canvases.slice(0, 40).map((c) => {
                          const cActive =
                            navScope.kind === 'project'
                            && navScope.projectId === proj.id
                            && navScope.canvasId === c.id
                          return (
                            <button
                              key={c.id}
                              type="button"
                              className={`am-tree-canvas-row ${cActive ? 'is-active' : ''}`}
                              onClick={() => {
                                setNavScope({ kind: 'project', projectId: proj.id, canvasId: c.id })
                                setPage(1)
                              }}
                            >
                              <span className="am-tree-dash" aria-hidden="true">—</span>
                              <span className="am-tree-label" title={c.title}>{c.title}</span>
                              <span className={`am-tree-badge ${cActive ? 'is-active' : ''}`}>{c.count}</span>
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}

              <button
                type="button"
                className={`am-tree-sub-row ${navScope.kind === 'unassigned' ? 'is-active' : ''}`}
                onClick={() => {
                  setNavScope({ kind: 'unassigned' })
                  setPage(1)
                }}
              >
                <span className="am-tree-row-left">
                  <IconFolder size={13} />
                  <span>未归属项目</span>
                </span>
                <span className={`am-tree-badge ${navScope.kind === 'unassigned' ? 'is-active' : ''}`}>
                  {projectMetrics.unassignedCount}
                </span>
              </button>
            </div>
          )}
        </div>

        {folders.length > 0 && (
          <div className="am-tree-section">
            <button type="button" className="am-tree-section-head" aria-expanded={folderTreeOpen}
              onClick={() => setFolderTreeOpen(open => !open)}>
              <span>按文件夹</span>
              {folderTreeOpen ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
            </button>
            {folderTreeOpen && <div className="am-tree-group">{folders.map(renderFolder)}</div>}
          </div>
        )}

        {/* 智能合集 */}
        <div className="am-tree-section">
          <div className="am-tree-section-title">智能合集</div>
          {collections.length > 0 ? (
            <div className="am-tree-group">
              {collections.map((col) => (
                <div key={col.id} className="am-collection-row">
                  <button type="button" className="am-tree-item-btn" onClick={() => applyCollection(col)}>
                    <IconBookmark size={12} />
                    <span className="am-tree-label">{col.name}</span>
                  </button>
                  <button
                    type="button"
                    className="am-icon-sq-btn"
                    aria-label={`删除合集 ${col.name}`}
                    onClick={() => {
                      const updated = collections.filter((c) => c.id !== col.id)
                      setCollections(updated)
                      saveJsonStorage(COLLECTIONS_KEY, updated)
                    }}
                  >
                    <IconX size={11} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="am-tree-empty-hint">
              保存常用筛选，快速找图。素材归属来自画布引用或上传时的选择。
            </p>
          )}
        </div>
      </div>

      <button
        type="button"
        className={`am-trash-footer-btn ${navScope.kind === 'trash' ? 'is-active' : ''}`}
        onClick={() => {
          setNavScope({ kind: 'trash' })
          setPage(1)
        }}
      >
        <span className="am-tree-row-left">
          <IconTrash size={14} />
          <span>回收站</span>
        </span>
        <span className={`am-tree-badge ${navScope.kind === 'trash' ? 'is-active' : ''}`}>
          {trashedAssets.length}
        </span>
      </button>
    </aside>
  )
}
