import { useMemo } from 'react'
import type { ChatSession } from '../../types'
import { loadScheduledPlans } from '../commerce/commerceStorage'
import { ChatMarkdown } from './ChatMarkdown'
import {
  MCP_SERVERS_KEY, saveJson, DEFAULT_GROUPS, SLASH_COMMANDS, compactRelativeTime, formatMonthDayTime,
  formatTokens, SUGGESTIONS,
} from './chatPreferences'
import {
  IconWhale, IconSidebar, IconPlus, IconPlug, IconClock, IconSliders, IconSearch, IconSort,
  IconFolderAdd, IconFolder, IconGear, IconMcp, IconMode, IconCopy, IconThumbUp, IconThumbDown,
  IconShare, IconStop, IconArrowUp,
} from './ChatIcons'
import { McpSettingsDialog } from './McpSettingsDialog'
import { useDeepSeekWorkbenchState } from './useDeepSeekWorkbenchState'
import { useChatActions } from './useChatActions'
import './DeepSeekWorkbench.css'

export function DeepSeekWorkbench({ onStandardMode }: { onStandardMode: () => void }) {
  const deepSeekWorkbenchState = useDeepSeekWorkbenchState()
  const chatActions = useChatActions({ deepSeekWorkbenchState })

  const {
    customGroups, filteredSessions, sessionGroupMap, activeId, activeSession, modelOptions,
    composerTarget, messages, usage, draft, railModal, railCollapsed, setRailCollapsed, setRailModal,
    morePopoverOpen, setMorePopoverOpen, setTab, searchOpen, setSearchOpen, sortAsc, setSortAsc, search,
    setSearch, collapsedGroups, setCollapsedGroups, renaming, setRenaming, setActiveId, nowMs,
    setFolderMenuOpen, folderMenuOpen, setSessionMenuOpen, sessionMenuOpen, rightDrawerOpen,
    setRightDrawerOpen, mainTab, setMainTab, skills, threadRef, handleScroll, setDraft, textareaRef,
    imageCache, pushToast, reactions, setReactions, pendingImages, setPendingImages, streaming,
    scopeMode, setScopeMode, chatProviderGroups, mcpServers, setMcpServers,
  } = deepSeekWorkbenchState
  const {
    handleNewSession, handleExportMarkdown, handleCreateGroup, handleRenameCommit, handleDelete,
    assignSessionGroup, handleApplySkill, handleRetry, submit, handleKeyDown, handlePickImages,
    handlePaste, pasting, submitting,
    handleModelChange, handleStop,
  } = chatActions

  const allGroupNames = useMemo(() => {
    const ordered: string[] = [...DEFAULT_GROUPS]
    for (const g of customGroups) {
      if (!ordered.includes(g)) ordered.push(g)
    }
    for (const s of filteredSessions) {
      const g = sessionGroupMap[s.id] || s.groupName || '未分组'
      if (!ordered.includes(g)) ordered.push(g)
    }
    return ordered
  }, [customGroups, filteredSessions, sessionGroupMap])

  const grouped = useMemo(() => {
    const map = new Map<string, ChatSession[]>()
    for (const name of allGroupNames) map.set(name, [])
    for (const session of filteredSessions) {
      const key = sessionGroupMap[session.id] || (session.id === activeId ? '小美画布历史' : session.groupName || '未分组')
      map.set(key, [...(map.get(key) ?? []), session])
    }
    return [...map.entries()]
  }, [allGroupNames, filteredSessions, sessionGroupMap, activeId])

  const activeGroupName = activeSession
    ? (sessionGroupMap[activeSession.id] || activeSession.groupName || '小美画布历史')
    : '小美画布工作区'

  const currentModelKey = modelOptions.find(
    (option) =>
      option.providerId === composerTarget.providerId &&
      option.model === composerTarget.model,
  )?.key

  const assistantCount = messages.filter((m) => m.role === 'assistant').length
  const contextPercent = Math.min(99, Math.max(0, Math.round((usage.totalTokens / 256000) * 100)))
  const slashMatches = draft.startsWith('/')
    ? SLASH_COMMANDS.filter((item) => item.cmd.includes(draft.trim()))
    : []
  const scheduledPlans = useMemo(
    () => (railModal === 'automation' ? loadScheduledPlans() : []),
    [railModal],
  )

  return (
    <div className={`deepseek-workbench ${railCollapsed ? 'is-rail-collapsed' : ''}`}>
      {!railCollapsed && (
        <aside className="ds-rail" aria-label="DeepSeek 工作区导航">
          <div className="ds-rail-head">
            <span className="ds-brand">
              <IconWhale />
              <span className="ds-brand-name">deepseek</span>
              <span className="ds-brand-badge">HARNESS</span>
            </span>
            <button
              type="button"
              className="ds-rail-icon-btn"
              title="收起侧栏"
              aria-label="收起侧栏"
              onClick={() => setRailCollapsed(true)}
            >
              <IconSidebar />
            </button>
          </div>

          <button type="button" className="ds-new" onClick={() => void handleNewSession()}>
            <IconPlus />
            新会话
          </button>

          <nav className="ds-rail-menu" aria-label="工作台扩展">
            <button
              type="button"
              className={`ds-rail-link ${railModal === 'plugins' ? 'active' : ''}`}
              onClick={() => setRailModal((v) => (v === 'plugins' ? 'none' : 'plugins'))}
            >
              <IconPlug />
              <span>插件</span>
            </button>
            <button
              type="button"
              className={`ds-rail-link ${railModal === 'automation' ? 'active' : ''}`}
              onClick={() => setRailModal((v) => (v === 'automation' ? 'none' : 'automation'))}
            >
              <IconClock />
              <span>自动化任务</span>
            </button>
            <div className="ds-rail-more-wrap">
              <button
                type="button"
                className="ds-rail-link"
                aria-expanded={morePopoverOpen}
                onClick={() => setMorePopoverOpen((v) => !v)}
              >
                <IconSliders />
                <span>更多</span>
              </button>
              {morePopoverOpen && (
                <div className="ds-popover-menu">
                  <button type="button" onClick={() => { setMorePopoverOpen(false); onStandardMode() }}>
                    切换至标准单次模式
                  </button>
                  <button type="button" onClick={() => { setMorePopoverOpen(false); handleExportMarkdown() }} disabled={!messages.length}>
                    导出当前会话 Markdown
                  </button>
                  <button type="button" onClick={() => { setMorePopoverOpen(false); setTab('assets') }}>
                    打开资产与 Skill 管理
                  </button>
                </div>
              )}
            </div>
          </nav>

          <div className="ds-workspace-bar">
            <span>工作区</span>
            <div className="ds-workspace-tools">
              <button
                type="button"
                className={`ds-rail-icon-btn ${searchOpen ? 'active' : ''}`}
                title="搜索会话"
                aria-label="搜索会话"
                onClick={() => setSearchOpen((v) => !v)}
              >
                <IconSearch />
              </button>
              <button
                type="button"
                className="ds-rail-icon-btn"
                title={sortAsc ? '按时间升序' : '按时间降序'}
                aria-label="切换排序"
                onClick={() => setSortAsc((v) => !v)}
              >
                <IconSort />
              </button>
              <button
                type="button"
                className="ds-rail-icon-btn"
                title="新建工作区分组"
                aria-label="新建工作区分组"
                onClick={handleCreateGroup}
              >
                <IconFolderAdd />
              </button>
            </div>
          </div>

          {searchOpen && (
            <label className="ds-search">
              <IconSearch />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索会话标题…"
                aria-label="搜索会话"
                autoFocus
              />
            </label>
          )}

          <div className="ds-session-scroll">
            {grouped.map(([group, items]) => {
              const hasActive = items.some((item) => item.id === activeId)
              const collapsed = Boolean(collapsedGroups[group])
              return (
                <section key={group} className="ds-group">
                  <button
                    type="button"
                    className={`ds-group-toggle ${hasActive ? 'has-active' : ''}`}
                    aria-expanded={!collapsed}
                    onClick={() =>
                      setCollapsedGroups((curr) => ({ ...curr, [group]: !curr[group] }))
                    }
                  >
                    <IconFolder />
                    <span>{group}</span>
                  </button>
                  {!collapsed && items.length > 0 && (
                    <ul>
                      {items.map((session) => (
                        <li key={session.id}>
                          <div className={`ds-session ${session.id === activeId ? 'active' : ''}`}>
                            {renaming?.id === session.id ? (
                              <input
                                className="ds-rename"
                                value={renaming.title}
                                autoFocus
                                onChange={(event) =>
                                  setRenaming({ id: session.id, title: event.target.value })
                                }
                                onBlur={() => void handleRenameCommit()}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') {
                                    event.preventDefault()
                                    if (event.nativeEvent.isComposing || event.keyCode === 229) return
                                    void handleRenameCommit()
                                  }
                                  if (event.key === 'Escape') setRenaming(null)
                                }}
                              />
                            ) : (
                              <button
                                type="button"
                                className="ds-open"
                                onClick={() => setActiveId(session.id)}
                              >
                                <span className="ds-session-title">{session.title}</span>
                                <span className="ds-session-time">
                                  {compactRelativeTime(session.updatedAt, nowMs)}
                                </span>
                              </button>
                            )}
                            <span className="ds-session-actions">
                              <button
                                type="button"
                                title="重命名"
                                aria-label="重命名会话"
                                onClick={() => setRenaming({ id: session.id, title: session.title })}
                              >
                                ✎
                              </button>
                              <button
                                type="button"
                                title="删除"
                                aria-label="删除会话"
                                onClick={() => void handleDelete(session.id)}
                              >
                                ×
                              </button>
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )
            })}
          </div>

          <div className="ds-rail-foot">
            <button type="button" className="ds-foot-btn" onClick={() => setTab('settings')}>
              <IconGear /> 设置
            </button>
            <button
              type="button"
              className="ds-foot-btn"
              onClick={() => setRailModal('mcp')}
            >
              <IconMcp /> MCP 设置
            </button>
          </div>
        </aside>
      )}

      <section className="ds-main">
        <header className="ds-topbar">
          <div className="ds-topbar-row1">
            <div className="ds-topbar-left">
              {railCollapsed && (
                <button
                  type="button"
                  className="ds-rail-icon-btn"
                  title="展开侧栏"
                  aria-label="展开侧栏"
                  onClick={() => setRailCollapsed(false)}
                >
                  <IconSidebar />
                </button>
              )}
              <h1>{activeSession?.title ?? '新会话'}</h1>
              <button type="button" className="ds-mode-chip" onClick={onStandardMode} title="切换到标准单次对话模式">
                <IconMode />
                <span>标准模式</span>
              </button>
            </div>

            <button
              type="button"
              className="ds-canvas-pill"
              title="已连接小美画布工作区，点击前往画布"
              onClick={() => setTab('canvas')}
            >
              <span>小美画布</span>
              <i aria-hidden="true" />
            </button>

            <div className="ds-topbar-right">
              <div className="ds-top-menu-wrap">
                <button
                  type="button"
                  className="ds-folder-pill"
                  title={`当前工作区：${activeGroupName}`}
                  onClick={() => setFolderMenuOpen((v) => !v)}
                >
                  <span className="ds-folder-amber" aria-hidden="true">📁</span>
                  <span>▾</span>
                </button>
                {folderMenuOpen && (
                  <div className="ds-popover-menu is-right">
                    <div className="ds-popover-caption">归类当前会话到工作区</div>
                    {allGroupNames.map((g) => (
                      <button
                        key={g}
                        type="button"
                        className={activeGroupName === g ? 'active' : ''}
                        onClick={() => {
                          if (activeSession) assignSessionGroup(activeSession.id, g)
                          setFolderMenuOpen(false)
                        }}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="ds-top-menu-wrap">
                <button
                  type="button"
                  className="ds-rail-icon-btn"
                  aria-label="更多会话操作"
                  onClick={() => setSessionMenuOpen((v) => !v)}
                >
                  ···
                </button>
                {sessionMenuOpen && (
                  <div className="ds-popover-menu is-right">
                    {activeSession && (
                      <button
                        type="button"
                        onClick={() => {
                          setSessionMenuOpen(false)
                          setRenaming({ id: activeSession.id, title: activeSession.title })
                        }}
                      >
                        重命名会话
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!messages.length}
                      onClick={() => {
                        setSessionMenuOpen(false)
                        handleExportMarkdown()
                      }}
                    >
                      导出 Markdown
                    </button>
                    {activeSession && (
                      <button
                        type="button"
                        onClick={() => {
                          setSessionMenuOpen(false)
                          void handleDelete(activeSession.id)
                        }}
                      >
                        删除当前会话
                      </button>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`ds-rail-icon-btn ${rightDrawerOpen ? 'active' : ''}`}
                title="切换右侧上下文面板"
                aria-label="切换右侧上下文面板"
                onClick={() => setRightDrawerOpen((v) => !v)}
              >
                <IconSidebar />
              </button>
            </div>
          </div>

          <div className="ds-topbar-tabs" role="tablist" aria-label="会话视图">
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'chat'}
              className={`ds-subtab ${mainTab === 'chat' ? 'active' : ''}`}
              onClick={() => setMainTab('chat')}
            >
              对话
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'trace'}
              className={`ds-subtab ${mainTab === 'trace' ? 'active' : ''}`}
              onClick={() => setMainTab('trace')}
            >
              轨迹
            </button>
            <button
              type="button"
              className="ds-subtab ds-subtab-more"
              title="切换右侧插件与上下文栏"
              onClick={() => setRightDrawerOpen((v) => !v)}
            >
              ···
            </button>
          </div>
        </header>

        <div className={`ds-workspace-body ${rightDrawerOpen ? 'with-drawer' : ''}`}>
          <div className="ds-center-col">
            {railModal === 'plugins' && (
              <div className="ds-inline-banner">
                <div className="ds-inline-banner-head">
                  <strong>已安装插件 / Skill（{skills.length}）</strong>
                  <button type="button" className="btn small" onClick={() => setRailModal('none')}>收起</button>
                </div>
                <div className="ds-inline-chips">
                  <button type="button" className="ds-chip-btn" onClick={() => void handleApplySkill('')}>
                    不使用系统提示词
                  </button>
                  {skills.map((skill) => (
                    <button key={skill.id} type="button" className="ds-chip-btn" onClick={() => void handleApplySkill(skill.id)}>
                      {skill.name}
                    </button>
                  ))}
                  {skills.length === 0 && <span className="ds-muted-hint">尚未安装 Skill，可前往「资产管理 → Skill 管理」添加。</span>}
                </div>
              </div>
            )}

            {railModal === 'automation' && (
              <div className="ds-inline-banner">
                <div className="ds-inline-banner-head">
                  <strong>自动化任务（{scheduledPlans.length}）</strong>
                  <div className="row" style={{ gap: '0.4rem' }}>
                    <button type="button" className="btn small primary" onClick={() => setTab('commerce')}>前往任务管理</button>
                    <button type="button" className="btn small" onClick={() => setRailModal('none')}>收起</button>
                  </div>
                </div>
                {scheduledPlans.length === 0 ? (
                  <span className="ds-muted-hint">当前暂无定时计划，可在「商品分析 → 任务管理」中安排定时巡检或素材整理。</span>
                ) : (
                  <ul className="ds-auto-list">
                    {scheduledPlans.slice(0, 4).map((p) => (
                      <li key={p.id}>
                        <strong>{p.name}</strong>
                        <span>{p.scheduleExpr} · {p.status === 'scheduled' ? '已安排' : '已暂停'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {mainTab === 'trace' ? (
              <div className="ds-thread">
                <div className="ds-trace-list">
                  <h3>执行轨迹（{messages.length} 条事件）</h3>
                  {messages.length === 0 ? (
                    <p className="ds-muted-hint">当前会话还没有请求轨迹，发出首条消息后会在此记录每一步模型与 Token 消耗。</p>
                  ) : (
                    messages.map((msg, idx) => (
                      <article key={msg.id} className="ds-trace-item">
                        <header>
                          <strong>#{idx + 1} · {msg.role === 'user' ? '用户输入' : '模型响应'}</strong>
                          <span>{msg.model || composerTarget.model || '默认模型'}</span>
                          <time>{formatMonthDayTime(msg.createdAt)}</time>
                        </header>
                        <p>{msg.content.slice(0, 140) || (msg.error ?? '无正文')}</p>
                        <footer>
                          <span>状态：{msg.status}</span>
                          <span>附件：{msg.attachments.length} 张</span>
                          <span>用量：{formatTokens(msg.usage.totalTokens)} tok</span>
                        </footer>
                      </article>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div className="ds-thread" ref={threadRef} onScroll={handleScroll} aria-live="polite">
                {messages.length === 0 ? (
                  <div className="ds-hero">
                    <div className="ds-hero-logo">
                      <IconWhale />
                    </div>
                    <h2>你好，我是小美画布 AI 工作台</h2>
                    <p>支持多会话上下文、视觉参考图、Skill 插件与画布工作区联动。</p>
                    <div className="ds-suggestions">
                      {SUGGESTIONS.map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => {
                            setDraft(item)
                            textareaRef.current?.focus()
                          }}
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="ds-messages">
                    {messages.map((message, index) => {
                      const prevUser = message.role === 'assistant' ? messages[index - 1] : null
                      const elapsedSec = prevUser ? Math.max(1, message.createdAt - prevUser.createdAt) : 1
                      return message.role === 'user' ? (
                        <article key={message.id} className="ds-user">
                          {message.attachments.length > 0 && (
                            <div className="ds-user-images">
                              {message.attachments.map((path, imgIdx) => (
                                <span key={path} title={path}>
                                  {imageCache[path] ? (
                                    <img src={imageCache[path]} alt={`参考图 ${imgIdx + 1}`} />
                                  ) : (
                                    <span className="ds-image-fallback">图 {imgIdx + 1}</span>
                                  )}
                                </span>
                              ))}
                            </div>
                          )}
                          {message.content && <p>{message.content}</p>}
                          <footer>
                            <time>{formatMonthDayTime(message.createdAt)}</time>
                            <button
                              type="button"
                              className="ds-msg-icon-btn"
                              title="复制问题"
                              aria-label="复制问题"
                              onClick={() => {
                                void navigator.clipboard?.writeText(message.content).then(() =>
                                  pushToast({ title: '已复制', body: '已复制到剪贴板。', tone: 'success' }),
                                )
                              }}
                            >
                              <IconCopy />
                            </button>
                          </footer>
                        </article>
                      ) : (
                        <article key={message.id} className="ds-assistant">
                          <div className="ds-assistant-status">
                            {message.status === 'streaming'
                              ? '正在生成回复…'
                              : message.status === 'failed'
                                ? '本轮运行失败'
                                : message.status === 'cancelled'
                                  ? '已停止'
                                  : `已完成，用时 ${elapsedSec}秒`}
                          </div>
                          {message.error && (
                            <div className="ds-error" role="alert">
                              <strong>● 本轮运行失败</strong>
                              <p>{message.error}</p>
                            </div>
                          )}
                          {message.content ? (
                            <ChatMarkdown text={message.content} />
                          ) : message.status === 'streaming' ? (
                            <div className="ds-thinking">
                              <span />
                              <span />
                              <span />
                            </div>
                          ) : null}
                          {message.status === 'streaming' && message.content && (
                            <span className="ds-caret" aria-hidden="true" />
                          )}
                          <footer className="ds-assistant-foot">
                            {message.status !== 'streaming' && (
                              <>
                                {message.content && (
                                  <button
                                    type="button"
                                    className="ds-msg-icon-btn"
                                    title="复制内容"
                                    aria-label="复制内容"
                                    onClick={() => {
                                      void navigator.clipboard?.writeText(message.content).then(() =>
                                        pushToast({ title: '已复制', body: '回复内容已复制到剪贴板。', tone: 'success' }),
                                      )
                                    }}
                                  >
                                    <IconCopy />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className={`ds-msg-icon-btn ${reactions[message.id] === 'up' ? 'active' : ''}`}
                                  title="有帮助"
                                  aria-label="点赞"
                                  onClick={() =>
                                    setReactions((curr) => ({
                                      ...curr,
                                      [message.id]: curr[message.id] === 'up' ? null : 'up',
                                    }))
                                  }
                                >
                                  <IconThumbUp />
                                </button>
                                <button
                                  type="button"
                                  className={`ds-msg-icon-btn ${reactions[message.id] === 'down' ? 'active' : ''}`}
                                  title="需改进"
                                  aria-label="点踩"
                                  onClick={() =>
                                    setReactions((curr) => ({
                                      ...curr,
                                      [message.id]: curr[message.id] === 'down' ? null : 'down',
                                    }))
                                  }
                                >
                                  <IconThumbDown />
                                </button>
                                <button
                                  type="button"
                                  className="ds-msg-icon-btn"
                                  title="导出 Markdown"
                                  aria-label="分享回复"
                                  onClick={handleExportMarkdown}
                                >
                                  <IconShare />
                                </button>
                                {message.status !== 'done' && (
                                  <>
                                    <button type="button" className="ds-retry-pill" onClick={() => void handleRetry(message)}>
                                      重试
                                    </button>
                                    <button type="button" className="ds-retry-pill" onClick={() => void handleRetry(message)}>
                                      继续
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                            <span className="ds-foot-meta">
                              用量 {formatTokens(message.usage.totalTokens || usage.totalTokens)} tok
                            </span>
                            <time className="ds-foot-meta">{formatMonthDayTime(message.createdAt)}</time>
                          </footer>
                        </article>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="ds-composer-shell">
              {slashMatches.length > 0 && (
                <div className="ds-slash-popup">
                  {slashMatches.map((item) => (
                    <button
                      key={item.cmd}
                      type="button"
                      onClick={() => {
                        setDraft(`${item.desc}：`)
                        textareaRef.current?.focus()
                      }}
                    >
                      <strong>{item.cmd}</strong>
                      <span>{item.desc}</span>
                    </button>
                  ))}
                </div>
              )}

              <form
                className="ds-composer"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submit()
                }}
              >
                {(pendingImages.length > 0 || pasting) && (
                  <div className="ds-attachments">
                    {pendingImages.map((path, index) => (
                      <span key={path} className="ds-attachment" title={path}>
                        {imageCache[path] ? (
                          <img src={imageCache[path]} alt={`待发送图 ${index + 1}`} />
                        ) : (
                          <span className="ds-image-fallback">图 {index + 1}</span>
                        )}
                        <button
                          type="button"
                          aria-label={`移除图 ${index + 1}`}
                          onClick={() =>
                            setPendingImages((current) => current.filter((item) => item !== path))
                          }
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    {pasting && <span role="status">正在添加图片…</span>}
                  </div>
                )}

                <textarea
                  ref={textareaRef}
                  rows={2}
                  value={draft}
                  placeholder="发消息或创建任务，Ctrl+V 粘贴图片，/ 调用指令，@ 文件或对话"
                  onPaste={handlePaste}
                  aria-label="输入消息"
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleKeyDown}
                />

                <div className="ds-composer-actions">
                  <div className="ds-composer-left">
                    <button
                      type="button"
                      className="ds-plus-circle"
                      title="附加参考图片"
                      aria-label="附加参考图片"
                      disabled={Boolean(streaming)}
                      onClick={() => void handlePickImages()}
                    >
                      <IconPlus />
                    </button>
                    <select
                      className="ds-scope-select"
                      aria-label="工作区权限模式"
                      value={scopeMode}
                      onChange={(e) => setScopeMode(e.target.value as typeof scopeMode)}
                    >
                      <option value="workspace_edit">工作区内修改</option>
                      <option value="chat_only">仅对话建议</option>
                      <option value="canvas_sync">联动小美画布</option>
                    </select>
                  </div>

                  <div className="ds-composer-right">
                    <select
                      aria-label="选择对话模型"
                      value={currentModelKey ?? ''}
                      disabled={Boolean(streaming) || modelOptions.length === 0}
                      onChange={(event) => void handleModelChange(event.target.value)}
                    >
                      {modelOptions.length === 0 && <option value="">请先在 API 设置配置模型</option>}
                      {chatProviderGroups.length <= 1
                        ? modelOptions.map((option) => (
                          <option key={option.key} value={option.key}>
                            {option.model}
                          </option>
                        ))
                        : chatProviderGroups.map((group) => (
                          <optgroup key={group.key} label={group.label}>
                            {group.options.map((option) => (
                              <option key={option.key} value={option.key}>
                                {option.model}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                    </select>

                    {streaming ? (
                      <button
                        type="button"
                        className="ds-send stop"
                        title="停止生成"
                        aria-label="停止生成"
                        onClick={() => void handleStop()}
                      >
                        <IconStop />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="ds-send"
                        title="发送消息"
                        aria-label="发送消息"
                        disabled={
                          submitting || pasting || (!draft.trim() && pendingImages.length === 0) ||
                          modelOptions.length === 0
                        }
                      >
                        <IconArrowUp />
                      </button>
                    )}
                  </div>
                </div>
              </form>

              <div className="ds-bottom-telemetry" aria-label="会话运行指标">
                <span>{Math.max(1, assistantCount)} 轮 {Math.max(1, messages.length)} 步</span>
                <span className="ds-telemetry-sep">·</span>
                <span>{formatTokens(usage.totalTokens)} tok · 缓存命中 0%</span>
                <span className="ds-telemetry-sep">·</span>
                <span className="ds-context-ring">
                  <i style={{ '--pct': `${contextPercent}%` } as React.CSSProperties} aria-hidden="true" />
                  {contextPercent}%
                </span>
              </div>
            </div>
          </div>

          {rightDrawerOpen && (
            <aside className="ds-context-drawer" aria-label="会话上下文与 Skill">
              <header>
                <strong>工作区上下文</strong>
                <button type="button" className="ds-modal-close" onClick={() => setRightDrawerOpen(false)}>×</button>
              </header>
              <div className="ds-drawer-block">
                <small>当前分组</small>
                <strong>{activeGroupName}</strong>
              </div>
              <div className="ds-drawer-block">
                <small>当前模型</small>
                <strong>{composerTarget.model || '未选择'}</strong>
              </div>
              <div className="ds-drawer-block">
                <small>套用 Skill 系统提示词</small>
                <div className="ds-drawer-skills">
                  <button type="button" className="ds-chip-btn" onClick={() => void handleApplySkill('')}>
                    默认通用
                  </button>
                  {skills.map((skill) => (
                    <button key={skill.id} type="button" className="ds-chip-btn" onClick={() => void handleApplySkill(skill.id)}>
                      {skill.name}
                    </button>
                  ))}
                </div>
              </div>
            </aside>
          )}
        </div>
      </section>

      <McpSettingsDialog
        open={railModal === 'mcp'}
        servers={mcpServers}
        onSave={(next) => {
          setMcpServers(next)
          saveJson(MCP_SERVERS_KEY, next)
        }}
        onClose={() => setRailModal('none')}
      />
    </div>
  )
}
