import { startComfyService, useComfyStartup } from '../comfy/comfyStartup'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { useWorkbench } from '../../store'
import type { AppPreferences, ComfyInstall, ComfySetup } from '../../types'
import { IconComfy, IconFolder } from '../../components/NavIcons'
import { ComfyDesktopInstallProgressBar } from '../comfy/ComfyDesktopInstaller'
import { useComfyDesktopInstaller } from '../comfy/useComfyDesktopInstaller'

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
      const saved = await api.saveAppPreferences(patch)
      setPrefs(saved)
      setSavedNotice(true)
      window.setTimeout(() => setSavedNotice(false), 1800)
      return saved
    } catch (err) {
      useWorkbench.setState({
        bannerError: err instanceof Error ? err.message : String(err),
      })
      return null
    }
  }

  return { prefs, setPrefs, save, savedNotice }
}

export function AssetSettingsView() {
  const { prefs, setPrefs, save } = usePreferencesForm()
  const scanAssets = useWorkbench((state) => state.scanAssets)
  const assetScan = useWorkbench((state) => state.assetScan)
  const [saving, setSaving] = useState(false)
  const [showScanResult, setShowScanResult] = useState(false)

  async function saveAssetSettings() {
    setSaving(true)
    setShowScanResult(false)
    try {
      const saved = await save({ outputDir: prefs.outputDir, autoIndexOutputs: prefs.autoIndexOutputs })
      if (saved) {
        setShowScanResult(true)
        await scanAssets(true)
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="card desktop-settings-panel">
      <h2><IconFolder /> 资产管理设置</h2>
      <p className="muted" id="asset-directory-help">
        这里存放生图结果。保存后，目录及子目录中的图片会登记到素材库。
      </p>

      <label className="field">
        <span>生成结果与素材默认存储目录</span>
        <div className="row">
          <input
            style={{ flex: 1 }}
            value={prefs.outputDir}
            disabled={saving}
            aria-describedby="asset-directory-help"
            onChange={(e) => setPrefs({ ...prefs, outputDir: e.target.value })}
            placeholder="例如：D:\小美画布数据\outputs"
          />
          <button
            type="button"
            className="btn"
            disabled={saving}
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
          disabled={saving}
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
          disabled={saving || !prefs.outputDir.trim()}
          onClick={() => void saveAssetSettings()}
        >
          {saving ? '正在保存并读取图片…' : '保存资产管理设置'}
        </button>
        <span role="status" className="muted">
          {showScanResult && assetScan.state === 'complete' && (
            `已保存，新增 ${assetScan.added} 张图片${assetScan.skipped ? `，${assetScan.skipped} 项无法读取` : ''}`
          )}
          {showScanResult && assetScan.state === 'failed' && `已保存。${assetScan.message}。请检查目录后重试。`}
        </span>
      </div>
    </section>
  )
}

export function ComfySettingsView() {
  const { prefs, setPrefs, save, savedNotice } = usePreferencesForm()
  const installer = useComfyDesktopInstaller()
  const [newBackend, setNewBackend] = useState('')
  const backends = Array.from(new Set([
    prefs.comfyServerUrl.trim(),
    ...(prefs.comfyBackends ?? []),
  ].filter(Boolean)))

  async function addBackend() {
    const trimmed = newBackend.trim()
    if (!trimmed) return
    const next = Array.from(new Set([...backends, trimmed]))
    setNewBackend('')
    await save({ comfyBackends: next })
  }

  async function selectBackend(target: string) {
    const next = Array.from(new Set([target, ...backends]))
    await save({ comfyServerUrl: target, comfyBackends: next })
  }

  async function removeBackend(target: string) {
    const next = backends.filter((item) => item !== target)
    const nextPrimary = prefs.comfyServerUrl === target ? (next[0] ?? 'http://127.0.0.1:8188') : prefs.comfyServerUrl
    await save({ comfyServerUrl: nextPrimary, comfyBackends: next })
  }

  return (
    <section className="card desktop-settings-panel">
      <div className="row between">
        <h2><IconComfy /> ComfyUI 设置</h2>
        {savedNotice && <span className="badge ok">已保存生效</span>}
      </div>
      <p className="muted">
        配置外部独立运行的 ComfyUI 引擎地址、多后端实例与本地目录（主程序通过 HTTP/WebSocket 与其通信）。
      </p>

      <div className="comfy-settings-download-banner">
        <div className="comfy-settings-download-top">
          <div>
            <strong>还没安装 ComfyUI？</strong>
            <span className="muted">支持一键自动下载并拉起 ComfyUI 官方桌面版安装程序（默认端口 8000），也可选 Windows 便携版（8188）。</span>
          </div>
          <div className="row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn small primary"
              disabled={installer.starting || installer.isBusy}
              onClick={() => void installer.startInstall()}
            >
              {installer.isBusy
                ? (installer.progress?.totalBytes
                  ? `下载中 ${Math.min(100, Math.round((installer.progress.downloadedBytes / installer.progress.totalBytes) * 100))}%`
                  : '正在下载…')
                : installer.progress?.state === 'launched'
                  ? '重新打开安装程序'
                  : '一键下载并安装桌面版'}
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => void api.openExternalUrl('https://github.com/Comfy-Org/ComfyUI/releases')}
            >
              GitHub 便携版
            </button>
          </div>
        </div>
        <ComfyDesktopInstallProgressBar
          progress={installer.progress}
          onCancel={() => void installer.cancelInstall()}
          onRetry={() => void installer.startInstall()}
          onOpenFolder={() => void installer.openInstallerFolder()}
        />
      </div>

      <label className="field">
        <span>当前默认 ComfyUI 服务地址</span>
        <input
          value={prefs.comfyServerUrl}
          onChange={(e) =>
            setPrefs({ ...prefs, comfyServerUrl: e.target.value })
          }
          placeholder="http://127.0.0.1:8188"
        />
      </label>

      <div className="stack" style={{ gap: '0.45rem' }}>
        <div className="row between">
          <strong>后端地址列表（{backends.length}）</strong>
          <span className="muted" style={{ fontSize: 'var(--c-font-caption)' }}>支持配置多台本机或局域网 ComfyUI 节点</span>
        </div>
        <div className="row">
          <input
            style={{ flex: 1 }}
            value={newBackend}
            onChange={(e) => setNewBackend(e.target.value)}
            placeholder="例如：http://192.168.1.50:8188"
          />
          <button type="button" className="btn small" disabled={!newBackend.trim()} onClick={() => void addBackend()}>
            ＋ 添加后端
          </button>
        </div>
        <ul className="nx-task-list">
          {backends.map((endpoint) => {
            const isActive = endpoint === prefs.comfyServerUrl.trim()
            return (
              <li key={endpoint} className="task-item row between">
                <div className="row" style={{ gap: '0.45rem', minWidth: 0 }}>
                  <span className={`conn-dot ${isActive ? 'ok' : ''}`} aria-hidden="true" />
                  <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{endpoint}</span>
                  {isActive && <span className="badge ok">当前默认</span>}
                </div>
                <div className="row">
                  {!isActive && (
                    <button type="button" className="btn small" onClick={() => void selectBackend(endpoint)}>
                      设为默认
                    </button>
                  )}
                  {backends.length > 1 && (
                    <button type="button" className="btn small danger" onClick={() => void removeBackend(endpoint)}>
                      移除
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      </div>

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
  const { pending, seconds } = useComfyStartup()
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
  }, [installDir, pending])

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
          {!pending && <span className={`conn-dot ${setup?.running ? 'ok' : 'fail'}`} />}
          <span className="muted">
            {pending ? `正在启动 ComfyUI，已等待 ${seconds} 秒` : setup?.running ? `服务运行中（:${port}）` : '服务未运行'}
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
          disabled={busy !== null || !!pending || !installDir || setup?.running}
          onClick={() => void guard('start', async () => {
            const result = await startComfyService(() => api.startComfy(installDir), () => api.probeComfy(serverUrl))
            if (!result.ok) return result.detail
          })}
        >
          ▶ 启动 ComfyUI
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy !== null || !!pending || !setup?.running}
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
