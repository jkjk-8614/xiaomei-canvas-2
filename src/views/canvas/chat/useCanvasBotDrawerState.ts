import { useMemo, useRef, useState } from 'react'
import { canvasChatOptions, canvasImageOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { type CanvasBotProfile, loadBots, type BotSession, DEFAULT_MANAGER_BOT, PROJECT_MEMORY_KEY } from './botProfiles'

export function useCanvasBotDrawerState() {

  const { providers, skills, pickImageFiles, runMultimodalChat, pushToast } = useWorkbench()
  const chatProviders = useMemo(() => canvasChatOptions(providers).providers, [providers])
  const imageProviders = useMemo(() => canvasImageOptions(providers).providers, [providers])

  const [viewMode, setViewMode] = useState<'bot' | 'classic'>('bot')
  const [teamCollapsed, setTeamCollapsed] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [bots, setBots] = useState<CanvasBotProfile[]>(() => loadBots())
  const [activeBotId, setActiveBotId] = useState('bot_manager')
  const [sessionsByBot, setSessionsByBot] = useState<Record<string, BotSession[]>>({
    bot_manager: [{ id: 'default', title: '默认工作会话', messages: [] }],
  })
  const [activeSessionByBot, setActiveSessionByBot] = useState<Record<string, string>>({
    bot_manager: 'default',
  })

  // Bot 设置 / 新建弹窗
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<'profile' | 'skills' | 'memory' | 'permissions'>('profile')
  const [creatingBot, setCreatingBot] = useState(false)
  const [draftBot, setDraftBot] = useState<CanvasBotProfile>(DEFAULT_MANAGER_BOT)
  const [newMemoryText, setNewMemoryText] = useState('')

  // 输入与状态
  const [input, setInput] = useState('')
  const [attachedImages, setAttachedImages] = useState<string[]>([])
  const [refNotice, setRefNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const abortFlagRef = useRef(false)

  // 经典画布 Agent 模式状态
  const [classicSubView, setClassicSubView] = useState<'chat' | 'dispatch' | 'memory' | 'settings' | 'skills' | 'history'>('chat')
  const [classicPopover, setClassicPopover] = useState<'none' | 'add' | 'prefs' | 'model'>('none')
  const [autoFollow, setAutoFollow] = useState(true)
  const [prefMode, setPrefMode] = useState<'skill' | 'agent'>('agent')
  const [prefSkillId, setPrefSkillId] = useState('')
  const [planMode, setPlanMode] = useState(false)
  const [codexHarness, setCodexHarness] = useState(true)
  const [mediaKind, setMediaKind] = useState<'image' | 'video'>('image')
  const [quality, setQuality] = useState<'1K' | '2K' | '4K'>('4K')
  const [aspectRatio, setAspectRatio] = useState('1:1')
  const [classicModelProviderId, setClassicModelProviderId] = useState(imageProviders[0]?.id ?? '')
  const [classicModelName, setClassicModelName] = useState('auto')
  const [classicChatFontSize, setClassicChatFontSize] = useState(14)
  const [projectMemories, setProjectMemories] = useState<Array<{ id: string; kind: string; text: string }>>(() => {
    try {
      const raw = localStorage.getItem(PROJECT_MEMORY_KEY)
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })
  const [projectMemoryDraft, setProjectMemoryDraft] = useState('')
  const [dispatchEnabled, setDispatchEnabled] = useState(false)

  const activeBot = bots.find((b) => b.id === activeBotId) ?? bots[0] ?? DEFAULT_MANAGER_BOT
  const visibleBots = bots.filter((b) => showArchived || !b.archived)

  const botSessions = sessionsByBot[activeBot.id] ?? [{ id: 'default', title: '默认工作会话', messages: [] }]
  const currentSessionId = activeSessionByBot[activeBot.id] ?? botSessions[0].id
  const currentSession = botSessions.find((s) => s.id === currentSessionId) ?? botSessions[0]

  const resolvedChatProvider =
    chatProviders.find((p) => p.id === activeBot.chatProviderId) ??
    chatProviders.find((p) => p.hasKey || p.transport !== 'http') ??
    chatProviders[0]

  const resolvedChatModel =
    (activeBot.chatModel && resolvedChatProvider?.models.includes(activeBot.chatModel)
      ? activeBot.chatModel
      : resolvedChatProvider?.models.find(
          (m) => resolvedChatProvider.modelKinds[m] !== 'image' && resolvedChatProvider.modelKinds[m] !== 'video',
        ) ?? resolvedChatProvider?.models[0]) ?? ''

  const selectedClassicProvider =
    imageProviders.find((p) => p.id === classicModelProviderId) ?? imageProviders[0]

  return {
    setBots, settingsTab, setCreatingBot, setDraftBot, setSettingsTab, setSettingsOpen, draftBot,
    creatingBot, bots, setActiveBotId, setSessionsByBot, setActiveSessionByBot, pushToast, botSessions,
    activeBot, setClassicSubView, setRefNotice, setAttachedImages, input, busy, resolvedChatProvider,
    resolvedChatModel, setError, setInput, setBusy, abortFlagRef, attachedImages, currentSession,
    skills, prefSkillId, runMultimodalChat, viewMode, projectMemories, classicSubView, setViewMode,
    classicChatFontSize, projectMemoryDraft, setProjectMemories, setProjectMemoryDraft, dispatchEnabled,
    setDispatchEnabled, setClassicChatFontSize, setPrefSkillId, error, classicPopover,
    setClassicPopover, pickImageFiles, autoFollow, setAutoFollow, prefMode, setPrefMode, planMode,
    setPlanMode, codexHarness, setCodexHarness, mediaKind, setMediaKind, quality, setQuality,
    aspectRatio, setAspectRatio, imageProviders, selectedClassicProvider, setClassicModelProviderId,
    setClassicModelName, classicModelName, teamCollapsed, visibleBots, showArchived, setShowArchived,
    setTeamCollapsed, settingsOpen, chatProviders, newMemoryText, setNewMemoryText, refNotice,
  }
}
