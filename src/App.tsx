import { useEffect, useState } from 'react'
import './App.css'
import { api } from './api'
import { applyPreferencesToDom, useWorkbench, type NavTab } from './store'
import {
  IconBrain,
  IconBulb,
  IconCanvas,
  IconChart,
  IconChat,
  IconClock,
  IconComfy,
  IconCube,
  IconDoc,
  IconFolder,
  IconGear,
  IconLayers,
  IconLink,
  IconPalette,
  IconRefresh,
  IconSun,
  IconTray,
} from './components/NavIcons'
import { ToastHost } from './components/ToastHost'
import { CanvasView } from './views/CanvasView'
import {
  AssetManagerHubView,
  CommerceAnalysisView,
  DesignBrainView,
  ExternalBridgeView,
  InspirationView,
} from './views/CommerceView'
import { ComfyView } from './views/ComfyView'
import { DeepSeekView } from './views/DeepSeekView'
import { GenerateView } from './views/GenerateView'
import { HistoryView } from './views/HistoryView'
import {
  AppearanceSettingsView,
  AssetSettingsView,
  ComfySettingsView,
} from './views/MoreSettingsViews'
import { PromptsView } from './views/PromptsView'
import { SettingsView } from './views/SettingsView'

const NAV_ITEMS: Array<{
  key: NavTab
  icon: React.ReactNode
  label: string
}> = [
  { key: 'comfyui', icon: <IconComfy />, label: 'ComfyUI' },
  { key: 'deepseek', icon: <IconChat />, label: 'DeepSeek' },
  { key: 'canvas', icon: <IconCanvas />, label: '小美画布' },
  { key: 'commerce', icon: <IconChart />, label: '商品分析' },
  { key: 'soft3d', icon: <IconCube />, label: '3D 软装' },
  { key: 'assets', icon: <IconFolder />, label: '资产管理' },
  { key: 'history', icon: <IconClock />, label: '历史记录' },
  { key: 'inspiration', icon: <IconBulb />, label: '灵感案例' },
  { key: 'brain', icon: <IconBrain />, label: '设计大脑' },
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
    tasks,
    bannerError,
    setTab,
    clearError,
    refreshProviders,
    refreshTasks,
    refreshPrompts,
    refreshAssets,
    refreshSkills,
  } = useWorkbench()

  const [moreOpen, setMoreOpen] = useState(false)

  useEffect(() => {
    void refreshProviders()
    void refreshTasks()
    void refreshPrompts()
    void refreshAssets()
    void refreshSkills()
    void (async () => {
      try {
        const prefs = await api.getAppPreferences()
        applyPreferencesToDom(prefs)
      } catch {
        // ignore outside Tauri
      }
    })()
  }, [
    refreshProviders,
    refreshTasks,
    refreshPrompts,
    refreshAssets,
    refreshSkills,
  ])

  const hasActiveTasks = tasks.some(
    (t) => t.status === 'queued' || t.status === 'running',
  )

  useEffect(() => {
    if (!hasActiveTasks) return
    const timer = window.setInterval(() => {
      void refreshTasks()
    }, 1200)
    return () => window.clearInterval(timer)
  }, [hasActiveTasks, refreshTasks])

  const runningCount = tasks.filter(
    (t) => t.status === 'queued' || t.status === 'running',
  ).length

  return (
    <div className="shell">
      <aside className="sidebar-light">
        <div className="brand-top">
          <div className="brand-pill" title="小美画布">
            <span className="brand-dot" />
          </div>
        </div>

        <nav className="nav-section">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`side-item ${tab === item.key ? 'active' : ''}`}
              onClick={() => setTab(item.key)}
            >
              <span className="side-icon">{item.icon}</span>
              <span>{item.label}</span>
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
            onClick={() =>
              window.alert('当前已是小美画布 Next 最新版本 (v0.1.0)')
            }
          >
            <IconRefresh /> 检查更新
          </button>

          <button
            type="button"
            className={`footer-action ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
          >
            <IconLink /> API 设置
          </button>

          <button
            type="button"
            className="footer-action"
            onClick={() => setMoreOpen((v) => !v)}
            aria-expanded={moreOpen}
          >
            <IconGear /> 更多设置 {moreOpen ? '⌃' : '⌄'}
          </button>

          {moreOpen && (
            <div className="more-settings-stack">
              <button
                type="button"
                className={`footer-action ${tab === 'asset_settings' ? 'active' : ''}`}
                onClick={() => setTab('asset_settings')}
              >
                <IconSun /> 资产管理设置
              </button>
              <button
                type="button"
                className={`footer-action ${tab === 'comfy_settings' ? 'active' : ''}`}
                onClick={() => setTab('comfy_settings')}
              >
                <IconDoc /> ComfyUI 设置
              </button>
              <button
                type="button"
                className={`footer-action ${tab === 'appearance_settings' ? 'active' : ''}`}
                onClick={() => setTab('appearance_settings')}
              >
                <IconPalette /> 外观设置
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
        className={`main ${tab === 'canvas' ? 'main-canvas-bleed' : ''} ${
          tab === 'comfyui' ? 'main-comfy-bleed' : ''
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

        {tab === 'canvas' && <CanvasView />}
        {tab === 'deepseek' && <DeepSeekView />}
        {tab === 'commerce' && <CommerceAnalysisView />}
        {tab === 'soft3d' && <ExternalBridgeView mode="soft3d" />}
        {tab === 'assets' && <AssetManagerHubView />}
        {tab === 'prompts' && <PromptsView />}
        {tab === 'history' && <HistoryView />}
        {tab === 'inspiration' && <InspirationView />}
        {tab === 'brain' && <DesignBrainView />}
        {tab === 'comfyui' && <ComfyView />}
        {tab === 'ps' && <ExternalBridgeView mode="ps" />}
        {tab === 'generate' && <GenerateView />}
        {tab === 'settings' && <SettingsView />}
        {tab === 'asset_settings' && <AssetSettingsView />}
        {tab === 'comfy_settings' && <ComfySettingsView />}
        {tab === 'appearance_settings' && <AppearanceSettingsView />}
      </main>

      <ToastHost />
    </div>
  )
}

export default App
