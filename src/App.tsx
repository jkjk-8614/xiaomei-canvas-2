import { useEffect } from 'react'
import './App.css'
import { useWorkbench, type NavTab } from './store'
import { AssetsView } from './views/AssetsView'
import { CanvasView } from './views/CanvasView'
import { GenerateView } from './views/GenerateView'
import { HistoryView } from './views/HistoryView'
import { PromptsView } from './views/PromptsView'
import { SettingsView } from './views/SettingsView'

const NAV_ITEMS: Array<{ key: NavTab; label: string }> = [
  { key: 'canvas', label: '节点画布' },
  { key: 'generate', label: '生图工作台' },
  { key: 'assets', label: '素材库' },
  { key: 'prompts', label: '提示词库' },
  { key: 'history', label: '历史记录' },
  { key: 'settings', label: 'API 平台设置' },
]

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
  } = useWorkbench()

  useEffect(() => {
    void refreshProviders()
    void refreshTasks()
    void refreshPrompts()
    void refreshAssets()
  }, [refreshProviders, refreshTasks, refreshPrompts, refreshAssets])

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
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-dot" />
          <div>
            <strong>小美画布</strong>
            <small>Next · Tauri 2</small>
          </div>
        </div>

        <nav className="nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`nav-btn ${tab === item.key ? 'active' : ''}`}
              onClick={() => setTab(item.key)}
            >
              <span>{item.label}</span>
              {item.key === 'history' && runningCount > 0 && (
                <span className="pill">{runningCount}</span>
              )}
            </button>
          ))}
        </nav>
      </aside>

      <main className="main">
        {bannerError && (
          <div className="banner-error" role="alert">
            <span>{bannerError}</span>
            <button type="button" className="btn small" onClick={clearError}>
              知道了
            </button>
          </div>
        )}

        {tab === 'canvas' && <CanvasView />}
        {tab === 'generate' && <GenerateView />}
        {tab === 'assets' && <AssetsView />}
        {tab === 'prompts' && <PromptsView />}
        {tab === 'history' && <HistoryView />}
        {tab === 'settings' && <SettingsView />}
      </main>
    </div>
  )
}

export default App
