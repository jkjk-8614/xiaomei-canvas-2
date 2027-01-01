import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import './App.css'
import './DesktopLayout.css'
import { api } from './api'
import { trackUpdateDownload } from './updateDownload'
import { useWorkbench, type NavTab } from './store'
import {
  IconBag,
  IconCanvas,
  IconTrend,
  IconChat,
  IconChevronDown,
  IconHistory,
  IconComfy,
  IconFolder,
  IconNotebook,
  IconGear,
  IconLayers,
  IconLink,
  IconPalette,
  IconRefresh,
  IconSliders,
  IconTray,
} from './components/NavIcons'
import { ToastHost } from './components/ToastHost'
import {
  AssetSettingsView,
  ComfySettingsView,
} from './views/settings/MoreSettingsViews'
import { AppearanceSettingsDialog } from './views/settings/AppearanceSettingsDialog'
import { DreaminaQuoteDialog } from './views/providers/DreaminaQuoteDialog'
import { AssetSettingsDialog } from './views/assets/AssetSettingsDialog'

const CanvasView = lazy(() => import('./views/canvas/CanvasView').then(m => ({ default: m.CanvasView })))
const CommerceAnalysisView = lazy(() => import('./views/commerce/CommerceView').then(m => ({ default: m.CommerceAnalysisView })))
const AssetManagerHubView = lazy(() => import('./views/commerce/CommerceView').then(m => ({ default: m.AssetManagerHubView })))
const ComfyView = lazy(() => import('./views/comfy/ComfyView').then(m => ({ default: m.ComfyView })))
const DeepSeekView = lazy(() => import('./views/deepseek/DeepSeekView').then(m => ({ default: m.DeepSeekView })))
const EcommerceWorkbenchView = lazy(() => import('./views/ecommerce/EcommerceWorkbenchView').then(m => ({ default: m.EcommerceWorkbenchView })))
const GenerateView = lazy(() => import('./views/generate/GenerateView').then(m => ({ default: m.GenerateView })))
const HistoryView = lazy(() => import('./views/history/HistoryView').then(m => ({ default: m.HistoryView })))
const PromptsView = lazy(() => import('./views/prompts/PromptsView').then(m => ({ default: m.PromptsView })))
const SettingsView = lazy(() => import('./views/settings/SettingsView').then(m => ({ default: m.SettingsView })))
const RetouchView = lazy(() => import('./views/retouch/RetouchView').then(m => ({ default: m.RetouchView })))

const NAV_ITEMS: Array<{
  key: NavTab
  icon: React.ReactNode
  label: string
}> = [
  { key: 'comfyui', icon: <IconComfy />, label: 'ComfyUI' },
  { key: 'deepseek', icon: <IconChat />, label: 'DeepSeek' },
  { key: 'canvas', icon: <IconCanvas />, label: '小美画布' },
  { key: 'commerce', icon: <IconTrend />, label: '商品分析' },
  { key: 'ecommerce', icon: <IconBag />, label: '电商工作台' },
  { key: 'assets', icon: <IconNotebook />, label: '资产管理' },
  { key: 'history', icon: <IconHistory />, label: '历史记录' },
  { key: 'ps', icon: <IconLayers />, label: 'PS 修图' },
]

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

function formatLunarDay(date: Date): string {
  try {
    const fmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
      month: 'short',
      day: 'numeric',
    })
    const raw = fmt.format(date)
    const day = Number(raw.match(/\d+/)?.[0])
    const digits = '一二三四五六七八九'
    const dayText = day <= 10 ? `初${day === 10 ? '十' : digits[day - 1]}`
      : day < 20 ? `十${digits[day - 11]}` : day === 20 ? '二十'
      : day < 30 ? `廿${digits[day - 21]}` : '三十'
    return day ? raw.replace(/\d+日?/, dayText) : raw
  } catch {
    return ''
  }
}

function SidebarClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 10000)
    return () => window.clearInterval(t)
  }, [])
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  const dateLine = [`${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`, formatLunarDay(now)].filter(Boolean).join(' · ')
  return (
    <div className="clock-card">
      <div className="clock-time">
        {hh}:{mm}
      </div>
      <div className="clock-date">{dateLine}</div>
    </div>
  )
}

