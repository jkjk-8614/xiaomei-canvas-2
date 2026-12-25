import { videoBrief } from '../video/canvasVideoAnalysis'
import type { Progress } from '../workflow/canvasWorkflowRun'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { api } from '../../../api'
import type { Node } from '@xyflow/react'
import type { CanvasRequest } from './canvasMcpTools'
import { useCodexImages } from './CanvasCodexImages'
import { needsPrediction, predictionContext, predictionText } from './codexPrediction'
import {
  type CodexModel, cachedModels, effortNames, effortHints, type Message, predictionKey,
  type Prediction, type Chat, type Snapshot, type PanelEvent, writes, save, type History,
  modelCacheKey, actions, conversationContext,
} from './codexSession'
import type { CanvasCodex } from './CanvasCodex'

type SourceProps = Parameters<typeof CanvasCodex>[0]

interface Inputs {
  selectedImages: SourceProps['selectedImages']
  id: SourceProps['id']
  runWorkflow: SourceProps['runWorkflow']
  handle: SourceProps['handle']
  run: SourceProps['run']
}

export function useCanvasCodexState({ selectedImages, id, runWorkflow, handle, run }: Inputs) {

  const heading = useId()
  const panelId = useId()
  const pickerId = useId()
  const effortSliderId = useId()

  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const pickerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const follow = useRef(true)
  const session = useRef('')
  const [host, setHost] = useState<HTMLElement | null>(null)
  const attachments = useCodexImages(host ? selectedImages : [])
  const [ready, setReady] = useState(false)
  const [models, setModels] = useState<CodexModel[]>(cachedModels)
  const [modelsLoading, setModelsLoading] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerMode, setPickerMode] = useState<'effort' | 'model'>('effort')

  const preferenceKey = 'xm.codex.model.' + id
  const [choice, setChoice] = useState(() => localStorage.getItem(preferenceKey) || '')
  const [preferred, level] = choice.split('|')
  const model = models.find(m => m.model === preferred) ?? models.find(m => m.default) ?? models[0]
  const levels = model?.levels ?? []
  const effort = model && levels.includes(level) ? level : model?.effort
  const effortIndex = effort ? Math.max(0, levels.indexOf(effort)) : 0
  const maxEffortIndex = Math.max(0, levels.length - 1)
  const effortRatio = maxEffortIndex > 0 ? effortIndex / maxEffortIndex : 0
  const effortLabel = effort ? (effortNames[effort] ?? effort) : '默认'
  const effortHint = effort ? (effortHints[effort] ?? '滑动调节模型思考深度') : '使用默认推理档位'
  const isFastestEffort = levels.length > 1 && effortIndex === 0

  function choose(name: string, strength = '') {
    const value = name + '|' + strength
    setChoice(value)
    localStorage.setItem(preferenceKey, value)
  }

  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [atEnd, setAtEnd] = useState(false)
  const [composing, setComposing] = useState(false)
  const [predicting, setPredicting] = useState(() => localStorage.getItem(predictionKey) !== 'off')
  const [dismissed, setDismissed] = useState<string[]>()
  const [candidates, setCandidates] = useState<Prediction[]>([])
  const forecast = useRef<{ id: string; resolve: (text: string, partial?: boolean) => void } | null>(null)
  const hintId = useId()
  const [active, setActive] = useState('')
  const [chats, setChats] = useState<Chat[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [saveError, setSaveError] = useState('')
  const snapshot = useRef<Snapshot | null>(null)
  const restored = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const connected = useRef(false)
  const [pending, setPending] = useState<Node[]>()
  const sentImages = useRef<typeof attachments.origins>([])
  const activeTurn = useRef<{ selected: string[]; outcome: 'pending' | 'done' | 'error' | 'closed' } | null>(null)
  const [whole,setWhole] = useState(false)
  const [progress,setProgress] = useState<Progress>()
  const workflowState = useRef<Progress | undefined>(undefined)
  const execution = useRef<AbortController | undefined>(undefined)
  function startWorkflow(batch: Node[]) {
    if (execution.current) return
    const controller = new AbortController()
    execution.current = controller
    const report = (value:Progress)=>{
      if (execution.current !== controller) return
      workflowState.current = value
      setProgress(value)
    }
    void runWorkflow(batch,controller.signal,report)
      .catch(error=>report({status:'failed',message:String(error),completed:[]}))
      .finally(()=>{ if (execution.current===controller) execution.current=undefined })
  }
  const runsApproved = useRef(false)
  const current = useRef({ handle, run, pending })
  useLayoutEffect(() => { current.current = { handle, run, pending } })

  const closePicker = useCallback(() => {
    setPickerMode('effort')
    setPickerOpen(false)
  }, [])

  const isPickerOpen = pickerOpen && !busy && !historyOpen && !!host
  const { thumbnails } = attachments
  const imageCount = thumbnails.length
  const canPredict = predicting && !attachments.hasVideo && ready && !attachments.blocked && (!draft || atEnd) && dismissed !== thumbnails && !composing && !busy && !historyOpen
    && !isPickerOpen && !error && draft.length <= 256 && !/[\n\r\t]/.test(draft)
    && (draft ? !!draft.trim() : imageCount > 0 || messages.at(-1)?.from === 'assistant')
  const modelName = model?.model
  const fastEffort = levels[0]
  const cached = candidates.find(item => item.messages === messages && item.model === modelName && (
    item.thumbnails === thumbnails || (!item.partial && item.text && item.thumbnails.length === imageCount
      && thumbnails.every((image, i) => image === item.thumbnails[i]))
  ))
  const matches = cached && (cached.partial ? draft === cached.draft : draft.startsWith(cached.draft)) && cached.text.startsWith(draft)
  const suffix = canPredict && matches ? cached.text.slice(draft.length) : ''
  const waiting = canPredict && needsPrediction(cached, draft, imageCount > 0)
  const noSuggestion = canPredict && cached?.draft === draft && !cached.partial && !cached.text

  useEffect(() => {
    if (!waiting) return
    const key = session.current
    const predictionId = crypto.randomUUID()
    function complete(text: string, partial = false) {
      if (forecast.current?.id !== predictionId) return
      if (!partial) forecast.current = null
      const result = { messages, model: modelName, thumbnails, draft, partial, text: predictionText(text, draft) }
      // Keep a few completed suggestions when switching between images in this turn.
      setCandidates(old => [result, ...old.filter(item => item.messages === messages && item.model === modelName
        && !item.partial && item.text && item.thumbnails !== thumbnails).slice(0, 3)])
    }
    const timeout = window.setTimeout(() => complete(''), 40000)
    const debounce = window.setTimeout(() => {
      forecast.current = { id: predictionId, resolve: complete }
      const channel = new Channel<PanelEvent>(event => {
        if (event.type === 'prediction' && event.id === predictionId) complete(event.text ?? '', event.partial)
      })
      const history = predictionContext(messages)
      void invoke('canvas_codex_send', {
        id: key, canvasId: id, chatId: active, action: 'predict', predictionId, channel,
        text: draft, history, model: modelName, effort: fastEffort,
        refresh: false, images: thumbnails,
      }).catch(() => complete(''))
    }, draft ? 320 : imageCount ? 120 : 50)
    return () => {
      window.clearTimeout(timeout)
      window.clearTimeout(debounce)
      if (forecast.current?.id !== predictionId) return
      forecast.current = null
      if (key !== session.current) return
      void invoke('canvas_codex_send', {
        id: key, canvasId: id, chatId: active, action: 'cancelPrediction', predictionId,
        channel: new Channel<PanelEvent>(() => {}), text: '', history: [], refresh: false, images: [],
      }).catch(() => {})
    }
  }, [waiting, draft, messages, thumbnails, imageCount, modelName, fastEffort, id, active])

  function updateCaret(el: HTMLTextAreaElement) {
    setAtEnd(el === document.activeElement && el.selectionStart === el.value.length)
  }

  useEffect(() => {
    if (!isPickerOpen) return
    // Capture before the canvas or sidebar stops pointer propagation.
    const dismissOutside = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Node && !pickerRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
        closePicker()
      }
    }
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      closePicker()
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    document.addEventListener('keydown', dismissOnEscape, true)
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true)
      document.removeEventListener('keydown', dismissOnEscape, true)
    }
  }, [isPickerOpen, closePicker])

  function panelRequest(action: 'warm' | 'models' | 'send', chatId: string, text = '', history: Message[] = [], refresh = false, images: string[] = []) {
    const key = session.current
    // Tauri closes each invocation's channel on drop. Keep the warm-up listener independent.
    const channel = new Channel<PanelEvent>(event => { if (session.current === key) receive(event) })
    if (refresh || action === 'models') setModelsLoading(true)
    return invoke('canvas_codex_send', {
      id: key, canvasId: id, chatId, action, refresh, text, history, images, channel, model: model?.model, effort,
    })
  }

  function loadModels() {
    const key = session.current
    void panelRequest('models', active).catch(() => {
      if (session.current === key) setModelsLoading(false)
    })
  }

  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(168, Math.max(54, el.scrollHeight))}px`
  }, [draft, host, historyOpen])

  useLayoutEffect(() => {
    if (follow.current && list.current) list.current.scrollTop = list.current.scrollHeight
  }, [messages, busy, error])
  useLayoutEffect(() => {
    if (host && ready && !historyOpen) {
      input.current?.focus()
      if (list.current) list.current.scrollTop = list.current.scrollHeight
    }
  }, [host, ready, historyOpen])
  function flush() {
    window.clearTimeout(timer.current)
    const data = snapshot.current
    if (!data) return writes
    snapshot.current = null
    return save(data).then(() => setSaveError(''), e => {
      if (!snapshot.current) snapshot.current = data
      setSaveError('对话保存失败，' + String(e))
      throw e
    })
  }
  function persist() { void flush().catch(() => {}) }
  useLayoutEffect(() => {
    if (!active) return
    if (restored.current) {
      restored.current = false
      return
    }
    const firstChange = !snapshot.current
    snapshot.current = { canvasId: id, chatId: active, messages, draft }
    if (!busy && !draft) persist()
    else if (firstChange) timer.current = window.setTimeout(persist, 400)
  }, [id, active, messages, draft, busy])
  function stop() {
    execution.current?.abort()
    workflowState.current = undefined
    sentImages.current = []
    activeTurn.current = null
    runsApproved.current = false
    const sessionId = session.current
    session.current = ''
    if (sessionId) void invoke('canvas_mcp_stop', { id: sessionId }).catch(() => {})
  }
  useLayoutEffect(() => () => { persist(); stop() }, [])
  function close() {
    setDeleteError('')
    setDeleting(false)
    closePicker()
    persist()
    stop()
    attachments.reset()
    setActive('')
    setHistoryOpen(false)
    setDismissed(undefined)
    setCandidates([])
    setDraft('')
    setHost(null)
    setReady(false)
    setBusy(false)
    setError('')
    setMessages([])
    setPending(undefined)
    setProgress(undefined)
  }

  function restoreChat(data: History) {
    sentImages.current = []
    activeTurn.current = null
    runsApproved.current = false
    restored.current = true
    attachments.reset()
    setActive(data.active)
    setChats(data.chats)
    setMessages(data.messages)
    setDismissed(undefined)
    setCandidates([])
    setDraft(data.draft)
    follow.current = true
  }

  async function deleteChat(chatId: string, title: string) {
    if (busy || !ready || deleting || !window.confirm(`删除对话「${title}」？消息和草稿将无法恢复。`)) return
    const key = session.current
    setDeleting(true)
    setDeleteError('')
    try {
      await flush()
      if (session.current !== key) return
      const data = await invoke<History>('canvas_codex_delete_chat', { canvasId: id, chatId, active })
      if (session.current !== key) return
      if (data.active === active) {
        setChats(data.chats)
        return
      }
      restoreChat(data)
      setHistoryOpen(false)
      setError('')
      connected.current = false
      await panelRequest('warm', data.active).catch(e => {
        if (session.current === key) setError(String(e))
      })
    } catch (e) {
      if (session.current === key) setDeleteError('删除失败，' + String(e))
    } finally {
      if (session.current === key) setDeleting(false)
    }
  }

  async function start(select?: string, create = false) {
    setDeleteError('')
    closePicker()
    setReady(false)
    setHistoryOpen(false)
    const reuse = ready && !!session.current
    if (!reuse) stop()
    connected.current = false
    const key = reuse ? session.current : crypto.randomUUID()
    session.current = key
    setError('')
    const channel = new Channel<CanvasRequest>(async request => {
      if (session.current !== key) return
      let result
      try {
        if (request.args.includeWebImage || request.args.providerId === 'doubao_web') {
          const web = await api.doubaoOptions('image')
          if (web) request.webImage = {
            models:web.models.filter(m => !m.locked && /^Seedream \d+\.\d+(?: (?:Flash|Mini|Fast|Pro))?$/.test(m.name)).map(m => m.name),
            ratios:web.ratios.filter(r => /^(自动|\d{1,2}:\d{1,2})$/.test(r)),
          }
        }
        const dispatch = request.args.dispatchModel
        const query = request.name === 'get_canvas' && request.args.includeDispatchModels
        const dispatchModels = query || (dispatch && dispatch !== 'auto') ? await api.doubaoDispatchModels() : undefined
        if (session.current !== key) return
        if (dispatch && dispatch !== 'auto' && !dispatchModels?.some(m => m.id === dispatch)) throw Error('当前账号没有该豆包调度模型')
        if (execution.current && request.name !== 'get_canvas') throw Error('整套工作流正在执行，请等待完成或停止工作流')
        if (current.current.pending && request.name !== 'get_canvas') throw Error('请先处理画布上的运行请求')
        const data = current.current.handle(request, (batch,workflow=false) => {
          if (workflow) runsApproved.current = false
          setWhole(workflow)
          if (!workflow && runsApproved.current) {
            batch.forEach(current.current.run)
            return 'dispatched'
          }
          current.current.pending = batch
          setPending(batch)
          if (!dialog.current?.open) dialog.current?.showModal()
          return 'awaiting_user_confirmation'
        })
        result = request.name === 'get_canvas'
          ? { data: { ...(data as object), workflowRun:workflowState.current, dispatchModels, attachments: sentImages.current, awaitingConfirmation: current.current.pending?.map(n => n.id) ?? [] } }
          : { data }
      } catch (e) { result = { error: String(e) } }
      void invoke('canvas_mcp_reply', { requestId: request.requestId, result }).catch(e => setError(String(e)))
    })
    try {
      await flush()
      if (session.current !== key) return
      const data = await invoke<History>('canvas_codex_history', { canvasId: id, select, create })
      if (session.current !== key) return
      restoreChat(data)
      if (!reuse) await invoke('canvas_mcp_start', { id: key, channel })
      if (session.current === key) {
        await panelRequest('warm', data.active, '', [], !reuse)
      }
      if (session.current === key) setReady(true)
      else await invoke('canvas_mcp_stop', { id: key })
    } catch (e) { if (session.current === key) setError(String(e)) }
  }

  function receive(event: PanelEvent) {
    if (event.type === 'prediction') {
      const request = forecast.current
      if (request && request.id === event.id) {
        request.resolve(event.text ?? '', event.partial)
      }
      return
    }
    if (event.type === 'models') {
      setModelsLoading(false)
      if (event.models?.length) {
        setModels(event.models)
        try { localStorage.setItem(modelCacheKey, JSON.stringify(event.models)) } catch { /* storage full */ }
      }
      return
    }
    if (event.type === 'closed') {
      runsApproved.current = false
      connected.current = false
      attachments.resetSent()
      setModelsLoading(false)
    }
    const text = event.text ?? ''
    if (event.type === 'done' || event.type === 'closed' || event.type === 'error') {
      setBusy(false)
      const turn = activeTurn.current
      if (turn) {
        turn.outcome = event.type
        activeTurn.current = null
      }
      if (event.type === 'error') {
        if (turn) attachments.unmarkSent(turn.selected)
        setError(text)
      }
      else if (text) setMessages(prev => [...prev, { from: 'tool', id: crypto.randomUUID(), text }])
      else if (event.type === 'closed') {
        setError(prev => prev || '连接已关闭，下次发送时将恢复对话。')
      }
      return
    }
    const itemId = event.id || crypto.randomUUID()
    setMessages(prev => {
      if (event.type === 'tool') {
        return [...prev, {
          from: 'tool',
          id: itemId,
          text: (event.success ? '✓ ' : '未完成 · ') + (actions[text] || text) + (event.detail ? ' · ' + event.detail : ''),
        }]
      }
      const old = prev.find(m => m.id === itemId)
      if (!old) return [...prev, { from: 'assistant', id: itemId, text }]
      return prev.map(m => m !== old ? m : { ...m, text: event.type === 'delta' ? m.text + text : text })
    })
  }
  async function send() {
    const images = attachments.urls
    const text = draft.trim() || (attachments.hasVideo ? videoBrief : images.length ? '请描述图片内容。' : '')
    if (!text || !ready || busy || attachments.blocked) return
    input.current?.focus()
    closePicker()
    const key = session.current
    follow.current = true
    setError('')
    setBusy(true)
    setDismissed(undefined)
    setCandidates([])
    setDraft('')
    const messageText = images.length ? (attachments.hasVideo ? '［含视频采样图 × ' : '［图片 × ') + images.length + '］\n' + text : text
    setMessages(prev => [...prev, { from: 'user', id: crypto.randomUUID(), text: messageText }])
    const history = connected.current ? [] : conversationContext(messages)
    connected.current = true
    const sentBatch = attachments.snapshot()
    const turn = { selected: sentBatch.selected, outcome: 'pending' as 'pending' | 'done' | 'error' | 'closed' }
    activeTurn.current = turn
    try {
      sentImages.current = attachments.origins
      await panelRequest('send', active, [text,...attachments.notes].join('\n\n'), history, false, images)
      if (session.current === key) {
        attachments.clearPasted(sentBatch.pasted)
        if (turn.outcome !== 'error' && turn.outcome !== 'closed') {
          attachments.markSent(sentBatch.selected)
        }
      }
    }
    catch (e) {
      if (activeTurn.current === turn) activeTurn.current = null
      if (session.current !== key) return
      connected.current = false
      setError(String(e))
      setBusy(false)
      setDraft(prev => prev || text)
    }
  }

  function trackScroll(el: HTMLDivElement) {
    follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
  }

  function approvePending() {
    if (!current.current.pending) return false
    runsApproved.current = !whole
    current.current.pending = undefined
    return true
  }

  return {
    model, levels, choose, effortIndex, effortRatio, maxEffortIndex, host, panelId, close, setHost,
    start, deleting, setHistoryOpen, ready, busy, progress, historyOpen, closePicker, chats, execution,
    setProgress, saveError, persist, deleteError, active, messages, draft, deleteChat, list, trackScroll,
    setDraft, input, error, attachments, suffix, hintId, cached, updateCaret, setAtEnd, setComposing,
    setDismissed, composing, thumbnails, send, triggerRef, isPickerOpen, pickerId, effortLabel,
    setPickerOpen, modelsLoading, pickerRef, pickerMode, isFastestEffort, setPickerMode, loadModels,
    effortSliderId, effortHint, models, effort, session, setError, noSuggestion, setCandidates, waiting,
    predicting, setPredicting, dialog, heading, setPending, whole, pending, approvePending,
    startWorkflow,
  }
}
