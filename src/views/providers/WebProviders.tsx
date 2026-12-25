import { useEffect, useId, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { api, type WebPlatform, type WebSite } from '../../api'
import { useWorkbench } from '../../store'
import type { Asset, CanvasProject } from '../../types'
import './WebProviders.css'

export interface WebProvidersProps {
  site?: WebSite
  embedded?: boolean
  onFlow?: () => void
  onPlatformsChange?: (platforms: WebPlatform[]) => void
  onMediaCountChange?: (site: WebSite, count: number) => void
}

const FALLBACK_PLATFORMS: Record<WebSite, WebPlatform> = {
  flow: {
    id: 'flow',
    name: 'Google Flow',
    home: 'https://flow.google.com/',
    open: false,
    queueKinds: ['text2image', 'image2image', 'video'],
  },
  doubao: {
    id: 'doubao',
    name: '豆包',
    home: 'https://www.doubao.com/chat/',
    open: false,
    queueKinds: ['text2image', 'image2image'],
  },
}

export function WebProviders({
  site: controlledSite,
  embedded = false,
  onFlow,
  onPlatformsChange,
  onMediaCountChange,
}: WebProvidersProps) {
  const [internalSite, setInternalSite] = useState<WebSite>('flow')
  const site = controlledSite ?? internalSite
  const [platforms, setPlatforms] = useState<WebPlatform[]>([])
  const [media, setMedia] = useState<Asset[]>([])
  const [canvases, setCanvases] = useState<CanvasProject[]>([])
  const [target, setTarget] = useState('')
  const [message, setMessage] = useState('')
  const [revision, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const selectId = useId()
  const onPlatformsChangeRef = useRef(onPlatformsChange)
  const onMediaCountChangeRef = useRef(onMediaCountChange)
  useEffect(() => {
    onPlatformsChangeRef.current = onPlatformsChange
    onMediaCountChangeRef.current = onMediaCountChange
  })
  const current = platforms.find((p) => p.id === site) ?? FALLBACK_PLATFORMS[site]

  useEffect(() => {
    let live = true
    const unlisten = listen<{ site: WebSite; message: string }>('web-provider-event', ({ payload }) => {
      if (!live) return
      if (payload.site !== site) return
      setMessage(payload.message)
      refresh((v) => v + 1)
    })
    const focus = () => refresh((v) => v + 1)
    window.addEventListener('focus', focus)
    return () => {
      live = false
      window.removeEventListener('focus', focus)
      void unlisten.then((fn) => fn(), () => undefined)
    }
  }, [site])

  useEffect(() => {
    let live = true
    void Promise.all([api.webPlatforms(), api.webMedia(site), api.getCanvasWorkspace()]).then(
      ([list, items, workspace]) => {
        if (!live) return
        setPlatforms(list)
        setMedia(items)
        setCanvases(workspace.canvases.filter((c) => !c.deletedAt))
        onPlatformsChangeRef.current?.(list)
        onMediaCountChangeRef.current?.(site, items.length)
      },
      (e) => {
        if (live) setMessage(String(e))
      },
    )
    return () => {
      live = false
    }
  }, [site, revision])

  async function run(fn: () => Promise<string>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      setMessage(await fn())
      refresh((v) => v + 1)
    } catch (e) {
      setMessage(String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={`api-cli-panel web-platform${embedded ? ' is-embedded' : ''}`}>
      {!embedded && (
        <header className="api-panel-heading">
          <div>
            <h2>{controlledSite ? current.name : '网页模型'}</h2>
            <p>在网页上生成图片或视频，下载后可发送到画布。</p>
          </div>
          {!controlledSite && platforms.length > 1 && (
            <div className="row">
              {platforms.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={busy}
                  className={'api-button' + (site === p.id ? ' api-button-primary' : '')}
                  aria-pressed={site === p.id}
                  onClick={() => {
                    if (site !== p.id) {
                      setInternalSite(p.id)
                      setMedia([])
                      setMessage('')
                    }
                  }}
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </header>
      )}

      <section className="api-cli-status web-session-card">
        <div className="row between web-session-head">
          <div className="web-session-title">
            <strong>{current.name}</strong>
            <span className={`api-status-pill${current.open ? ' is-live' : ''}`}>
              {current.open ? '内置窗口已打开' : '独立登录环境'}
            </span>
          </div>
        </div>
        <p>{current.flowChallenge
          ? '手机已确认但网页仍在转圈时，点「已验证，返回 Flow」。还没确认时，请返回内置窗口继续验证。'
          : '请在网页中登录并完成验证。各平台的登录数据分别保存在本机，实际登录状态以网页为准。'}</p>
        {current.queueKinds.length === 0 && (
          <p>当前支持手动生成和下载。请在网页中填写提示词、选择参考图并确认提交。</p>
        )}
        <div className="row">
          <button
            type="button"
            disabled={busy}
            className="api-button api-button-primary"
            onClick={() =>
              void run(async () => {
                await api.openWebPlatform(site)
                return ''
              })
            }
          >
            {current.open ? '返回内置窗口' : '打开内置窗口'}
          </button>
          {current.id === 'flow' && current.flowChallenge && (
            <button type="button" className="api-button" disabled={busy} onClick={() =>
              void run(async () => {
                await api.resumeFlowLogin()
                return ''
              })
            }>
              已验证，返回 Flow
            </button>
          )}
          {current.id === 'flow' && onFlow && (
            <button type="button" className="api-button" onClick={onFlow}>
              Flow 生成设置
            </button>
          )}
          <button
            type="button"
            className="api-button"
            disabled={busy || current.open}
            title={current.open ? '请先关闭内置窗口' : '清除当前内置窗口的网站数据'}
            onClick={() => {
              if (
                !window.confirm(
                  '清除 ' +
                    current.name +
                    ' 内置窗口的登录和网站数据？未同步的网页草稿可能丢失。不会影响其他平台、系统浏览器或已下载的素材。',
                )
              )
                return
              void run(async () => {
                await api.clearWebSession(site)
                return current.name + ' 的网站数据已清除，下次打开请重新登录。'
              })
            }}
          >
            清除本站登录数据
          </button>
        </div>
      </section>

      <section className="web-inbox">
        <div className="row between web-inbox-head">
          <div className="web-inbox-title">
            <h3>最近下载</h3>
            <span className="web-inbox-count">{media.length}</span>
          </div>
          <button
            type="button"
            disabled={busy}
            className="api-button"
            onClick={() =>
              void run(async () => {
                const asset = await api.importWebMedia(site)
                if (!asset) return ''
                await useWorkbench.getState().refreshAssets()
                return '已保存到素材库 · ' + asset.name
              })
            }
          >
            导入本地下载
          </button>
        </div>
        <p className="web-inbox-hint">内置窗口下载的 PNG、JPEG、WebP、GIF 和 MP4 会自动加入素材库。</p>

        {site !== 'flow' && (
          <details key={site} className="web-advanced">
            <summary>高级设置</summary>
            <div className="web-advanced-body">
              <div className="row">
                <button
                  type="button"
                  className="api-button"
                  disabled={busy}
                  onClick={() => void api.openExternalUrl(current.home)}
                >
                  系统浏览器打开 ↗
                </button>
                <p>内置窗口无法登录时可使用系统浏览器。下载后可手动导入，或使用网页助手接收。</p>
              </div>
              <strong>小美画布网页助手</strong>
              <p>
                在 Chrome 或 Edge 的扩展管理中开启开发者模式，选择「加载解压缩的扩展」，选中下方打开的文件夹。扩展需要下载管理和本地设置权限。请先确认来源，再勾选要接收的平台。
              </p>
              <p>
                网页助手只用于接收外部下载，内置窗口无需扩展。使用默认下载目录时，点击接收即可导入当前平台文件。其他目录请使用「导入本地下载」。
              </p>
              <div className="row">
                <button
                  type="button"
                  className="api-button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await api.openWebExtension()
                      return ''
                    })
                  }
                >
                  打开扩展目录
                </button>
                <button
                  type="button"
                  className="api-button"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const [count, failed] = await api.receiveWebDownloads(site)
                      if (count) await useWorkbench.getState().refreshAssets()
                      return (
                        (count ? '已接收 ' + count + ' 个文件' : '未找到新的下载') +
                        (failed ? '，跳过 ' + failed + ' 个无效文件' : '')
                      )
                    })
                  }
                >
                  接收{current.name}下载
                </button>
              </div>
            </div>
          </details>
        )}

        {message && (
          <p className="web-status-message" role="status">
            {message}
          </p>
        )}

        {media.length > 0 ? (
          <>
            <div className="web-target-bar">
              <label htmlFor={selectId}>发送到画布</label>
              <select id={selectId} value={target} onChange={(e) => setTarget(e.target.value)}>
                <option value="">请选择目标画布</option>
                {canvases.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </div>
            <ul className="web-result-list">
              {media.map((item) => {
                const ext = item.path.split('.').pop()?.toUpperCase() || ''
                const sizeKb = Math.max(1, Math.ceil(item.size / 1024))
                return (
                  <li className="web-result" key={item.id}>
                    <div className="web-result-meta" title={item.path}>
                      <span className="web-result-name">{item.name}</span>
                      <span className="web-result-info">
                        {ext && <span className="web-result-ext">{ext}</span>}
                        <span>{sizeKb} KB</span>
                      </span>
                    </div>
                    <button
                      className="api-button api-mini-btn"
                      type="button"
                      disabled={busy || !canvases.some((c) => c.id === target)}
                      onClick={() =>
                        void run(async () => {
                          await api.sendWebMedia(site, item.id, target)
                          return '已发送至「' + canvases.find((c) => c.id === target)?.title + '」'
                        })
                      }
                    >
                      发送
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        ) : (
          <div className="web-inbox-empty">
            <p>暂无最近下载。打开内置窗口生成并下载图片或视频后，会自动出现在这里。</p>
          </div>
        )}
      </section>
    </div>
  )
}
