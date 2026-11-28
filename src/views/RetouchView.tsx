import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { useDialogLightDismiss } from '../components/dialogLightDismiss'
import { useWorkbench } from '../store'
import type { CanvasProject } from '../types'
import { fileName } from './canvasNodePorts'
import './RetouchView.css'

function SaveToCanvasDialog({
  choices,
  canvasId,
  docName,
  busy,
  error,
  onSelect,
  onNameChange,
  onConfirm,
  onClose,
}: {
  choices: CanvasProject[]
  canvasId: string
  docName: string
  busy: boolean
  error: string
  onSelect: (id: string) => void
  onNameChange: (name: string) => void
  onConfirm: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      className="settings-dialog"
      style={{ width: 'min(26rem, calc(100vw - 2rem))' }}
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => { e.preventDefault(); if (!busy) onClose() }}
      onClose={() => { if (!busy) onClose() }}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <form
        className="stack"
        style={{ padding: '1.1rem 1.2rem' }}
        onSubmit={(e) => { e.preventDefault(); if (!busy) onConfirm() }}
      >
        <h3 style={{ margin: 0 }}>保存到画布</h3>
        <label className="field">
          <span>节点图片名称</span>
          <input
            value={docName}
            disabled={busy}
            onChange={(e) => onNameChange(e.target.value)}
            placeholder="PS 修图"
          />
        </label>
        <label className="field">
          <span>目标画布</span>
          <select value={canvasId} onChange={(e) => onSelect(e.target.value)} disabled={busy}>
            <option value="">新建画布</option>
            {canvasId && !choices.some((c) => c.id === canvasId) && <option value={canvasId}>刚创建的画布</option>}
            {choices.map((canvas) => (
              <option key={canvas.id} value={canvas.id}>{canvas.title}</option>
            ))}
          </select>
        </label>
        {error && <small className="error-line" role="alert">{error}</small>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>取消</button>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? '保存中…' : '保存并打开画布'}
          </button>
        </div>
      </form>
    </dialog>
  )
}

function dataUrlToBytes(dataUrl: string): { mime: string; bytes: Uint8Array } {
  const match = /^data:([^;,]+)?;base64,(.*)$/s.exec(dataUrl)
  if (!match) throw new Error('无效的图片数据格式')
  const mime = match[1] || 'image/png'
  const binary = atob(match[2])
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return { mime, bytes }
}

