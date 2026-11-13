import { useEffect, useState } from 'react'
import { api } from '../api'
import { applyPreferencesToDom, useWorkbench } from '../store'
import type { AppPreferences } from '../types'

const DEFAULT_PREFS: AppPreferences = {
  outputDir: '',
  autoIndexOutputs: true,
  comfyServerUrl: 'http://127.0.0.1:8188',
  comfyInstallDir: '',
  comfyTimeoutSecs: 180,
  themeMode: 'light',
  uiScale: 100,
  canvasGridStyle: 'dots',
}

function usePreferencesForm() {
  const [prefs, setPrefs] = useState<AppPreferences>(DEFAULT_PREFS)
  const [savedNotice, setSavedNotice] = useState(false)

  useEffect(() => {
    void (async () => {
      try {
        const loaded = await api.getAppPreferences()
        setPrefs(loaded)
        applyPreferencesToDom(loaded)
      } catch {
        // ignore outside Tauri
      }
    })()
  }, [])

  async function save(next: AppPreferences) {
    setPrefs(next)
    applyPreferencesToDom(next)
    try {
      const saved = await api.saveAppPreferences(next)
      setPrefs(saved)
      setSavedNotice(true)
      window.setTimeout(() => setSavedNotice(false), 1800)
    } catch (err) {
      useWorkbench.setState({
        bannerError: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return { prefs, setPrefs, save, savedNotice }
}

export function AssetSettingsView() {
  const { prefs, setPrefs, save, savedNotice } = usePreferencesForm()

  return (
    <section className="card" style={{ maxWidth: 680 }}>
      <div className="row between">
        <h2>🔆 资产管理设置</h2>
        {savedNotice && <span className="badge ok">已保存生效</span>}
      </div>
      <p className="muted">
        配置生图结果与本地素材的存储目录（支持中文路径，更改目录不会删除已有图片）。
      </p>

      <label className="field">
        <span>生成结果与素材默认存储目录</span>
        <div className="row">
          <input
            style={{ flex: 1 }}
            value={prefs.outputDir}
            onChange={(e) => setPrefs({ ...prefs, outputDir: e.target.value })}
            placeholder="例如：D:\小美画布数据\outputs"
          />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const folder = await api.pickFolder()
              if (folder) {
                setPrefs({ ...prefs, outputDir: folder })
              }
            }}
          >
            浏览文件夹…
          </button>
        </div>
      </label>

      <label className="row" style={{ cursor: 'pointer' }}>
        <input
          type="checkbox"
          checked={prefs.autoIndexOutputs}
          onChange={(e) =>
            setPrefs({ ...prefs, autoIndexOutputs: e.target.checked })
          }
        />
        <span>生图完成后自动登记到资产管理素材库</span>
      </label>

      <div className="row">
        <button
          type="button"
          className="btn primary"
          onClick={() => void save(prefs)}
        >
          保存资产管理设置
        </button>
      </div>
    </section>
  )
}

export function ComfySettingsView() {
  const { prefs, setPrefs, save, savedNotice } = usePreferencesForm()

  return (
    <section className="card" style={{ maxWidth: 680 }}>
      <div className="row between">
        <h2>📄 ComfyUI 设置</h2>
        {savedNotice && <span className="badge ok">已保存生效</span>}
      </div>
      <p className="muted">
        配置外部独立运行的 ComfyUI 引擎地址与本地目录（主程序通过 HTTP/WebSocket 与其通信）。
      </p>

      <label className="field">
        <span>ComfyUI 服务地址</span>
        <input
          value={prefs.comfyServerUrl}
          onChange={(e) =>
            setPrefs({ ...prefs, comfyServerUrl: e.target.value })
          }
          placeholder="http://127.0.0.1:8188"
        />
      </label>

      <label className="field">
        <span>本地 ComfyUI 根目录（可选）</span>
        <div className="row">
          <input
            style={{ flex: 1 }}
            value={prefs.comfyInstallDir}
            onChange={(e) =>
              setPrefs({ ...prefs, comfyInstallDir: e.target.value })
            }
            placeholder="例如：D:\ComfyUI_windows_portable"
          />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const folder = await api.pickFolder()
              if (folder) {
                setPrefs({ ...prefs, comfyInstallDir: folder })
              }
            }}
          >
            选择目录…
          </button>
        </div>
      </label>

      <label className="field">
        <span>工作流执行超时时间（秒）</span>
        <input
          type="number"
          min={30}
          max={1800}
          value={prefs.comfyTimeoutSecs}
          onChange={(e) =>
            setPrefs({
              ...prefs,
              comfyTimeoutSecs: Math.max(30, Number(e.target.value) || 180),
            })
          }
        />
      </label>

      <div className="row">
        <button
          type="button"
          className="btn primary"
          onClick={() => void save(prefs)}
        >
          保存 ComfyUI 设置
        </button>
      </div>
    </section>
  )
}

export function AppearanceSettingsView() {
  const { prefs, save, savedNotice } = usePreferencesForm()

  return (
    <section className="card" style={{ maxWidth: 680 }}>
      <div className="row between">
        <h2>🎨 外观设置</h2>
        {savedNotice && <span className="badge ok">已保存生效</span>}
      </div>
      <p className="muted">自定义界面主题、文字缩放比例与画布网格样式，立即生效。</p>

      <div className="field">
        <span>主题模式</span>
        <div className="segmented">
          <button
            type="button"
            className={prefs.themeMode === 'light' ? 'active' : ''}
            onClick={() => void save({ ...prefs, themeMode: 'light' })}
          >
            ☀️ 浅色模式
          </button>
          <button
            type="button"
            className={prefs.themeMode === 'dark' ? 'active' : ''}
            onClick={() => void save({ ...prefs, themeMode: 'dark' })}
          >
            🌙 深色模式
          </button>
        </div>
      </div>

      <div className="field">
        <span>界面缩放比例（当前 {prefs.uiScale}%）</span>
        <div className="segmented">
          {[90, 100, 110].map((scale) => (
            <button
              key={scale}
              type="button"
              className={prefs.uiScale === scale ? 'active' : ''}
              onClick={() => void save({ ...prefs, uiScale: scale })}
            >
              {scale}%
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span>画布背景样式</span>
        <div className="segmented">
          <button
            type="button"
            className={prefs.canvasGridStyle === 'dots' ? 'active' : ''}
            onClick={() => void save({ ...prefs, canvasGridStyle: 'dots' })}
          >
            点阵网格
          </button>
          <button
            type="button"
            className={prefs.canvasGridStyle === 'lines' ? 'active' : ''}
            onClick={() => void save({ ...prefs, canvasGridStyle: 'lines' })}
          >
            十字方格
          </button>
          <button
            type="button"
            className={prefs.canvasGridStyle === 'solid' ? 'active' : ''}
            onClick={() => void save({ ...prefs, canvasGridStyle: 'solid' })}
          >
            纯色背景
          </button>
        </div>
      </div>
    </section>
  )
}
