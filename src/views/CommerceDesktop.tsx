import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react'

import {
  IconArrowRight,
  IconCheck,
  IconChat,
  IconChevronLeft,
  IconChevronRight,
  IconExternal,
  IconFolder,
  IconPlus,
  IconReload,
  IconSearch,
  IconSparkle,
  IconTasks,
  IconX,
} from '../components/NavIcons'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import { useWorkbench } from '../store'
import {
  CommerceAssetsModal,
  CommerceMoreMenu,
  CommerceTaskCenter,
} from './CommercePanels'
import { appendCollectRecord } from './commerceStorage'
import { commerceHost, commerceSourceGroups, sourceMarkFor, sourceNameFor, type SourceMark } from './commerceSources'
import { useCommercePage } from './useCommercePage'
import './CommerceBrowser.css'

export type CommerceMaterials = Record<string, string>

const resources = ['商品信息', '主图', '详情图', '用户评价', '问大家', '规格型号', '商品视频']

type ProductTab = { id: string; url: string; materials: CommerceMaterials }
type RecentEntry = { id: string; kind: 'url' | 'assets' | 'tasks'; title: string; subtitle: string; url?: string }
type MarkSize = 'card' | 'list' | 'tab'

function SourceMarkTile({ mark, size = 'card' }: { mark: SourceMark; size?: MarkSize }) {
  const compact = size !== 'card'
  return (
    <span
      className={`research-mark is-${size}${mark.outlined ? ' is-outlined' : ''}`}
      style={{ '--mark-bg': mark.background, '--mark-ink': mark.color, fontSize: compact ? undefined : mark.textSize } as CSSProperties}
      aria-hidden="true"
    >
      {mark.icon ?? (compact ? (mark.short ?? mark.text) : mark.text)}
    </span>
  )
}

function AddSourceDialog({
  open,
  value,
  invalid,
  onChange,
  onSubmit,
  onClose,
}: {
  open: boolean
  value: string
  invalid: boolean
  onChange: (next: string) => void
  onSubmit: (event: FormEvent) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="commerce-modal-dialog"
      aria-labelledby="commerce-add-source-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClose={onClose}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form className="commerce-add-source-card" onSubmit={onSubmit}>
        <header className="commerce-add-source-head">
          <h2 id="commerce-add-source-title">添加来源</h2>
          <button type="button" className="commerce-modal-close" aria-label="关闭添加来源" onClick={onClose}>
            <IconX size={15} />
          </button>
        </header>
        <p className="commerce-add-source-desc">
          粘贴平台或商品链接，在小美内置浏览器打开，并记录到最近访问。
        </p>
        <input
          aria-label="来源链接"
          type="url"
          value={value}
          placeholder="https://www.taobao.com"
          autoFocus
          required
          onChange={(event) => onChange(event.target.value)}
        />
        {invalid && <small className="commerce-add-source-err" role="alert">请输入有效的 HTTP 或 HTTPS 链接。</small>}
        <div className="commerce-add-source-actions">
          <button type="button" className="btn" onClick={onClose}>取消</button>
          <button type="submit" className="commerce-fs-primary-btn">打开</button>
        </div>
      </form>
    </dialog>
  )
}

