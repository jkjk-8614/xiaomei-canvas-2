import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { isTauri } from '@tauri-apps/api/core'
import { api } from '../../api'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import { groupProvidersByChannel, providerDisplayName, supportsChat } from '../../providerCapabilities'
import { useWorkbench } from '../../store'
import type {
  ChatMessage,
  ChatSession,
  ChatStreamEvent,
  ChatUsage,
} from '../../types'
import { loadScheduledPlans } from '../commerceStorage'
import { ChatMarkdown } from './ChatMarkdown'
import './DeepSeekWorkbench.css'

const EMPTY_USAGE: ChatUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 }

const DEFAULT_GROUPS = ['小美画布工作区', '小美画布历史', '未分组'] as const
const GROUP_MAP_KEY = 'xm_deepseek_session_groups_v1'
const CUSTOM_GROUPS_KEY = 'xm_deepseek_custom_groups_v1'
const MCP_SERVERS_KEY = 'xm_deepseek_mcp_servers_v1'

interface McpServerItem {
  id: string
  name: string
  command: string
  enabled: boolean
}

const DEFAULT_MCP_SERVERS: McpServerItem[] = [
  { id: 'mcp-canvas', name: '小美画布上下文通道', command: 'builtin://xiaomei-canvas', enabled: true },
  { id: 'mcp-assets', name: '本地素材与工作流索引', command: 'builtin://xiaomei-assets', enabled: true },
]

const SUGGESTIONS = [
  '查看项目状态并整理当前画布素材与工作流',
  '帮我写 5 张天猫主图的分镜脚本，包含标题文案与画面构图',
  '把参考图里的相框换成木质相框，其他保持不变',
  '分析这张商品图的受众痛点，并给出详情页文案结构',
]

const SLASH_COMMANDS = [
  { cmd: '/主图分镜', desc: '生成 5 屏电商主图分镜与生图提示词' },
  { cmd: '/详情策划', desc: '拆解核心卖点并规划详情页结构' },
  { cmd: '/反推提示词', desc: '根据参考图提取专业摄影与构图提示词' },
  { cmd: '/竞品对比', desc: '对比竞品标题、价格、痛点与视觉策略' },
]

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function saveJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore storage errors
  }
}

function compactRelativeTime(seconds: number, nowMs: number): string {
  const diff = Math.max(0, Math.floor(nowMs / 1000) - seconds)
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)}分`
  if (diff < 86400) return `${Math.floor(diff / 3600)}时`
  if (diff < 86400 * 30) return `${Math.floor(diff / 86400)}天`
  if (diff < 86400 * 365) return `${Math.floor(diff / 86400 / 30)}个月`
  return `${Math.floor(diff / 86400 / 365)}年`
}

function formatMonthDayTime(seconds: number): string {
  const date = new Date(seconds * 1000)
  const m = date.getMonth() + 1
  const d = date.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${m}月${d}日 ${hh}:${mm}`
}

function formatTokens(count: number): string {
  if (count >= 1000) return `${(count / 1000).toFixed(1)}K`
  return String(count)
}

/* 简洁线条 SVG 图标集（独立绘制，与旧版 DeepSeek HARNESS 极简视觉对齐） */
const IconWhale = () => (
  <svg viewBox="0 0 24 24" className="ds-whale-svg" aria-hidden="true">
    <path d="M4.5 13.5c0-3.8 3.2-6.5 7.4-6.5 2.7 0 4.8 1.2 6.2 3.1.9-.6 1.9-1.5 2.4-2.5.4 1.8.2 3.8-.7 5.3-1.4 2.5-4.3 4.1-7.8 4.1-4.3 0-7.5-1.5-7.5-3.5Z" fill="#2563eb" />
    <circle cx="10.2" cy="11.2" r="1.1" fill="#ffffff" />
  </svg>
)
const IconSidebar = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5" /><path d="M9 4v16" /></svg>
)
const IconPlus = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
)
const IconPlug = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3v5M15 3v5M7 8h10v3a5 5 0 0 1-10 0V8ZM12 16v5" /></svg>
)
const IconClock = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v4.8l3.2 1.9" /></svg>
)
const IconSliders = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h4M12 17h8M14 5v4M8 15v4" /></svg>
)
const IconSearch = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m20 20-3.5-3.5" /></svg>
)
const IconSort = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h12M4 12h9M4 17h6M18 8v10M15 15l3 3 3-3" /></svg>
)
const IconFolderAdd = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" /><path d="M12 11v5M9.5 13.5h5" /></svg>
)
const IconFolder = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" /></svg>
)
const IconGear = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M18.4 5.6l-1.6 1.6M7.2 16.8l-1.6 1.6" /></svg>
)
const IconMcp = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5.5" r="2.2" /><circle cx="6" cy="17.5" r="2.2" /><circle cx="18" cy="17.5" r="2.2" /><path d="M10.7 7.4 7.2 15.5M13.3 7.4l3.5 8.1M8.2 17.5h7.6" /></svg>
)
const IconCopy = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1" /></svg>
)
const IconThumbUp = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11v9H4v-9h3Zm0 0 4.2-7a1.5 1.5 0 0 1 2.8.8V10h4.5a2 2 0 0 1 2 2.3l-1 6A2 2 0 0 1 17.5 20H7" /></svg>
)
const IconThumbDown = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 13V4h3v9h-3Zm0 0-4.2 7a1.5 1.5 0 0 1-2.8-.8V14H5.5a2 2 0 0 1-2-2.3l1-6A2 2 0 0 1 6.5 4H17" /></svg>
)
const IconShare = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5" r="2.5" /><circle cx="6" cy="12" r="2.5" /><circle cx="18" cy="19" r="2.5" /><path d="m8.3 10.9 7.4-4.7M8.3 13.1l7.4 4.7" /></svg>
)
const IconArrowUp = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
)
const IconStop = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none" /></svg>
)
const IconMode = () => (
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3c3.5 2 5 5.4 5 9.5L12 15l-5-2.5C7 8.4 8.5 5 12 3Z" /><path d="M9.5 15.5 8 20l4-1.8 4 1.8-1.5-4.5" /></svg>
)

