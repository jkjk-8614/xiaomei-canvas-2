import { useMemo } from 'react'
import { api } from '../../api'
import {
  IconBookmark, IconChevronDown, IconChevronRight, IconFilter, IconFolder, IconImageTool, IconLink,
  IconRefresh, IconSearch, IconSparkle, IconTasks, IconUpload, IconX,
} from '../../components/NavIcons'
import type { Asset } from '../../types'
import {
  copyImageDataUrlToClipboard, detectMediaKind, mediaKindLabel, normalizeFsPath, type FolderTreeNode,
  type MediaKind, type OrientationKind,
} from './assetWorkspaceIndex'
import { MediaStorageGallery } from './MediaStorageGallery'
import { BUCKET_META } from './assetCollections'
import { AssetCardGrid } from './AssetCardGrid'
import { AssetVideoPlayer } from './AssetVideoPoster'
import { AssetDetails } from './AssetDetails'
import { AssetBatchActions } from './AssetBatchActions'
import { AssetSidebar } from './AssetSidebar'
import { useAssetsViewState } from './useAssetsViewState'
import { useAssetFilterState } from './useAssetFilterState'
import { useAssetAiModels } from './useAssetAiModels'
import { useAssetLibraryState } from './useAssetLibraryState'
import { useAssetDialogs } from './useAssetDialogs'
import { useAssetFilters } from './useAssetFilters'
import { useAssetActions } from './useAssetActions'
import { useAssetAnalysis } from './useAssetAnalysis'
import './AssetHubPanels.css'