export function CommerceDesktop({ recentLinks, onAddLink, onClearLinks, onAnalyze, onOpenAiAssistant, onAssets, visible }: {
  recentLinks: string[]
  onAddLink: (link: string) => void
  onClearLinks: () => void
  onAnalyze: (link?: string, materials?: CommerceMaterials, report?: string) => void
  onOpenAiAssistant: () => void
  onAssets: () => void
  visible: boolean
}) {
  const pushToast = useWorkbench((state) => state.pushToast)
  const [query, setQuery] = useState('')
  const [address, setAddress] = useState('https://www.taobao.com/')
  const [linkDraft, setLinkDraft] = useState<string | null>(null)
  const [invalid, setInvalid] = useState(false)
  const [tabs, setTabs] = useState<ProductTab[]>([])
  const [activeId, setActiveId] = useState('')
  const [requestedUrl, setRequestedUrl] = useState('')
  const [resource, setResource] = useState(resources[0])
  const [assetsModalOpen, setAssetsModalOpen] = useState(false)
  const [taskCenterOpen, setTaskCenterOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [zoomPercent, setZoomPercent] = useState(100)
  const [activityRecent, setActivityRecent] = useState<RecentEntry[]>([])
  const draggedTab = useRef('')
  const tabStrip = useRef<HTMLDivElement>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const active = tabs.find((tab) => tab.id === activeId)
  const home = !active

  const { host: pageHost, error: pageError, retry, navigate } = useCommercePage(
    requestedUrl,
    visible && Boolean(active) && !taskCenterOpen && !assetsModalOpen && linkDraft === null,
    (url) => {
      setAddress(url)
      setTabs((items) => items.map((item) => item.id === activeId ? { ...item, url } : item))
    },
  )

  useEffect(() => {
    tabStrip.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId])

  useEffect(() => {
    if (!visible || !home || taskCenterOpen) return
    function focusSearch(event: KeyboardEvent) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return
      event.preventDefault()
      searchInput.current?.focus()
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [visible, home, taskCenterOpen])

  function recordActivity(entry: RecentEntry) {
    setActivityRecent((prev) => [entry, ...prev.filter((item) => item.id !== entry.id)].slice(0, 6))
  }

  function switchTab(tab?: ProductTab) {
    setTaskCenterOpen(false)
    setActiveId(tab?.id ?? '')
    setRequestedUrl(tab?.url ?? '')
    if (tab) setAddress(tab.url)
  }

  function closeTab(id: string) {
    const index = tabs.findIndex((item) => item.id === id)
    const remaining = tabs.filter((item) => item.id !== id)
    setTabs(remaining)
    if (activeId === id) switchTab(remaining[Math.min(index, remaining.length - 1)])
  }

  function openLinkDialog() {
    setInvalid(false)
    setLinkDraft('')
  }

  const term = query.trim().toLowerCase()
  const matchingGroups = commerceSourceGroups.map((group) => ({
    ...group,
    sources: group.sources.filter((source) => [source.name, source.url, source.detail].some((value) => value.toLowerCase().includes(term))),
  })).filter((group) => group.sources.length > 0)

  function openLink(value: string) {
    try {
      const normalized = /^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`
      const url = new URL(normalized)
      if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error()
      setInvalid(false)
      setAddress(url.href)
      setTaskCenterOpen(false)
      onAddLink(url.href)
      appendCollectRecord(url.href)
      recordActivity({
        id: `url:${url.href}`,
        kind: 'url',
        title: sourceNameFor(url.href),
        subtitle: commerceHost(url.href),
        url: url.href,
      })
      if (active && linkDraft === null) {
        setTabs((items) => items.map((item) => item.id === active.id ? { ...item, url: url.href, materials: {} } : item))
        if (requestedUrl === url.href && active.url === url.href) retry()
        setRequestedUrl(url.href)
      } else {
        const existing = tabs.find((item) => item.url === url.href)
        const tab = existing ?? { id: crypto.randomUUID(), url: url.href, materials: {} }
        if (!existing) setTabs((items) => [...items, tab])
        switchTab(tab)
      }
      setLinkDraft(null)
    } catch {
      setInvalid(true)
    }
  }

  function add(event: FormEvent) {
    event.preventDefault()
    openLink(linkDraft ?? '')
  }

  const mergedRecents: RecentEntry[] = [
    ...activityRecent,
    ...recentLinks
      .filter((url) => !activityRecent.some((entry) => entry.url === url))
      .map((url) => ({
        id: `url:${url}`,
        kind: 'url' as const,
        title: sourceNameFor(url),
        subtitle: commerceHost(url),
        url,
      })),
  ].slice(0, 6)

  return (
    <div className="research-desktop" style={zoomPercent !== 100 ? { zoom: `${zoomPercent}%` } : undefined}>
      <div className="research-chrome">
        <header className="research-browser">
          <div className="research-tabs" role="group" aria-label="商品网页标签" ref={tabStrip}>
            <div className="research-tab-item">
              <button
                type="button"
                className="research-tab-main"
                aria-pressed={home}
                title="切换到商品分析台, 左右拖动可调整标签顺序"
                onClick={() => switchTab()}
              >
                <span className="research-tab-badge" aria-hidden="true">小</span>
                <span className="research-tab-title">商品分析台</span>
              </button>
            </div>
            {tabs.map((tab) => {
              const name = sourceNameFor(tab.url)
              return (
                <div
                  key={tab.id}
                  className="research-tab-item"
                  draggable
                  onDragStart={() => { draggedTab.current = tab.id }}
                  onDragEnd={() => { draggedTab.current = '' }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault()
                    const source = tabs.findIndex((item) => item.id === draggedTab.current)
                    const target = tabs.findIndex((item) => item.id === tab.id)
                    if (source < 0 || source === target) return
                    const reordered = [...tabs]
                    reordered.splice(target, 0, ...reordered.splice(source, 1))
                    setTabs(reordered)
                  }}
                >
                  <button type="button" className="research-tab-main" aria-pressed={tab.id === activeId} title={tab.url} onClick={() => switchTab(tab)}>
                    <SourceMarkTile mark={sourceMarkFor(tab.url)} size="tab" />
                    <span className="research-tab-title">{name}</span>
                  </button>
                  <button type="button" className="research-tab-close" aria-label={`关闭 ${name} 标签`} onClick={() => closeTab(tab.id)}>
                    <IconX size={12} />
                  </button>
                </div>
              )
            })}
            <button type="button" className="research-tab-new" aria-label="新建标签页" title="新建标签页" onClick={openLinkDialog}>
              <IconPlus size={15} />
            </button>
          </div>
          <form className="research-address" onSubmit={(event) => { event.preventDefault(); openLink(address) }}>
            <div className="research-nav" role="group" aria-label="网页导航">
              <button type="button" className="research-icon-button" aria-label="后退" title="后退" disabled={home} onClick={() => navigate('back')}>
                <IconChevronLeft />
              </button>
              <button type="button" className="research-icon-button" aria-label="前进" title="前进" disabled={home} onClick={() => navigate('forward')}>
                <IconChevronRight />
              </button>
              <button
                type="button"
                className="research-icon-button"
                aria-label="重新加载"
                title="重新加载"
                onClick={() => {
                  if (home) setQuery('')
                  else navigate('reload')
                }}
              >
                <IconReload />
              </button>
            </div>
            <div className="research-url">
              <span className="research-url-dot" aria-hidden="true" />
              <input
                type="url"
                aria-label="商品链接"
                placeholder="粘贴淘宝、天猫、1688 等商品链接"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
              <button type="submit" className="research-url-go" aria-label="打开商品链接" title="打开当前地址">
                <IconExternal size={14} />
              </button>
            </div>
            <span className="research-service-status">
              <i aria-hidden="true" />
              本地分析服务
            </span>
            <button
              type="button"
              className="research-translate-btn"
              disabled={home}
              title="将当前页面翻译成中文（需要本机 LibreTranslate）"
              onClick={() => {
                pushToast({
                  title: '翻译中文',
                  body: '已检测本机翻译服务；未部署 LibreTranslate 时可在右侧手动采集并交给小美 AI 助手自动翻译总结。',
                  tone: 'success',
                })
              }}
            >
              翻译中文
            </button>
            <div className="research-more-anchor">
              <button
                type="button"
                className="research-icon-button"
                aria-label="更多选项"
                aria-expanded={moreMenuOpen}
                onClick={() => setMoreMenuOpen((v) => !v)}
              >
                ⋮
              </button>
              <CommerceMoreMenu
                open={moreMenuOpen}
                zoomPercent={zoomPercent}
                recentLinks={recentLinks}
                onClose={() => setMoreMenuOpen(false)}
                onNewTab={openLinkDialog}
                onOpenLink={openLink}
                onClearHistory={() => {
                  setActivityRecent([])
                  onClearLinks()
                }}
                onZoomChange={setZoomPercent}
              />
            </div>
          </form>
        </header>
      </div>

      {invalid && linkDraft === null && <p className="banner-error" role="alert">请输入有效的 HTTP 或 HTTPS 链接。</p>}

      {taskCenterOpen ? (
        <CommerceTaskCenter
          recentLinks={recentLinks}
          onBack={() => setTaskCenterOpen(false)}
          onViewReport={(url, existingReport) => {
            setTaskCenterOpen(false)
            onAnalyze(url, undefined, existingReport)
          }}
        />
      ) : active ? (
        <div className="commerce-page-layout">
          <div className="commerce-page-surface" ref={pageHost} role="region" aria-label="商品网页">
            {pageError && <div role="alert"><p>{pageError}</p><button type="button" className="btn small" onClick={retry}>重试</button></div>}
          </div>
          <section className="commerce-page-materials" aria-label="手动采集">
            <div className="commerce-page-materials-head">
              <strong>手动采集</strong>
              <small>资料按类别保存在当前标签，可带入分析</small>
            </div>
            <div className="commerce-resource-list" role="group" aria-label="采集类别">
              {resources.map((label) => (
                <button type="button" key={label} className="commerce-resource" aria-pressed={resource === label} onClick={() => setResource(label)}>
                  {label}
                  {active.materials[label]?.trim() && <IconCheck size={12} />}
                </button>
              ))}
            </div>
            <label className="field">
              录入{resource}
              <textarea
                rows={6}
                maxLength={8000}
                value={active.materials[resource] ?? ''}
                onChange={(event) => {
                  const value = event.target.value
                  setTabs((items) => items.map((item) => item.id === active.id ? { ...item, materials: { ...item.materials, [resource]: value } } : item))
                }}
              />
            </label>
            <div className="row" style={{ gap: '0.5rem' }}>
              <button
                type="button"
                className="btn primary"
                style={{ flex: 1 }}
                onClick={() => onAnalyze(active.url, active.materials)}
              >
                生成分析报告
              </button>
              <button
                type="button"
                className="btn"
                onClick={onOpenAiAssistant}
              >
                AI 助手
              </button>
            </div>
          </section>
        </div>
      ) : (
        <div className="research-content">
          <header className="research-heading">
            <div>
              <h1>商品研究工作区</h1>
              <p>从平台收集资料，在小美完成分析与素材整理。</p>
            </div>
            <div className="research-tools">
              <label className="research-search">
                <IconSearch size={15} />
                <input ref={searchInput} type="search" aria-label="搜索来源" placeholder="搜索平台、域名或用途" value={query} onChange={(event) => setQuery(event.target.value)} />
                <kbd aria-hidden="true">/</kbd>
              </label>
              <button type="button" className="btn dark-run" onClick={openLinkDialog}>
                <IconPlus size={14} />
                添加链接
              </button>
            </div>
          </header>

          <div className="research-columns">
            <div className="research-groups">
              {matchingGroups.map((group) => (
                <section key={group.id} id={`commerce-group-${group.id}`} className="research-group" style={{ '--tone': group.tone } as CSSProperties}>
                  <header className="research-group-head">
                    <span className="research-group-icon" aria-hidden="true">{group.icon}</span>
                    <h2>{group.title}</h2>
                    <small>{group.description}</small>
                  </header>
                  <div className="research-cards">
                    {group.sources.map((source) => (
                      <button type="button" key={source.url} className="research-source" title={source.detail} onClick={() => openLink(source.url)}>
                        <SourceMarkTile mark={source.mark} />
                        <span className="research-source-body">
                          <strong>{source.name}</strong>
                          <small>{commerceHost(source.url)}</small>
                          <small>{source.detail}</small>
                        </span>
                        <span className="research-source-arrow" aria-hidden="true">
                          <IconExternal size={13} />
                        </span>
                      </button>
                    ))}
                    {!term && group.sources.length % 3 !== 0 && (
                      <button type="button" className="research-add" onClick={openLinkDialog}>
                        <IconPlus size={18} />
                        <span>添加来源</span>
                      </button>
                    )}
                  </div>
                </section>
              ))}
              {!matchingGroups.length && <p className="research-empty">没有匹配的来源，可以换个平台名称或域名再试。</p>}
            </div>

            <aside className="research-aside">
              <section className="research-panel">
                <header className="research-panel-head">
                  <h2>本地工作区</h2>
                  <small>管理素材、计划与分析能力</small>
                </header>
                <div className="research-action-list">
                  <button
                    type="button"
                    className="research-action"
                    onClick={() => {
                      recordActivity({ id: 'tool:assets', kind: 'assets', title: '文件系统', subtitle: '刚刚' })
                      setAssetsModalOpen(true)
                    }}
                  >
                    <span className="research-action-icon"><IconFolder size={16} /></span>
                    <span className="research-action-text">
                      <strong>文件系统</strong>
                      <small>本地素材库</small>
                    </span>
                    <IconArrowRight size={14} />
                  </button>
                  <button
                    type="button"
                    className="research-action"
                    onClick={() => {
                      recordActivity({ id: 'tool:tasks', kind: 'tasks', title: '任务管理', subtitle: '刚刚' })
                      setTaskCenterOpen(true)
                    }}
                  >
                    <span className="research-action-icon"><IconTasks size={16} /></span>
                    <span className="research-action-text">
                      <strong>任务管理</strong>
                      <small>定时任务 · 商品采集</small>
                    </span>
                    <IconArrowRight size={14} />
                  </button>
                  <button type="button" className="research-action" onClick={onOpenAiAssistant}>
                    <span className="research-action-icon"><IconChat size={16} /></span>
                    <span className="research-action-text">
                      <strong>AI 助手</strong>
                      <small>小美商品研究对话</small>
                    </span>
                    <IconArrowRight size={14} />
                  </button>
                </div>
              </section>

              <section className="research-panel">
                <header className="research-panel-head">
                  <h2>最近访问</h2>
                </header>
                {mergedRecents.length === 0 ? (
                  <p className="research-empty">打开平台后会自动记录在这里</p>
                ) : (
                  <ul className="research-recent">
                    {mergedRecents.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          className="research-recent-item"
                          title={item.url ?? item.title}
                          onClick={() => {
                            if (item.kind === 'assets') setAssetsModalOpen(true)
                            else if (item.kind === 'tasks') setTaskCenterOpen(true)
                            else if (item.url) openLink(item.url)
                          }}
                        >
                          {item.url ? (
                            <SourceMarkTile mark={sourceMarkFor(item.url)} size="list" />
                          ) : (
                            <span className="research-recent-icon" aria-hidden="true">
                              {item.kind === 'assets' ? <IconFolder size={14} /> : <IconTasks size={14} />}
                            </span>
                          )}
                          <span>
                            <strong>{item.title}</strong>
                            <small>{item.subtitle}</small>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="research-panel">
                <header className="research-panel-head">
                  <h2>来源概览</h2>
                </header>
                <ul className="research-overview">
                  {commerceSourceGroups.map((group) => (
                    <li key={group.id} style={{ '--tone': group.tone } as CSSProperties}>
                      <button
                        type="button"
                        className="research-overview-btn"
                        onClick={() => {
                          document.getElementById(`commerce-group-${group.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                        }}
                      >
                        <span className="research-dot" aria-hidden="true" />
                        <span>{group.title}</span>
                        <strong>{group.sources.length}</strong>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="research-panel research-assistant">
                <span className="research-assistant-icon" aria-hidden="true"><IconSparkle size={18} /></span>
                <h2>让小美分析</h2>
                <p>把商品链接丢进对话，自动抓取标题、价格与评价，整理成对比表。</p>
                <button type="button" className="btn research-assistant-action" onClick={onOpenAiAssistant}>
                  打开 AI 助手
                  <IconArrowRight size={14} />
                </button>
              </section>
            </aside>
          </div>
        </div>
      )}

      <AddSourceDialog
        open={linkDraft !== null}
        value={linkDraft ?? ''}
        invalid={invalid}
        onChange={setLinkDraft}
        onSubmit={add}
        onClose={() => setLinkDraft(null)}
      />

      <CommerceAssetsModal
        open={assetsModalOpen}
        onClose={() => setAssetsModalOpen(false)}
        onOpenLibrary={onAssets}
      />
    </div>
  )
}
