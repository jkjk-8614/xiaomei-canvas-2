import { useEffect, useState } from 'react'
import { api } from '../api'
import { useWorkbench } from '../store'

type ConnState = 'idle' | 'checking' | 'ok' | 'fail'

export function ComfyView() {
  const { setTab, pushToast } = useWorkbench()
  const [url, setUrl] = useState('http://127.0.0.1:8188')
  const [draftUrl, setDraftUrl] = useState('http://127.0.0.1:8188')
  const [conn, setConn] = useState<ConnState>('idle')
  const [errMsg, setErrMsg] = useState('')

  useEffect(() => {
    void (async () => {
      try {
        const prefs = await api.getAppPreferences()
        if (prefs.comfyServerUrl) {
          setUrl(prefs.comfyServerUrl)
          setDraftUrl(prefs.comfyServerUrl)
        }
      } catch {
        // ignore outside Tauri
      }
    })()
  }, [])

  async function checkConnection() {
    setConn('checking')
    setErrMsg('')
    try {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 4000)
      const res = await fetch(`${url.replace(/\/$/, '')}/system_stats`, {
        signal: controller.signal,
      })
      window.clearTimeout(timer)
      if (res.ok) {
        setConn('ok')
        pushToast({
          title: 'ComfyUI 连接成功',
          body: `已连上 ${url}`,
          tone: 'success',
        })
      } else {
        setConn('fail')
        setErrMsg(`服务返回 ${res.status}`)
      }
    } catch {
      setConn('fail')
      setErrMsg('无法连接，请确认 ComfyUI 已启动并开放该端口')
    }
  }

  async function applyUrl(next: string) {
    const trimmed = next.trim()
    if (!trimmed) return
    setUrl(trimmed)
    try {
      const prefs = await api.getAppPreferences()
      await api.saveAppPreferences({ ...prefs, comfyServerUrl: trimmed })
    } catch {
      // ignore outside Tauri
    }
    void checkConnection()
  }

  return (
    <div className="comfy-workspace">
      <header className="comfy-toolbar">
        <div>
          <h1>ComfyUI 工作台</h1>
          <p className="muted">
            连接本机或局域网独立运行的 ComfyUI 节点引擎，支持工作流调用与生成结果回传。
          </p>
        </div>

        <div className="row">
          <span className={`conn-dot ${conn}`} title={errMsg || '连接状态'} />
          <input
            className="comfy-url-input"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void applyUrl(draftUrl)
            }}
            placeholder="http://127.0.0.1:8188"
          />
          <button
            type="button"
            className="btn small"
            onClick={() => void applyUrl(draftUrl)}
          >
            连接
          </button>
          <a
            className="btn small primary"
            href={url}
            target="_blank"
            rel="noreferrer"
            style={{ textDecoration: 'none' }}
          >
            新窗口打开 ComfyUI
          </a>
          <button
            type="button"
            className="btn small"
            onClick={() => setTab('comfy_settings')}
          >
            设置
          </button>
        </div>
      </header>

      {conn === 'fail' && (
        <div className="comfy-hint">
          <strong>未连接到 ComfyUI</strong>
          <span>{errMsg}</span>
          <div className="row">
            <button
              type="button"
              className="btn small"
              onClick={() => void checkConnection()}
            >
              重试连接
            </button>
            <a
              className="btn small"
              href="https://github.com/comfyanonymous/ComfyUI"
              target="_blank"
              rel="noreferrer"
              style={{ textDecoration: 'none' }}
            >
              查看安装说明
            </a>
          </div>
        </div>
      )}

      <div className="comfy-frame-wrap">
        <iframe
          key={url}
          className="comfy-frame"
          src={url}
          title="ComfyUI 工作台"
          allow="clipboard-read; clipboard-write; fullscreen"
        />
      </div>
    </div>
  )
}
