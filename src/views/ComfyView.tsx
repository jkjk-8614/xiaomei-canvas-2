import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { useWorkbench } from '../store'
import { ComfyWorkflowLibrary } from './ComfyWorkflowLibrary'
import { IconComfy } from '../components/NavIcons'
import type { ComfyInstall } from '../types'

type ConnState = 'idle' | 'checking' | 'ok' | 'fail'

export function ComfyView() {
  const { setTab, pushToast } = useWorkbench()
  const [url, setUrl] = useState('http://127.0.0.1:8188')
  const [draftUrl, setDraftUrl] = useState('http://127.0.0.1:8188')
  const [conn, setConn] = useState<ConnState>('idle')
  const [detail, setDetail] = useState('')
  const [installs, setInstalls] = useState<ComfyInstall[]>([])
  const [scanning, setScanning] = useState(false)
  const [launching, setLaunching] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [advanced, setAdvanced] = useState(false)
  const [showConnection, setShowConnection] = useState(false)
  const [importSignal, setImportSignal] = useState(0)

  const check = useCallback(
    async (target: string) => {
      setConn('checking')
      setDetail('')
      try {
        const probe = await api.probeComfy(target)
        if (probe.ok) {
          setConn('ok')
          setDetail(probe.detail)
        } else {
          setConn('fail')
          setDetail(probe.detail)
        }
      } catch (err) {
        setConn('fail')
        setDetail(err instanceof Error ? err.message : String(err))
      }
    },
    [],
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
      void check(target)
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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

  async function launch(dir: string) {
    setLaunching(dir)
    try {
      const message = await api.launchComfy(dir)
      pushToast({ title: '正在启动 ComfyUI', body: message, tone: 'success' })
      let attempts = 0
      const timer = window.setInterval(async () => {
        attempts += 1
        const probe = await api.probeComfy(url)
        if (probe.ok) {
          window.clearInterval(timer)
          setConn('ok')
          setDetail(probe.detail)
          setReloadKey((k) => k + 1)
          setLaunching(null)
        } else if (attempts >= 30) {
          window.clearInterval(timer)
          setConn('fail')
          setDetail('启动超时，请查看 ComfyUI 控制台输出')
          setLaunching(null)
        }
      }, 4000)
    } catch (err) {
      setLaunching(null)
      pushToast({
        title: '启动失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  return (
    <div className="nx-comfy-workspace">
      <header className="comfy-toolbar">
        <div>
          <h1>ComfyUI 工作台</h1>
          <span className={`comfy-state ${conn}`} role="status">
            <i aria-hidden="true" />{conn === 'ok' ? '本地服务已连接' : conn === 'checking' ? '正在检查服务' : '本地服务未连接'}
          </span>
        </div>

        <div className="row" style={{ gap: '0.4rem', flexWrap: 'wrap' }}>
          <button type="button" className={`btn small ${!advanced ? 'primary' : ''}`} aria-pressed={!advanced} onClick={() => setAdvanced(false)}>简化操作</button>
          <button type="button" className="btn small" onClick={() => void scanInstalls()}
            disabled={scanning}>{scanning ? '正在检测…' : '本地模型'}</button>
          <button type="button" className="btn small" onClick={() => { setAdvanced(false); setImportSignal((n) => n + 1) }}>导入工作流</button>
          <button type="button" className={`btn small ${advanced ? 'primary' : ''}`} aria-pressed={advanced} onClick={() => setAdvanced(true)}>高级编辑</button>
          <details className="comfy-manage">
            <summary className="btn small">更多 ▾</summary>
            <div className="comfy-manage-actions">
              <button type="button" className="btn small" onClick={(e) => {
                e.currentTarget.closest('details')?.removeAttribute('open')
                setShowConnection((open) => !open)
              }}>
                {showConnection ? '收起连接地址' : '连接地址'}
              </button>
              <button type="button" className="btn small" onClick={(e) => {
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
      <div className="comfy-progress" aria-label="工作流步骤">
        <strong>选择工作流</strong><span>→</span><span>载入图片</span><span>→</span><span>开始生成</span><span>→</span><span>查看结果</span>
      </div>
      {showConnection && (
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
      {advanced && conn === 'ok' && (
        <div className="comfy-frame-wrap">
          <iframe
            key={`${url}-${reloadKey}`}
            className="comfy-frame"
            src={url}
            title="ComfyUI 工作台"
            allow="clipboard-read; clipboard-write; fullscreen"
          />
        </div>
      )}
      <ComfyWorkflowLibrary
        url={url}
        connected={conn === 'ok'}
        hidden={advanced && conn === 'ok'}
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
                'ComfyUI 是独立运行的节点引擎，需要先在本机启动，小美画布再连接它。'}
            </p>

            <ol className="comfy-steps">
              <li>
                启动 ComfyUI（便携版双击 <code>run_nvidia_gpu.bat</code>；源码版执行{' '}
                <code>python main.py --port 8188</code>）
              </li>
              <li>等待控制台出现 <code>Starting server</code> 提示</li>
              <li>回到这里点击「重新检测」</li>
            </ol>

            <div className="row">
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
                disabled={scanning || launching !== null}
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
                      disabled={!item.hasLauncher || launching !== null}
                      onClick={() => void launch(item.path)}
                    >
                      {launching === item.path ? '启动中…' : '启动'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
        )}
      />
    </div>
  )
}
