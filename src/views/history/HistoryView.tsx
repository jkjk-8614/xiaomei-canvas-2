import { ImageBatchStatus } from '../shared/ImageBatchStatus'
import { api } from '../../api'
import {
  IconArrowDown, IconArrowUp, IconBookmark, IconCalendar, IconCanvas, IconChat, IconCheck,
  IconChevronLeft, IconChevronRight, IconClock, IconComfy, IconDownload, IconFolder, IconImage,
  IconImageTool, IconLayers, IconRefresh, IconSearch, IconStar, IconTasks, IconTrash, IconX,
  IconZoomIn, IconZoomOut,
} from '../../components/NavIcons'
import {
  canRemove, formatShortTime, STATUS_LABEL, CATEGORY_TABS, formatDayHeading, type UnifiedHistoryItem,
} from './historyFilters'
import { HistoryMedia } from './HistoryMedia'
import { useHistoryViewState } from './useHistoryViewState'
import { useHistoryFilters } from './useHistoryFilters'
import { useHistoryActions } from './useHistoryActions'
import '../assets/AssetHubPanels.css'

export function HistoryView({ onClose }: { onClose: () => void }) {
  const historyViewState = useHistoryViewState()
  const historyFilters = useHistoryFilters({ historyViewState })
  const historyActions = useHistoryActions({ historyViewState, historyFilters })

  const {
    bookmarkedIds, ratedIds, selectMode, setManageOpen, openChatSession, notify, bookmarking, reuseTaskToDraft,
    retrying, deleting, activeLightbox, imageCache, canvasPreviewCache, query, setQuery, setLimit,
    setSelectMode, setSelectedIds, category, setCategory, cards, limit, manageDialogRef, setFeedback,
    manageDismiss, quickFilter, sourceFilter, projectFilter, setQuickFilter, setSourceFilter,
    setProjectFilter, feedback, setManageLimit, mediaFilter, setMediaFilter, cleaning, sortOrder,
    setSortOrder, dateGroupOpen, setDateGroupOpen, selectedDays, setSelectedDays, manageOpen,
    manageLimit, lightboxDialogRef, setLightboxList, setLightboxIndex, setLightboxView, lightboxDismiss,
    lightboxIndex, lightboxList, lightboxCanvasRef, zoom, pan, draggingRef, lightboxImgRef,
  } = historyViewState
  const { drawerVisible, manageCounts, workspaceIndex, manageVisible, calendarMonths, groupedByDay } = historyFilters
  const {
    selected, toggleSelect, openLightboxFor, handleCopyImage, handleBookmarkItem, retryHistoryItem,
    handleRateItem, removeHistory, refreshAll, selectedItems, handleCleanUnreferencedFiles,
    toggleMonthDays, toggleDay, selectWholeDayItems, stepLightbox,
  } = historyActions

  function renderHistoryCard(
    item: UnifiedHistoryItem,
    listSource: UnifiedHistoryItem[],
    isManageView: boolean,
    index: number,
  ) {
    const checked = selected.has(item.id)
    const isBookmarked = bookmarkedIds.includes(item.id)
    const reuse = item.kind === 'image_task' && item.mediaType === 'image' && !item.task.resultPaths.length
    const bookmarkLabel = reuse ? '复用生成参数' : isBookmarked ? '取消灵感收藏' : '收藏到灵感库'
    const retry = item.status === 'failed' || (item.kind === 'image_task' && item.status === 'cancelled')
    const isRated = ratedIds.includes(item.id)
    const deferClass = isManageView && index >= 10 ? 'hm-card-deferred' : ''

    const imageTask = item.kind === 'image_task' && item.mediaType === 'image' ? item.task : undefined
    const paths = imageTask && imageTask.resultPaths.length > 1 ? imageTask.resultPaths : undefined
    function preview(path = item.thumbPath) {
      if (item.kind === 'chat_session') {
        setManageOpen(false)
        onClose()
        openChatSession(item.session.id)
      } else if (item.mediaType === 'video' && item.downloadPaths.length) {
        void api.openCanvasFile(item.downloadPaths[0]).catch(error =>
          notify({ title: '打开视频失败', body: String(error), tone: 'error' }))
      } else {
        openLightboxFor(item, listSource, path)
      }
    }

    return (
      <li
        key={item.id}
        className={`history-visual-card ${checked && selectMode && isManageView ? 'selected' : ''} ${isManageView && selectMode ? 'is-selectable' : ''} ${deferClass}`}
        onClick={() => {
          if (isManageView && selectMode) {
            toggleSelect(item.id)
          }
        }}
      >
        {paths && item.kind === 'image_task' ? <div className="history-image-grid" style={{ gridTemplateColumns: 'repeat(' + Math.ceil(Math.sqrt(paths.length)) + ', minmax(0, 1fr))' }}>
          {paths.map((path, i) => <HistoryMedia key={path} item={{ ...item, thumbPath: path }}
            selecting={isManageView && selectMode} checked={checked && i === 0}
            onActivate={() => isManageView && selectMode ? toggleSelect(item.id) : preview(path)} />)}
        </div> : <HistoryMedia
          key={item.mediaType === 'video' ? item.downloadPaths[0] : item.thumbPath}
          item={item}
          selecting={isManageView && selectMode}
          checked={checked}
          onActivate={() => {
            if (isManageView && selectMode) {
              toggleSelect(item.id)
              return
            }
            preview()
          }}
        />}
        {imageTask && <ImageBatchStatus task={imageTask} />}

        <p className="history-visual-title" title={item.title}>
          {item.title}
        </p>
        <div className="history-visual-meta">
          {formatShortTime(item.createdAt)} · {item.model}
          {item.thumbPath && item.status !== 'succeeded' ? ` · ${STATUS_LABEL[item.status]}` : ''}
        </div>

        <div
          className="history-visual-actions"
          onClick={(e) => {
            if (isManageView && selectMode) e.stopPropagation()
          }}
        >
          <button
            type="button"
            className="history-icon-act"
            title="预览"
            aria-label="预览"
            disabled={item.kind !== 'chat_session' && !item.thumbPath && !(item.mediaType === 'video' && item.downloadPaths.length)}
            onClick={() => preview()}
          >
            <IconImageTool tool="expand" size={13} />
          </button>

          <button
            type="button"
            className="history-icon-act"
            title={item.kind === 'image_task' && item.task.svgPaths?.length ? '下载 SVG 和 PNG 预览' : '下载'}
            aria-label={item.kind === 'image_task' && item.task.svgPaths?.length ? '下载 SVG 和 PNG 预览' : '下载'}
            disabled={item.downloadPaths.length === 0}
            onClick={() => void api.saveCanvasFiles(item.downloadPaths).catch(error =>
              notify({ title: '下载失败', body: String(error), tone: 'error' }))}
          >
            <IconDownload size={13} />
          </button>

          {item.mediaType !== 'video' && (
            <button
              type="button"
              className="history-icon-act"
              title="复制图片"
              aria-label="复制图片"
              disabled={item.kind === 'chat_session' || !item.thumbPath}
              onClick={() => void handleCopyImage(item.thumbPath)}
            >
              <IconImage size={13} />
            </button>
          )}

          <button
            type="button"
            className="history-icon-act"
            title="复制提示词"
            aria-label="复制提示词"
            onClick={async () => {
              try {
                const text = item.kind === 'chat_session'
                  ? (await api.listChatMessages(item.session.id))
                    .findLast(message => message.role === 'user' && message.content.trim())?.content
                  : item.kind === 'video_job' ? item.job.prompt : item.task.prompt
                if (!text?.trim()) {
                  notify({ title: '没有可复制的提示词', body: '', tone: 'error' })
                  return
                }
                await navigator.clipboard.writeText(text)
                notify({ title: '已复制提示词', body: text.slice(0, 48), tone: 'success' })
              } catch (error) {
                notify({ title: '复制提示词失败', body: String(error), tone: 'error' })
              }
            }}
          >
            <IconImageTool tool="copy" size={13} />
          </button>

          <button
            type="button"
            className={`history-icon-act ${isBookmarked ? 'is-marked' : ''}`}
            title={bookmarkLabel}
            aria-label={bookmarkLabel}
            disabled={bookmarking}
            onClick={() => reuse ? reuseTaskToDraft(item.task) : void handleBookmarkItem(item)}
          >
            {reuse ? <IconImageTool tool="copy" size={13} /> : <IconBookmark size={13} filled={isBookmarked} />}
          </button>

          <button
            type="button"
            className={`history-icon-act ${isRated ? 'is-starred' : ''}`}
            title={retry ? '重试任务' : '质量评价'}
            aria-label={retry ? '重试任务' : '质量评价'}
            disabled={retrying.includes(item.id)}
            onClick={() => retry ? void retryHistoryItem(item) : handleRateItem(item)}
          >
            {retry ? <IconRefresh size={13} /> : <IconStar size={13} filled={isRated} />}
          </button>

          <button
            type="button"
            className="history-icon-act danger"
            title="从历史记录移除"
            aria-label="从历史记录移除"
            disabled={deleting || retrying.includes(item.id) || !canRemove(item)}
            onClick={() => void removeHistory([item])}
          >
            <IconTrash size={13} />
          </button>
        </div>
      </li>
    )
  }

  const lightboxUrl = activeLightbox
    ? (imageCache[activeLightbox.path] ?? canvasPreviewCache[activeLightbox.path]?.url)
    : undefined

  return (
    <div className="page-container history-workspace">
      {/* 1. 左侧 370px 历史记录抽屉 */}
      <header className="card history-heading">
        <button
          type="button"
          className="btn small history-close"
          aria-label="关闭历史记录"
          onClick={onClose}
        >
          ×
        </button>
        <div>
          <h1>
            <IconClock size={20} /> 历史记录
          </h1>
          <p className="muted">
            查看、下载和管理生成的图片和视频。可将原图拖到画布、桌面或其他应用。
          </p>
        </div>

        <label className="am-search-input-wrap" style={{ width: '100%' }}>
          <IconSearch size={14} />
          <input
            type="search"
            aria-label="搜索历史记录"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setLimit(24)
            }}
            placeholder="搜索提示词或模型"
          />
        </label>

        <div className="row between" style={{ marginTop: 2 }}>
          <button
            type="button"
            className="btn small primary history-manage-entry"
            title="进入历史记录管理"
            onClick={() => {
              setManageOpen(true)
              setSelectMode(false)
              setSelectedIds([])
            }}
          >
            <IconTasks size={13} /> 管理历史
          </button>
          <button
            type="button"
            className="btn small history-refresh"
            title="刷新历史记录"
            onClick={() => void refreshAll()}
          >
            <IconRefresh size={13} /> 刷新
          </button>
        </div>
      </header>

      <div className="history-filters">
        <div className="segmented" aria-label="历史记录分类">
          {CATEGORY_TABS.map((c) => (
            <button
              key={c.key}
              type="button"
              className={category === c.key ? 'active' : ''}
              aria-pressed={category === c.key}
              onClick={() => {
                setCategory(c.key)
                setLimit(24)
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      <section className="card history-results">
        {drawerVisible.length === 0 ? (
          <div className="nx-desktop-empty">
            <IconClock size={26} />
            <span>当前分类下暂无历史记录</span>
          </div>
        ) : (
          <ul className="history-card-grid" style={cards ? { gridTemplateColumns: "minmax(0, 1fr)" } : undefined}>
            {drawerVisible.slice(0, limit).map((item, idx) =>
              renderHistoryCard(item, drawerVisible, false, idx),
            )}
          </ul>
        )}
      </section>

      {drawerVisible.length > limit && (
        <button
          type="button"
          className="btn history-more"
          onClick={() => setLimit((current) => current + 24)}
        >
          加载更多
        </button>
      )}

      {/* 2.「历史记录管理」全量居中模态工作台（原生 <dialog closedby="any">） */}
      <dialog
        ref={manageDialogRef}
        className="hm-modal-dialog"
        aria-labelledby="hm-modal-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            // 阻止 Escape 冒泡到外层 .history-overlay，关闭管理大窗时保留底层 370px 抽屉
            e.stopPropagation()
          }
        }}
        onClose={() => {
          setManageOpen(false)
          setFeedback(null)
          setSelectMode(false)
          setSelectedIds([])
        }}
        onPointerDown={manageDismiss.onPointerDown}
        onPointerUp={manageDismiss.onPointerUp}
      >
        <div className="hm-modal-shell">
          {/* 左栏筛选导航（196px） */}
          <aside className="hm-modal-sidebar" aria-label="历史筛选导航">
            <div className="hm-sidebar-title">历史记录管理</div>

            <div className="hm-sidebar-scroll">
              <div className="hm-side-group">
                <div className="hm-side-group-label">快速筛选</div>
                <button
                  type="button"
                  className={`hm-side-item ${quickFilter === 'all' && sourceFilter === 'all' && projectFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => {
                    setQuickFilter('all')
                    setSourceFilter('all')
                    setProjectFilter('all')
                  }}
                >
                  <span className="hm-side-item-left"><IconLayers size={13} /> 全部记录</span>
                  <span className="hm-side-count">{manageCounts.total}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${quickFilter === 'recent7' ? 'is-active' : ''}`}
                  onClick={() => setQuickFilter((v) => (v === 'recent7' ? 'all' : 'recent7'))}
                >
                  <span className="hm-side-item-left"><IconClock size={13} /> 最近 7 天</span>
                  <span className="hm-side-count">{manageCounts.recent7}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${quickFilter === 'failed' ? 'is-active' : ''}`}
                  onClick={() => setQuickFilter((v) => (v === 'failed' ? 'all' : 'failed'))}
                >
                  <span className="hm-side-item-left"><IconX size={13} /> 生成失败</span>
                  <span className="hm-side-count">{manageCounts.failed}</span>
                </button>
              </div>

              <div className="hm-side-group">
                <div className="hm-side-group-label">按来源</div>
                <button
                  type="button"
                  className={`hm-side-item ${sourceFilter === 'deepseek' ? 'is-active' : ''}`}
                  onClick={() => setSourceFilter((v) => (v === 'deepseek' ? 'all' : 'deepseek'))}
                >
                  <span className="hm-side-item-left"><IconChat size={13} /> DeepSeek 对话</span>
                  <span className="hm-side-count">{manageCounts.deepseek}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${sourceFilter === 'canvas' ? 'is-active' : ''}`}
                  onClick={() => setSourceFilter((v) => (v === 'canvas' ? 'all' : 'canvas'))}
                >
                  <span className="hm-side-item-left"><IconCanvas size={13} /> 小美画布</span>
                  <span className="hm-side-count">{manageCounts.canvas}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${sourceFilter === 'comfyui' ? 'is-active' : ''}`}
                  onClick={() => setSourceFilter((v) => (v === 'comfyui' ? 'all' : 'comfyui'))}
                >
                  <span className="hm-side-item-left"><IconComfy size={13} /> ComfyUI 工作台</span>
                  <span className="hm-side-count">{manageCounts.comfyui}</span>
                </button>
              </div>

              <div className="hm-side-group">
                <div className="hm-side-group-label">按项目</div>
                <button
                  type="button"
                  className={`hm-side-item ${projectFilter === 'all' ? 'is-active' : ''}`}
                  onClick={() => setProjectFilter('all')}
                >
                  <span className="hm-side-item-left"><IconLayers size={13} /> 全部项目</span>
                  <span className="hm-side-count">{manageCounts.total}</span>
                </button>
                <button
                  type="button"
                  className={`hm-side-item ${projectFilter === 'comfyui' ? 'is-active' : ''}`}
                  onClick={() => setProjectFilter('comfyui')}
                >
                  <span className="hm-side-item-left"><IconComfy size={13} /> ComfyUI 工作台</span>
                  <span className="hm-side-count">{manageCounts.comfyui}</span>
                </button>
                {workspaceIndex.projects.map((proj) => (
                  <button
                    key={proj.id}
                    type="button"
                    className={`hm-side-item ${projectFilter === proj.id ? 'is-active' : ''}`}
                    onClick={() => setProjectFilter(proj.id)}
                  >
                    <span className="hm-side-item-left" title={proj.title}>
                      <IconFolder size={13} />
                      <span className="hm-side-ellipsis">{proj.title}</span>
                    </span>
                    <span className="hm-side-count">{manageCounts.byProject.get(proj.id) ?? 0}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className={`hm-side-item ${projectFilter === 'unassigned' ? 'is-active' : ''}`}
                  onClick={() => setProjectFilter('unassigned')}
                >
                  <span className="hm-side-item-left"><IconFolder size={13} /> 未归属项目</span>
                  <span className="hm-side-count">{manageCounts.unassigned}</span>
                </button>
              </div>
            </div>

            <p className="hm-sidebar-foot">
              拖出原图时保留原始分辨率和文件格式。
            </p>
          </aside>

          {/* 右栏主视图 */}
          <div className="hm-modal-main">
            {/* 顶栏 */}
            <header className="hm-modal-header">
              <div className="hm-modal-title-group">
                <h1 id="hm-modal-title">
                  <span className="hm-title-icon"><IconClock size={18} /></span>
                  <span>历史记录管理</span>
                </h1>
                {feedback ? (
                  <p className={feedback.tone === 'error' ? 'error-line' : 'muted'} role={feedback.tone === 'error' ? 'alert' : 'status'}>
                    {feedback.title} {feedback.body}
                  </p>
                ) : <p className="muted">查看、下载并批量整理所有生成图片和视频。</p>}
              </div>

              <label className="am-search-input-wrap hm-modal-search">
                <IconSearch size={14} />
                <input
                  type="search"
                  aria-label="在历史记录管理中搜索"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value)
                    setManageLimit(30)
                  }}
                  placeholder="搜索提示词或模型"
                />
              </label>

              <button
                type="button"
                className="hm-modal-close-btn"
                aria-label="关闭历史记录管理"
                onClick={() => manageDialogRef.current?.close()}
              >
                <IconX size={16} />
              </button>
            </header>

            {/* 工具栏行 */}
            <div className="hm-toolbar-row">
              <div className="hm-toolbar-left">
                <div className="hm-media-segmented" role="group" aria-label="媒体类型筛选">
                  {(
                    [
                      ['all', '全部'],
                      ['image', '图片'],
                      ['video', '视频'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={mediaFilter === key ? 'active' : ''}
                      aria-pressed={mediaFilter === key}
                      onClick={() => setMediaFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {selectMode ? (
                  <div className="hm-selection-bar" role="group" aria-label="批量选择操作">
                    <button
                      type="button"
                      className="btn small is-pressed"
                      onClick={() => {
                        setSelectMode(false)
                        setSelectedIds([])
                      }}
                    >
                      <IconCheck size={12} /> 选择模式
                    </button>
                    <span className="hm-selection-count">已选 {selectedItems.length} 个</span>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => setSelectedIds(manageVisible.map((i) => i.id))}
                    >
                      全选
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      disabled={deleting || !selectedItems.length}
                      onClick={() => void removeHistory(selectedItems, true)}
                    >
                      <IconTrash size={12} /> 删除所选
                    </button>
                    <button
                      type="button"
                      className="btn small dark-run"
                      onClick={() => {
                        setSelectMode(false)
                        setSelectedIds([])
                      }}
                    >
                      完成
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setSelectMode(true)
                      setSelectedIds([])
                    }}
                  >
                    <IconCheck size={12} /> 选择模式
                  </button>
                )}

                <button
                  type="button"
                  className="btn small"
                  title="把图片空间中不再被历史记录、画布或素材收藏引用的文件移入回收站（可恢复）"
                  disabled={cleaning || deleting}
                  onClick={() => void handleCleanUnreferencedFiles()}
                >
                  <IconImageTool tool="eraser" size={13} /> {cleaning ? '正在核对素材…' : '清理未引用文件'}
                </button>
              </div>

              <div className="hm-toolbar-right">
                <span className="hm-sort-label">生成日期</span>
                <div className="hm-sort-toggle" role="group" aria-label="按生成日期排序">
                  <button
                    type="button"
                    className={sortOrder === 'asc' ? 'active' : ''}
                    title="按生成日期升序"
                    aria-label="按生成日期升序"
                    onClick={() => setSortOrder('asc')}
                  >
                    <IconArrowUp size={13} />
                  </button>
                  <button
                    type="button"
                    className={sortOrder === 'desc' ? 'active' : ''}
                    title="按生成日期降序"
                    aria-label="按生成日期降序"
                    onClick={() => setSortOrder('desc')}
                  >
                    <IconArrowDown size={13} />
                  </button>
                </div>

                <button
                  type="button"
                  className={`btn small ${dateGroupOpen ? 'is-teal-active' : ''}`}
                  aria-pressed={dateGroupOpen}
                  onClick={() => setDateGroupOpen((v) => !v)}
                >
                  <IconCalendar size={13} /> 日期分组
                </button>

                <button
                  type="button"
                  className="btn small"
                  onClick={() => void refreshAll()}
                >
                  <IconRefresh size={13} /> 刷新
                </button>
              </div>
            </div>

            {/* 可滚动主体（多月日历 + 5 列网格 / 按日分组网格） */}
            <div className="hm-modal-scroll">
              {dateGroupOpen && (
                <section className="hm-calendar-panel" aria-label="按日期筛选">
                  <div className="hm-calendar-head">
                    <div className="row" style={{ gap: '0.75rem' }}>
                      <strong className="row" style={{ gap: '0.35rem' }}>
                        <IconCalendar size={14} /> 日期选择
                      </strong>
                      <span className="hm-legend-item"><i className="is-has" /> 有生图</span>
                      <span className="hm-legend-item"><i className="is-none" /> 无生图</span>
                    </div>
                    <div className="row" style={{ gap: '0.55rem' }}>
                      <small className="muted">点击日期选中当天全部记录，可多选</small>
                      <button
                        type="button"
                        className="btn small"
                        disabled={selectedDays.length === 0}
                        onClick={() => setSelectedDays([])}
                      >
                        清空选择
                      </button>
                    </div>
                  </div>

                  <div className="hm-calendar-months">
                    {calendarMonths.map((m) => (
                      <div key={m.label} className="hm-month-card">
                        <div className="hm-month-head">
                          <div>
                            <strong>{m.label}</strong>
                            <small className="muted"> {m.total} 条</small>
                          </div>
                          <button
                            type="button"
                            className="btn small"
                            disabled={m.dayKeys.length === 0}
                            onClick={() => toggleMonthDays(m)}
                          >
                            全选本月
                          </button>
                        </div>

                        <div className="hm-week-header">
                          {['一', '二', '三', '四', '五', '六', '日'].map((w) => (
                            <span key={w}>{w}</span>
                          ))}
                        </div>

                        <div className="hm-month-grid">
                          {m.cells.map((cell, idx) => {
                            if (!cell) return <span key={`empty-${idx}`} className="hm-day-empty" />
                            const isPicked = selectedDays.includes(cell.key)
                            const hasData = cell.count > 0
                            return (
                              <button
                                key={cell.key}
                                type="button"
                                disabled={!hasData}
                                className={`hm-day-cell ${hasData ? 'has-data' : ''} ${isPicked ? 'is-picked' : ''}`}
                                onClick={() => toggleDay(cell.key)}
                              >
                                <span className="hm-day-num">{cell.day}</span>
                                {hasData && <span className="hm-day-count">{cell.count}</span>}
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {!manageOpen ? null : manageVisible.length === 0 ? (
                <div className="nx-desktop-empty">
                  <IconClock size={28} />
                  <span>当前筛选条件下暂无历史记录</span>
                </div>
              ) : dateGroupOpen ? (
                <div className="hm-day-groups">
                  {groupedByDay.map(([dayKey, { items, visibleCount }]) => (
                    <section key={dayKey} className="hm-day-section">
                      <div className="hm-day-section-head">
                        <div className="row" style={{ gap: '0.45rem' }}>
                          <IconCalendar size={14} />
                          <strong>{formatDayHeading(dayKey)}</strong>
                          <small className="muted">{items.length} 条</small>
                        </div>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => selectWholeDayItems(items)}
                        >
                          <IconCheck size={12} /> 选择本日
                        </button>
                      </div>
                      <ul className="hm-card-grid-5">
                        {items.slice(0, visibleCount).map((item, idx) => renderHistoryCard(item, manageVisible, true, idx))}
                      </ul>
                    </section>
                  ))}
                </div>
              ) : (
                <ul className="hm-card-grid-5">
                  {manageVisible.slice(0, manageLimit).map((item, idx) =>
                    renderHistoryCard(item, manageVisible, true, idx),
                  )}
                </ul>
              )}

              {manageVisible.length > manageLimit && (
                <div className="hm-load-more-wrap">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setManageLimit((c) => c + 30)}
                  >
                    加载更多（剩余 {manageVisible.length - manageLimit} 条）
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </dialog>

      {/* 3. 全屏专业大图预览灯箱（计数 + 左右翻页 + 缩放平移 + 复制图片） */}
      <dialog
        ref={lightboxDialogRef}
        className="hm-lightbox-dialog"
        aria-label={activeLightbox ? `预览 ${activeLightbox.title}` : '历史图片预览'}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => {
          setLightboxList([])
          setLightboxIndex(0)
          setLightboxView({ zoom: 1, x: 0, y: 0 })
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            // 阻止冒泡到管理大窗和历史抽屉，按 Esc 仅关闭最顶层大图预览灯箱
            e.stopPropagation()
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault()
            stepLightbox(-1)
          } else if (e.key === 'ArrowRight') {
            e.preventDefault()
            stepLightbox(1)
          }
        }}
        onPointerDown={lightboxDismiss.onPointerDown}
        onPointerUp={lightboxDismiss.onPointerUp}
      >
        {activeLightbox && (
          <div className="hm-lightbox-stage">
            <div className="hm-lightbox-counter">
              {lightboxIndex + 1} / {lightboxList.length}
            </div>

            <button
              type="button"
              className="hm-lightbox-close"
              aria-label="关闭预览"
              onClick={() => lightboxDialogRef.current?.close()}
            >
              <IconX size={18} />
            </button>

            {lightboxList.length > 1 && (
              <>
                <button
                  type="button"
                  className="hm-lightbox-nav is-prev"
                  aria-label="上一张"
                  onClick={() => stepLightbox(-1)}
                >
                  <IconChevronLeft size={20} />
                </button>
                <button
                  type="button"
                  className="hm-lightbox-nav is-next"
                  aria-label="下一张"
                  onClick={() => stepLightbox(1)}
                >
                  <IconChevronRight size={20} />
                </button>
              </>
            )}

            <div
              ref={lightboxCanvasRef}
              className="hm-lightbox-canvas"
              onDoubleClick={() => {
                setLightboxView({ zoom: 1, x: 0, y: 0 })
              }}
              onPointerDown={(e) => {
                if (zoom <= 1 && pan.x === 0 && pan.y === 0) return
                e.currentTarget.setPointerCapture(e.pointerId)
                draggingRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y }
              }}
              onPointerMove={(e) => {
                const drag = draggingRef.current
                if (!drag) return
                setLightboxView((current) => ({
                  ...current,
                  x: drag.origX + (e.clientX - drag.startX),
                  y: drag.origY + (e.clientY - drag.startY),
                }))
              }}
              onPointerUp={() => {
                draggingRef.current = null
              }}
            >
              {lightboxUrl ? (
                <img
                  ref={lightboxImgRef}
                  src={lightboxUrl}
                  alt={activeLightbox.title}
                  className="hm-lightbox-img"
                  draggable={false}
                  style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
                />
              ) : (
                <span className="hm-lightbox-loading">正在加载高清原图…</span>
              )}
            </div>

            <div className="hm-lightbox-toolbar" role="toolbar" aria-label="媒体预览工具">
              <button
                type="button"
                title="复制图片"
                aria-label="复制图片"
                onClick={() => void handleCopyImage(activeLightbox.path)}
              >
                <IconImageTool tool="copy" size={15} />
              </button>
              <button
                type="button"
                title="缩小"
                aria-label="缩小"
                onClick={() => setLightboxView((current) => ({ ...current, zoom: Math.max(0.25, Number((current.zoom - 0.25).toFixed(2))) }))}
              >
                <IconZoomOut size={15} />
              </button>
              <span className="hm-lightbox-zoom-pct">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                title="放大"
                aria-label="放大"
                onClick={() => setLightboxView((current) => ({ ...current, zoom: Math.min(4, Number((current.zoom + 0.25).toFixed(2))) }))}
              >
                <IconZoomIn size={15} />
              </button>
              <button
                type="button"
                title="适应窗口"
                aria-label="适应窗口"
                onClick={() => {
                  setLightboxView({ zoom: 1, x: 0, y: 0 })
                }}
              >
                <IconImageTool tool="expand" size={15} />
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  )
}
