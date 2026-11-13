import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useWorkbench } from '../store'
import type { AppPreferences, ComfyInstall, ComfySetup } from '../types'
import { IconComfy, IconFolder } from '../components/NavIcons'

const DEFAULT_PREFS: AppPreferences = {
  outputDir: '',
  autoIndexOutputs: true,
  comfyServerUrl: 'http://127.0.0.1:8188',
  comfyInstallDir: '',
  comfyTimeoutSecs: 180,
  themeMode: 'light',
  uiFont: 'system',
  uiScale: 16,
  interfaceScale: 100,
  accentColor: 'teal',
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
      } catch {
        // ignore outside Tauri
      }
    })()
  }, [])

  async function save(patch: Partial<AppPreferences>) {
    setPrefs((current) => ({ ...current, ...patch }))
    try {
      await api.saveAppPreferences(patch)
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
    <section className="card desktop-settings-panel">
      <div className="row between">
        <h2><IconFolder /> 资产管理设置</h2>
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
          onClick={() => void save({ outputDir: prefs.outputDir, autoIndexOutputs: prefs.autoIndexOutputs })}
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
    <section className="card desktop-settings-panel">
      <div className="row between">
        <h2><IconComfy /> ComfyUI 设置</h2>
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
          onClick={() => void save({
            comfyServerUrl: prefs.comfyServerUrl,
            comfyInstallDir: prefs.comfyInstallDir,
            comfyTimeoutSecs: prefs.comfyTimeoutSecs,
          })}
        >
          保存 ComfyUI 设置
        </button>
      </div>

      <ComfyRuntimePanel
        installDir={prefs.comfyInstallDir}
        serverUrl={prefs.comfyServerUrl}
        onPickInstallDir={(dir) => setPrefs({ ...prefs, comfyInstallDir: dir })}
        onPersist={(dir) => void save({ comfyInstallDir: dir })}
      />
    </section>
  )
}

function ComfyRuntimePanel({
  installDir,
  serverUrl,
  onPickInstallDir,
  onPersist,
}: {
  installDir: string
  serverUrl: string
  onPickInstallDir: (dir: string) => void
  onPersist: (dir: string) => void
}) {
  const [setup, setSetup] = useState<ComfySetup | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [logs, setLogs] = useState('')
  const [installs, setInstalls] = useState<ComfyInstall[]>([])

  const port = (() => {
    const m = serverUrl.match(/:(\d+)/)
    return m ? Number(m[1]) : 8188
  })()

  const refresh = useCallback(async () => {
    try {
      const info = await api.comfySetupInfo(installDir || undefined)
      setSetup(info)
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    }
  }, [installDir])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const info = await api.comfySetupInfo(installDir || undefined)
        if (!cancelled) setSetup(info)
      } catch (err) {
        if (!cancelled) {
          setNotice(err instanceof Error ? err.message : String(err))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [installDir])

  async function guard(key: string, action: () => Promise<string | void>) {
    setBusy(key)
    setNotice('')
    try {
      const message = await action()
      if (typeof message === 'string' && message) setNotice(message)
      await refresh()
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(null)
    }
  }

  async function toggleAutostart(enabled: boolean) {
    if (enabled && !installDir.trim()) {
      setNotice('请先选择 ComfyUI 安装目录，再开启开机自启')
      return
    }
    await guard('autostart', async () => {
      const next = await api.setComfyAutostart(enabled, installDir)
      setSetup(next)
      return enabled ? '已开启开机自启' : '已关闭开机自启'
    })
  }

  async function loadLogs() {
    if (!setup) return
    await guard('logs', async () => {
      const out = await api.readComfyLog(setup.outputLog, 40)
      const err = await api.readComfyLog(setup.errorLog, 60)
      const status = await api.readComfyLog(setup.statusLog, 20)
      const chunks = [
        status && `【自启记录】\n${status}`,
        err && `【运行日志】\n${err}`,
        out && `【输出】\n${out}`,
      ].filter(Boolean)
      setLogs(chunks.join('\n\n') || '暂无日志文件')
    })
  }

  return (
    <div className="comfy-runtime-panel">
      <div className="row between">
        <h3>运行与自启管理</h3>
        <div className="row">
          <span className={`conn-dot ${setup?.running ? 'ok' : 'fail'}`} />
          <span className="muted">
            {setup?.running ? `服务运行中（:${port}）` : '服务未运行'}
          </span>
        </div>
      </div>

      <p className="muted">
        由小美画布统一管理 ComfyUI 的启动、停止、开机自启与日志，无需再手动运行 bat 脚本。
      </p>

      <div className="comfy-manage-row">
        <div>
          <div className="comfy-manage-label">安装目录</div>
          <div className="mono muted">
            {installDir || '尚未设置（ComfyUI 工作台可一键扫描）'}
          </div>
        </div>
        <div className="row">
          <button
            type="button"
            className="btn small"
            onClick={async () => {
              const found = await api.detectComfyInstalls()
              setInstalls(found)
              if (found.length === 0) setNotice('未扫描到本机 ComfyUI 安装')
            }}
          >
            扫描本机
          </button>
          <button
            type="button"
            className="btn small"
            onClick={async () => {
              const dir = await api.pickFolder()
              if (dir) {
                onPickInstallDir(dir)
                onPersist(dir)
              }
            }}
          >
            选择目录…
          </button>
        </div>
      </div>

      {installs.length > 0 && (
        <div className="comfy-install-list">
          {installs.map((item) => (
            <div key={item.path} className="comfy-install-item">
              <div>
                <div className="mono">{item.path}</div>
                <div className="muted">{item.hint}</div>
              </div>
              <button
                type="button"
                className="btn small primary"
                onClick={() => {
                  onPickInstallDir(item.path)
                  onPersist(item.path)
                  setNotice(`已选用 ${item.path}`)
                }}
              >
                使用此目录
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="row">
        <button
          type="button"
          className="btn primary"
          disabled={busy !== null || !installDir}
          onClick={() => void guard('start', () => api.startComfy(installDir))}
        >
          {busy === 'start' ? '启动中…' : '▶ 启动 ComfyUI'}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy !== null || !setup?.running}
          onClick={() => void guard('stop', () => api.stopComfy(port))}
        >
          {busy === 'stop' ? '停止中…' : '■ 停止 ComfyUI'}
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy !== null}
          onClick={() => void guard('refresh', async () => undefined)}
        >
          ↻ 刷新状态
        </button>
        <button
          type="button"
          className="btn"
          disabled={!installDir}
          onClick={() => void api.openComfyFolder(installDir)}
        >
          打开安装目录
        </button>
      </div>

      <label className="row comfy-autostart-row">
        <input
          type="checkbox"
          checked={setup?.autostartEnabled ?? false}
          disabled={busy !== null}
          onChange={(e) => void toggleAutostart(e.target.checked)}
        />
        <span>开机自动启动 ComfyUI（登录后隐藏窗口运行，已启动则跳过）</span>
      </label>

      {setup?.autostartEnabled && setup.autostartPath && (
        <div className="muted mono">自启入口：{setup.autostartPath}</div>
      )}

      <div className="row">
        <button
          type="button"
          className="btn small"
          disabled={busy !== null}
          onClick={() => void loadLogs()}
        >
          {busy === 'logs' ? '读取中…' : '查看运行日志'}
        </button>
        {logs && (
          <button
            type="button"
            className="btn small"
            onClick={() => setLogs('')}
          >
            收起日志
          </button>
        )}
      </div>

      {logs && <pre className="comfy-log-box">{logs}</pre>}
      {notice && <div className="comfy-notice">{notice}</div>}
    </div>
  )
}

