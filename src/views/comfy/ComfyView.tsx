import { ComfyEditor } from './ComfyEditor'
import { ComfyModelsDialog } from './ComfyModelsDialog'
import { startComfyService, useComfyStartup } from './comfyStartup'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { api } from '../../api'
import { useWorkbench } from '../../store'
import { ComfyWorkflowLibrary } from './ComfyWorkflowLibrary'
import { ComfyDesktopInstallProgressBar } from './ComfyDesktopInstaller'
import { useComfyDesktopInstaller } from './useComfyDesktopInstaller'
import {
  IconChevronDown,
  IconComfy,
  IconGear,
  IconLibrary,
  IconLink,
  IconRefresh,
  IconX,
} from '../../components/NavIcons'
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
  const [watchingInstall, setWatchingInstall] = useState(false)
  const moreMenuId = useId()
  const moreMenuRef = useRef<HTMLDivElement>(null)
  const installer = useComfyDesktopInstaller(() => setWatchingInstall(true))

  useEffect(() => {
    const panel = moreMenuRef.current
    if (!panel) return
    const onToggle = (event: Event) => {
      const next = (event as ToggleEvent).newState === 'open'
      setMenuOpen(next)
    }
    panel.addEventListener('toggle', onToggle)
    return () => panel.removeEventListener('toggle', onToggle)
  }, [])

  function closeMoreMenu() {
    moreMenuRef.current?.hidePopover?.()
  }

  async function openDownloadLink(targetUrl: string, label: string) {
    try {
      await api.openExternalUrl(targetUrl)
      pushToast({ title: `已在浏览器打开${label}`, body: targetUrl, tone: 'success' })
    } catch (err) {
      pushToast({
        title: `打不开${label}`,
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
      pushToast({ title: '复制失败，请手动打开官网', body: targetUrl, tone: 'error' })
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
        // 默认 8188 没连上时，顺便检测官方桌面版默认端口 8000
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
                title: '已自动连上 ComfyUI 桌面版',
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

  // 安装程序拉起后，温和轮询 8188 / 8000 端口，装好并打开后自动连上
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
              pushToast({ title: '已连上新安装的 ComfyUI', body: target, tone: 'success' })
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
          title: '没找到已安装的 ComfyUI',
          body: '请先打开 ComfyUI 再点重新连接，或手动选择安装文件夹',
          tone: 'error',
        })
      }
    } catch (err) {
      pushToast({
        title: '查找失败',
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

  const connLabel = conn === 'ok' ? '已连接' : conn === 'checking' ? '连接中…' : '未连接'

  return (
    <div className="nx-comfy-workspace">
      <header className="comfy-toolbar">
        <div className="comfy-toolbar-title">
          <h1>ComfyUI</h1>
          {!pending && (
            <span className={`comfy-state ${conn}`} role="status" title={`当前地址：${url}`}>
              <i aria-hidden="true" />
              {connLabel}
            </span>
          )}
        </div>

        <div className="comfy-toolbar-controls">
          <div className="segmented comfy-mode-switch" role="group" aria-label="使用方式">
            <button
              type="button"
              className={!advanced ? 'active' : ''}
              aria-pressed={!advanced}
              onClick={() => setAdvanced(false)}
            >
              快捷模式
            </button>
            <button
              type="button"
              className={advanced ? 'active' : ''}
              aria-pressed={advanced}
              onClick={() => setAdvanced(true)}
            >
              专业界面
            </button>
          </div>

          <button
            type="button"
            className="btn small comfy-more-btn"
            popoverTarget={moreMenuId}
            aria-expanded={menuOpen}
          >
            <span>更多设置</span>
            <IconChevronDown size={13} />
          </button>

          <div
            id={moreMenuId}
            ref={moreMenuRef}
            popover="auto"
            className="comfy-popover-panel"
            aria-label="ComfyUI 更多设置"
          >
            <button
              type="button"
              className="comfy-popover-item"
              disabled={!!pending}
              onClick={() => {
                closeMoreMenu()
                setModelsOpen(true)
              }}
            >
              <IconLibrary size={15} />
              <span>本地模型</span>
            </button>
            <button
              type="button"
              className="comfy-popover-item"
              disabled={!!pending}
              onClick={() => {
                closeMoreMenu()
                void check(url)
              }}
            >
              <IconRefresh size={15} />
              <span>重新连接</span>
            </button>
            <button
              type="button"
              className="comfy-popover-item"
              onClick={() => {
                closeMoreMenu()
                setShowConnection((open) => !open)
              }}
            >
              <IconLink size={15} />
              <span>{showConnection ? '收起地址栏' : '修改连接地址'}</span>
            </button>
            <hr className="comfy-popover-divider" />
            <button
              type="button"
              className="comfy-popover-item"
              onClick={() => {
                closeMoreMenu()
                setTab('comfy_settings')
              }}
            >
              <IconGear size={15} />
              <span>安装目录与运行设置</span>
            </button>
          </div>
        </div>
      </header>

      {showConnection && !pending && (
        <form
          className="comfy-connect"
          onSubmit={(event) => {
            event.preventDefault()
            void applyUrl(draftUrl)
          }}
        >
          <label className="comfy-connect-label" htmlFor="comfy-server-url-input">
            连接地址
          </label>
          <input
            id="comfy-server-url-input"
            className="comfy-url-input"
            type="url"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            placeholder="http://127.0.0.1:8188"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
          />
          <button type="submit" className="btn small">
            应用并连接
          </button>
          <button
            type="button"
            className="comfy-icon-btn"
            aria-label="关闭地址栏"
            title="收起"
            onClick={() => setShowConnection(false)}
          >
            <IconX size={14} />
          </button>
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
            <progress
              aria-label="等待 ComfyUI 启动"
              className="comfy-startup-progress"
            />
            <p className="muted">
              已等待 {seconds} 秒，首次打开大概需要半分钟到一分钟，就绪后会自动连上。
            </p>
          </div>
        </div>
      )}

      <ComfyWorkflowLibrary
        url={url}
        connected={conn === 'ok'}
        hidden={!!pending || (advanced && conn === 'ok')}
        offline={(
          <div className="comfy-offline">
            <div className="comfy-offline-card">
              <div className="comfy-offline-head">
                <div className="comfy-offline-icon" aria-hidden="true">
                  <IconComfy size={24} />
                </div>
                <div>
                  <h2>{conn === 'checking' ? '正在连接 ComfyUI…' : '还没连上 ComfyUI'}</h2>
                  <p className="muted">
                    {detail || '先在电脑上打开 ComfyUI，再点下面按钮重新连接。'}
                  </p>
                </div>
              </div>

              <div className="row comfy-offline-actions">
                <button
                  type="button"
                  className="btn primary"
                  disabled={conn === 'checking'}
                  onClick={() => void check(url)}
                >
                  重新连接
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={scanning}
                  onClick={() => void scanInstalls()}
                >
                  {scanning ? '正在查找…' : '查找已安装的 ComfyUI'}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setTab('comfy_settings')}
                >
                  手动选目录
                </button>
              </div>

              {installs.length > 0 && (
                <div className="comfy-install-list">
                  <strong>找到以下安装目录</strong>
                  {installs.map((item) => (
                    <div key={item.path} className="comfy-install-item">
                      <div className="comfy-install-meta">
                        <div className="mono">{item.path}</div>
                        <div className="muted">{item.hint}</div>
                      </div>
                      <button
                        type="button"
                        className="btn small"
                        disabled={!item.hasLauncher || conn === 'checking' || conn === 'idle'}
                        onClick={() => void launch(item.path)}
                      >
                        启动
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <section className="comfy-download-guide" aria-label="安装 ComfyUI">
                <div className="comfy-install-row">
                  <div className="comfy-install-copy">
                    <strong>还没装过 ComfyUI？</strong>
                    <span className="muted">下载官方桌面版（自带所需环境，适合新手）</span>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn small"
                      disabled={installer.starting || installer.isBusy}
                      onClick={() => void installer.startInstall()}
                    >
                      {installer.isBusy
                        ? (installer.progress?.totalBytes
                          ? `下载中 ${Math.min(100, Math.round((installer.progress.downloadedBytes / installer.progress.totalBytes) * 100))}%`
                          : '正在下载…')
                        : installer.progress?.state === 'launched'
                          ? '重新打开安装包'
                          : '一键下载安装'}
                    </button>
                    <button
                      type="button"
                      className="comfy-link-btn"
                      onClick={() => void openDownloadLink(COMFY_DESKTOP_URL, '官网下载页')}
                    >
                      去官网
                    </button>
                  </div>
                </div>

                <ComfyDesktopInstallProgressBar
                  progress={installer.progress}
                  onCancel={() => void installer.cancelInstall()}
                  onRetry={() => void installer.startInstall()}
                  onOpenFolder={() => void installer.openInstallerFolder()}
                />

                <details className="comfy-disclosure">
                  <summary>
                    <IconChevronDown size={14} />
                    <span>更多设置：手动启动方法与便携版下载</span>
                  </summary>
                  <div className="comfy-disclosure-body">
                    <ol className="comfy-steps">
                      <li>官方桌面版直接双击图标打开；便携版双击目录里的 <code>run_nvidia_gpu.bat</code>。</li>
                      <li>等窗口完全打开后，回到这里点「重新连接」（支持 <code>8000</code> 和 <code>8188</code> 端口）。</li>
                      <li>安装路径尽量用纯英文（如 <code>D:\ComfyUI</code>），避免中文路径引起插件报错。</li>
                    </ol>
                    <div className="row">
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => void openDownloadLink(COMFY_PORTABLE_URL, '便携版下载页')}
                      >
                        下载 Windows 便携版
                      </button>
                      <button
                        type="button"
                        className="comfy-link-btn"
                        onClick={() => void copyDownloadLink(COMFY_DESKTOP_URL, '官网下载')}
                      >
                        复制官网链接
                      </button>
                      <button
                        type="button"
                        className="comfy-link-btn"
                        onClick={() => void copyDownloadLink(COMFY_PORTABLE_URL, '便携版下载')}
                      >
                        复制便携版链接
                      </button>
                    </div>
                  </div>
                </details>
              </section>
            </div>
          </div>
        )}
      />
    </div>
  )
}