export function AssetsView() {
  const assetsViewState = useAssetsViewState()
  const assetFilterState = useAssetFilterState()
  const assetAiModels = useAssetAiModels({ assetsViewState })
  const assetLibraryState = useAssetLibraryState()
  const assetDialogs = useAssetDialogs()
  const assetFilters = useAssetFilters({ assetsViewState, assetFilterState, assetLibraryState, assetDialogs })
  const assetActions = useAssetActions({ assetsViewState, assetFilterState, assetLibraryState, assetDialogs, assetFilters })
  const assetAnalysis = useAssetAnalysis({ assetsViewState, assetAiModels, assetDialogs, assetFilters, assetActions })

  const {
    setSelectedId, navScope, assetScan, setNavScope, setPage, showMediaGallery, setShowMediaGallery,
    query, setQuery, scanAssets, manageMode, setManageMode, setCheckedIds, gridDensity,
    updateGridDensity, trashAsset, restoreAsset, purgeAsset, attachAssetAsReference, pushToast,
  } = assetsViewState
  const {
    collapsedFolders, setCollapsedFolders, setTypeTreeOpen, typeTreeOpen, setProjectTreeOpen,
    projectTreeOpen, expandedProjects, setExpandedProjects, folderTreeOpen, setFolderTreeOpen,
    filterOpen, setFilterOpen, draftType, setDraftType, draftOrientation, setDraftOrientation,
    draftTone, setDraftTone, draftStyle, setDraftStyle, draftAllScopes, setDraftAllScopes,
  } = assetFilterState
  const {
    activeAiProvider, setAiProviderId, chatProviders, activeAiModel, setAiModel, aiPromptText,
    setAiPromptText, aiBusy,
  } = assetAiModels
  const {
    extraMeta, collections, setCollections, showImport, setShowImport, pathInput, setPathInput,
    nameInput, setNameInput, folderInput, setFolderInput,
  } = assetLibraryState
  const {
    setZoomed, setLightboxAsset, resultsBody, reverseBusy, setReverseDraftState, editDialog, savingEdit,
    setEditing, lightDismiss, editMode, editName, setEditName, editFolder, setEditFolder, editToneText,
    setEditToneText, editStyleText, setEditStyleText, editTagsText, setEditTagsText, editError,
    lightboxDialog, lightboxAsset, lightboxDismiss, zoomed, centerZoomedImage,
  } = assetDialogs
  const {
    checkedAssets, workspaceIndex, bucket, selected, bucketCounts, bucketAssets, projectMetrics,
    folders, trashedAssets, visible, refreshWorkspace, availableTones, availableStyles, checkedIds,
    pageAssets, totalPages, currentPage, detailPreview, detailPreviewLoading, reverseDraft, lightboxUrl,
  } = assetFilters
  const {
    switchBucket, saveFolder, deleteCurrentFolder, applyCollection, uploadFiles, saveCurrentCollection,
    resetFilterPanel, applyFilterPanel, copySelectedToCanvas, addAssetsToImageLibrary, bulkMoveSelected,
    bulkTrashSelected, handleImportByPath, pathToProjectLabel, toggleFavorite, openEditDialog,
    updateMetaForAsset, handleSaveEdit,
  } = assetActions
  const { runSmartClassify, runReversePrompt, runBatchCutout } = assetAnalysis

  const videoPreview = lightboxAsset && detectMediaKind(lightboxAsset.path || lightboxAsset.name) === 'video'
  function openAssetLightbox(asset: Asset) {
    if (detectMediaKind(asset.path || asset.name) === 'audio') return
    setSelectedId(asset.id)
    setZoomed(false)
    setLightboxAsset(asset)
  }

  const checkedImageCount = useMemo(
    () => checkedAssets.filter((a) => detectMediaKind(a.path || a.name) === 'image').length,
    [checkedAssets],
  )

  const currentHeadingTitle = (() => {
    if (navScope.kind === 'trash') return '回收站'
    if (navScope.kind === 'favorites') return '我的收藏'
    if (navScope.kind === 'library') return '图片资产库'
    if (navScope.kind === 'unassigned') return '未归属项目'
    if (navScope.kind === 'type') return mediaKindLabel(navScope.mediaKind)
    if (navScope.kind === 'folder') return navScope.folderKey
    if (navScope.kind === 'project') {
      const proj = workspaceIndex.projects.find((p) => p.id === navScope.projectId)
      if (!proj) return BUCKET_META[bucket].allLabel
      if (navScope.canvasId) {
        const c = proj.canvases.find((item) => item.id === navScope.canvasId)
        return c ? `${proj.title} · ${c.title}` : proj.title
      }
      return proj.title
    }
    return bucket === 'generated' ? '生成素材' : BUCKET_META[bucket].allLabel
  })()

  const selectedLinks = selected
    ? (workspaceIndex.pathToCanvases.get(normalizeFsPath(selected.path)) ?? [])
    : []
  const selectedMeta = selected ? extraMeta[selected.id] : undefined
  const selectedKind = selected ? detectMediaKind(selected.path || selected.name) : 'image'
  const scanning = assetScan.state === 'scanning'
  const bucketMeta = BUCKET_META[bucket]
  const editableFolder = navScope.kind === 'folder' && /^(本地素材|local)[\\/]/.test(navScope.folderFull)
    ? navScope : undefined

  function renderFolder(folder: FolderTreeNode) {
    const active = navScope.kind === 'folder' && navScope.folderKey === folder.key
    const expanded = !collapsedFolders.has(folder.key)
    return (
      <div key={folder.key} className="am-tree-branch">
        <div className={'am-tree-row' + (active ? ' is-active' : '')}>
          {folder.children.length ? (
            <button type="button" className="am-tree-caret" aria-expanded={expanded}
              aria-label={(expanded ? '收起文件夹 ' : '展开文件夹 ') + folder.label}
              onClick={() => setCollapsedFolders(current => {
                const next = new Set(current)
                if (expanded) next.add(folder.key)
                else next.delete(folder.key)
                return next
              })}>
              {expanded ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
            </button>
          ) : <span className="am-tree-caret-spacer" />}
          <button type="button" className="am-tree-item-btn" title={folder.key}
            onClick={() => {
              setNavScope({ kind: 'folder', folderKey: folder.key, folderFull: folder.fullPath })
              setPage(1)
            }}>
            <IconFolder size={13} />
            <span className="am-tree-label">{folder.label}</span>
            <span className={'am-tree-badge' + (active ? ' is-active' : '')}>{folder.totalCount}</span>
          </button>
        </div>
        {expanded && folder.children.length > 0 && <div className="am-tree-children">{folder.children.map(renderFolder)}</div>}
      </div>
    )
  }

  const sectionTabs = (
      <div className="am-sub-bucket-bar" role="tablist" aria-label="素材分区">
        <span className="am-sub-bucket-prefix">
          <IconSlidersMini />
          <span>资产管理</span>
        </span>
        {(
          [
            ['uploaded', '上传素材', <IconUpload key="u" size={14} />],
            ['generated', '生成素材', <IconSparkle key="g" size={14} />],
            ['local', '本地素材', <IconFolder key="l" size={14} />],
          ] as const
        ).map(([key, label, icon]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={!showMediaGallery && bucket === key}
            className={`am-sub-bucket-btn ${!showMediaGallery && bucket === key ? 'active' : ''}`}
            onClick={() => {
              setShowMediaGallery(false)
              switchBucket(key)
            }}
          >
            {icon}
            <span>{label}</span>
          </button>
        ))}
        <button
          id="am-cloud-gallery-tab"
          type="button"
          role="tab"
          aria-selected={showMediaGallery}
          aria-controls={showMediaGallery ? 'am-cloud-gallery-panel' : undefined}
          className={`am-sub-bucket-btn ${showMediaGallery ? 'active' : ''}`}
          onClick={() => setShowMediaGallery(true)}
        >
          <IconLink size={14} />
          <span>图床素材</span>
        </button>
      </div>
  )

  if (showMediaGallery) {
    return <div className="am-module-root">{sectionTabs}<MediaStorageGallery /></div>
  }

  return (
    <div className="am-module-root">
      {sectionTabs}
      {/* 三栏主工作区 */}
      <div className="am-three-col">
        {/* 左栏：目录树 */}
        <AssetSidebar
          bucketMeta={bucketMeta}
          bucket={bucket}
          saveFolder={saveFolder}
          editableFolder={editableFolder}
          deleteCurrentFolder={deleteCurrentFolder}
          navScope={navScope}
          setNavScope={setNavScope}
          setPage={setPage}
          bucketCounts={bucketCounts}
          setTypeTreeOpen={setTypeTreeOpen}
          typeTreeOpen={typeTreeOpen}
          bucketAssets={bucketAssets}
          setProjectTreeOpen={setProjectTreeOpen}
          projectTreeOpen={projectTreeOpen}
          projectMetrics={projectMetrics}
          expandedProjects={expandedProjects}
          setExpandedProjects={setExpandedProjects}
          folders={folders}
          folderTreeOpen={folderTreeOpen}
          setFolderTreeOpen={setFolderTreeOpen}
          renderFolder={renderFolder}
          collections={collections}
          applyCollection={applyCollection}
          setCollections={setCollections}
          trashedAssets={trashedAssets}
        />

        {/* 中栏：素材网格主区 */}
        <section className="card am-main-pane" aria-labelledby="am-main-heading">
          <header className="am-main-header">
            <div className="am-main-title-block">
              <h2 id="am-main-heading">{currentHeadingTitle}</h2>
              <small>
                资产管理 / {bucketMeta.label} · 共 {visible.length} 个文件
              </small>
            </div>

            <div className="am-main-controls">
              <label className="am-search-input-wrap">
                <IconSearch size={14} />
                <input
                  type="search"
                  aria-label="搜索素材"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setPage(1)
                  }}
                  placeholder={bucket === 'local' ? '搜索本地上传' : '搜索文件名或目录'}
                />
              </label>

              <button type="button" className="btn small dark-run" onClick={() => void uploadFiles()}>
                <IconUpload size={13} /> 上传文件
              </button>
              <button
                type="button"
                className="btn small"
                disabled={scanning}
                onClick={() => {
                  void scanAssets()
                  refreshWorkspace()
                }}
              >
                <IconRefresh size={13} /> {scanning ? '刷新中…' : '刷新'}
              </button>
              <button
                type="button"
                className={`btn small ${manageMode ? 'dark-run' : ''}`}
                onClick={() => {
                  setManageMode((v) => !v)
                  setCheckedIds([])
                }}
              >
                <IconTasks size={13} /> {manageMode ? '完成管理' : '批量管理'}
              </button>
            </div>
          </header>

          {/* 次行：筛选 + 视图密度 + 保存合集 / 按路径导入 */}
          <div className="am-sub-action-bar">
            <div className="row" style={{ gap: '0.45rem' }}>
              <button
                type="button"
                className={`btn small ${filterOpen ? 'is-active-outline' : ''}`}
                aria-expanded={filterOpen}
                onClick={() => setFilterOpen((v) => !v)}
              >
                <IconFilter size={13} /> 筛选
              </button>
              <div className="am-density-switch" role="group" aria-label="素材卡片大小">
                {(
                  [
                    ['small', '小', '紧凑小图（一屏更多素材）'],
                    ['medium', '中', '标准中图（推荐）'],
                    ['large', '大', '宽阔大图'],
                  ] as const
                ).map(([key, label, title]) => (
                  <button
                    key={key}
                    type="button"
                    title={title}
                    aria-pressed={gridDensity === key}
                    className={gridDensity === key ? 'is-active' : undefined}
                    onClick={() => updateGridDensity(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="row" style={{ gap: '0.45rem' }}>
              <button
                type="button"
                className="btn small"
                aria-expanded={showImport}
                onClick={() => setShowImport((v) => !v)}
              >
                按路径导入
              </button>
              <button type="button" className="btn small" onClick={saveCurrentCollection}>
                <IconBookmark size={13} /> 保存合集
              </button>
            </div>
          </div>

          {/* 展开筛选面板（4 列） */}
          {filterOpen && (
            <div className="am-filter-panel">
              <div className="am-filter-grid">
                <label className="am-filter-field">
                  <span>素材类型</span>
                  <select
                    value={draftType}
                    onChange={(e) => setDraftType(e.target.value as 'all' | MediaKind)}
                  >
                    <option value="all">全部类型</option>
                    <option value="image">图片</option>
                    <option value="video">视频</option>
                    <option value="audio">音频</option>
                  </select>
                </label>

                <label className="am-filter-field">
                  <span>画面方向</span>
                  <select
                    value={draftOrientation}
                    onChange={(e) =>
                      setDraftOrientation(e.target.value as 'all' | Exclude<OrientationKind, 'unknown'>)
                    }
                  >
                    <option value="all">全部方向</option>
                    <option value="landscape">横图</option>
                    <option value="portrait">竖图</option>
                    <option value="square">正方形</option>
                  </select>
                </label>

                <label className="am-filter-field">
                  <span>主色调</span>
                  <select
                    value={draftTone}
                    disabled={availableTones.length === 0}
                    onChange={(e) => setDraftTone(e.target.value)}
                  >
                    <option value="">{availableTones.length ? '全部主色调' : '暂无分类标签'}</option>
                    {availableTones.map((tone) => (
                      <option key={tone} value={tone}>{tone}</option>
                    ))}
                  </select>
                </label>

                <label className="am-filter-field">
                  <span>画面风格</span>
                  <select
                    value={draftStyle}
                    disabled={availableStyles.length === 0}
                    onChange={(e) => setDraftStyle(e.target.value)}
                  >
                    <option value="">{availableStyles.length ? '全部画面风格' : '暂无分类标签'}</option>
                    {availableStyles.map((style) => (
                      <option key={style} value={style}>{style}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="am-filter-footer">
                <label className="am-filter-check">
                  <input
                    type="checkbox"
                    checked={draftAllScopes}
                    onChange={(e) => setDraftAllScopes(e.target.checked)}
                  />
                  <span>全部项目与文件夹</span>
                </label>
                <div className="row" style={{ gap: '0.45rem' }}>
                  <button type="button" className="btn small" onClick={resetFilterPanel}>重置</button>
                  <button type="button" className="btn small dark-run" onClick={applyFilterPanel}>应用</button>
                </div>
              </div>
            </div>
          )}

          {/* 展开批量管理 + AI 处理双工具栏 */}
          {manageMode && (
            <AssetBatchActions
              checkedIds={checkedIds}
              checkedImageCount={checkedImageCount}
              setCheckedIds={setCheckedIds}
              pageAssets={pageAssets}
              checkedAssets={checkedAssets}
              copySelectedToCanvas={copySelectedToCanvas}
              addAssetsToImageLibrary={addAssetsToImageLibrary}
              navScope={navScope}
              bulkMoveSelected={bulkMoveSelected}
              bulkTrashSelected={bulkTrashSelected}
              activeAiProvider={activeAiProvider}
              setAiProviderId={setAiProviderId}
              chatProviders={chatProviders}
              activeAiModel={activeAiModel}
              setAiModel={setAiModel}
              aiPromptText={aiPromptText}
              setAiPromptText={setAiPromptText}
              aiBusy={aiBusy}
              runSmartClassify={runSmartClassify}
              runReversePrompt={runReversePrompt}
              runBatchCutout={runBatchCutout}
            />
          )}

          {/* 按路径导入折叠表单 */}
          {showImport && (
            <form onSubmit={(e) => void handleImportByPath(e)} className="am-import-bar">
              <input
                value={pathInput}
                onChange={(e) => setPathInput(e.target.value)}
                placeholder="输入本机文件完整路径，例如 D:\素材\图1.png"
                required
                style={{ flex: 2 }}
              />
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="显示名称（可选）"
                style={{ flex: 1 }}
              />
              <input
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder={`所属文件夹（默认 ${bucketMeta.label}）`}
                style={{ flex: 1 }}
              />
              <button type="submit" className="btn small primary">导入</button>
            </form>
          )}

          {/* 扫描状态提示 */}
          {(assetScan.state === 'failed' || (assetScan.state === 'complete' && (assetScan.added > 0 || assetScan.skipped > 0))) && (
            <div role="status" className="muted asset-scan-status">
              {assetScan.state === 'failed'
                ? `${assetScan.message}。请检查目录后刷新。`
                : `新增 ${assetScan.added} 项素材${assetScan.skipped ? `，${assetScan.skipped} 项无法读取` : ''}`}
            </div>
          )}

          {/* 卡片网格滚动区 */}
          <div className="am-main-scroll" ref={resultsBody}>
            {visible.length === 0 && !scanning ? (
              <div className="am-empty-grid-wrap">
                {navScope.kind !== 'trash' && (
                  <button type="button" className="am-upload-slot-card is-solo" onClick={() => void uploadFiles()}>
                    <span className="am-upload-slot-media"><IconUpload size={26} /></span>
                    <span className="am-upload-slot-body">
                      <strong>{bucketMeta.uploadTitle}</strong>
                      <small>{bucketMeta.uploadHint}</small>
                    </span>
                  </button>
                )}
                <p className="muted">
                  {query.trim()
                    ? '未找到匹配的素材'
                    : navScope.kind === 'trash'
                      ? '回收站为空'
                      : navScope.kind === 'favorites'
                        ? '还没有收藏素材'
                        : '当前分类下暂无素材'}
                </p>
              </div>
            ) : (
              <AssetCardGrid
                key={pageAssets.map((a) => a.id).join(',')}
                assets={pageAssets}
                bucket={bucket}
                density={gridDensity}
                selectedId={selected?.id ?? ''}
                manageMode={manageMode}
                checkedIds={checkedIds}
                showUploadSlot={navScope.kind !== 'trash'}
                pathToProjectLabel={pathToProjectLabel}
                onUpload={() => void uploadFiles()}
                onSelect={(asset) => setSelectedId(asset.id)}
                onToggleCheck={(id) =>
                  setCheckedIds((curr) => (curr.includes(id) ? curr.filter((x) => x !== id) : [...curr, id]))
                }
                onToggleFavorite={(asset) => void toggleFavorite(asset)}
                onPreview={openAssetLightbox}
                onDownload={(asset) => void api.saveCanvasFiles([asset.path])}
                onMove={(asset) => openEditDialog(asset, 'move')}
              />
            )}
          </div>

          {/* 分页栏 */}
          {totalPages > 1 && (
            <nav className="am-pagination" aria-label="素材分页">
              <button
                type="button"
                className="btn small"
                disabled={currentPage === 1}
                onClick={() => setPage(currentPage - 1)}
              >
                上一页
              </button>
              <small>第 {currentPage} / {totalPages} 页 · 共 {visible.length} 项</small>
              <button
                type="button"
                className="btn small"
                disabled={currentPage === totalPages}
                onClick={() => setPage(currentPage + 1)}
              >
                下一页
              </button>
            </nav>
          )}
        </section>

        {/* 右栏：素材详情 / 素材预览 */}
        <AssetDetails
          bucketMeta={bucketMeta}
          selected={selected}
          selectedKind={selectedKind}
          openEditDialog={openEditDialog}
          trashAsset={trashAsset}
          restoreAsset={restoreAsset}
          purgeAsset={purgeAsset}
          detailPreview={detailPreview}
          openAssetLightbox={openAssetLightbox}
          detailPreviewLoading={detailPreviewLoading}
          toggleFavorite={toggleFavorite}
          bucket={bucket}
          attachAssetAsReference={attachAssetAsReference}
          selectedMeta={selectedMeta}
          reverseBusy={reverseBusy}
          runReversePrompt={runReversePrompt}
          reverseDraft={reverseDraft}
          pushToast={pushToast}
          updateMetaForAsset={updateMetaForAsset}
          setReverseDraftState={setReverseDraftState}
          selectedLinks={selectedLinks}
        />
      </div>

      {/* 重命名 / 移动 / 标签编辑弹窗（原生 <dialog closedby="any">） */}
      <dialog
        ref={editDialog}
        className="asset-edit-dialog"
        aria-labelledby="asset-edit-heading"
        {...({ closedby: savingEdit ? 'none' : 'any' } as Record<string, string>)}
        onCancel={(event) => {
          if (savingEdit) event.preventDefault()
        }}
        onClose={() => setEditing(null)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <form onSubmit={(e) => void handleSaveEdit(e)} className="stack">
          <h2 id="asset-edit-heading">
            {editMode === 'rename' ? '重命名素材' : editMode === 'move' ? '移动到文件夹' : '编辑分类与标签'}
          </h2>

          {editMode === 'rename' && (
            <label className="field">
              素材名称
              <input
                value={editName}
                onChange={(event) => setEditName(event.target.value)}
                required
                autoFocus
              />
            </label>
          )}

          {(editMode === 'move' || editMode === 'rename') && (
            <label className="field">
              所属文件夹
              <input
                value={editFolder}
                onChange={(event) => setEditFolder(event.target.value)}
                placeholder={`例如：${bucketMeta.label}\\自定义目录`}
                autoFocus={editMode === 'move'}
              />
            </label>
          )}

          {editMode === 'tags' && (
            <>
              <div className="two-col">
                <label className="field">
                  主色调
                  <input
                    value={editToneText}
                    onChange={(e) => setEditToneText(e.target.value)}
                    placeholder="如：暖金、冷灰、莫兰迪"
                    autoFocus
                  />
                </label>
                <label className="field">
                  画面风格
                  <input
                    value={editStyleText}
                    onChange={(e) => setEditStyleText(e.target.value)}
                    placeholder="如：极简棚拍、国风、生活感"
                  />
                </label>
              </div>
              <label className="field">
                自定义标签（顿号或逗号分隔）
                <input
                  value={editTagsText}
                  onChange={(e) => setEditTagsText(e.target.value)}
                  placeholder="如：水晶相框、主图、节日礼盒"
                />
              </label>
            </>
          )}

          {editError && (
            <p className="error-line" role="alert">{editError}</p>
          )}

          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn"
              disabled={savingEdit}
              onClick={() => editDialog.current?.close()}
            >
              取消
            </button>
            <button type="submit" className="btn primary" disabled={savingEdit}>
              {savingEdit ? '正在保存…' : '保存'}
            </button>
          </div>
        </form>
      </dialog>

      {/* 素材大图预览灯箱（原生 <dialog closedby="any"> + 复制图片） */}
      <dialog
        ref={lightboxDialog}
        className="am-lightbox-dialog"
        aria-label={lightboxAsset ? `预览 ${lightboxAsset.name}` : '大图预览'}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setLightboxAsset(null)}
        onPointerDown={lightboxDismiss.onPointerDown}
        onPointerUp={lightboxDismiss.onPointerUp}
      >
        {lightboxAsset && (
          <div className="am-lightbox-stage am-asset-preview"
            onClick={(event) => {
              if (event.target === event.currentTarget) lightboxDialog.current?.close()
            }}>
            <div className="am-lightbox-top-actions">
              {!videoPreview && <button
                type="button"
                className="am-lightbox-copy-btn"
                disabled={!lightboxUrl}
                onClick={async () => {
                  if (!lightboxUrl) return
                  const ok = await copyImageDataUrlToClipboard(lightboxUrl)
                  pushToast({
                    title: ok ? '已复制图片到剪贴板' : '复制图片失败',
                    body: ok ? lightboxAsset.name : '当前环境不支持图片剪贴板写入',
                    tone: ok ? 'success' : 'error',
                  })
                }}
              >
                <IconImageTool tool="copy" size={14} /> 复制图片
              </button>}
              <button
                type="button"
                className="am-lightbox-close-btn"
                aria-label="关闭预览"
                onClick={() => lightboxDialog.current?.close()}
              >
                <IconX size={16} />
              </button>
            </div>
            {videoPreview ? (
              <AssetVideoPlayer key={lightboxAsset.path} asset={lightboxAsset} />
            ) : lightboxUrl ? (
              <img
                src={lightboxUrl}
                alt={lightboxAsset.name}
                className={zoomed ? 'am-lightbox-img is-zoomed' : 'am-lightbox-img'}
                title={zoomed ? '双击恢复' : '双击放大'}
                onDoubleClick={() => setZoomed(!zoomed)}
                ref={zoomed ? centerZoomedImage : undefined}
              />
            ) : (
              <span role="status">{detailPreviewLoading ? '正在加载预览…' : '无法预览此图片'}</span>
            )}
          </div>
        )}
      </dialog>
    </div>
  )
}

function IconSlidersMini() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6h16M4 12h16M4 18h16M9 4v4M15 10v4M8 16v4" />
    </svg>
  )
}
