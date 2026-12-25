import { type CanvasBotProfile, saveBots, type BotChatMessage } from './botProfiles'
import type { useCanvasBotDrawerState } from './useCanvasBotDrawerState'
import type { CanvasBotDrawer } from './CanvasBotDrawer'

type SourceProps = Parameters<typeof CanvasBotDrawer>[0]

interface Inputs {
  canvasBotDrawerState: ReturnType<typeof useCanvasBotDrawerState>
  selectedContext: SourceProps['selectedContext']
}

export function useBotActions({ canvasBotDrawerState, selectedContext }: Inputs) {
  const {
    setBots, settingsTab, setCreatingBot, setDraftBot, setSettingsTab, setSettingsOpen, draftBot,
    creatingBot, bots, setActiveBotId, setSessionsByBot, setActiveSessionByBot, pushToast, botSessions,
    activeBot, setClassicSubView, setRefNotice, setAttachedImages, input, busy, resolvedChatProvider,
    resolvedChatModel, setError, setInput, setBusy, abortFlagRef, attachedImages, currentSession,
    skills, prefSkillId, runMultimodalChat,
  } = canvasBotDrawerState

  function updateBots(next: CanvasBotProfile[]) {
    setBots(next)
    saveBots(next)
  }

  function openBotSettings(bot: CanvasBotProfile, tab: typeof settingsTab = 'profile') {
    setCreatingBot(false)
    setDraftBot({ ...bot, skillIds: [...bot.skillIds], memories: [...bot.memories] })
    setSettingsTab(tab)
    setSettingsOpen(true)
  }

  function openCreateBot() {
    setCreatingBot(true)
    setDraftBot({
      id: `bot-${Date.now()}`,
      name: '',
      role: '',
      avatar: 'spark',
      color: '#0e7490',
      systemPrompt: '',
      style: '简洁直接，直接输出可执行方案。',
      chatProviderId: '',
      chatModel: '',
      imageProviderId: '',
      imageModel: '',
      skillIds: [],
      memories: [],
    })
    setSettingsTab('profile')
    setSettingsOpen(true)
  }

  function handleSaveBotConfig() {
    if (!draftBot.name.trim()) return
    if (creatingBot) {
      const created: CanvasBotProfile = {
        ...draftBot,
        name: draftBot.name.trim(),
        role: draftBot.role.trim() || '专业视觉与画布协作 Bot',
      }
      updateBots([...bots, created])
      setActiveBotId(created.id)
      setSessionsByBot((curr) => ({
        ...curr,
        [created.id]: [{ id: 'default', title: '默认工作会话', messages: [] }],
      }))
      setActiveSessionByBot((curr) => ({ ...curr, [created.id]: 'default' }))
      pushToast({ title: '已创建永久 Bot', body: created.name, tone: 'success' })
    } else {
      updateBots(bots.map((item) => (item.id === draftBot.id ? draftBot : item)))
      pushToast({ title: '已保存 Bot 配置', body: draftBot.name, tone: 'success' })
    }
    setSettingsOpen(false)
  }

  function handleNewBotSession() {
    const id = `s-${Date.now()}`
    const nextNum = botSessions.length + 1
    setSessionsByBot((curr) => ({
      ...curr,
      [activeBot.id]: [...botSessions, { id, title: `工作会话 ${nextNum}`, messages: [] }],
    }))
    setActiveSessionByBot((curr) => ({ ...curr, [activeBot.id]: id }))
    setClassicSubView('chat')
  }

  function handleRefCanvasImage() {
    if (selectedContext.images.length === 0) {
      setRefNotice('请先在画布上选中包含图片的节点')
      window.setTimeout(() => setRefNotice(''), 3500)
      return
    }
    setRefNotice('')
    setAttachedImages((curr) => Array.from(new Set([...curr, ...selectedContext.images])).slice(0, 6))
  }

  async function sendPrompt(overrideText?: string) {
    const q = (overrideText ?? input).trim()
    if (!q || busy) return
    if (!resolvedChatProvider || !resolvedChatModel) {
      setError('请先在「API 设置」或 Bot 设置中配置可用的对话模型平台')
      return
    }
    setError('')
    if (!overrideText) setInput('')
    setBusy(true)
    abortFlagRef.current = false

    const imagesToSend = Array.from(new Set([...attachedImages, ...selectedContext.images])).slice(0, 4)
    const userMsg: BotChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: q,
      imageCount: imagesToSend.length,
      createdAt: Date.now(),
    }

    const appendMsg = (msg: BotChatMessage) => {
      setSessionsByBot((curr) => {
        const list = curr[activeBot.id] ?? [{ id: 'default', title: '默认工作会话', messages: [] }]
        return {
          ...curr,
          [activeBot.id]: list.map((s) =>
            s.id === currentSession.id ? { ...s, messages: [...s.messages, msg] } : s,
          ),
        }
      })
    }

    appendMsg(userMsg)
    setAttachedImages([])

    try {
      const boundSkillPrompts = activeBot.skillIds
        .map((id) => skills.find((s) => s.id === id)?.systemPrompt)
        .filter(Boolean)
      const prefSkillPrompt = prefSkillId ? skills.find((s) => s.id === prefSkillId)?.systemPrompt : ''
      const memBlock = activeBot.memories.length
        ? `\n\n【长期记忆】\n${activeBot.memories.map((m) => `- ${m.text}`).join('\n')}`
        : ''
      const ctxBlock = selectedContext.texts.length
        ? `\n\n【当前画布选中节点的参考文本】\n${selectedContext.texts.join('\n---\n')}`
        : ''

      const res = await runMultimodalChat({
        providerId: resolvedChatProvider.id,
        model: resolvedChatModel,
        systemPrompt: [
          activeBot.systemPrompt,
          activeBot.style ? `风格要求：${activeBot.style}` : '',
          ...boundSkillPrompts,
          prefSkillPrompt,
          memBlock,
          '若输出生图提示词，请条理清晰便于直接落到画布节点。',
        ]
          .filter(Boolean)
          .join('\n\n'),
        userPrompt: `${q}${ctxBlock}`,
        imagePaths: imagesToSend,
      })

      if (!abortFlagRef.current && res?.reply) {
        appendMsg({
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: res.reply,
          createdAt: Date.now(),
        })
      }
    } catch (err) {
      if (!abortFlagRef.current) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      setBusy(false)
    }
  }

  function handleTextareaKeyDown(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      void sendPrompt()
    }
  }

  return {
    handleNewBotSession, openBotSettings, handleRefCanvasImage, sendPrompt, handleTextareaKeyDown,
    openCreateBot, handleSaveBotConfig,
  }
}
