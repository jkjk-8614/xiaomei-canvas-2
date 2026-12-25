import { ComfyEditor } from './ComfyEditor'
import { ComfyModelsDialog } from './ComfyModelsDialog'
import { startComfyService, useComfyStartup } from './comfyStartup'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api'
import { useWorkbench } from '../../store'
import { ComfyWorkflowLibrary } from './ComfyWorkflowLibrary'
import { ComfyDesktopInstallProgressBar } from './ComfyDesktopInstaller'
import { useComfyDesktopInstaller } from './useComfyDesktopInstaller'
import { IconComfy } from '../../components/NavIcons'
import type { ComfyInstall } from '../../types'

const COMFY_DESKTOP_URL = 'https://www.comfy.org/download'
const COMFY_PORTABLE_URL = 'https://github.com/Comfy-Org/ComfyUI/releases'
const COMFY_DESKTOP_DEFAULT_PORT_URL = 'http://127.0.0.1:8000'

type ConnState = 'idle' | 'checking' | 'ok' | 'fail'

export function ComfyView() {
  const { setTab, pushToast } = useWorkbench()
  const [url, setUrl] = useState('http://127.0.0.1:8188')
  const [draftUrl, setDraftUrl] = useState('http://127.0.0.1:8188')
  const [conn, setConn] = useState<ConnState>('idle')
  const [detail, setDetail] = useState('')
  const [installs, setInstalls] = useState<ComfyInstall[]>([])
  const [scanning, setScanning] = useState(false)
  const { pending, seconds } = useComfyStartup()
  const [reloadKey, setReloadKey] = useState(0)
  const [menuOpen, setMenuOpen] = useState(false)
  const [modelsOpen, setModelsOpen] = useState(false)
  const [advanced, setAdvanced] = useState(true)
  const [showConnection, setShowConnection] = useState(false)
  const [importSignal, setImportSignal] = useState(0)
  const [watchingInstall, setWatchingInstall] = useState(false)
  const installer = useComfyDesktopInstaller(() => setWatchingInstall(true))

  async function openDownloadLink(targetUrl: string, label: string) {
    try {
      await api.openExternalUrl(targetUrl)
      pushToast({ title: `已在浏览器打开${label}`, body: targetUrl, tone: 'success' })
    } catch (err) {
      pushToast({
        title: `无法打开${label}`,
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function copyDownloadLink(targetUrl: string, label: string) {
    try {
      await navigator.clipboard.writeText(targetUrl)
      pushToast({ title: `已复制${label}地址`, body: targetUrl, tone: 'success' })
    } catch {
      pushToast({ title: '复制失败，请手动访问官网', body: targetUrl, tone: 'error' })
    }
  }

  const check = useCallback(
    async (target: string) => {
      setConn('checking')
      setDetail('')
      try {
        const probe = await api.probeComfy(target)
        if (probe.ok) {
          setConn('ok')
          setDetail(probe.detail)
          return
        }
        // 若默认 8188 未连上，顺便自动探测 ComfyUI 官方桌面版默认端口 8000
        if (target.trim().replace(/\/+$/, '') === 'http://127.0.0.1:8188') {
          try {
            const desktopProbe = await api.probeComfy(COMFY_DESKTOP_DEFAULT_PORT_URL)
            if (desktopProbe.ok) {
              setUrl(COMFY_DESKTOP_DEFAULT_PORT_URL)
              setDraftUrl(COMFY_DESKTOP_DEFAULT_PORT_URL)
              setConn('ok')
              setDetail(desktopProbe.detail)
              void api.saveAppPreferences({ comfyServerUrl: COMFY_DESKTOP_DEFAULT_PORT_URL }).catch(() => {})
              pushToast({
                title: '已自动连接 ComfyUI 桌面版（端口 8000）',
                body: COMFY_DESKTOP_DEFAULT_PORT_URL,
                tone: 'success',
              })
              return
            }
          } catch {
            // 忽略桌面版端口探测异常，保持原有离线状态
          }
        }
        setConn('fail')
        setDetail(probe.detail)
      } catch (err) {
        setConn('fail')
        setDetail(err instanceof Error ? err.message : String(err))
      }
    },
    [pushToast],
  )

  useEffect(() => {
    void (async () => {
      let target = url
      try {
        const prefs = await api.getAppPreferences()
        if (prefs.comfyServerUrl) {
          target = prefs.comfyServerUrl
          setUrl(prefs.comfyServerUrl)
          setDraftUrl(prefs.comfyServerUrl)
        }
      } catch {
        // 浏览器预览环境下忽略
      }
      const active = useComfyStartup.getState().pending
      if (active) finishStartup(await active)
      else void check(target)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 官方安装程序拉起后，温和轮询 8188 / 8000 端口，安装并打开 ComfyUI 后自动连接
  useEffect(() => {
    if (!watchingInstall || pending || conn === 'ok') return
    let attempts = 0
    const timer = window.setInterval(() => {
      attempts += 1
      if (attempts > 75) {
        setWatchingInstall(false)
        window.clearInterval(timer)
        return
      }
      void (async () => {
        for (const target of [url, COMFY_DESKTOP_DEFAULT_PORT_URL]) {
          try {
            const probe = await api.probeComfy(target)
            if (probe.ok) {
              setUrl(target)
              setDraftUrl(target)
              setConn('ok')
              setDetail(probe.detail)
              setReloadKey((k) => k + 1)
              setWatchingInstall(false)
              void api.saveAppPreferences({ comfyServerUrl: target }).catch(() => {})
              pushToast({ title: '已检测到新安装的 ComfyUI 并自动连接', body: target, tone: 'success' })
              return
            }
          } catch {
            // 继续等待
          }
        }
      })()
    }, 4000)
    return () => window.clearInterval(timer)
  }, [watchingInstall, pending, conn, url, pushToast])

  async function applyUrl(next: string) {
    const trimmed = next.trim()
    if (!trimmed) return
    setUrl(trimmed)
    try {
      await api.saveAppPreferences({ comfyServerUrl: trimmed })
    } catch {
      // ignore
    }
    await check(trimmed)
  }

  async function scanInstalls() {
    setScanning(true)
    try {
      const found = await api.detectComfyInstalls()
      setInstalls(found)
      if (found.length === 0) {
        pushToast({
          title: '未找到本机 ComfyUI',
          body: '可以手动启动 ComfyUI 后再点重试，或在 ComfyUI 设置里填写安装目录',
          tone: 'error',
        })
      }
    } catch (err) {
      pushToast({
        title: '检测失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    } finally {
      setScanning(false)
    }
  }

  function finishStartup(result: { ok: boolean; detail: string }) {
    setConn(result.ok ? 'ok' : 'fail')
    setDetail(result.detail)
    if (result.ok) setReloadKey(k => k + 1)
  }

  async function launch(dir: string) {
    setWatchingInstall(false)
    finishStartup(await startComfyService(() => api.launchComfy(dir), () => api.probeComfy(url)))
  }

  return (
    <div className="nx-comfy-workspace">
      <header className="comfy-toolbar">
        <div>
          <h1>ComfyUI 工作台</h1>
          {!pending && <span className={`comfy-state ${conn}`} role="status">
            <i aria-hidden="true" />{conn === 'ok' ? '本地服务已连接' : conn === 'checking' ? '正在检查服务' : '本地服务未连接'}
          </span>}
        </div>

        <div className="row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
          <button type="button" className={`btn small ${!advanced ? 'primary' : ''}`} aria-pressed={!advanced} onClick={() => setAdvanced(false)}>简化操作</button>
          <button type="button" className="btn small" aria-haspopup="dialog"
            onClick={() => setModelsOpen(true)} disabled={!!pending}>本地模型</button>
          <button type="button" className="btn small" disabled={!!pending} onClick={() => { setAdvanced(false); setImportSignal((n) => n + 1) }}>导入工作流</button>
          <button type="button" className={`btn small ${advanced ? 'primary' : ''}`} aria-pressed={advanced} onClick={() => setAdvanced(true)}>高级编辑</button>
          <details className="comfy-manage" onToggle={event => setMenuOpen(event.currentTarget.open)}>
            <summary className="btn small">更多 ▾</summary>
            <div className="comfy-manage-actions">
              <button type="button" className="btn small" onClick={(e) => {
                e.currentTarget.closest('details')?.removeAttribute('open')
                setShowConnection((open) => !open)
              }}>
                {showConnection ? '收起连接地址' : '连接地址'}
              </button>
              <button type="button" className="btn small" disabled={!!pending} onClick={(e) => {
                e.currentTarget.closest('details')?.removeAttribute('open')
                void check(url)
              }}>
                重新检测服务
              </button>
              <button type="button" className="btn small" onClick={(e) => {
                e.currentTarget.closest('details')?.removeAttribute('open')
                setTab('comfy_settings')
              }}>
                ComfyUI 设置
              </button>
            </div>
          </details>
        </div>
      </header>
      {!advanced && <div className="comfy-progress" aria-label="工作流步骤">
        <strong>选择工作流</strong><span>→</span><span>载入图片</span><span>→</span><span>开始生成</span><span>→</span><span>查看结果</span>
      </div>}
      {showConnection && !pending && (
        <form className="comfy-connect row" onSubmit={(event) => { event.preventDefault(); void applyUrl(draftUrl) }}>
          <input
            className="comfy-url-input"
            aria-label="ComfyUI 服务地址"
            type="url"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder="http://127.0.0.1:8188"
            required
          />
          <button type="submit" className="btn small primary">连接</button>
        </form>
      )}
      {conn === 'ok' && (
        <ComfyEditor key={reloadKey} url={url} visible={advanced && !menuOpen && !modelsOpen} />
      )}
      {modelsOpen && <ComfyModelsDialog url={url} onClose={() => setModelsOpen(false)} />}
      {pending && (
        <div className="comfy-offline">
          <div className="comfy-offline-card">
            <h2 role="status">正在启动 ComfyUI…</h2>
            <progress aria-label="等待 ComfyUI 服务就绪" style={{ width: '100%', accentColor: 'var(--desktop-accent)' }} />
            <p className="muted">已等待 {seconds} 秒 · 首次加载通常需要 30–60 秒，服务就绪后将自动连接。</p>
          </div>
        </div>
      )}
      <ComfyWorkflowLibrary
        url={url}
        connected={conn === 'ok'}
        hidden={!!pending || (advanced && conn === 'ok')}
        importSignal={importSignal}
        onAdvanced={() => setAdvanced(true)}
        offline={(
        <div className="comfy-offline">
          <div className="comfy-offline-card">
            <div className="comfy-offline-icon"><IconComfy size={28} /></div>
            <h2>
              {conn === 'checking'
                ? '正在检测 ComfyUI 服务…'
                : '未检测到 ComfyUI 服务'}
            </h2>
            <p className="muted">
              {detail ||
                'ComfyUI 是独立运行的本地 AI 工作流引擎，需要先在本机安装并启动，小美画布再连接它。'}
            </p>

            <ol className="comfy-steps">
              <li>
                <strong>已安装 ComfyUI：</strong>官方桌面版直接打开应用；便携版双击{' '}
                <code>run_nvidia_gpu.bat</code>；源码版执行{' '}
                <code>python main.py --port 8188</code>
              </li>
              <li>
                等待控制台出现 <code>Starting server</code> 或桌面版进入工作区
              </li>
              <li>回到这里点击「重新检测」（同时兼容端口 <code>8188</code> 与桌面版 <code>8000</code>）</li>
            </ol>

            <div className="row comfy-offline-actions">
              <button
                type="button"
                className="btn primary"
                disabled={conn === 'checking'}
                onClick={() => void check(url)}
              >
                重新检测
              </button>
              <button
                type="button"
                className="btn"
                disabled={scanning}
                onClick={() => void scanInstalls()}
              >
                {scanning ? '正在扫描本机…' : '扫描本机 ComfyUI 安装'}
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setTab('comfy_settings')}
              >
                填写安装目录
              </button>
            </div>

            {installs.length > 0 && (
              <div className="comfy-install-list">
                <strong>检测到以下 ComfyUI 安装</strong>
                {installs.map((item) => (
                  <div key={item.path} className="comfy-install-item">
                    <div>
                      <div className="mono">{item.path}</div>
                      <div className="muted">{item.hint}</div>
                    </div>
                    <button
                      type="button"
                      className="btn small primary"
                      disabled={!item.hasLauncher || conn === 'checking' || conn === 'idle'}
                      onClick={() => void launch(item.path)}
                    >
                      启动
                    </button>
                  </div>
                ))}
              </div>
            )}

            <section className="comfy-download-guide" aria-label="ComfyUI 下载与安装指引">
              <div className="comfy-download-header">
                <strong>还没安装 ComfyUI？任选一种方式下载安装</strong>
                <span className="muted">免费开源 · 装好后回到本页点击「重新检测」即可自动接入</span>
              </div>

              <div className="comfy-download-options">
                <article className="comfy-download-card is-recommended">
                  <div className="comfy-download-card-head">
                    <h3>ComfyUI 官方桌面版</h3>
                    <span className="comfy-download-tag">推荐新手</span>
                  </div>
                  <p className="muted">
                    官方一键安装包（约 210 MB），自动下载并拉起安装向导，内置 Python 与 CUDA 环境，默认端口 <code>8000</code>。
                  </p>
                  <div className="comfy-download-card-actions">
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
                          : '一键下载并安装'}
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => void openDownloadLink(COMFY_DESKTOP_URL, 'ComfyUI 官方桌面版下载页')}
                    >
                      官网页面
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => void copyDownloadLink(COMFY_DESKTOP_URL, '官网下载')}
                    >
                      复制链接
                    </button>
                  </div>
                  <ComfyDesktopInstallProgressBar
                    progress={installer.progress}
                    onCancel={() => void installer.cancelInstall()}
                    onRetry={() => void installer.startInstall()}
                    onOpenFolder={() => void installer.openInstallerFolder()}
                  />
                </article>

                <article className="comfy-download-card">
                  <div className="comfy-download-card-head">
                    <h3>Windows 便携压缩包</h3>
                    <span className="comfy-download-tag muted-tag">进阶 / N 卡</span>
                  </div>
                  <p className="muted">
                    下载 GitHub Releases 中的 <code>ComfyUI_windows_portable_nvidia.7z</code>，解压后双击{' '}
                    <code>run_nvidia_gpu.bat</code> 启动（端口 <code>8188</code>）。
                  </p>
                  <div className="comfy-download-card-actions">
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => void openDownloadLink(COMFY_PORTABLE_URL, 'ComfyUI GitHub 便携版发布页')}
                    >
                      前往 GitHub 下载
                    </button>
                    <button
                      type="button"
                      className="btn small"
                      onClick={() => void copyDownloadLink(COMFY_PORTABLE_URL, 'GitHub 下载')}
                    >
                      复制链接
                    </button>
                  </div>
                </article>
              </div>

              <ul className="comfy-download-tips">
                <li>安装或解压目录请尽量使用<strong>纯英文路径</strong>（如 <code>D:\ComfyUI</code>），避免中文或空格导致插件报错。</li>
                <li>推荐 8GB 及以上显存的 NVIDIA 显卡；若本机无独立显卡，可选择桌面版 CPU 模式或便携版 <code>run_cpu.bat</code>。</li>
              </ul>
            </section>
          </div>
        </div>
        )}
      />
    </div>
  )
}
