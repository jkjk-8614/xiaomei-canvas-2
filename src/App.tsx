import { useEffect, useState } from 'react'
import './App.css'
import { useWorkbench, type NavTab } from './store'
import { AssetsView } from './views/AssetsView'
import { CanvasView } from './views/CanvasView'
import {
  CommerceAnalysisView,
  DesignBrainView,
  ExternalBridgeView,
  InspirationView,
} from './views/CommerceView'
import { DeepSeekView } from './views/DeepSeekView'
import { GenerateView } from './views/GenerateView'
import { HistoryView } from './views/HistoryView'
import { PromptsView } from './views/PromptsView'
import { SettingsView } from './views/SettingsView'

const TOP_GROUP: Array<{ key: NavTab; icon: string; label: string }> = [
  { key: 'comfyui', icon: '🌐', label: 'ComfyUI' },
  { key: 'deepseek', icon: '💬', label: 'DeepSeek' },
  { key: 'canvas', icon: '⊞', label: '小美画布' },
  { key: 'commerce', icon: '📈', label: '商品分析' },
]

const ASSET_GROUP: Array<{ key: NavTab; icon: string; label: string }> = [
  { key: 'assets', icon: '🗂️', label: '资产管理' },
  { key: 'history', icon: '🕒', label: '历史记录' },
  { key: 'inspiration', icon: '💡', label: '灵感案例' },
  { key: 'brain', icon: '🧠', label: '设计大脑' },
  { key: 'ps', icon: 'Layers', label: 'PS 修图' },
]

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']

function SidebarClock() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 15000)
    return () => window.clearInterval(t)
  }, [])
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  const dateLine = `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`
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
    refreshCanvases,
    refreshSkills,
  } = useWorkbench()

  const [assetSubTab, setAssetSubTab] = useState<'assets' | 'prompts'>('assets')

  useEffect(() => {
    void refreshProviders()
    void refreshTasks()
    void refreshPrompts()
    void refreshAssets()
    void refreshCanvases()
    void refreshSkills()
  }, [
    refreshProviders,
    refreshTasks,
    refreshPrompts,
    refreshAssets,
    refreshCanvases,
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
          {TOP_GROUP.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`side-item ${tab === item.key ? 'active' : ''}`}
              onClick={() => setTab(item.key)}
            >
              <span className="side-icon">{item.icon}</span>
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="side-divider" />

        <nav className="nav-section">
          {ASSET_GROUP.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`side-item ${tab === item.key ? 'active' : ''}`}
              onClick={() => setTab(item.key)}
            >
              <span className="side-icon">
                {item.icon === 'Layers' ? '❖' : item.icon}
              </span>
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
            🔄 检查更新
          </button>
          <button
            type="button"
            className={`footer-action ${tab === 'settings' ? 'active' : ''}`}
            onClick={() => setTab('settings')}
          >
            🔗 API 设置
          </button>
          <button
            type="button"
            className={`footer-action ${tab === 'generate' ? 'active' : ''}`}
            onClick={() => setTab('generate')}
          >
            ⚙️ 更多设置 ⌄
          </button>
          <SidebarClock />
        </div>
      </aside>

      <main className={`main ${tab === 'canvas' ? 'main-canvas-bleed' : ''}`}>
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
        {tab === 'assets' && (
          <div className="stack">
            <div className="segmented" style={{ alignSelf: 'flex-start' }}>
              <button
                type="button"
                className={assetSubTab === 'assets' ? 'active' : ''}
                onClick={() => setAssetSubTab('assets')}
              >
                本地图片素材库
              </button>
              <button
                type="button"
                className={assetSubTab === 'prompts' ? 'active' : ''}
                onClick={() => setAssetSubTab('prompts')}
              >
                提示词模板库
              </button>
            </div>
            {assetSubTab === 'assets' ? <AssetsView /> : <PromptsView />}
          </div>
        )}
        {tab === 'prompts' && <PromptsView />}
        {tab === 'history' && <HistoryView />}
        {tab === 'inspiration' && <InspirationView />}
        {tab === 'brain' && <DesignBrainView />}
        {tab === 'comfyui' && <ExternalBridgeView mode="comfyui" />}
        {tab === 'ps' && <ExternalBridgeView mode="ps" />}
        {tab === 'generate' && <GenerateView />}
        {tab === 'settings' && <SettingsView />}
      </main>
    </div>
  )
}

export default App
