import { videoBrief } from './canvasVideoAnalysis'
import { workflowLabel, type Progress, type RunWorkflow } from './canvasWorkflowRun'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Channel, invoke } from '@tauri-apps/api/core'
import { api } from '../api'
import { IconTrash } from '../components/NavIcons'
import type { Node } from '@xyflow/react'
import type { CanvasRequest, RequestNodeRun } from './canvasMcpTools'
import { useCodexImages, type CodexImageSelection } from './CanvasCodexImages'
import { predictionContext, predictionText } from './codexPrediction'
import './CanvasCodex.css'
import codexIcon from './codex.svg'

type CodexModel = { model: string; name: string; default: boolean; effort: string; levels: string[] }

const effortNames: Record<string, string> = {
  none: '关闭',
  minimal: '极低',
  low: '低',
  medium: '中',
  high: '高',
  xhigh: '超高',
  max: '最高',
  ultra: '极致',
  persistent: '持续',
}

const effortHints: Record<string, string> = {
  none: '跳过深度推理，直接响应',
  minimal: '极速轻度思考，适合简单操作',
  low: '快速响应，轻度规划',
  medium: '均衡速度与思考深度',
  high: '深度分析与多步画布编排',
  xhigh: '复杂任务充分推理',
  max: '最大推理深度，适合疑难任务',
  ultra: '极致推演，耗时较长',
  persistent: '持续深入探索与校验',
}

interface Props {
  selectedImages: CodexImageSelection[]
  id: string
  title: string
  handle: (request: CanvasRequest, confirm: RequestNodeRun) => unknown
  run: (node: Node) => void
  runWorkflow: RunWorkflow
}

const modelCacheKey = 'xm.codex.models.v1'
function cachedModels(): CodexModel[] {
  try {
    const list = JSON.parse(localStorage.getItem(modelCacheKey) || '[]')
    return Array.isArray(list) && list.every(m => typeof m?.model === 'string' &&
      typeof m.name === 'string' && Array.isArray(m.levels) && typeof m.effort === 'string') ? list : []
  } catch { return [] }
}

interface PanelEvent {
  partial?: boolean
  models?: CodexModel[]
  type: 'models' | 'delta' | 'message' | 'tool' | 'done' | 'closed' | 'error' | 'prediction'
  id?: string
  text?: string
  success?: boolean
  detail?: string
}
type Message = { id: string; from: 'user' | 'assistant' | 'tool'; text: string }
type Prediction = { messages: Message[]; model?: string; thumbnails: string[]; draft: string; text: string; partial: boolean }
type Chat = { id: string; title: string; updated: number }
type History = { active: string; chats: Chat[]; messages: Message[]; draft: string }
type Snapshot = { canvasId: string; chatId: string; messages: Message[]; draft: string }

// On remount, wait for the previous editor's final write before reading.
let writes = Promise.resolve()
function save(snapshot: Snapshot) {
  const result = writes.then(() => invoke<void>('canvas_codex_save', snapshot))
  writes = result.catch(() => {})
  return result
}

function conversationContext(messages: Message[]) {
  const context: Message[] = []
  let remaining = 48000
  for (let i = messages.length - 1; i >= 0 && remaining > 0; i--) {
    const message = messages[i]
    if (message.from === 'tool') continue
    const chars = [...message.text]
    context.push({ ...message, text: chars.slice(-remaining).join('') })
    remaining -= chars.length
  }
  return context.reverse()
}

const actions: Record<string, string> = {
  get_canvas: '读取画布',
  create_node: '创建节点',
  plan_video: '编排视频工作流',
  plan_commerce: '编排电商工作流',
  update_node: '编辑节点',
  connect_nodes: '连接节点',
  run_nodes: '请求批量运行',
  run_node: '请求运行节点',
}

const suggestions = ['总结当前画布', '整理选中节点的排版', '创建提示词节点并连接到生图节点']
const predictionKey = 'xm.codex.prediction'

function IconPlus() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

function IconHistory() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 4v6h6" />
      <path d="M3.51 15a9 9 0 1 0 2.13-9.36L3 10" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}