export function App() {
  const {
    tab,
    historyOpen,
    closeHistory,
    tasks,
    bannerError,
    setTab,
    clearError,
    pushToast,
    refreshProviders,
    refreshTasks,
    pollActiveTasks,
    refreshPrompts,
    refreshAssets,
    refreshSkills,
  } = useWorkbench()

  // Mount persistent workspaces on first visit and retain them across tab changes.
  const [visited, setVisited] = useState(() => new Set([tab]))
  if (!visited.has(tab)) setVisited(new Set(visited).add(tab))
  const [moreOpen, setMoreOpen] = useState(false)
  const [compact, setCompactNav] = useState(() => localStorage.getItem('xiaomei-compact-nav') === 'true')
  const [updateStatus, setUpdateStatus] = useState<string | null>(null)
  const checkingUpdate = updateStatus !== null
  const historyButton = useRef<HTMLButtonElement>(null)
  const historyDrawer = useRef<HTMLElement>(null)
  const appearanceDialog = useRef<HTMLDialogElement>(null)
  const assetSettingsDialog = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    localStorage.setItem('xiaomei-compact-nav', String(compact))
  }, [compact])

  useEffect(() => {
    if (historyOpen) historyDrawer.current?.focus()
  }, [historyOpen])

  function dismissHistory() {
    closeHistory()
    historyButton.current?.focus()
  }

  async function checkAppUpdate() {
    setUpdateStatus('正在检查更新…')
    const tracker = trackUpdateDownload(setUpdateStatus)
    try {
      const result = await api.checkAppUpdate(tracker.progress)
      if (!result.updateAvailable) {
        pushToast({
          title: '暂无更新',
          body: `当前版本 ${result.currentVersion}`,
          tone: 'success',
        })
      }
    } catch (error) {
      pushToast({
        title: '更新失败',
        body: error instanceof Error ? error.message : String(error),
        tone: 'error',
      })
    } finally {
      tracker.stop()
      setUpdateStatus(null)
    }
  }

  useEffect(() => {
    void refreshProviders()
    void refreshTasks()
    void refreshPrompts()
    void refreshAssets()
    void refreshSkills()
  }, [
    refreshProviders,
    refreshTasks,
    refreshPrompts,
    refreshAssets,
    refreshSkills,
  ])

  useEffect(() => {
    if (!isTauri()) return
    let active = true
    const off = listen<{ mediaChanged?: boolean }>('web-provider-event', ({ payload }) => {
      if (active && payload.mediaChanged) void refreshAssets()
    })
    return () => {
      active = false
      void off.then(unlisten => unlisten(), () => undefined)
    }
  }, [refreshAssets])

  useEffect(() => {
    if (!isTauri()) return
    const off = listen('image-task-progress', () => { void refreshTasks() })
    return () => { void off.then(unlisten => unlisten(), () => undefined) }
  }, [refreshTasks])

  const hasActiveTasks = tasks.some(
    (t) => t.status === 'queued' || t.status === 'running',
  )

  useEffect(() => {
    if (!hasActiveTasks) return
    const timer = window.setInterval(() => {
      void pollActiveTasks()
    }, 1200)
    return () => window.clearInterval(timer)
  }, [hasActiveTasks, pollActiveTasks])

  const runningCount = tasks.filter(
    (t) => t.status === 'queued' || t.status === 'running',
  ).length

  return (
    <div className={`shell ${compact ? 'shell-compact' : ''}`}>
      <aside className="sidebar-light">
        <div className="brand-top">
          <button type="button" className="brand-pill" title={compact ? '展开导航' : '收起导航'}
            aria-label={compact ? '展开导航' : '收起导航'} aria-expanded={!compact} onClick={() => setCompactNav(!compact)}>
            <span className="brand-dot" />
          </button>
        </div>

        <nav className="nav-section">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`side-item ${tab === item.key ? 'active' : ''} ${item.key === 'history' && historyOpen ? 'drawer-active' : ''}`}
              aria-label={item.label}
              aria-current={tab === item.key ? 'page' : undefined}
              title={item.label}
              ref={item.key === 'history' ? historyButton : undefined}
              aria-expanded={item.key === 'history' ? historyOpen : undefined}
              onClick={() => setTab(item.key)}
            >
              <span className="side-icon">{item.icon}</span>
              <span className="side-label">{item.label}</span>
              {item.key === 'history' && runningCount > 0 && (
                <span className="pill">{runningCount}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="side-footer">
          <button
            type="button"
            className="footer-action"
            title={updateStatus ?? '检查更新'}
            aria-label={updateStatus ?? '检查更新'}
            aria-busy={checkingUpdate}
            disabled={checkingUpdate}
            onClick={checkAppUpdate}
          >
            <IconRefresh /> <span className="side-label">{updateStatus ?? '检查更新'}</span>
          </button>

          <button
            type="button"
            className={`footer-action ${tab === 'settings' ? 'active' : ''}`}
            title="API 设置"
            aria-label="API 设置"
            onClick={() => setTab('settings')}
          >
            <IconLink /> <span className="side-label">API 设置</span>
          </button>

          <button
            type="button"
            className="footer-action"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
            title={moreOpen ? '收起更多设置' : '更多设置'}
            aria-label={moreOpen ? '收起更多设置' : '更多设置'}
          >
            <IconGear /> <span className="side-label">{moreOpen ? '收起更多设置' : '更多设置'} <span className={`footer-chevron ${moreOpen ? 'open' : ''}`}><IconChevronDown size={14} /></span></span>
          </button>

          {moreOpen && (
            <div className="more-settings-stack">
              <button
                type="button"
                className={`footer-action ${tab === 'asset_settings' ? 'active' : ''}`}
                aria-haspopup="dialog"
                onClick={() => assetSettingsDialog.current?.showModal()}
              >
                <IconFolder size={16} /> 资产管理设置
              </button>
              <button
                type="button"
                className={`footer-action ${tab === 'comfy_settings' ? 'active' : ''}`}
                onClick={() => setTab('comfy_settings')}
              >
                <IconSliders size={16} /> ComfyUI 设置
              </button>
              <button
                type="button"
                className="footer-action"
                aria-haspopup="dialog"
                onClick={() => appearanceDialog.current?.showModal()}
              >
                <IconPalette size={16} /> 全局设置
              </button>
              <button
                type="button"
                className="footer-action"
                onClick={() => void api.hideToTray()}
              >
                <IconTray /> 隐藏到托盘
              </button>
            </div>
          )}

          <SidebarClock />
        </div>
      </aside>

      <main
        inert={historyOpen}
        className={`main desktop-page-${tab} ${
          tab === 'canvas' || tab === 'ecommerce' ? 'main-canvas-bleed' : ''
        } ${
          tab === 'comfyui' ? 'main-comfy-bleed' : tab === 'settings' ? 'api-settings-main' : ''
        }`}
      >
        {bannerError && (
          <div className="banner-error" role="alert">
            <span>{bannerError}</span>
            <button type="button" className="btn small" onClick={clearError}>
              知道了
            </button>
          </div>
        )}

        <div className="canvas-view-host" hidden={tab !== 'canvas'}>{visited.has('canvas') && <Suspense fallback={null}><CanvasView /></Suspense>}</div>
        <div className="commerce-view-host" hidden={tab !== 'commerce'}>{visited.has('commerce') && <Suspense fallback={null}><CommerceAnalysisView visible={tab === 'commerce' && !historyOpen} /></Suspense>}</div>
        <Suspense fallback={<div role="status">正在加载…</div>}>
        {tab === 'deepseek' && <DeepSeekView />}
        {tab === 'ecommerce' && <EcommerceWorkbenchView />}
        {tab === 'assets' && <AssetManagerHubView />}
        {tab === 'prompts' && <PromptsView />}
        {tab === 'comfyui' && <ComfyView />}
        </Suspense>
        <div
          className="ps-view-host"
          hidden={tab !== 'ps'}
          style={{ display: tab === 'ps' ? 'flex' : 'none', flex: 1, minHeight: 0, width: '100%' }}
        >
          {visited.has('ps') && <Suspense fallback={null}><RetouchView active={tab === 'ps'} /></Suspense>}
        </div>
        <Suspense fallback={<div role="status">正在加载…</div>}>
        {tab === 'generate' && <GenerateView />}
        {tab === 'settings' && <SettingsView />}
        {tab === 'asset_settings' && <AssetSettingsView />}
        {tab === 'comfy_settings' && <ComfySettingsView />}
        </Suspense>
      </main>

      {tasks.some(task => task.providerId === 'dreamina_canvas' && task.status === 'running') &&
        <DreaminaQuoteDialog tasks={tasks} />}
      <AppearanceSettingsDialog dialogRef={appearanceDialog} />
      <AssetSettingsDialog dialogRef={assetSettingsDialog} />

      {historyOpen && <div className="history-overlay" onClick={dismissHistory} onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) dismissHistory()
      }}>
        <section ref={historyDrawer} className="history-drawer" role="dialog"
          aria-label="历史记录" tabIndex={-1} onClick={(event) => event.stopPropagation()}>
          <Suspense fallback={null}><HistoryView onClose={dismissHistory} /></Suspense>
        </section>
      </div>}

      <ToastHost />
    </div>
  )
}

export default App