function McpSettingsDialog({
  open,
  servers,
  onSave,
  onClose,
}: {
  open: boolean
  servers: McpServerItem[]
  onSave: (next: McpServerItem[]) => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (open && !el.open) el.showModal()
    if (!open && el.open) el.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="ds-modal"
      aria-labelledby="ds-mcp-title"
      {...({ closedby: 'any' } as Record<string, string>)}
      onCancel={(e) => { e.preventDefault(); onClose() }}
      onClose={onClose}
      onPointerDown={lightDismiss.onPointerDown}
      onPointerUp={lightDismiss.onPointerUp}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="ds-modal-card">
        <header className="ds-modal-head">
          <div>
            <h2 id="ds-mcp-title">MCP 设置</h2>
            <p>管理 DeepSeek HARNESS 关联的本地 MCP 服务与画布上下文桥接。</p>
          </div>
          <button type="button" className="ds-modal-close" aria-label="关闭 MCP 设置" onClick={onClose}>×</button>
        </header>

        <ul className="ds-mcp-list">
          {servers.map((item) => (
            <li key={item.id} className="ds-mcp-item">
              <div>
                <strong>{item.name}</strong>
                <code>{item.command}</code>
              </div>
              <div className="ds-mcp-ops">
                <label className="ds-switch">
                  <input
                    type="checkbox"
                    checked={item.enabled}
                    onChange={(e) =>
                      onSave(servers.map((s) => s.id === item.id ? { ...s, enabled: e.target.checked } : s))
                    }
                  />
                  <span>{item.enabled ? '已启用' : '已停用'}</span>
                </label>
                {!item.id.startsWith('mcp-') && (
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => onSave(servers.filter((s) => s.id !== item.id))}
                  >
                    删除
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>

        <form
          className="ds-mcp-add"
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim() || !command.trim()) return
            onSave([
              ...servers,
              { id: crypto.randomUUID(), name: name.trim(), command: command.trim(), enabled: true },
            ])
            setName('')
            setCommand('')
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="服务名称（如：本地文件系统）" />
          <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder="命令或端点（如：npx -y @modelcontextprotocol/server-filesystem）" />
          <button type="submit" className="btn small primary" disabled={!name.trim() || !command.trim()}>添加</button>
        </form>
      </div>
    </dialog>
  )
}

export function DeepSeekWorkbench({ onStandardMode }: { onStandardMode: () => void }) {
  const {
    providers,
    skills,
    imageCache,
    pickImageFiles,
    ensureImageUrl,
    setTab,
    pushToast,
  } = useWorkbench()

  const chatProviders = useMemo(() => providers.filter(supportsChat), [providers])
  const chatProviderGroups = useMemo(
    () =>
      groupProvidersByChannel(chatProviders).flatMap((group) =>
        group.providers
          .filter((provider) => provider.models.length > 0)
          .map((provider) => ({
            key: provider.id,
            label: `${group.shortLabel} · ${providerDisplayName(provider)}`,
            options: provider.models.map((model) => ({
              key: `${provider.id}::${model}`,
              providerId: provider.id,
              providerName: provider.name,
              model,
            })),
          })),
      ),
    [chatProviders],
  )
  const modelOptions = useMemo(
    () => chatProviderGroups.flatMap((group) => group.options),
    [chatProviderGroups],
  )

  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [activeId, setActiveId] = useState('')
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [usage, setUsage] = useState<ChatUsage>(EMPTY_USAGE)
  const [draft, setDraft] = useState('')
  const [pendingImages, setPendingImages] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [sortAsc, setSortAsc] = useState(false)
  const [railCollapsed, setRailCollapsed] = useState(false)
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false)
  const [mainTab, setMainTab] = useState<'chat' | 'trace'>('chat')
  const [railModal, setRailModal] = useState<'none' | 'plugins' | 'automation' | 'mcp'>('none')
  const [morePopoverOpen, setMorePopoverOpen] = useState(false)
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false)
  const [folderMenuOpen, setFolderMenuOpen] = useState(false)
  const [scopeMode, setScopeMode] = useState<'workspace_edit' | 'chat_only' | 'canvas_sync'>('workspace_edit')
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
  const [sessionGroupMap, setSessionGroupMap] = useState<Record<string, string>>(() =>
    loadJson<Record<string, string>>(GROUP_MAP_KEY, {}),
  )
  const [customGroups, setCustomGroups] = useState<string[]>(() =>
    loadJson<string[]>(CUSTOM_GROUPS_KEY, []),
  )
  const [mcpServers, setMcpServers] = useState<McpServerItem[]>(() =>
    loadJson<McpServerItem[]>(MCP_SERVERS_KEY, DEFAULT_MCP_SERVERS),
  )
  const [reactions, setReactions] = useState<Record<string, 'up' | 'down' | null>>({})
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [modelOverride, setModelOverride] = useState({
    sessionId: '',
    providerId: '',
    model: '',
  })

  const activeSession = sessions.find((session) => session.id === activeId) ?? null
  const activeRef = useRef('')
  const threadRef = useRef<HTMLDivElement>(null)
  const stickToBottom = useRef(true)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const deltaBuffer = useRef<Record<string, string>>({})
  const rafRef = useRef(0)

  const streaming = messages.find((message) => message.status === 'streaming') ?? null

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const filteredSessions = useMemo(() => {
    const keyword = search.trim().toLowerCase()
    const base = keyword
      ? sessions.filter((session) => session.title.toLowerCase().includes(keyword))
      : sessions
    return [...base].sort((a, b) => (sortAsc ? a.updatedAt - b.updatedAt : b.updatedAt - a.updatedAt))
  }, [sessions, search, sortAsc])

  const refreshSessions = useCallback(async () => {
    try {
      const list = await api.listChatSessions()
      setSessions(list)
      return list
    } catch (err) {
      if (isTauri()) {
        pushToast({
          title: '读取会话失败',
          body: err instanceof Error ? err.message : String(err),
          tone: 'error',
        })
      }
      return []
    }
  }, [pushToast])

  const defaultTarget = useCallback(() => {
    const first = modelOptions[0]
    if (!first) return { providerId: '', model: '' }
    return { providerId: first.providerId, model: first.model }
  }, [modelOptions])

  const sessionTarget = useMemo(() => {
    const known = activeSession
      ? modelOptions.find(
          (option) =>
            option.providerId === activeSession.providerId &&
            option.model === activeSession.model,
        )
      : undefined
    return known
      ? { providerId: known.providerId, model: known.model }
      : defaultTarget()
  }, [activeSession, modelOptions, defaultTarget])

  const composerTarget =
    modelOverride.sessionId === (activeSession?.id ?? '') && modelOverride.model
      ? { providerId: modelOverride.providerId, model: modelOverride.model }
      : sessionTarget

  useEffect(() => {
    void (async () => {
      const list = await refreshSessions()
      if (list[0]) setActiveId(list[0].id)
    })()
  }, [refreshSessions])

  useEffect(() => {
    activeRef.current = activeId
    let cancelled = false
    void (async () => {
      if (!activeId) {
        if (!cancelled) {
          setMessages([])
          setUsage(EMPTY_USAGE)
        }
        return
      }
      try {
        const [list, totals] = await Promise.all([
          api.listChatMessages(activeId),
          api.chatSessionUsage(activeId),
        ])
        if (cancelled) return
        setMessages(list)
        setUsage(totals)
        stickToBottom.current = true
      } catch (err) {
        if (cancelled) return
        if (isTauri()) {
          pushToast({
            title: '读取消息失败',
            body: err instanceof Error ? err.message : String(err),
            tone: 'error',
          })
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [activeId, pushToast])

  useEffect(() => {
    if (!isTauri()) return
    let dispose: (() => void) | undefined
    void listen<ChatStreamEvent>('chat-stream', (event) => {
      const payload = event.payload
      if (!payload || payload.sessionId !== activeRef.current) return
      if (payload.kind === 'delta' && payload.delta) {
        const buffer = deltaBuffer.current
        buffer[payload.messageId] = (buffer[payload.messageId] ?? '') + payload.delta
        if (!rafRef.current) {
          rafRef.current = requestAnimationFrame(() => {
            rafRef.current = 0
            const merged = deltaBuffer.current
            deltaBuffer.current = {}
            setMessages((current) => {
              const additions: ChatMessage[] = []
              for (const id of Object.keys(merged)) {
                if (!current.some((message) => message.id === id)) {
                  additions.push({
                    id,
                    seq: 0,
                    sessionId: payload.sessionId,
                    role: 'assistant',
                    content: '',
                    status: 'streaming',
                    error: null,
                    model: '',
                    providerId: '',
                    attachments: [],
                    usage: EMPTY_USAGE,
                    createdAt: Math.floor(Date.now() / 1000),
                  })
                }
              }
              const base = additions.length > 0 ? [...current, ...additions] : current
              return base.map((message) =>
                merged[message.id]
                  ? { ...message, content: message.content + merged[message.id] }
                  : message,
              )
            })
          })
        }
        return
      }
      if (payload.message) {
        const finalMessage = payload.message
        setMessages((current) => {
          const exists = current.some((message) => message.id === finalMessage.id)
          return exists
            ? current.map((message) =>
                message.id === finalMessage.id ? finalMessage : message,
              )
            : [...current, finalMessage]
        })
        void api
          .chatSessionUsage(payload.sessionId)
          .then(setUsage)
          .catch(() => undefined)
        void refreshSessions()
      }
    }).then((unlisten) => {
      dispose = unlisten
    })
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      dispose?.()
    }
  }, [refreshSessions])

  useEffect(() => {
    const node = threadRef.current
    if (!node || !stickToBottom.current) return
    node.scrollTop = node.scrollHeight
  }, [messages])

  function handleScroll() {
    const node = threadRef.current
    if (!node) return
    stickToBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 80
  }

  function assignSessionGroup(sessionId: string, groupName: string) {
    const next = { ...sessionGroupMap, [sessionId]: groupName }
    setSessionGroupMap(next)
    saveJson(GROUP_MAP_KEY, next)
  }

  function handleCreateGroup() {
    const name = window.prompt('输入新工作区分组名称：')?.trim()
    if (!name) return
    if (!DEFAULT_GROUPS.includes(name as typeof DEFAULT_GROUPS[number]) && !customGroups.includes(name)) {
      const next = [...customGroups, name]
      setCustomGroups(next)
      saveJson(CUSTOM_GROUPS_KEY, next)
    }
    if (activeSession) assignSessionGroup(activeSession.id, name)
  }

  async function ensureSession(): Promise<ChatSession | null> {
    if (activeSession) return activeSession
    const target = composerTarget.providerId ? composerTarget : defaultTarget()
    if (!target.providerId || !target.model) {
      pushToast({
        title: '还没有可用的对话模型',
        body: '请先在「API 设置」里配置平台、模型和密钥。',
        tone: 'error',
      })
      return null
    }
    try {
      const created = await api.createChatSession(target.providerId, target.model)
      setSessions((current) => [created, ...current])
      setActiveId(created.id)
      assignSessionGroup(created.id, '小美画布历史')
      return created
    } catch (err) {
      pushToast({
        title: '新建会话失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
      return null
    }
  }

  async function handleNewSession() {
    const target = composerTarget.providerId ? composerTarget : defaultTarget()
    if (!target.providerId || !target.model) {
      pushToast({
        title: '还没有可用的对话模型',
        body: '请先在「API 设置」里配置平台、模型和密钥。',
        tone: 'error',
      })
      return
    }
    try {
      const created = await api.createChatSession(target.providerId, target.model)
      setSessions((current) => [created, ...current])
      setActiveId(created.id)
      assignSessionGroup(created.id, '小美画布历史')
      setDraft('')
      setPendingImages([])
      setMainTab('chat')
      textareaRef.current?.focus()
    } catch (err) {
      pushToast({
        title: '新建会话失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function submit() {
    const content = draft.trim()
    if ((!content && pendingImages.length === 0) || streaming) return
    const session = await ensureSession()
    if (!session) return
    const target = composerTarget.providerId
      ? composerTarget
      : { providerId: session.providerId, model: session.model }
    setDraft('')
    const images = pendingImages
    setPendingImages([])
    stickToBottom.current = true
    setMainTab('chat')
    try {
      const placeholder = await api.sendChatMessage({
        sessionId: session.id,
        content,
        imagePaths: images,
        providerId: target.providerId,
        model: target.model,
      })
      setMessages((current) => {
        const now = Math.floor(Date.now() / 1000)
        const user: ChatMessage = {
          id: `local-${Date.now()}`,
          seq: placeholder.seq - 1,
          sessionId: session.id,
          role: 'user',
          content,
          status: 'done',
          error: null,
          model: target.model,
          providerId: target.providerId,
          attachments: images,
          usage: EMPTY_USAGE,
          createdAt: now,
        }
        const existing = current.findIndex((message) => message.id === placeholder.id)
        if (existing >= 0) {
          return [...current.slice(0, existing), user, ...current.slice(existing)]
        }
        return [...current, user, placeholder]
      })
      void refreshSessions()
    } catch (err) {
      setDraft(content)
      setPendingImages(images)
      pushToast({
        title: '发送失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleRetry(message: ChatMessage) {
    if (streaming) return
    try {
      const placeholder = await api.retryChatMessage(message.id)
      setMessages((current) =>
        current.map((item) => (item.id === message.id ? placeholder : item)),
      )
    } catch (err) {
      pushToast({
        title: '重试失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleStop() {
    if (!streaming) return
    try {
      await api.cancelChatMessage(streaming.id)
    } catch (err) {
      pushToast({
        title: '停止失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleModelChange(key: string) {
    const option = modelOptions.find((item) => item.key === key)
    if (!option) return
    setModelOverride({
      sessionId: activeSession?.id ?? '',
      providerId: option.providerId,
      model: option.model,
    })
    if (!activeSession) return
    try {
      const updated = await api.updateChatSession(activeSession.id, {
        providerId: option.providerId,
        model: option.model,
      })
      setSessions((current) =>
        current.map((session) => (session.id === updated.id ? updated : session)),
      )
    } catch (err) {
      pushToast({
        title: '切换模型失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleApplySkill(skillId: string) {
    const prompt =
      skillId === ''
        ? ''
        : (skills.find((skill) => skill.id === skillId)?.systemPrompt ?? '')
    const session = activeSession ?? (await ensureSession())
    if (!session) return
    try {
      const updated = await api.updateChatSession(session.id, { systemPrompt: prompt })
      setSessions((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
      pushToast({
        title: prompt ? '已套用 Skill 插件' : '已清空系统提示词',
        body: activeSession?.title ?? '新会话',
        tone: 'success',
      })
    } catch (err) {
      pushToast({
        title: '套用 Skill 失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleRenameCommit() {
    if (!renaming) return
    const title = renaming.title.trim()
    setRenaming(null)
    if (!title) return
    try {
      const updated = await api.renameChatSession(renaming.id, title)
      setSessions((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      )
    } catch (err) {
      pushToast({
        title: '重命名失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handleDelete(id: string) {
    const session = sessions.find((item) => item.id === id)
    if (!session) return
    if (!window.confirm(`删除会话「${session.title}」？消息会一并删除。`)) return
    try {
      await api.deleteChatSession(id)
      const rest = sessions.filter((item) => item.id !== id)
      setSessions(rest)
      if (activeId === id) {
        setActiveId(rest[0]?.id ?? '')
      }
    } catch (err) {
      pushToast({
        title: '删除会话失败',
        body: err instanceof Error ? err.message : String(err),
        tone: 'error',
      })
    }
  }

  async function handlePickImages() {
    const picked = await pickImageFiles(true)
    for (const path of picked) void ensureImageUrl(path)
    setPendingImages((current) => [
      ...current,
      ...picked.filter((path) => !current.includes(path)),
    ])
  }

  function handleExportMarkdown() {
    if (!messages.length) return
    const md = messages
      .map((m) => `### ${m.role === 'user' ? '用户' : 'DeepSeek'}\n\n${m.content}`)
      .join('\n\n---\n\n')
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${activeSession?.title || 'deepseek-chat'}.md`
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      void submit()
    }
  }

  const allGroupNames = useMemo(() => {
    const ordered: string[] = [...DEFAULT_GROUPS]
    for (const g of customGroups) {
      if (!ordered.includes(g)) ordered.push(g)
    }
    for (const s of filteredSessions) {
      const g = sessionGroupMap[s.id] || s.groupName || '未分组'
      if (!ordered.includes(g)) ordered.push(g)
    }
    return ordered
  }, [customGroups, filteredSessions, sessionGroupMap])

  const grouped = useMemo(() => {
    const map = new Map<string, ChatSession[]>()
    for (const name of allGroupNames) map.set(name, [])
    for (const session of filteredSessions) {
      const key = sessionGroupMap[session.id] || (session.id === activeId ? '小美画布历史' : session.groupName || '未分组')
      map.set(key, [...(map.get(key) ?? []), session])
    }
    return [...map.entries()]
  }, [allGroupNames, filteredSessions, sessionGroupMap, activeId])

  const activeGroupName = activeSession
    ? (sessionGroupMap[activeSession.id] || activeSession.groupName || '小美画布历史')
    : '小美画布工作区'

  const currentModelKey = modelOptions.find(
    (option) =>
      option.providerId === composerTarget.providerId &&
      option.model === composerTarget.model,
  )?.key

  const assistantCount = messages.filter((m) => m.role === 'assistant').length
  const contextPercent = Math.min(99, Math.max(0, Math.round((usage.totalTokens / 256000) * 100)))
  const slashMatches = draft.startsWith('/')
    ? SLASH_COMMANDS.filter((item) => item.cmd.includes(draft.trim()))
    : []
  const scheduledPlans = useMemo(
    () => (railModal === 'automation' ? loadScheduledPlans() : []),
    [railModal],
  )

  return (
    <div className={`deepseek-workbench ${railCollapsed ? 'is-rail-collapsed' : ''}`}>
      {!railCollapsed && (
        <aside className="ds-rail" aria-label="DeepSeek 工作区导航">
          <div className="ds-rail-head">
            <span className="ds-brand">
              <IconWhale />
              <span className="ds-brand-name">deepseek</span>
              <span className="ds-brand-badge">HARNESS</span>
            </span>
            <button
              type="button"
              className="ds-rail-icon-btn"
              title="收起侧栏"
              aria-label="收起侧栏"
              onClick={() => setRailCollapsed(true)}
            >
              <IconSidebar />
            </button>
          </div>

          <button type="button" className="ds-new" onClick={() => void handleNewSession()}>
            <IconPlus />
            新会话
          </button>

          <nav className="ds-rail-menu" aria-label="工作台扩展">
            <button
              type="button"
              className={`ds-rail-link ${railModal === 'plugins' ? 'active' : ''}`}
              onClick={() => setRailModal((v) => (v === 'plugins' ? 'none' : 'plugins'))}
            >
              <IconPlug />
              <span>插件</span>
            </button>
            <button
              type="button"
              className={`ds-rail-link ${railModal === 'automation' ? 'active' : ''}`}
              onClick={() => setRailModal((v) => (v === 'automation' ? 'none' : 'automation'))}
            >
              <IconClock />
              <span>自动化任务</span>
            </button>
            <div className="ds-rail-more-wrap">
              <button
                type="button"
                className="ds-rail-link"
                aria-expanded={morePopoverOpen}
                onClick={() => setMorePopoverOpen((v) => !v)}
              >
                <IconSliders />
                <span>更多</span>
              </button>
              {morePopoverOpen && (
                <div className="ds-popover-menu">
                  <button type="button" onClick={() => { setMorePopoverOpen(false); onStandardMode() }}>
                    切换至标准单次模式
                  </button>
                  <button type="button" onClick={() => { setMorePopoverOpen(false); handleExportMarkdown() }} disabled={!messages.length}>
                    导出当前会话 Markdown
                  </button>
                  <button type="button" onClick={() => { setMorePopoverOpen(false); setTab('assets') }}>
                    打开资产与 Skill 管理
                  </button>
                </div>
              )}
            </div>
          </nav>

          <div className="ds-workspace-bar">
            <span>工作区</span>
            <div className="ds-workspace-tools">
              <button
                type="button"
                className={`ds-rail-icon-btn ${searchOpen ? 'active' : ''}`}
                title="搜索会话"
                aria-label="搜索会话"
                onClick={() => setSearchOpen((v) => !v)}
              >
                <IconSearch />
              </button>
              <button
                type="button"
                className="ds-rail-icon-btn"
                title={sortAsc ? '按时间升序' : '按时间降序'}
                aria-label="切换排序"
                onClick={() => setSortAsc((v) => !v)}
              >
                <IconSort />
              </button>
              <button
                type="button"
                className="ds-rail-icon-btn"
                title="新建工作区分组"
                aria-label="新建工作区分组"
                onClick={handleCreateGroup}
              >
                <IconFolderAdd />
              </button>
            </div>
          </div>

          {searchOpen && (
            <label className="ds-search">
              <IconSearch />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="搜索会话标题…"
                aria-label="搜索会话"
                autoFocus
              />
            </label>
          )}

          <div className="ds-session-scroll">
            {grouped.map(([group, items]) => {
              const hasActive = items.some((item) => item.id === activeId)
              const collapsed = Boolean(collapsedGroups[group])
              return (
                <section key={group} className="ds-group">
                  <button
                    type="button"
                    className={`ds-group-toggle ${hasActive ? 'has-active' : ''}`}
                    aria-expanded={!collapsed}
                    onClick={() =>
                      setCollapsedGroups((curr) => ({ ...curr, [group]: !curr[group] }))
                    }
                  >
                    <IconFolder />
                    <span>{group}</span>
                  </button>
                  {!collapsed && items.length > 0 && (
                    <ul>
                      {items.map((session) => (
                        <li key={session.id}>
                          <div className={`ds-session ${session.id === activeId ? 'active' : ''}`}>
                            {renaming?.id === session.id ? (
                              <input
                                className="ds-rename"
                                value={renaming.title}
                                autoFocus
                                onChange={(event) =>
                                  setRenaming({ id: session.id, title: event.target.value })
                                }
                                onBlur={() => void handleRenameCommit()}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter') {
                                    event.preventDefault()
                                    if (event.nativeEvent.isComposing || event.keyCode === 229) return
                                    void handleRenameCommit()
                                  }
                                  if (event.key === 'Escape') setRenaming(null)
                                }}
                              />
                            ) : (
                              <button
                                type="button"
                                className="ds-open"
                                onClick={() => setActiveId(session.id)}
                              >
                                <span className="ds-session-title">{session.title}</span>
                                <span className="ds-session-time">
                                  {compactRelativeTime(session.updatedAt, nowMs)}
                                </span>
                              </button>
                            )}
                            <span className="ds-session-actions">
                              <button
                                type="button"
                                title="重命名"
                                aria-label="重命名会话"
                                onClick={() => setRenaming({ id: session.id, title: session.title })}
                              >
                                ✎
                              </button>
                              <button
                                type="button"
                                title="删除"
                                aria-label="删除会话"
                                onClick={() => void handleDelete(session.id)}
                              >
                                ×
                              </button>
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )
            })}
          </div>

          <div className="ds-rail-foot">
            <button type="button" className="ds-foot-btn" onClick={() => setTab('settings')}>
              <IconGear /> 设置
            </button>
            <button
              type="button"
              className="ds-foot-btn"
              onClick={() => setRailModal('mcp')}
            >
              <IconMcp /> MCP 设置
            </button>
          </div>
        </aside>
      )}

      <section className="ds-main">
        <header className="ds-topbar">
          <div className="ds-topbar-row1">
            <div className="ds-topbar-left">
              {railCollapsed && (
                <button
                  type="button"
                  className="ds-rail-icon-btn"
                  title="展开侧栏"
                  aria-label="展开侧栏"
                  onClick={() => setRailCollapsed(false)}
                >
                  <IconSidebar />
                </button>
              )}
              <h1>{activeSession?.title ?? '新会话'}</h1>
              <button type="button" className="ds-mode-chip" onClick={onStandardMode} title="切换到标准单次对话模式">
                <IconMode />
                <span>标准模式</span>
              </button>
            </div>

            <button
              type="button"
              className="ds-canvas-pill"
              title="已连接小美画布工作区，点击前往画布"
              onClick={() => setTab('canvas')}
            >
              <span>小美画布</span>
              <i aria-hidden="true" />
            </button>

            <div className="ds-topbar-right">
              <div className="ds-top-menu-wrap">
                <button
                  type="button"
                  className="ds-folder-pill"
                  title={`当前工作区：${activeGroupName}`}
                  onClick={() => setFolderMenuOpen((v) => !v)}
                >
                  <span className="ds-folder-amber" aria-hidden="true">📁</span>
                  <span>▾</span>
                </button>
                {folderMenuOpen && (
                  <div className="ds-popover-menu is-right">
                    <div className="ds-popover-caption">归类当前会话到工作区</div>
                    {allGroupNames.map((g) => (
                      <button
                        key={g}
                        type="button"
                        className={activeGroupName === g ? 'active' : ''}
                        onClick={() => {
                          if (activeSession) assignSessionGroup(activeSession.id, g)
                          setFolderMenuOpen(false)
                        }}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="ds-top-menu-wrap">
                <button
                  type="button"
                  className="ds-rail-icon-btn"
                  aria-label="更多会话操作"
                  onClick={() => setSessionMenuOpen((v) => !v)}
                >
                  ···
                </button>
                {sessionMenuOpen && (
                  <div className="ds-popover-menu is-right">
                    {activeSession && (
                      <button
                        type="button"
                        onClick={() => {
                          setSessionMenuOpen(false)
                          setRenaming({ id: activeSession.id, title: activeSession.title })
                        }}
                      >
                        重命名会话
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={!messages.length}
                      onClick={() => {
                        setSessionMenuOpen(false)
                        handleExportMarkdown()
                      }}
                    >
                      导出 Markdown
                    </button>
                    {activeSession && (
                      <button
                        type="button"
                        onClick={() => {
                          setSessionMenuOpen(false)
                          void handleDelete(activeSession.id)
                        }}
                      >
                        删除当前会话
                      </button>
                    )}
                  </div>
                )}
              </div>

              <button
                type="button"
                className={`ds-rail-icon-btn ${rightDrawerOpen ? 'active' : ''}`}
                title="切换右侧上下文面板"
                aria-label="切换右侧上下文面板"
                onClick={() => setRightDrawerOpen((v) => !v)}
              >
                <IconSidebar />
              </button>
            </div>
          </div>

          <div className="ds-topbar-tabs" role="tablist" aria-label="会话视图">
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'chat'}
              className={`ds-subtab ${mainTab === 'chat' ? 'active' : ''}`}
              onClick={() => setMainTab('chat')}
            >
              对话
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mainTab === 'trace'}
              className={`ds-subtab ${mainTab === 'trace' ? 'active' : ''}`}
              onClick={() => setMainTab('trace')}
            >
              轨迹
            </button>
            <button
              type="button"
              className="ds-subtab ds-subtab-more"
              title="切换右侧插件与上下文栏"
              onClick={() => setRightDrawerOpen((v) => !v)}
            >
              ···
            </button>
          </div>
        </header>

        <div className={`ds-workspace-body ${rightDrawerOpen ? 'with-drawer' : ''}`}>
          <div className="ds-center-col">
            {railModal === 'plugins' && (
              <div className="ds-inline-banner">
                <div className="ds-inline-banner-head">
                  <strong>已安装插件 / Skill（{skills.length}）</strong>
                  <button type="button" className="btn small" onClick={() => setRailModal('none')}>收起</button>
                </div>
                <div className="ds-inline-chips">
                  <button type="button" className="ds-chip-btn" onClick={() => void handleApplySkill('')}>
                    不使用系统提示词
                  </button>
                  {skills.map((skill) => (
                    <button key={skill.id} type="button" className="ds-chip-btn" onClick={() => void handleApplySkill(skill.id)}>
                      {skill.name}
                    </button>
                  ))}
                  {skills.length === 0 && <span className="ds-muted-hint">尚未安装 Skill，可前往「资产管理 → Skill 管理」添加。</span>}
                </div>
              </div>
            )}

            {railModal === 'automation' && (
              <div className="ds-inline-banner">
                <div className="ds-inline-banner-head">
                  <strong>自动化任务（{scheduledPlans.length}）</strong>
                  <div className="row" style={{ gap: '0.4rem' }}>
                    <button type="button" className="btn small primary" onClick={() => setTab('commerce')}>前往任务管理</button>
                    <button type="button" className="btn small" onClick={() => setRailModal('none')}>收起</button>
                  </div>
                </div>
                {scheduledPlans.length === 0 ? (
                  <span className="ds-muted-hint">当前暂无定时计划，可在「商品分析 → 任务管理」中安排定时巡检或素材整理。</span>
                ) : (
                  <ul className="ds-auto-list">
                    {scheduledPlans.slice(0, 4).map((p) => (
                      <li key={p.id}>
                        <strong>{p.name}</strong>
                        <span>{p.scheduleExpr} · {p.status === 'scheduled' ? '已安排' : '已暂停'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {mainTab === 'trace' ? (
              <div className="ds-thread">
                <div className="ds-trace-list">
                  <h3>执行轨迹（{messages.length} 条事件）</h3>
                  {messages.length === 0 ? (
                    <p className="ds-muted-hint">当前会话还没有请求轨迹，发出首条消息后会在此记录每一步模型与 Token 消耗。</p>
                  ) : (
                    messages.map((msg, idx) => (
                      <article key={msg.id} className="ds-trace-item">
                        <header>
                          <strong>#{idx + 1} · {msg.role === 'user' ? '用户输入' : '模型响应'}</strong>
                          <span>{msg.model || composerTarget.model || '默认模型'}</span>
                          <time>{formatMonthDayTime(msg.createdAt)}</time>
                        </header>
                        <p>{msg.content.slice(0, 140) || (msg.error ?? '无正文')}</p>
                        <footer>
                          <span>状态：{msg.status}</span>
                          <span>附件：{msg.attachments.length} 张</span>
                          <span>用量：{formatTokens(msg.usage.totalTokens)} tok</span>
                        </footer>
                      </article>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div className="ds-thread" ref={threadRef} onScroll={handleScroll} aria-live="polite">
                {messages.length === 0 ? (
                  <div className="ds-hero">
                    <div className="ds-hero-logo">
                      <IconWhale />
                    </div>
                    <h2>你好，我是小美画布 AI 工作台</h2>
                    <p>支持多会话上下文、视觉参考图、Skill 插件与画布工作区联动。</p>
                    <div className="ds-suggestions">
                      {SUGGESTIONS.map((item) => (
                        <button
                          key={item}
                          type="button"
                          onClick={() => {
                            setDraft(item)
                            textareaRef.current?.focus()
                          }}
                        >
                          {item}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="ds-messages">
                    {messages.map((message, index) => {
                      const prevUser = message.role === 'assistant' ? messages[index - 1] : null
                      const elapsedSec = prevUser ? Math.max(1, message.createdAt - prevUser.createdAt) : 1
                      return message.role === 'user' ? (
                        <article key={message.id} className="ds-user">
                          {message.attachments.length > 0 && (
                            <div className="ds-user-images">
                              {message.attachments.map((path, imgIdx) => (
                                <span key={path} title={path}>
                                  {imageCache[path] ? (
                                    <img src={imageCache[path]} alt={`参考图 ${imgIdx + 1}`} />
                                  ) : (
                                    <span className="ds-image-fallback">图 {imgIdx + 1}</span>
                                  )}
                                </span>
                              ))}
                            </div>
                          )}
                          {message.content && <p>{message.content}</p>}
                          <footer>
                            <time>{formatMonthDayTime(message.createdAt)}</time>
                            <button
                              type="button"
                              className="ds-msg-icon-btn"
                              title="复制问题"
                              aria-label="复制问题"
                              onClick={() => {
                                void navigator.clipboard?.writeText(message.content).then(() =>
                                  pushToast({ title: '已复制', body: '已复制到剪贴板。', tone: 'success' }),
                                )
                              }}
                            >
                              <IconCopy />
                            </button>
                          </footer>
                        </article>
                      ) : (
                        <article key={message.id} className="ds-assistant">
                          <div className="ds-assistant-status">
                            {message.status === 'streaming'
                              ? '正在生成回复…'
                              : message.status === 'failed'
                                ? '本轮运行失败'
                                : message.status === 'cancelled'
                                  ? '已停止'
                                  : `已完成，用时 ${elapsedSec}秒`}
                          </div>
                          {message.error && (
                            <div className="ds-error" role="alert">
                              <strong>● 本轮运行失败</strong>
                              <p>{message.error}</p>
                            </div>
                          )}
                          {message.content ? (
                            <ChatMarkdown text={message.content} />
                          ) : message.status === 'streaming' ? (
                            <div className="ds-thinking">
                              <span />
                              <span />
                              <span />
                            </div>
                          ) : null}
                          {message.status === 'streaming' && message.content && (
                            <span className="ds-caret" aria-hidden="true" />
                          )}
                          <footer className="ds-assistant-foot">
                            {message.status !== 'streaming' && (
                              <>
                                {message.content && (
                                  <button
                                    type="button"
                                    className="ds-msg-icon-btn"
                                    title="复制内容"
                                    aria-label="复制内容"
                                    onClick={() => {
                                      void navigator.clipboard?.writeText(message.content).then(() =>
                                        pushToast({ title: '已复制', body: '回复内容已复制到剪贴板。', tone: 'success' }),
                                      )
                                    }}
                                  >
                                    <IconCopy />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className={`ds-msg-icon-btn ${reactions[message.id] === 'up' ? 'active' : ''}`}
                                  title="有帮助"
                                  aria-label="点赞"
                                  onClick={() =>
                                    setReactions((curr) => ({
                                      ...curr,
                                      [message.id]: curr[message.id] === 'up' ? null : 'up',
                                    }))
                                  }
                                >
                                  <IconThumbUp />
                                </button>
                                <button
                                  type="button"
                                  className={`ds-msg-icon-btn ${reactions[message.id] === 'down' ? 'active' : ''}`}
                                  title="需改进"
                                  aria-label="点踩"
                                  onClick={() =>
                                    setReactions((curr) => ({
                                      ...curr,
                                      [message.id]: curr[message.id] === 'down' ? null : 'down',
                                    }))
                                  }
                                >
                                  <IconThumbDown />
                                </button>
                                <button
                                  type="button"
                                  className="ds-msg-icon-btn"
                                  title="导出 Markdown"
                                  aria-label="分享回复"
                                  onClick={handleExportMarkdown}
                                >
                                  <IconShare />
                                </button>
                                {message.status !== 'done' && (
                                  <>
                                    <button type="button" className="ds-retry-pill" onClick={() => void handleRetry(message)}>
                                      重试
                                    </button>
                                    <button type="button" className="ds-retry-pill" onClick={() => void handleRetry(message)}>
                                      继续
                                    </button>
                                  </>
                                )}
                              </>
                            )}
                            <span className="ds-foot-meta">
                              用量 {formatTokens(message.usage.totalTokens || usage.totalTokens)} tok
                            </span>
                            <time className="ds-foot-meta">{formatMonthDayTime(message.createdAt)}</time>
                          </footer>
                        </article>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            <div className="ds-composer-shell">
              {slashMatches.length > 0 && (
                <div className="ds-slash-popup">
                  {slashMatches.map((item) => (
                    <button
                      key={item.cmd}
                      type="button"
                      onClick={() => {
                        setDraft(`${item.desc}：`)
                        textareaRef.current?.focus()
                      }}
                    >
                      <strong>{item.cmd}</strong>
                      <span>{item.desc}</span>
                    </button>
                  ))}
                </div>
              )}

              <form
                className="ds-composer"
                onSubmit={(event) => {
                  event.preventDefault()
                  void submit()
                }}
              >
                {pendingImages.length > 0 && (
                  <div className="ds-attachments">
                    {pendingImages.map((path, index) => (
                      <span key={path} className="ds-attachment" title={path}>
                        {imageCache[path] ? (
                          <img src={imageCache[path]} alt={`待发送图 ${index + 1}`} />
                        ) : (
                          <span className="ds-image-fallback">图 {index + 1}</span>
                        )}
                        <button
                          type="button"
                          aria-label={`移除图 ${index + 1}`}
                          onClick={() =>
                            setPendingImages((current) => current.filter((item) => item !== path))
                          }
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <textarea
                  ref={textareaRef}
                  rows={2}
                  value={draft}
                  placeholder="发消息或创建任务，/ 调用指令，@ 文件或对话"
                  aria-label="输入消息"
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={handleKeyDown}
                />

                <div className="ds-composer-actions">
                  <div className="ds-composer-left">
                    <button
                      type="button"
                      className="ds-plus-circle"
                      title="附加参考图片"
                      aria-label="附加参考图片"
                      disabled={Boolean(streaming)}
                      onClick={() => void handlePickImages()}
                    >
                      <IconPlus />
                    </button>
                    <select
                      className="ds-scope-select"
                      aria-label="工作区权限模式"
                      value={scopeMode}
                      onChange={(e) => setScopeMode(e.target.value as typeof scopeMode)}
                    >
                      <option value="workspace_edit">工作区内修改</option>
                      <option value="chat_only">仅对话建议</option>
                      <option value="canvas_sync">联动小美画布</option>
                    </select>
                  </div>

                  <div className="ds-composer-right">
                    <select
                      aria-label="选择对话模型"
                      value={currentModelKey ?? ''}
                      disabled={Boolean(streaming) || modelOptions.length === 0}
                      onChange={(event) => void handleModelChange(event.target.value)}
                    >
                      {modelOptions.length === 0 && <option value="">请先在 API 设置配置模型</option>}
                      {chatProviderGroups.length <= 1
                        ? modelOptions.map((option) => (
                          <option key={option.key} value={option.key}>
                            {option.model}
                          </option>
                        ))
                        : chatProviderGroups.map((group) => (
                          <optgroup key={group.key} label={group.label}>
                            {group.options.map((option) => (
                              <option key={option.key} value={option.key}>
                                {option.model}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                    </select>

                    {streaming ? (
                      <button
                        type="button"
                        className="ds-send stop"
                        title="停止生成"
                        aria-label="停止生成"
                        onClick={() => void handleStop()}
                      >
                        <IconStop />
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="ds-send"
                        title="发送消息"
                        aria-label="发送消息"
                        disabled={
                          (!draft.trim() && pendingImages.length === 0) ||
                          modelOptions.length === 0
                        }
                      >
                        <IconArrowUp />
                      </button>
                    )}
                  </div>
                </div>
              </form>

              <div className="ds-bottom-telemetry" aria-label="会话运行指标">
                <span>{Math.max(1, assistantCount)} 轮 {Math.max(1, messages.length)} 步</span>
                <span className="ds-telemetry-sep">·</span>
                <span>{formatTokens(usage.totalTokens)} tok · 缓存命中 0%</span>
                <span className="ds-telemetry-sep">·</span>
                <span className="ds-context-ring">
                  <i style={{ '--pct': `${contextPercent}%` } as React.CSSProperties} aria-hidden="true" />
                  {contextPercent}%
                </span>
              </div>
            </div>
          </div>

          {rightDrawerOpen && (
            <aside className="ds-context-drawer" aria-label="会话上下文与 Skill">
              <header>
                <strong>工作区上下文</strong>
                <button type="button" className="ds-modal-close" onClick={() => setRightDrawerOpen(false)}>×</button>
              </header>
              <div className="ds-drawer-block">
                <small>当前分组</small>
                <strong>{activeGroupName}</strong>
              </div>
              <div className="ds-drawer-block">
                <small>当前模型</small>
                <strong>{composerTarget.model || '未选择'}</strong>
              </div>
              <div className="ds-drawer-block">
                <small>套用 Skill 系统提示词</small>
                <div className="ds-drawer-skills">
                  <button type="button" className="ds-chip-btn" onClick={() => void handleApplySkill('')}>
                    默认通用
                  </button>
                  {skills.map((skill) => (
                    <button key={skill.id} type="button" className="ds-chip-btn" onClick={() => void handleApplySkill(skill.id)}>
                      {skill.name}
                    </button>
                  ))}
                </div>
              </div>
            </aside>
          )}
        </div>
      </section>

      <McpSettingsDialog
        open={railModal === 'mcp'}
        servers={mcpServers}
        onSave={(next) => {
          setMcpServers(next)
          saveJson(MCP_SERVERS_KEY, next)
        }}
        onClose={() => setRailModal('none')}
      />
    </div>
  )
}
