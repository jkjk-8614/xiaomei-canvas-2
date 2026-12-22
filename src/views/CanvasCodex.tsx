import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Channel, invoke } from '@tauri-apps/api/core'
import type { Node } from '@xyflow/react'
import type { CanvasRequest } from './canvasMcpTools'
import './CanvasCodex.css'
import codexIcon from './codex.svg'

type CodexModel = { model: string; name: string; default: boolean; effort: string; levels: string[] }
const effortNames: Record<string, string> = {
  none: '关闭', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '超高',
  max: '最高', ultra: '极致', persistent: '持续',
}

interface Props {
  id: string
  title: string
  handle: (request: CanvasRequest, confirm: (node: Node) => void) => unknown
  run: (node: Node) => void
}

interface PanelEvent {
  type: 'delta' | 'message' | 'tool' | 'done' | 'closed' | 'error'
  id?: string
  text?: string
  success?: boolean
}
type Message = { id: string; from: 'user' | 'assistant' | 'tool'; text: string }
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
  get_canvas: '读取画布', create_node: '创建节点', update_node: '编辑节点',
  connect_nodes: '连接节点', run_node: '请求运行节点',
}
const suggestions = ['总结当前画布', '整理选中节点的排版', '创建提示词节点并连接到生图节点']

export function CanvasCodex({ id, title, handle, run }: Props) {
  const heading = useId()
  const panelId = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const session = useRef('')
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [ready, setReady] = useState(false)
  const [models, setModels] = useState<CodexModel[]>([])
  const preferenceKey = 'xm.codex.model.' + id
  const [choice, setChoice] = useState(() => localStorage.getItem(preferenceKey) || '')
  const [preferred, level] = choice.split('|')
  const model = models.find(m => m.model === preferred) ?? models.find(m => m.default) ?? models[0]
  const effort = model?.levels.includes(level) ? level : model?.effort
  function choose(name: string, strength = '') {
    const value = name + '|' + strength
    setChoice(value)
    localStorage.setItem(preferenceKey, value)
  }
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [active, setActive] = useState('')
  const [chats, setChats] = useState<Chat[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [saveError, setSaveError] = useState('')
  const snapshot = useRef<Snapshot | null>(null)
  const restored = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const connected = useRef(false)
  const [pending, setPending] = useState<Node>()
  const current = useRef({ handle, pending })
  useLayoutEffect(() => { current.current = { handle, pending } })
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
    const id = session.current
    session.current = ''
    if (id) void invoke('canvas_mcp_stop', { id }).catch(() => {})
  }
  useLayoutEffect(() => () => { persist(); stop() }, [])
  function close() {
    persist()
    stop()
    setActive('')
    setHistoryOpen(false)
    setDraft('')
    setHost(null)
    setReady(false)
    setBusy(false)
    setError('')
    setMessages([])
    setPending(undefined)
  }

  async function start(select?: string, create = false) {
    setReady(false)
    setHistoryOpen(false)
    stop()
    connected.current = false
    const key = crypto.randomUUID()
    session.current = key
    setError('')
    const channel = new Channel<CanvasRequest>(request => {
      if (session.current !== key) return
      let result
      try {
        if (current.current.pending && request.name !== 'get_canvas') throw Error('请先处理画布上的运行请求')
        const data = current.current.handle(request, node => {
          current.current.pending = node
          setPending(node)
          if (!dialog.current?.open) dialog.current?.showModal()
        })
        result = { data }
      } catch (e) { result = { error: String(e) } }
      void invoke('canvas_mcp_reply', { requestId: request.requestId, result }).catch(e => setError(String(e)))
    })
    try {
      await flush()
      if (session.current !== key) return
      const data = await invoke<History>('canvas_codex_history', { canvasId: id, select, create })
      if (session.current !== key) return
      restored.current = true
      setActive(data.active)
      setChats(data.chats)
      setMessages(data.messages)
      setDraft(data.draft)
      follow.current = true
      await invoke('canvas_mcp_start', { id: key, channel })
      if (session.current === key && !models.length) {
        void invoke<CodexModel[]>('canvas_codex_models').then(data => {
          if (session.current === key && Array.isArray(data)) setModels(data)
        }).catch(() => setModels([]))
      }
      if (session.current === key) setReady(true)
      else await invoke('canvas_mcp_stop', { id: key })
    } catch (e) { if (session.current === key) setError(String(e)) }
  }

  function receive(event: PanelEvent) {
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
      if (event.type === 'tool') return [...prev, { from: 'tool', id: itemId,
        text: (event.success ? '✓ ' : '未完成 · ') + (actions[text] || text) }]
      const old = prev.find(m => m.id === itemId)
      if (!old) return [...prev, { from: 'assistant', id: itemId, text }]
      return prev.map(m => m !== old ? m : { ...m, text: event.type === 'delta' ? m.text + text : text })
    })
  }
  async function send() {
    const text = draft.trim()
    if (!text || !ready || busy) return
    const key = session.current
    follow.current = true
    setError('')
    setBusy(true)
    setDraft('')
    setMessages(prev => [...prev, { from: 'user', id: crypto.randomUUID(), text }])
    const channel = new Channel<PanelEvent>(event => { if (session.current === key) receive(event) })
    const history = connected.current ? [] : conversationContext(messages)
    connected.current = true
    try { await invoke('canvas_codex_send', { id: key, canvasId: id, text, history, channel, model: model?.model, effort }) }
    catch (e) {
      if (session.current !== key) return
      connected.current = false
      setError(String(e))
      setBusy(false)
      setDraft(prev => prev || text)
    }
  }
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
        if (event.key === 'Escape') setHistoryOpen(false)
        event.stopPropagation()
      }} onPointerDown={event => event.stopPropagation()}>
      <header>
        <img src={codexIcon} width="36" height="36" alt="" />
        <div><strong>Codex</strong><small title={title}>{title}</small></div>
        <button type="button" aria-label="关闭对话并断开 MCP" title="关闭对话并断开 MCP" onClick={close}>×</button>
      </header>
      <nav aria-label="管理对话">
        <button type="button" disabled={busy || !ready} onClick={() => void start(undefined, true)}>
          <span aria-hidden="true">＋</span>新建对话
        </button>
        <button type="button" disabled={busy || !ready} aria-expanded={historyOpen}
          aria-controls={panelId + '-chats'} onClick={() => setHistoryOpen(open => !open)}>
          <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 4v6h6M3 10a9 9 0 1 1 1.5 7M12 7v5l3 2"/>
          </svg>历史记录
        </button>
      </nav>
      {saveError && <div role="alert">{saveError} <button type="button" onClick={persist}>重试</button></div>}
      <div hidden={!historyOpen} id={panelId + '-chats'} className="xm-codex-chats">
        {chats.map(chat => {
          const selected = chat.id === active
          const label = selected ? messages.find(m => m.from === 'user')?.text || draft : chat.title
          return <button type="button" key={chat.id} aria-current={selected ? 'true' : undefined}
            onClick={() => selected ? setHistoryOpen(false) : void start(chat.id)}>
            <strong>{label?.trim().slice(0, 48) || '新对话'}</strong>
            <small>{selected ? '当前对话' : new Date(chat.updated).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })}</small>
          </button>
        })}
      </div>
      <div hidden={historyOpen} ref={list} className="xm-codex-history" role="log" aria-label="对话记录" tabIndex={0}
        onScroll={e => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}>
        {!messages.length && <section>
          <h2>想在画布上做什么？</h2>
          <p>可以先选中右侧节点，再告诉我怎么改。</p>
          {suggestions.map(s => <button key={s} type="button" onClick={() => { setDraft(s); input.current?.focus() }}>{s}</button>)}
        </section>}
        {messages.map(m => <div key={m.id} data-from={m.from}>{m.text}</div>)}
        {busy && <small role="status">Codex 正在处理…</small>}
        {error && <p role="alert">{error} {!ready && <button onClick={() => void start()}>重新连接</button>}</p>}
      </div>
      <footer hidden={historyOpen}>
        <div className="xm-codex-composer">
          <textarea ref={input} disabled={!ready} value={draft} maxLength={16000} aria-label="发消息给 Codex" placeholder="描述你的想法，或指定要修改的节点…"
            onChange={e => setDraft(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                e.preventDefault()
                void send()
              }
            }}/>
          <div>
            <select aria-label="Codex 模型" title={model?.name || '使用 Codex 默认模型'} disabled={!model || busy}
              value={model?.model ?? ''} onChange={e => choose(e.target.value, effort)}>
              {!model && <option value="">默认模型</option>}
              {models.map(m => <option key={m.model} value={m.model}>{m.name}</option>)}
            </select>
            <select aria-label="推理强度" title="推理强度" disabled={!model?.levels.length || busy}
              value={effort ?? ''} onChange={e => choose(model.model, e.target.value)}>
              {!model?.levels.length && <option value="">默认强度</option>}
              {model?.levels.map(v => <option key={v} value={v}>推理 · {effortNames[v] ?? v}</option>)}
            </select>
            {busy ? <button type="button" aria-label="停止回复" onClick={() => void invoke('canvas_codex_interrupt', { id: session.current }).catch(e => setError(String(e)))}>■</button>
              : <button type="button" aria-label="发送" disabled={!draft.trim() || !ready} onClick={() => void send()}>↑</button>}
          </div>
        </div>
        <small>{ready ? '对话按画布保存在本机，生成前需确认。' : '正在连接画布…'}</small>
      </footer>
      <dialog ref={dialog} className="canvas-codex" aria-labelledby={heading}
        onClose={() => { if (!dialog.current?.open) setPending(undefined) }}>
        <h2 id={heading}>Codex 请求运行节点</h2>
        {pending && <>
          <p>将运行「{String(pending.data.title || pending.type)}」，并按需执行上游节点，可能产生费用。</p>
          <pre>{String(pending.data.userPrompt || pending.data.extraPrompt || pending.id)}</pre>
          <footer><button className="btn" onClick={() => dialog.current?.close()}>取消</button>
            <button className="btn primary" onClick={() => { run(pending); dialog.current?.close() }}>确认运行</button></footer>
        </>}
      </dialog>
    </aside>, host)}
  </>
}