export function RetouchView({ active = true }: { active?: boolean }) {
  const requestedImage = useWorkbench((state) => state.requestedRetouchImage)
  const themeMode = useWorkbench((state) => state.themeMode)
  const pushToast = useWorkbench((state) => state.pushToast)

  const [mounted, setMounted] = useState(active || Boolean(requestedImage))
  const [engineReady, setEngineReady] = useState(false)
  const [awaitingExport, setAwaitingExport] = useState<{ hasRecent: boolean; recentName: string } | null>(null)
  const [pendingExport, setPendingExport] = useState<{ name: string; pngBase64: string } | null>(null)
  const [choices, setChoices] = useState<CanvasProject[] | null>(null)
  const [canvasId, setCanvasId] = useState('')
  const [docName, setDocName] = useState('PS 修图')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const iframeRef = useRef<HTMLIFrameElement>(null)
  const pendingImageRef = useRef<{ name: string; mime: string; bytes: Uint8Array } | null>(null)
  const [initialIframeSrc] = useState(() => {
    const initialTheme = document.documentElement.dataset.theme || useWorkbench.getState().themeMode || 'light'
    return `/photocraft/index.html?theme=${encodeURIComponent(initialTheme)}`
  })

  if ((active || requestedImage) && !mounted) {
    setMounted(true)
  }

  const sendImageToIframe = useCallback((payload: { name: string; mime: string; bytes: Uint8Array }) => {
    const win = iframeRef.current?.contentWindow
    if (!win) return false
    win.postMessage(
      {
        type: 'xm-photocraft-open-image',
        name: payload.name,
        mime: payload.mime,
        bytes: payload.bytes,
      },
      window.location.origin,
    )
    return true
  }, [])

  const openCanvasPicker = useCallback(async (exported: { name: string; pngBase64: string }) => {
    setPendingExport(exported)
    setDocName(exported.name || 'PS 修图')
    setAwaitingExport(null)
    setBusy(true)
    setError('')
    try {
      const workspace = await api.getCanvasWorkspace()
      const folders = new Set(workspace.folders.filter((f) => f.deletedAt === null).map((f) => f.id))
      const available = workspace.canvases.filter((c) => c.deletedAt === null && folders.has(c.folderId))
      setChoices(available)
      setCanvasId(available[0]?.id ?? '')
    } catch (err) {
      setError(String(err))
      setChoices([])
    } finally {
      setBusy(false)
    }
  }, [])

  // 监听同源 PhotoCraft iframe 桥接消息
  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return
      const msg = event.data
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'xm-photocraft-ready') {
        setEngineReady(true)
        if (pendingImageRef.current) {
          const next = pendingImageRef.current
          pendingImageRef.current = null
          sendImageToIframe(next)
        }
        return
      }

      if (msg.type === 'xm-photocraft-image-opened') {
        setDocName(String(msg.name || 'PS 修图').replace(/\.[^.]+$/, ''))
        pushToast({ title: '已在 PhotoCraft 中打开', body: String(msg.name || '画布图片'), tone: 'success' })
        return
      }

      if (msg.type === 'xm-photocraft-exported' && typeof msg.pngBase64 === 'string') {
        void openCanvasPicker({
          name: String(msg.name || 'PS 修图'),
          pngBase64: msg.pngBase64,
        })
        return
      }

      if (msg.type === 'xm-photocraft-awaiting-export') {
        setAwaitingExport({
          hasRecent: Boolean(msg.hasRecentExport),
          recentName: String(msg.recentName || ''),
        })
        return
      }

      if (msg.type === 'xm-photocraft-error') {
        setError(String(msg.message || 'PhotoCraft 通信失败'))
      }
    }

    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [openCanvasPicker, pushToast, sendImageToIframe])

  // 将小美画布当前外观主题实时同步给同源 PhotoCraft iframe
  useEffect(() => {
    if (!mounted || !engineReady) return
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'xm-photocraft-sync-theme', themeMode },
      window.location.origin,
    )
  }, [mounted, engineReady, themeMode])

  // 从画布图片节点发送图片到 PhotoCraft 打开
  useEffect(() => {
    if (!requestedImage) return
    useWorkbench.setState({ requestedRetouchImage: undefined })
    let cancelled = false
    void api
      .readImageDataUrl(requestedImage)
      .then((dataUrl) => {
        if (cancelled) return
        const { mime, bytes } = dataUrlToBytes(dataUrl)
        const payload = { name: fileName(requestedImage), mime, bytes }
        if (engineReady) {
          sendImageToIframe(payload)
        } else {
          pendingImageRef.current = payload
        }
      })
      .catch((err) => {
        if (!cancelled) setError(`读取画布图片失败：${String(err)}`)
      })
    return () => {
      cancelled = true
    }
  }, [requestedImage, engineReady, sendImageToIframe])

  function handleSaveToCanvasClick() {
    setError('')
    const win = iframeRef.current?.contentWindow
    if (!win || !engineReady) {
      pushToast({ title: 'PhotoCraft 正在启动', body: '请稍等引擎加载完成后再保存到画布。', tone: 'success' })
      return
    }
    win.postMessage({ type: 'xm-photocraft-request-save' }, window.location.origin)
  }

  function handleCancelAwaiting() {
    setAwaitingExport(null)
    iframeRef.current?.contentWindow?.postMessage({ type: 'xm-photocraft-cancel-save' }, window.location.origin)
  }

  function handleUseRecentExport() {
    iframeRef.current?.contentWindow?.postMessage({ type: 'xm-photocraft-use-recent' }, window.location.origin)
  }

  async function confirmSaveToCanvas() {
    if (!pendingExport) return
    setBusy(true)
    setError('')
    try {
      let target = canvasId
      const cleanTitle = docName.trim() || 'PS 修图'
      if (!target) target = (await api.createCanvas({ title: cleanTitle })).id
      setCanvasId(target)
      const canvas = await api.saveRetouchToCanvas(target, cleanTitle, pendingExport.pngBase64)
      setChoices(null)
      setPendingExport(null)
      pushToast({ title: '已保存到画布', body: cleanTitle, tone: 'success' })
      useWorkbench.setState({ requestedCanvas: canvas, tab: 'canvas' })
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="retouch-workspace">
      <header className="retouch-export">
        <span className="retouch-export-hint">
          保存当前文档为 PNG。未打开智能画布时会新建画布。
        </span>

        <div className="retouch-export-right">
          {awaitingExport && (
            <div className="retouch-bridge-banner" role="status">
              <span>
                请在下方 PhotoCraft 点击「文件 → 导出 → 快速导出为 PNG」，导出后将自动回传画布
              </span>
              {awaitingExport.hasRecent && (
                <button type="button" className="btn small primary" onClick={handleUseRecentExport}>
                  使用最近导出（{awaitingExport.recentName}）
                </button>
              )}
              <button type="button" className="btn small" onClick={handleCancelAwaiting}>
                取消等待
              </button>
            </div>
          )}
          {error && <span className="error-line" role="alert">{error}</span>}
          <button
            type="button"
            className="retouch-save-btn"
            disabled={busy}
            onClick={handleSaveToCanvasClick}
          >
            {busy ? '保存中…' : '保存到画布'}
          </button>
        </div>
      </header>

      <div className="retouch-photocraft-host">
        {mounted && (
          <iframe
            ref={iframeRef}
            className="retouch-photocraft-frame"
            src={initialIframeSrc}
            title="PS 修图"
            allow="fullscreen; clipboard-read; clipboard-write"
            allowFullScreen
          />
        )}
      </div>

      {choices && (
        <SaveToCanvasDialog
          choices={choices}
          canvasId={canvasId}
          docName={docName}
          busy={busy}
          error={error}
          onSelect={setCanvasId}
          onNameChange={setDocName}
          onConfirm={() => void confirmSaveToCanvas()}
          onClose={() => {
            setChoices(null)
            setPendingExport(null)
          }}
        />
      )}
    </div>
  )
}
