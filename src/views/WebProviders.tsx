import { useEffect, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { api, type WebPlatform, type WebSite } from '../api'
import { useWorkbench } from '../store'
import type { Asset, CanvasProject } from '../types'
import './WebProviders.css'

export function WebProviders({ onFlow }: { onFlow: () => void }) {
  const [site, setSite] = useState<WebSite>('flow')
  const [platforms, setPlatforms] = useState<WebPlatform[]>([])
  const [media, setMedia] = useState<Asset[]>([])
  const [canvases, setCanvases] = useState<CanvasProject[]>([])
  const [target, setTarget] = useState('')
  const [message, setMessage] = useState('')
  const [revision, refresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const current = platforms.find(p => p.id === site)

  useEffect(() => {
    let live = true
    const unlisten = listen<{site: WebSite, message: string}>('web-provider-event', ({payload}) => {
      if (!live) return
      if (payload.site !== site) return
      setMessage(payload.message)
      refresh(v => v + 1)
    })
    const focus = () => refresh(v => v + 1)
    window.addEventListener('focus', focus)
    return () => {
      live = false
      window.removeEventListener('focus', focus)
      void unlisten.then(fn => fn(), () => undefined)
    }
  }, [site])

  useEffect(() => {
    let live = true
    void Promise.all([api.webPlatforms(), api.webMedia(site), api.getCanvasWorkspace()])
      .then(([list, items, workspace]) => {
        if (!live) return
        setPlatforms(list)
        setMedia(items)
        setCanvases(workspace.canvases.filter(c => !c.deletedAt))
      }, e => { if (live) setMessage(String(e)) })
    return () => { live = false }
  }, [site, revision])

  async function run(fn: () => Promise<string>) {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      setMessage(await fn())
      refresh(v => v + 1)
    } catch (e) {
      setMessage(String(e))
    } finally {
      setBusy(false)
    }
  }

  return <div className="api-cli-panel web-platform">
    <header className="api-panel-heading">
      <div><h2>网页模型</h2><p>在网页上生成图片或视频，下载后可发送到画布。</p></div>
      <div className="row">
        {platforms.map(p => <button key={p.id} type="button" disabled={busy}
          className={'api-button' + (site === p.id ? ' api-button-primary' : '')}
          aria-pressed={site === p.id}
          onClick={() => { if (site !== p.id) { setSite(p.id); setMedia([]); setMessage('') } }}>
          {p.name}</button>)}
      </div>
    </header>
    {current && <section className="api-cli-status">
      <strong>{current.name} · {current.open ? '内置窗口已打开' : '独立登录环境'}</strong>
      <p>请在网页中登录并完成验证。各平台的登录数据分别保存在本机，实际登录状态以网页为准。</p>
      {current.queueKinds.length === 0 && <p>当前支持手动生成和下载。请在网页中填写提示词、选择参考图并确认提交。</p>}
      <div className="row">
        <button type="button" disabled={busy} className="api-button api-button-primary"
          onClick={() => void run(async () => { await api.openWebPlatform(site); return '' })}>
          {current.open ? '返回内置窗口' : '打开内置窗口'}</button>
        {current.id === 'flow' && <button type="button" className="api-button" onClick={onFlow}>Flow 生成设置</button>}
        <button type="button" className="api-button" disabled={busy || current.open}
          title={current.open ? '请先关闭内置窗口' : '清除当前内置窗口的网站数据'}
          onClick={() => {
            if (!window.confirm('清除 ' + current.name + ' 内置窗口的登录和网站数据？未同步的网页草稿可能丢失。不会影响其他平台、系统浏览器或已下载的素材。')) return
            void run(async () => {
              await api.clearWebSession(site)
              return current.name + ' 的网站数据已清除，下次打开请重新登录。'
            })
          }}>清除本站登录数据</button>
      </div>
    </section>}
    <section className="web-inbox">
      <div className="row between"><strong>最近下载 · {media.length}</strong>
        <button type="button" disabled={busy || !current} className="api-button"
          onClick={() => void run(async () => {
            const asset = await api.importWebMedia(site)
            if (!asset) return ''
            await useWorkbench.getState().refreshAssets()
            return '已保存到素材库 · ' + asset.name
          })}>导入本地下载</button></div>
      <p>内置窗口下载的 PNG、JPEG、WebP、GIF 和 MP4 会自动加入素材库。</p>
      {site !== 'flow' && <details key={site}>
        <summary>高级设置</summary>
        {current && <div className="row">
          <button type="button" className="api-button" disabled={busy}
            onClick={() => void api.openExternalUrl(current.home)}>系统浏览器打开 ↗</button>
          <p>内置窗口无法登录时可使用系统浏览器。下载后可手动导入，或使用网页助手接收。</p>
        </div>}
        <strong>小美画布网页助手</strong>
        <p>在 Chrome 或 Edge 的扩展管理中开启开发者模式，选择「加载解压缩的扩展」，选中下方打开的文件夹。扩展需要下载管理和本地设置权限。请先确认来源，再勾选要接收的平台。</p>
        <p>网页助手只用于接收外部下载，内置窗口无需扩展。使用默认下载目录时，点击接收即可导入当前平台文件。其他目录请使用「导入本地下载」。</p>
        <div className="row">
          <button type="button" className="api-button" disabled={busy} onClick={() => void run(async () => {
            await api.openWebExtension()
            return ''
          })}>打开扩展目录</button>
          <button type="button" className="api-button" disabled={busy || !current} onClick={() => void run(async () => {
            const [count, failed] = await api.receiveWebDownloads(site)
            if (count) await useWorkbench.getState().refreshAssets()
            return (count ? '已接收 ' + count + ' 个文件' : '未找到新的下载') + (failed ? '，跳过 ' + failed + ' 个无效文件' : '')
          })}>接收{current?.name}下载</button>
        </div>
      </details>}
      {message && <p role="status">{message}</p>}
      {media.length > 0 && <>
        <label>发送到画布　<select value={target} onChange={e => setTarget(e.target.value)}>
          <option value="">请选择目标画布</option>
          {canvases.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
        </select></label>
        {media.map(item => <div className="row between web-result" key={item.id}>
          <span title={item.path}>{item.name} · {item.path.split('.').pop()?.toUpperCase()} · {Math.ceil(item.size / 1024)} KB</span>
          <button className="api-button" type="button" disabled={busy || !canvases.some(c => c.id === target)}
            onClick={() => void run(async () => {
              await api.sendWebMedia(site, item.id, target)
              return '已发送至「' + canvases.find(c => c.id === target)?.title + '」'
            })}>发送</button>
        </div>)}
      </>}
    </section>
  </div>
}
