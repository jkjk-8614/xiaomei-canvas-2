import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { api } from '../../api'
import { IconImageTool } from '../../components/NavIcons'
import { canvasImageEditProviders } from '../../providerCapabilities'
import { tasksStatePatch, useWorkbench } from '../../store'
import type { Task } from '../../types'
import { CanvasSmartEdit, type SmartEdit } from '../canvas/images/CanvasSmartEdit'
import { fileName } from '../canvas/graph/canvasNodePorts'
import './RetouchView.css'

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
  const preferredProviderId = useWorkbench(state => state.draft.providerId)
  const preferredModel = useWorkbench(state => state.draft.model)

  const [mounted, setMounted] = useState(active || Boolean(requestedImage))
  const [engineReady, setEngineReady] = useState(false)
  const saveId = useRef<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [waitingFill, setWaitingFill] = useState(false)
  const [fillSource, setFillSource] = useState<{ name: string; url: string }>()
  const [fillJob, setFillJob] = useState<{ id: string; name: string }>()
  const [fillBusy, setFillBusy] = useState(false)
  const [fillPlacement, setFillPlacement] = useState<{ name: string; bytes: ArrayBuffer }>()

  const iframeRef = useRef<HTMLIFrameElement>(null)
  const fillCaptureId = useRef<string>(undefined)
  const fillSnapshotPath = useRef<string>(undefined)
  const sendingFillId = useRef<string>(undefined)
  const fillTask = useWorkbench(state => fillJob ? state.tasksById[fillJob.id] : undefined)
  const fillResult = fillTask?.status === 'succeeded' ? fillTask.resultPaths[0] : undefined
  const fillFailed = fillTask?.status === 'failed' || fillTask?.status === 'cancelled'
  const [initialIframeSrc] = useState(() => {
    const initialTheme = document.documentElement.dataset.theme || useWorkbench.getState().themeMode || 'light'
    return `/photocraft/index.html?theme=${encodeURIComponent(initialTheme)}`
  })

  if ((active || requestedImage) && !mounted) {
    setMounted(true)
  }

  const saveToCanvas = useCallback(async (label: string, png: string) => {
    try {
      const { activeCanvasId } = useWorkbench.getState()
      if (activeCanvasId) {
        // 打开的画布保有尚未落盘的编辑，在当前节点图中插入，沿用撤销和自动保存。
        const path = await api.saveCanvasClipboardImage('data:image/png;base64,' + png)
        if (useWorkbench.getState().activeCanvasId !== activeCanvasId) throw new Error('画布已切换，请重新保存。')
        useWorkbench.setState({ requestedRetouchResult: { canvasId: activeCanvasId, path, label }, tab: 'canvas' })
      } else {
        const target = await api.createCanvas({ title: label })
        const canvas = await api.saveRetouchToCanvas(target.id, label, png)
        useWorkbench.setState({ requestedCanvas: canvas, tab: 'canvas' })
        pushToast({ title: '已保存到画布', body: label, tone: 'success' })
      }
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }, [pushToast])

  // 监听同源 PhotoCraft iframe 桥接消息
  useEffect(() => {
    function handleMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin || event.source !== iframeRef.current?.contentWindow) return
      const msg = event.data
      if (!msg || typeof msg !== 'object') return

      if (msg.type === 'xm-photocraft-ready') {
        setEngineReady(true)
        return
      }

      if (msg.type === 'xm-photocraft-image-opened') {
        pushToast({ title: '已在 PhotoCraft 中打开', body: String(msg.name || '画布图片'), tone: 'success' })
        return
      }

      if (msg.type === 'xm-photocraft-exported' && saveId.current && msg.id === saveId.current) {
        saveId.current = undefined
        if (typeof msg.pngBase64 === 'string' && msg.pngBase64) {
          void saveToCanvas(String(msg.name || '').trim() || 'PS 修图', msg.pngBase64)
        } else {
          setBusy(false)
          setError(String(msg.error || '无法导出当前文档'))
        }
        return
      }

      if (msg.type === 'xm-photocraft-fill-source' && fillCaptureId.current && msg.id === fillCaptureId.current) {
        fillCaptureId.current = undefined
        setWaitingFill(false)
        if (typeof msg.pngBase64 === 'string' && msg.pngBase64) {
          setFillSource({ name: String(msg.name || 'PS 修图'), url: 'data:image/png;base64,' + msg.pngBase64 })
          fillSnapshotPath.current = undefined
        } else {
          setError(String(msg.error || '无法读取当前文档的 PNG 快照'))
        }
        return
      }

      if (msg.type === 'xm-photocraft-fill-sent' && sendingFillId.current && msg.id === sendingFillId.current) {
        sendingFillId.current = undefined
        setFillBusy(false)
        if (msg.error) {
          setError(String(msg.error))
        } else {
          setFillJob(undefined)
          pushToast({ title: '填充结果已送入 PhotoCraft', body: '请在文档中确认置入。', tone: 'success' })
        }
        return
      }

      if (msg.type === 'xm-photocraft-error') {
        setError(String(msg.message || 'PhotoCraft 通信失败'))
      }
    }

    window.addEventListener('message', handleMessage)
    return () => window.removeEventListener('message', handleMessage)
  }, [saveToCanvas, pushToast])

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
    if (!engineReady || !requestedImage) return
    let cancelled = false
    const isCurrent = () => !cancelled && useWorkbench.getState().requestedRetouchImage === requestedImage

    async function openImage(path: string) {
      try {
        const dataUrl = await api.readImageDataUrl(path)
        if (!isCurrent()) return
        const win = iframeRef.current?.contentWindow
        if (!win) {
          setError('PhotoCraft 未加载，无法打开图片。')
          return
        }
        const { mime, bytes } = dataUrlToBytes(dataUrl)
        win.postMessage({ type: 'xm-photocraft-open-image', name: fileName(path), mime, bytes }, window.location.origin)
        setError('')
      } catch (err) {
        if (isCurrent()) setError(`读取画布图片失败：${String(err)}`)
      } finally {
        if (isCurrent()) useWorkbench.setState({ requestedRetouchImage: undefined })
      }
    }

    void openImage(requestedImage)
    return () => {
      cancelled = true
    }
  }, [requestedImage, engineReady])

  function handleSaveToCanvasClick() {
    setError('')
    const win = iframeRef.current?.contentWindow
    if (!win || !engineReady) {
      pushToast({ title: 'PhotoCraft 正在启动', body: '请稍等引擎加载完成后再保存到画布。', tone: 'success' })
      return
    }
    if (saveId.current || busy || waitingFill) return
    saveId.current = crypto.randomUUID()
    setBusy(true)
    win.postMessage({ type: 'xm-photocraft-request-save', id: saveId.current }, window.location.origin)
  }

  function requestFillSource() {
    const win = iframeRef.current?.contentWindow
    if (!win || fillCaptureId.current) return
    if (!canvasImageEditProviders(useWorkbench.getState().providers).length) {
      setError('请先在 API 设置中配置图片编辑平台的密钥和图片模型。')
      return
    }
    setError('')
    const id = crypto.randomUUID()
    fillCaptureId.current = id
    setWaitingFill(true)
    win.postMessage({ type: 'xm-photocraft-request-fill', id }, window.location.origin)
  }

  function cancelFillCapture() {
    iframeRef.current?.contentWindow?.postMessage({ type: 'xm-photocraft-cancel-fill', id: fillCaptureId.current }, window.location.origin)
    fillCaptureId.current = undefined
    setWaitingFill(false)
  }

  function trackFillTask(task: Task) {
    useWorkbench.setState(state => tasksStatePatch([task, ...state.tasks.filter(item => item.id !== task.id)]))
  }

  async function submitFill(input: SmartEdit) {
    if (!fillSource) throw new Error('请重新读取当前文档')
    const { model, providerId, prompt, size, mask, strokes } = input
    const path = fillSnapshotPath.current ?? await api.saveCanvasClipboardImage(fillSource.url)
    fillSnapshotPath.current = path
    const provider = canvasImageEditProviders(useWorkbench.getState().providers).find(item => item.id === providerId)
    if (!provider?.models.includes(model)) throw new Error('当前 API 平台或模型已不可用，请重新选择。')
    const task = await api.createTask({
      kind: 'image2image', model, providerId, prompt, referencePaths: [path],
      params: { size, n: 1, canvasSmartEdit: { regions: mask ?? [], strokes, transparentLayer: true } },
    })
    trackFillTask(task)
    setFillJob({ id: task.id, name: fillSource.name })
  }

  async function updateFillTask(retry: boolean) {
    if (!fillJob) return
    setFillBusy(true)
    setError('')
    try {
      trackFillTask(await (retry ? api.retryTask(fillJob.id) : api.cancelTask(fillJob.id)))
    } catch (err) {
      setError(String(err))
    } finally {
      setFillBusy(false)
    }
  }

  async function prepareFillPlacement() {
    if (!fillJob || !fillResult) return
    setFillBusy(true)
    setError('')
    try {
      const bytes = await api.readCanvasMedia(fillResult)
      setFillPlacement({ name: fillJob.name + ' · 创成式填充.png', bytes })
    } catch (err) {
      setError(String(err))
    } finally {
      setFillBusy(false)
    }
  }

  function placeFill(event: MouseEvent<HTMLButtonElement>) {
    const win = iframeRef.current?.contentWindow
    if (!win || !fillPlacement || sendingFillId.current) return
    const rect = event.currentTarget.getBoundingClientRect()
    const x = event.detail ? event.clientX - rect.left : rect.width / 2
    const y = event.detail ? event.clientY - rect.top : rect.height / 2
    const id = crypto.randomUUID()
    win.postMessage({ type: 'xm-photocraft-place-fill', id, x, y, ...fillPlacement }, window.location.origin, [fillPlacement.bytes])
    sendingFillId.current = id
    setFillBusy(true)
    setFillPlacement(undefined)
  }


  return (
    <div className="retouch-workspace" data-smart-edit-host>
      <header className="retouch-export">
        <span className="retouch-export-hint">
          将当前文档作为新图片添加到画布。未打开画布时自动新建。
        </span>

        <div className="retouch-export-right">
          {waitingFill && (
            <div className="retouch-bridge-banner">
              <span role="status">正在读取当前文档…</span>
              <button type="button" className="btn small" onClick={cancelFillCapture}>取消等待</button>
            </div>
          )}
          {fillJob && (
            <div className="retouch-bridge-banner">
              <span role="status">{fillPlacement ? '点击下方文档画面置入填充图层'
                : fillResult ? '填充结果已生成'
                  : fillFailed ? (fillTask?.error || '填充已取消')
                    : fillTask?.status === 'running' ? '正在生成填充…' : '填充正在排队…'}</span>
              {fillPlacement ? <button type="button" className="btn small" onClick={() => setFillPlacement(undefined)}>取消置入</button>
                : fillResult ? <>
                  <button type="button" className="btn small primary" disabled={fillBusy} onClick={() => void prepareFillPlacement()}>置入图层</button>
                  <button type="button" className="btn small" disabled={fillBusy} onClick={() => setFillJob(undefined)}>收起结果</button>
                </>
                  : fillFailed ? <>
                    <button type="button" className="btn small primary" disabled={fillBusy} onClick={() => void updateFillTask(true)}>重试填充</button>
                    <button type="button" className="btn small" disabled={fillBusy} onClick={() => setFillJob(undefined)}>关闭</button>
                  </>
                    : <button type="button" className="btn small" disabled={fillBusy} onClick={() => void updateFillTask(false)}>取消生成</button>}
            </div>
          )}
          {error && <span className="error-line" role="alert">{error}</span>}
          <button type="button" className="retouch-fill-btn btn" aria-haspopup="dialog"
            disabled={!engineReady || waitingFill || Boolean(fillJob) || busy}
            onClick={requestFillSource}>
            <IconImageTool tool="brush" size={16} />创成式填充
          </button>
          <button
            type="button"
            className="retouch-save-btn"
            disabled={!engineReady || busy || waitingFill || Boolean(fillPlacement) || fillBusy}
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
        {fillPlacement && <button type="button" autoFocus className="retouch-fill-placement" onClick={placeFill}
          aria-label="置入填充图层，按回车置入中央"
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              setFillPlacement(undefined)
            }
          }} />}
      </div>

      {active && fillSource && <CanvasSmartEdit sourceUrl={fillSource.url} documentFill onSubmit={submitFill}
        preferred={{ providerId: preferredProviderId, model: preferredModel }}
        onClose={() => { setFillSource(undefined); fillSnapshotPath.current = undefined }} />}

    </div>
  )
}