function IconClose() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

function IconBolt() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13 2 4.5 13.5h6.5L10 22l9.5-11.5H13L13 2Z" />
    </svg>
  )
}

function IconRefresh() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  )
}

function IconChevronRight() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}

function IconChevronLeft() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m15 6-6 6 6 6" />
    </svg>
  )
}

function IconChevronDown() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

function IconCheck() {
  return (
    <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

function IconArrowUp() {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </svg>
  )
}

function IconStop() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="currentColor">
      <rect x="5" y="5" width="14" height="14" rx="3" />
    </svg>
  )
}

function IconArrowRightSmall() {
  return (
    <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  )
}

function IconToolCheck() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  )
}

function IconToolAlert() {
  return (
    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5" />
      <circle cx="12" cy="16.5" r="0.6" fill="currentColor" />
    </svg>
  )
}

export function CanvasCodex({ id, title, handle, run, runWorkflow, selectedImages }: Props) {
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
  const waiting = canPredict && (cached?.partial || (!matches && cached?.draft !== draft))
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
    attachments.clear()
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
    runsApproved.current = false
    restored.current = true
    attachments.clear()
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
      setModelsLoading(false)
    }
    const text = event.text ?? ''
    if (event.type === 'done' || event.type === 'closed' || event.type === 'error') {
      setBusy(false)
      if (event.type === 'error') setError(text)
      else if (text) setMessages(prev => [...prev, { from: 'tool', id: crypto.randomUUID(), text }])
      else if (event.type === 'closed') {
        connected.current = false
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
    try {
      sentImages.current = attachments.origins
      await panelRequest('send', active, [text,...attachments.notes].join('\n\n'), history, false, images)
      if (session.current === key) attachments.clear()
    }
    catch (e) {
      if (session.current !== key) return
      connected.current = false
      setError(String(e))
      setBusy(false)
      setDraft(prev => prev || text)
    }
  }

  function handleEffortChange(nextIndex: number) {
    if (!model || !levels.length) return
    const clamped = Math.max(0, Math.min(levels.length - 1, nextIndex))
    choose(model.model, levels[clamped])
  }

  function handleFastestToggle() {
    if (!model || levels.length <= 1) return
    if (effortIndex === 0) {
      const defaultIdx = Math.max(0, levels.indexOf(model.effort))
      choose(model.model, levels[defaultIdx > 0 ? defaultIdx : 1])
    } else {
      choose(model.model, levels[0])
    }
  }

  const sliderStyle = {
    '--slider-ratio': String(effortRatio),
    '--attr-min': '0',
    '--attr-max': String(Math.max(1, maxEffortIndex)),
    '--control-value': String(effortIndex),
  } as CSSProperties

  return <>
    <button type="button" className={'top-pill-btn' + (host ? ' primary-tint' : '')}
      aria-expanded={!!host} aria-controls={host ? panelId : undefined}
      title={host ? '关闭对话并断开 MCP' : '打开 Codex 并启用当前画布 MCP'}
      onClick={event => {
        if (host) return close()
        setHost(event.currentTarget.closest('.canvas-fullscreen'))
        void start()
      }}>
      <img src={codexIcon} width="17" height="17" alt="" />{host ? 'Codex' : '连接 MCP'}
    </button>
    {host && createPortal(<aside id={panelId} className="xm-codex-panel" aria-label="Codex 对话"
      onKeyDown={event => {
        if (event.key === 'Escape') {
          if (!deleting) setHistoryOpen(false)
        }
        event.stopPropagation()
      }} onPointerDown={event => event.stopPropagation()}>
      <header className="xm-codex-head">
        <span className="xm-codex-avatar">
          <img src={codexIcon} width="26" height="26" alt="" />
        </span>
        <div className="xm-codex-head-meta">
          <div className="xm-codex-head-title">
            <strong>Codex</strong>
            <span className={'xm-codex-status-dot' + (ready ? ' is-ready' : '')} aria-hidden="true" title={ready ? '画布 MCP 已就绪' : '正在连接画布'} />
          </div>
          <small title={title}>{title}</small>
        </div>
        <button type="button" className="xm-codex-icon-btn" aria-label="关闭对话并断开 MCP" title="关闭对话并断开 MCP" onClick={close}>
          <IconClose />
        </button>
      </header>

      <nav className="xm-codex-nav" aria-label="管理对话">
        <button type="button" disabled={busy || !ready || deleting || progress?.status==='running'} onClick={() => void start(undefined, true)}>
          <IconPlus />
          <span>新建对话</span>
        </button>
        <button type="button" disabled={busy || !ready || deleting || progress?.status==='running'} aria-expanded={historyOpen}
          aria-controls={panelId + '-chats'} onClick={() => {
            if (!historyOpen) closePicker()
            setHistoryOpen(open => !open)
          }}>
          <IconHistory />
          <span>历史记录</span>
          {chats.length > 1 && <em className="xm-codex-count">{chats.length}</em>}
        </button>
      </nav>

      {progress && <div className="xm-workflow-progress" role="status" data-status={progress.status}>
        <span>{progress.message}</span>
        {progress.status==='running'
          ? <button type="button" onClick={()=>execution.current?.abort()}>停止工作流</button>
          : <button type="button" aria-label="收起工作流结果" onClick={()=>setProgress(undefined)}>×</button>}
      </div>}
      {saveError && (
        <div className="xm-codex-banner-alert" role="alert">
          <span>{saveError}</span>
          <button type="button" onClick={persist}>重试</button>
        </div>
      )}

      <div hidden={!historyOpen} id={panelId + '-chats'} className="xm-codex-chats">
        {deleteError && <div className="xm-codex-banner-alert" role="alert">{deleteError}</div>}
        {chats.map(chat => {
          const selected = chat.id === active
          const label = selected ? messages.find(m => m.from === 'user')?.text || draft : chat.title
          const title = label?.trim().slice(0, 48) || '新对话'
          return (
            <div className="xm-codex-chat-row" key={chat.id}>
              <button type="button" disabled={deleting} className="xm-codex-chat-item" aria-current={selected ? 'true' : undefined}
                onClick={() => selected ? setHistoryOpen(false) : void start(chat.id)}>
                <div className="xm-codex-chat-item-top">
                  <span className="xm-codex-chat-dot" aria-hidden="true" />
                  <strong>{title}</strong>
                </div>
                <small>{selected ? '当前对话' : new Date(chat.updated).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })}</small>
              </button>
              {(!selected || messages.length > 0 || draft) && (
                <button type="button" className="xm-codex-chat-delete" disabled={deleting || busy || !ready}
                  title="删除对话" aria-label="删除对话" onClick={() => void deleteChat(chat.id, title)}>
                  <IconTrash size={16} />
                </button>
              )}
            </div>
          )
        })}
      </div>

      <div hidden={historyOpen} ref={list} className="xm-codex-history" role="log" aria-label="对话记录" tabIndex={0}
        onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
        {!messages.length && (
          <section className="xm-codex-empty">
            <h2>想在画布上做什么？</h2>
            <p>可以先选中右侧节点，再告诉我怎么改。</p>
            <div className="xm-codex-suggestions">
              {suggestions.map(s => (
                <button key={s} type="button" className="xm-codex-suggestion" onClick={() => { setDraft(s); input.current?.focus() }}>
                  <span>{s}</span>
                  <span className="xm-codex-suggestion-arrow" aria-hidden="true"><IconArrowRightSmall /></span>
                </button>
              ))}
            </div>
          </section>
        )}
        {messages.map(m => {
          if (m.from === 'tool') {
            const ok = m.text.startsWith('✓ ')
            const cleanText = ok ? m.text.slice(2) : m.text
            return (
              <div key={m.id} data-from="tool" className={ok ? 'is-ok' : 'is-warn'}>
                <span className="xm-codex-tool-icon" aria-hidden="true">
                  {ok ? <IconToolCheck /> : <IconToolAlert />}
                </span>
                <span>{cleanText}</span>
              </div>
            )
          }
          return <div key={m.id} data-from={m.from}>{m.text}</div>
        })}
        {busy && (
          <div className="xm-codex-thinking" role="status">
            <span className="xm-codex-thinking-dot" aria-hidden="true" />
            <span>Codex 正在处理…</span>
          </div>
        )}
        {error && (
          <div className="xm-codex-inline-alert" role="alert">
            <span>{error}</span>
            {!ready && <button type="button" onClick={() => void start()}>重新连接</button>}
          </div>
        )}
      </div>

      <footer className="xm-codex-footer" hidden={historyOpen}>
        <div className="xm-codex-composer">
          {attachments.tray}
          <div className="xm-codex-editor">
            {suffix && <div className="xm-codex-prediction" id={hintId}>
              <span aria-hidden="true">{draft}</span>{suffix}{!cached?.partial && <kbd title="按 Tab 补全，Esc 忽略">Tab</kbd>}
            </div>}
            <textarea
              onPaste={attachments.paste}
              ref={input}
              rows={2}
              disabled={!ready}
              value={draft}
              maxLength={16000}
              aria-label="发消息给 Codex"
              aria-describedby={suffix ? hintId : undefined}
              placeholder={suffix ? '' : '输入消息、粘贴图片，或选中画布图片和视频…'}
              onFocus={e => updateCaret(e.currentTarget)}
              onBlur={() => { setAtEnd(false); setComposing(false) }}
              onSelect={e => updateCaret(e.currentTarget)}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={() => setComposing(false)}
              onChange={e => {
                setDismissed(undefined)
                updateCaret(e.currentTarget)
                setDraft(e.target.value)
              }}
              onKeyDown={e => {
                if (composing || e.nativeEvent.isComposing || e.keyCode === 229) return
                if (suffix && e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  setDismissed(thumbnails)
                } else if (suffix && !cached?.partial && e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.metaKey && !e.ctrlKey
                  && e.currentTarget.selectionStart === draft.length) {
                  e.preventDefault()
                  setDismissed(thumbnails)
                  setDraft(draft + suffix)
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
          </div>
          <div className="xm-codex-composer-bar">
            <button
              ref={triggerRef}
              type="button"
              className={'xm-codex-picker-trigger' + (isPickerOpen ? ' is-open' : '')}
              aria-expanded={isPickerOpen}
              aria-controls={pickerId}
              disabled={busy}
              title={model ? `${model.name} · 推理：${effortLabel}` : '选择 Codex 模型与推理强度'}
              onClick={() => isPickerOpen ? closePicker() : setPickerOpen(true)}
            >
              <span className="xm-codex-picker-model">
                {model?.name || (modelsLoading ? '加载模型…' : '默认模型')}
              </span>
              {model && levels.length > 0 && (
                <span className="xm-codex-picker-effort">{effortLabel}</span>
              )}
              <span className="xm-codex-picker-chevron" aria-hidden="true">
                <IconChevronDown />
              </span>
            </button>

            <div
              ref={pickerRef}
              id={pickerId}
              hidden={!isPickerOpen}
              className="xm-codex-picker-popover"
              aria-label="模型与推理强度设置"
            >
              {pickerMode === 'effort' ? (
                <div className="xm-codex-picker-effort-view">
                  <div className="xm-codex-picker-top">
                    <button
                      type="button"
                      className={'xm-codex-picker-action' + (isFastestEffort ? ' is-active' : '')}
                      disabled={!model || levels.length <= 1 || busy}
                      aria-pressed={isFastestEffort}
                      aria-label={isFastestEffort ? '恢复默认推理档位' : '切到最快档位'}
                      title={isFastestEffort ? '已是最快档，点击恢复默认档位' : '一键切到最快响应（最低推理）'}
                      onClick={handleFastestToggle}
                    >
                      <IconBolt />
                    </button>

                    <div className="xm-codex-picker-summary">
                      <strong className="xm-codex-picker-level">{effortLabel}</strong>
                      <button
                        type="button"
                        className="xm-codex-model-switch"
                        disabled={busy}
                        onClick={() => setPickerMode('model')}
                      >
                        <span>{model?.name || (modelsLoading ? '正在加载模型…' : '选择模型')}</span>
                        <IconChevronRight />
                      </button>
                    </div>

                    <button
                      type="button"
                      className={'xm-codex-picker-action' + (modelsLoading ? ' is-spinning' : '')}
                      disabled={modelsLoading || busy}
                      aria-label="刷新可用模型列表"
                      title="刷新可用模型列表"
                      onClick={() => loadModels()}
                    >
                      <IconRefresh />
                    </button>
                  </div>

                  {levels.length > 1 ? (
                    <div className="xm-codex-slider-block">
                      <label className="xm-codex-sr-only" htmlFor={effortSliderId}>
                        推理强度
                      </label>
                      <div className="xm-codex-slider-shell" style={sliderStyle}>
                        <div className="xm-codex-slider-track" aria-hidden="true">
                          <div className="xm-codex-slider-fill" />
                          <div className="xm-codex-slider-dots">
                            {levels.map((lv, index) => {
                              const pos = maxEffortIndex > 0 ? index / maxEffortIndex : 0
                              const passed = index < effortIndex
                              const currentDot = index === effortIndex
                              return (
                                <span
                                  key={lv}
                                  className={
                                    'xm-codex-slider-dot' +
                                    (passed ? ' is-passed' : '') +
                                    (currentDot ? ' is-current' : '')
                                  }
                                  style={{ '--dot-pos': String(pos) } as CSSProperties}
                                />
                              )
                            })}
                          </div>
                        </div>
                        <input
                          id={effortSliderId}
                          type="range"
                          className="xm-codex-slider-input"
                          min={0}
                          max={maxEffortIndex}
                          step={1}
                          value={effortIndex}
                          disabled={busy}
                          aria-valuetext={`推理强度 ${effortLabel}，${effortHint}`}
                          onChange={e => handleEffortChange(Number(e.target.value))}
                        />
                      </div>
                      <div className="xm-codex-slider-scale">
                        <button
                          type="button"
                          className="xm-codex-scale-end"
                          disabled={busy || effortIndex === 0}
                          onClick={() => handleEffortChange(0)}
                        >
                          {effortNames[levels[0]] ?? levels[0]}
                        </button>
                        <span className="xm-codex-slider-hint">{effortHint}</span>
                        <button
                          type="button"
                          className="xm-codex-scale-end"
                          disabled={busy || effortIndex === maxEffortIndex}
                          onClick={() => handleEffortChange(maxEffortIndex)}
                        >
                          {effortNames[levels[maxEffortIndex]] ?? levels[maxEffortIndex]}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="xm-codex-slider-empty">
                      {modelsLoading
                        ? '正在读取 Codex 可用模型…'
                        : model
                          ? '当前模型使用固定推理强度'
                          : '暂未获取到可用模型，可点击右上角刷新'}
                    </div>
                  )}
                </div>
              ) : (
                <div className="xm-codex-picker-model-view">
                  <div className="xm-codex-model-head">
                    <button
                      type="button"
                      className="xm-codex-picker-action"
                      aria-label="返回推理强度滑块"
                      onClick={() => setPickerMode('effort')}
                    >
                      <IconChevronLeft />
                    </button>
                    <strong>选择模型</strong>
                    <button
                      type="button"
                      className={'xm-codex-picker-action' + (modelsLoading ? ' is-spinning' : '')}
                      disabled={modelsLoading || busy}
                      aria-label="刷新可用模型列表"
                      title="刷新可用模型列表"
                      onClick={() => loadModels()}
                    >
                      <IconRefresh />
                    </button>
                  </div>
                  <div className="xm-codex-model-list">
                    {models.length === 0 ? (
                      <div className="xm-codex-slider-empty">
                        {modelsLoading ? '正在加载可用模型…' : '暂无可用模型，请点击右上角刷新'}
                      </div>
                    ) : (
                      models.map(item => {
                        const selected = item.model === model?.model
                        const nextEffort = effort && item.levels.includes(effort) ? effort : item.effort
                        const defaultEffortName = effortNames[item.effort] ?? item.effort
                        return (
                          <button
                            key={item.model}
                            type="button"
                            className={'xm-codex-model-option' + (selected ? ' is-selected' : '')}
                            aria-pressed={selected}
                            onClick={() => {
                              choose(item.model, nextEffort)
                              closePicker()
                              triggerRef.current?.focus()
                            }}
                          >
                            <div className="xm-codex-model-option-main">
                              <div className="xm-codex-model-option-title">
                                <span>{item.name}</span>
                                {item.default && <em className="xm-codex-model-badge">默认</em>}
                              </div>
                              <small>
                                {item.levels.length > 1
                                  ? `${item.levels.length} 档推理 · 默认 ${defaultEffortName}`
                                  : `默认推理：${defaultEffortName || '标准'}`}
                              </small>
                            </div>
                            <span className="xm-codex-model-check" aria-hidden="true">
                              {selected && <IconCheck />}
                            </span>
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {busy ? (
              <button
                type="button"
                className="xm-codex-send-btn is-stop"
                aria-label="停止回复"
                title="停止回复"
                onClick={() => void invoke('canvas_codex_interrupt', { id: session.current }).catch(e => setError(String(e)))}
              >
                <IconStop />
              </button>
            ) : (
              <button
                type="button"
                className="xm-codex-send-btn"
                aria-label="发送"
                title="发送（Enter）"
                disabled={(!draft.trim() && !attachments.urls.length) || !ready || attachments.blocked}
                onClick={() => void send()}
              >
                <IconArrowUp />
              </button>
            )}
          </div>
        </div>
        <small className="xm-codex-foot-note">
          {noSuggestion ? (
            <button type="button" className="xm-codex-retry" onClick={() => {
              setCandidates([])
              input.current?.focus()
            }}>暂无建议，重新预测</button>
          ) : waiting ? '正在预测下一句…' : ready ? '对话保存在本机，生成前需确认。' : '正在连接画布…'}
          <label title="自动将最近对话、草稿和所选图片的缩略图发送给当前模型预测下一句，可能消耗额度">
            <input type="checkbox" checked={predicting} onChange={e => {
              setPredicting(e.target.checked)
              setCandidates([])
              setDismissed(undefined)
              localStorage.setItem(predictionKey, e.target.checked ? 'on' : 'off')
              input.current?.focus()
            }} />AI 预测
          </label>
        </small>
      </footer>

      <dialog ref={dialog} className="canvas-codex" aria-labelledby={heading}
        onClose={() => { if (!dialog.current?.open) setPending(undefined) }}>
        <h2 id={heading}>{whole ? '确认运行整套工作流' : 'Codex 请求运行节点'}</h2>
        {pending && <>
          {whole ? <p>共 {pending.length} 个节点，按依赖顺序自动执行，可能产生费用。仅授权本次工作流，失败后停止后续步骤。缺少方案时会调用分析模型，专家协作与分镜将跳过逐项审阅。</p> :
          <p>将运行{pending.length === 1 ? '「' + String(pending[0].data.title || pending[0].type) + '」' : pending.length + ' 个生图节点'}及所需的上游节点。确认后，本次对话中的后续节点将自动运行，可能产生费用。切换对话或断开连接后需重新确认。</p>}
          <pre>{pending.map((node, i) => (pending.length > 1 ? (i + 1) + '. ' : '') + (whole ? workflowLabel(node) : String(node.data.userPrompt || node.data.extraPrompt || node.data.title || node.type))).join('\n\n')}</pre>
          <footer>
            <button type="button" className="btn" onClick={() => dialog.current?.close()}>取消</button>
            <button type="button" className="btn primary" onClick={() => {
              if (!current.current.pending) return
              runsApproved.current = !whole
              current.current.pending = undefined
              setPending(undefined)
              dialog.current?.close()
              if (whole) startWorkflow(pending)
              else pending.forEach(run)
            }}>确认运行</button>
          </footer>
        </>}
      </dialog>
    </aside>, host)}
  </>
}
