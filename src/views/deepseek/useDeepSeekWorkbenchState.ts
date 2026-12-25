import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import { isTauri } from '@tauri-apps/api/core'
import { api } from '../../api'
import { groupProvidersByChannel, providerDisplayName, canvasChatOptions } from '../../providerCapabilities'
import { useWorkbench } from '../../store'
import type { ChatMessage, ChatSession, ChatStreamEvent, ChatUsage } from '../../types'
import {
  EMPTY_USAGE, loadJson, GROUP_MAP_KEY, CUSTOM_GROUPS_KEY, MCP_SERVERS_KEY, DEFAULT_MCP_SERVERS,
  type McpServerItem,
} from './chatPreferences'

export function useDeepSeekWorkbenchState() {

  const {
    providers,
    skills,
    imageCache,
    pickImageFiles,
    ensureImageUrl,
    setTab,
    pushToast,
  } = useWorkbench()

  const chatProviders = useMemo(() => canvasChatOptions(providers).providers, [providers])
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
    modelOverride.sessionId === (activeSession?.id ?? '') &&
    modelOptions.some(option => option.providerId === modelOverride.providerId && option.model === modelOverride.model)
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

  return {
    sessionGroupMap, setSessionGroupMap, customGroups, setCustomGroups, activeSession, composerTarget,
    pushToast, setSessions, setActiveId, defaultTarget, setDraft, setPendingImages, setMainTab,
    textareaRef, draft, pendingImages, streaming, stickToBottom, setMessages, refreshSessions,
    modelOptions, setModelOverride, skills, renaming, setRenaming, sessions, activeId, pickImageFiles,
    ensureImageUrl, messages, filteredSessions, usage, railModal, railCollapsed, setRailCollapsed,
    setRailModal, morePopoverOpen, setMorePopoverOpen, setTab, searchOpen, setSearchOpen, sortAsc,
    setSortAsc, search, setSearch, collapsedGroups, setCollapsedGroups, nowMs, setFolderMenuOpen,
    folderMenuOpen, setSessionMenuOpen, sessionMenuOpen, rightDrawerOpen, setRightDrawerOpen, mainTab,
    threadRef, handleScroll, imageCache, reactions, setReactions, scopeMode, setScopeMode,
    chatProviderGroups, mcpServers, setMcpServers,
  }
}
