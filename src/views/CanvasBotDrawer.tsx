import { useMemo, useRef, useState } from 'react'
import {
  IconCheck,
  IconPlus,
  IconSparkle,
  IconX,
} from '../components/NavIcons'
import { ProviderSelectOptions } from '../components/ProviderSelectOptions'
import {
  canvasChatOptions,
  canvasImageOptions,
  groupProvidersByChannel,
  modelDisplayName,
  providerDisplayName,
} from '../providerCapabilities'
import { useWorkbench } from '../store'
import './CanvasBotDrawer.css'

type BotAvatarId = 'star' | 'spark' | 'palette' | 'camera' | 'compass' | 'gem'

interface CanvasBotProfile {
  id: string
  name: string
  role: string
  badge?: string
  avatar: BotAvatarId
  color: string
  systemPrompt: string
  style: string
  chatProviderId: string
  chatModel: string
  imageProviderId: string
  imageModel: string
  skillIds: string[]
  memories: Array<{ id: string; text: string; source: string }>
  archived?: boolean
  isManager?: boolean
}

interface BotChatMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  imageCount?: number
  createdAt: number
}

interface BotSession {
  id: string
  title: string
  messages: BotChatMessage[]
}

const BOTS_STORAGE_KEY = 'xm_canvas_bots_v1'
const PROJECT_MEMORY_KEY = 'xm_canvas_project_memory_v1'

const AVATAR_OPTIONS: Array<{ id: BotAvatarId; label: string; glyph: string }> = [
  { id: 'star', label: 'star', glyph: '★' },
  { id: 'spark', label: 'spark', glyph: '✦' },
  { id: 'palette', label: 'palette', glyph: '◈' },
  { id: 'camera', label: 'camera', glyph: '◎' },
  { id: 'compass', label: 'compass', glyph: '❖' },
  { id: 'gem', label: 'gem', glyph: '◆' },
]

const PERMISSION_LIST = [
  'bot.create',
  'bot.edit',
  'bot.archive',
  'canvas.read',
  'canvas.create_node',
  'canvas.update_node',
  'canvas.connect_edge',
  'canvas.run_node',
  'asset.read',
  'skill.use',
  'memory.remember',
  'memory.forget',
]

const ASPECT_RATIOS = [
  '1:1', '2:3', '3:2', '3:4', '4:3',
  '9:16', '16:9', '21:9', '适配输入', '自定义',
]

const DEFAULT_MANAGER_BOT: CanvasBotProfile = {
  id: 'bot_manager',
  name: '小美总管理',
  role: '总管理 Bot：自然语言创建与管理永久 Bot、协调任务委派与画布执行',
  badge: '总管理',
  avatar: 'star',
  color: '#1b6d54',
  systemPrompt:
    '你是小美画布的默认总管理 Bot。职责：直接响应日常视觉策划咨询、画布结构分析、提示词优化与多步骤生图拆解，回答务实清晰。',
  style: '沉稳、清晰、务实，先明确边界与步骤再推进任务。',
  chatProviderId: '',
  chatModel: '',
  imageProviderId: '',
  imageModel: '',
  skillIds: [],
  memories: [],
  isManager: true,
}

function loadBots(): CanvasBotProfile[] {
  try {
    const raw = localStorage.getItem(BOTS_STORAGE_KEY)
    if (!raw) return [DEFAULT_MANAGER_BOT]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) return [DEFAULT_MANAGER_BOT]
    return parsed
  } catch {
    return [DEFAULT_MANAGER_BOT]
  }
}

function saveBots(bots: CanvasBotProfile[]) {
  try {
    localStorage.setItem(BOTS_STORAGE_KEY, JSON.stringify(bots))
  } catch {
    // ignore storage errors
  }
}

function avatarGlyph(id: BotAvatarId): string {
  return AVATAR_OPTIONS.find((a) => a.id === id)?.glyph ?? '★'
}

export function CanvasBotDrawer({
  canvasTitle = '当前画布',
  selectedContext,
  onOpenNodePicker,
  onInsertPromptNode,
  onInsertPaintNode,
  onClose,
}: {
  canvasTitle?: string
  selectedContext: { texts: string[]; images: string[] }
  onOpenNodePicker: () => void
  onInsertPromptNode: (title: string, body: string) => void
  onInsertPaintNode: (prompt: string) => void
  onClose: () => void
}) {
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

  /* ==================== 模式 B：经典画布 Agent ==================== */
  if (viewMode === 'classic') {
    return (
      <aside className="canvas-classic-agent canvas-toolbar-surface" aria-label="经典画布 Agent">
        <header className="cca-header">
          <div className="cca-head-left">
            <span className="cca-online-dot" aria-hidden="true" />
            <strong>Agent</strong>
            <div className="cca-project-meta">
              <span>{canvasTitle}</span>
              <small>{projectMemories[0]?.text || '还没有确定目标'}</small>
            </div>
            <button
              type="button"
              className={`cca-chip-btn ${classicSubView === 'memory' ? 'active' : ''}`}
              onClick={() => setClassicSubView((v) => (v === 'memory' ? 'chat' : 'memory'))}
            >
              项目记忆
            </button>
          </div>

          <div className="cca-head-right">
            <div className="cca-mode-seg">
              <button type="button" onClick={() => setViewMode('bot')}>Bot工作区</button>
              <button
                type="button"
                className={classicSubView === 'dispatch' ? 'active' : ''}
                onClick={() => setClassicSubView((v) => (v === 'dispatch' ? 'chat' : 'dispatch'))}
              >
                智能分工
              </button>
            </div>
            <button
              type="button"
              className={`cca-icon-btn ${classicSubView === 'settings' ? 'active' : ''}`}
              title="Agent 设置"
              onClick={() => setClassicSubView((v) => (v === 'settings' ? 'chat' : 'settings'))}
            >
              ⚙
            </button>
            <button
              type="button"
              className={`cca-icon-btn ${classicSubView === 'skills' ? 'active' : ''}`}
              title="Skill 管理"
              onClick={() => setClassicSubView((v) => (v === 'skills' ? 'chat' : 'skills'))}
            >
              ⊞
            </button>
            <button
              type="button"
              className={`cca-icon-btn ${classicSubView === 'history' ? 'active' : ''}`}
              title="历史对话"
              onClick={() => setClassicSubView((v) => (v === 'history' ? 'chat' : 'history'))}
            >
              ↺
            </button>
            <button type="button" className="cca-icon-btn" title="新对话" onClick={handleNewBotSession}>
              <IconPlus size={14} />
            </button>
            <button type="button" className="cca-icon-btn" title="关闭" aria-label="关闭画布 Agent" onClick={onClose}>
              <IconX size={14} />
            </button>
          </div>
        </header>

        <div className="cca-body" style={{ fontSize: `${classicChatFontSize}px` }}>
          {classicSubView === 'memory' && (
            <div className="cca-subpanel">
              <div className="cca-subpanel-head">
                <strong>项目记忆</strong>
                <button type="button" className="btn small" onClick={() => setClassicSubView('chat')}>返回对话</button>
              </div>
              <form
                className="cca-mem-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  if (!projectMemoryDraft.trim()) return
                  const next = [{ id: crypto.randomUUID(), kind: '目标', text: projectMemoryDraft.trim() }, ...projectMemories]
                  setProjectMemories(next)
                  localStorage.setItem(PROJECT_MEMORY_KEY, JSON.stringify(next))
                  setProjectMemoryDraft('')
                }}
              >
                <input
                  value={projectMemoryDraft}
                  onChange={(e) => setProjectMemoryDraft(e.target.value)}
                  placeholder="记录本画布的设计目标、风格要求或主推卖点…"
                />
                <button type="submit" className="btn small primary">记住</button>
              </form>
              <ul className="cca-mem-list">
                {projectMemories.length === 0 ? (
                  <li className="muted">暂未记录项目记忆。</li>
                ) : (
                  projectMemories.map((m) => (
                    <li key={m.id}>
                      <span className="cca-tag">{m.kind}</span>
                      <span>{m.text}</span>
                      <button
                        type="button"
                        className="btn small"
                        onClick={() => {
                          const next = projectMemories.filter((x) => x.id !== m.id)
                          setProjectMemories(next)
                          localStorage.setItem(PROJECT_MEMORY_KEY, JSON.stringify(next))
                        }}
                      >
                        删
                      </button>
                    </li>
                  ))
                )}
              </ul>
            </div>
          )}

          {classicSubView === 'dispatch' && (
            <div className="cca-subpanel">
              <div className="cca-subpanel-head">
                <strong>智能分工</strong>
                <button type="button" className="btn small" onClick={() => setClassicSubView('chat')}>返回对话</button>
              </div>
              <label className="cca-check-row">
                <input type="checkbox" checked={dispatchEnabled} onChange={(e) => setDispatchEnabled(e.target.checked)} />
                <span>使用智能分工处理输入框中的任务</span>
              </label>
              <p className="muted">开启后，复杂需求会拆解为「策划拆解 → 提示词撰写 → 绘画节点生成」多步骤执行。</p>
            </div>
          )}

          {classicSubView === 'settings' && (
            <div className="cca-subpanel">
              <div className="cca-subpanel-head">
                <strong>Agent 设置</strong>
                <button type="button" className="btn small" onClick={() => setClassicSubView('chat')}>返回</button>
              </div>
              <label className="field">
                <span>对话文字大小（{classicChatFontSize} px）</span>
                <input
                  type="range"
                  min={12}
                  max={18}
                  value={classicChatFontSize}
                  onChange={(e) => setClassicChatFontSize(Number(e.target.value))}
                />
              </label>
              <button type="button" className="btn small" onClick={() => openBotSettings(activeBot, 'profile')}>
                配置独立对话与生图模型
              </button>
            </div>
          )}

          {classicSubView === 'skills' && (
            <div className="cca-subpanel">
              <div className="cca-subpanel-head">
                <strong>Skill 管理（{skills.length}）</strong>
                <button type="button" className="btn small" onClick={() => setClassicSubView('chat')}>返回</button>
              </div>
              <div className="cca-skill-list">
                {skills.length === 0 ? (
                  <p className="muted">暂无 Skill，可前往「资产管理 → Skill 管理」安装。</p>
                ) : (
                  skills.map((s) => (
                    <div key={s.id} className="cca-skill-row">
                      <div>
                        <strong>{s.name}</strong>
                        <small>{s.description || '对话可用'}</small>
                      </div>
                      <button
                        type="button"
                        className={`btn small ${prefSkillId === s.id ? 'primary' : ''}`}
                        onClick={() => {
                          setPrefSkillId(prefSkillId === s.id ? '' : s.id)
                          setClassicSubView('chat')
                        }}
                      >
                        {prefSkillId === s.id ? '使用中' : '使用'}
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {classicSubView === 'history' && (
            <div className="cca-subpanel">
              <div className="cca-subpanel-head">
                <strong>历史对话</strong>
                <button type="button" className="btn small" onClick={() => setClassicSubView('chat')}>返回</button>
              </div>
              <small className="muted">旧引用仅用于回看，不会带入新任务</small>
              <div className="cca-skill-list">
                {botSessions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`cca-history-item ${s.id === currentSession.id ? 'active' : ''}`}
                    onClick={() => {
                      setActiveSessionByBot((curr) => ({ ...curr, [activeBot.id]: s.id }))
                      setClassicSubView('chat')
                    }}
                  >
                    <strong>{s.title}</strong>
                    <span>{s.messages.length} 条消息</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {classicSubView === 'chat' && (
            currentSession.messages.length === 0 ? (
              <div className="cca-empty-state">
                <p>可以直接询问当前画布，也可以描述要创建、修改和运行的任务。</p>
                <p>需要引用图片时，使用 @ 或添加素材。</p>
              </div>
            ) : (
              <div className="cb-messages-list">
                {currentSession.messages.map((m) => (
                  <div key={m.id} className={`cb-msg ${m.role}`}>
                    <div className="cb-bubble">{m.text}</div>
                    {m.role === 'assistant' && (
                      <div className="cb-msg-actions">
                        <button type="button" className="btn small" onClick={() => onInsertPromptNode('Agent 提示词', m.text)}>
                          生成提示词节点
                        </button>
                        <button type="button" className="btn small primary" onClick={() => onInsertPaintNode(m.text)}>
                          生成绘画节点
                        </button>
                      </div>
                    )}
                  </div>
                ))}
                {busy && <div className="cb-thinking">正在处理画布任务…</div>}
                {error && <div className="error-line" role="alert">{error}</div>}
              </div>
            )
          )}
        </div>

        <div className="cca-footer-wrap">
          {classicPopover === 'add' && (
            <div className="cca-popover cca-add-menu">
              <button type="button" onClick={() => { handleRefCanvasImage(); setClassicPopover('none') }}>
                <strong>从画布选择</strong>
                <small>连续选择参考图</small>
              </button>
              <button
                type="button"
                onClick={async () => {
                  setClassicPopover('none')
                  const picked = await pickImageFiles(true)
                  if (picked.length) setAttachedImages((curr) => Array.from(new Set([...curr, ...picked])).slice(0, 6))
                }}
              >
                <strong>选择图片素材</strong>
                <small>作为 Agent 参考图</small>
              </button>
              <button
                type="button"
                onClick={() => {
                  setClassicPopover('none')
                  onOpenNodePicker()
                }}
              >
                <strong>选择文件夹批量改图</strong>
                <small>交给 Agent 逐张规划与执行</small>
              </button>
            </div>
          )}

          {classicPopover === 'prefs' && (
            <div className="cca-popover cca-prefs-pop">
              <header className="cca-pop-head">
                <strong>生成偏好</strong>
                <div className="cca-pop-head-right">
                  <label className="cca-toggle-mini">
                    <span>自动跟随</span>
                    <input type="checkbox" checked={autoFollow} onChange={(e) => setAutoFollow(e.target.checked)} />
                  </label>
                  <button type="button" className="cca-icon-btn" onClick={() => setClassicPopover('none')}>
                    <IconX size={13} />
                  </button>
                </div>
              </header>

              <div className="cca-pref-row">
                <span>模式</span>
                <div className="cca-seg-mini">
                  <button type="button" className={prefMode === 'skill' ? 'active' : ''} onClick={() => setPrefMode('skill')}>Skill</button>
                  <button type="button" className={prefMode === 'agent' ? 'active' : ''} onClick={() => setPrefMode('agent')}>Agent</button>
                </div>
                <select value={prefSkillId} onChange={(e) => setPrefSkillId(e.target.value)} aria-label="选择技能">
                  <option value="">技能 · 通用助手</option>
                  {skills.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>

              <label className={`cca-switch-card ${planMode ? 'active' : ''}`}>
                <div>
                  <strong>计划模式</strong>
                  <small>先分析，再给出 2-4 个方案</small>
                </div>
                <input type="checkbox" checked={planMode} onChange={(e) => setPlanMode(e.target.checked)} />
              </label>

              <label className={`cca-switch-card ${codexHarness ? 'active' : ''}`}>
                <div>
                  <strong>Codex Harness</strong>
                  <small>复杂任务自动调用工具并回传每一步状态</small>
                </div>
                <input type="checkbox" checked={codexHarness} onChange={(e) => setCodexHarness(e.target.checked)} />
              </label>

              <div className="cca-media-seg">
                <button type="button" className={mediaKind === 'image' ? 'active' : ''} onClick={() => setMediaKind('image')}>图片</button>
                <button type="button" className={mediaKind === 'video' ? 'active' : ''} onClick={() => setMediaKind('video')}>视频</button>
              </div>

              <div className="cca-pref-label">画质</div>
              <div className="cca-quality-seg">
                {(['1K', '2K', '4K'] as const).map((q) => (
                  <button key={q} type="button" className={quality === q ? 'active' : ''} onClick={() => setQuality(q)}>{q}</button>
                ))}
              </div>

              <div className="cca-pref-label">比例</div>
              <div className="cca-ratio-grid">
                {ASPECT_RATIOS.map((r) => (
                  <button key={r} type="button" className={aspectRatio === r ? 'active' : ''} onClick={() => setAspectRatio(r)}>{r}</button>
                ))}
              </div>
              <p className="cca-pref-foot">复杂任务会交给 Codex Harness，简单任务继续走现有单步 Agent。</p>
            </div>
          )}

          {classicPopover === 'model' && (
            <div className="cca-popover cca-model-pop">
              <header className="cca-pop-head">
                <strong><IconSparkle size={14} /> 生图模型</strong>
                <button type="button" className="cca-icon-btn" onClick={() => setClassicPopover('none')}>
                  <IconX size={13} />
                </button>
              </header>
              <div className="cca-model-split">
                <div className="cca-model-col cca-model-platforms">
                  {(() => {
                    const groups = groupProvidersByChannel(imageProviders)
                    const multi = groups.length >= 2
                    return groups.map((group) => (
                      <div key={group.channel} className={`cca-model-group${multi ? ' is-titled' : ''}`}>
                        <small>{multi ? group.label : '生图平台'}</small>
                        {group.providers.map((p) => {
                          const display = providerDisplayName(p)
                          return (
                            <button
                              key={p.id}
                              type="button"
                              title={display}
                              className={selectedClassicProvider?.id === p.id ? 'active' : ''}
                              onClick={() => {
                                setClassicModelProviderId(p.id)
                                setClassicModelName('auto')
                              }}
                            >
                              {display}
                            </button>
                          )
                        })}
                      </div>
                    ))
                  })()}
                </div>
                <div className="cca-model-col">
                  <small>{selectedClassicProvider ? providerDisplayName(selectedClassicProvider) : '生图模型'}</small>
                  <button
                    type="button"
                    className={classicModelName === 'auto' ? 'active' : ''}
                    onClick={() => { setClassicModelName('auto'); setClassicPopover('none') }}
                  >
                    auto
                  </button>
                  {(selectedClassicProvider?.models ?? []).map((m) => {
                    const display = modelDisplayName(selectedClassicProvider?.transport, m)
                    return (
                      <button
                        key={m}
                        type="button"
                        title={display === m ? m : `${display} (${m})`}
                        className={classicModelName === m ? 'active' : ''}
                        onClick={() => { setClassicModelName(m); setClassicPopover('none') }}
                      >
                        {display}
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}

          <form
            className="cca-input-box"
            onSubmit={(e) => {
              e.preventDefault()
              void sendPrompt()
            }}
          >
            {(attachedImages.length > 0 || selectedContext.images.length > 0) && (
              <div className="cb-ctx-strip">
                <IconCheck size={12} /> 已关联 {Math.max(attachedImages.length, selectedContext.images.length)} 张画布参考图
              </div>
            )}
            <textarea
              rows={2}
              value={input}
              placeholder="询问画布，或描述要创建、修改和运行的任务..."
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleTextareaKeyDown}
            />
            <div className="cca-toolbar">
              <div className="cca-toolbar-left">
                <button
                  type="button"
                  className="cca-tool-btn"
                  title="添加素材或任务"
                  onClick={() => setClassicPopover((v) => (v === 'add' ? 'none' : 'add'))}
                >
                  <IconPlus size={14} />
                </button>
                <button
                  type="button"
                  className={`cca-tool-pill ${classicPopover === 'prefs' ? 'active' : ''}`}
                  onClick={() => setClassicPopover((v) => (v === 'prefs' ? 'none' : 'prefs'))}
                >
                  生成偏好 ▾
                </button>
                <button type="button" className="cca-tool-pill" disabled>
                  锁定任务
                </button>
              </div>
              <div className="cca-toolbar-right">
                <button
                  type="button"
                  className="cca-model-trigger"
                  onClick={() => setClassicPopover((v) => (v === 'model' ? 'none' : 'model'))}
                >
                  <span>
                    <strong>{classicModelName}</strong>
                    <small>{selectedClassicProvider?.name || '自动模型'}</small>
                  </span>
                  <span>▾</span>
                </button>
                <button type="submit" className="cca-send-dark" disabled={busy || !input.trim()} aria-label="发送">
                  ➤
                </button>
              </div>
            </div>
          </form>
        </div>
      </aside>
    )
  }

  /* ==================== 模式 A：新版小美 Bot 工作区（默认） ==================== */
  return (
    <aside className={`canvas-bot-workspace canvas-toolbar-surface ${teamCollapsed ? 'is-team-collapsed' : ''}`} aria-label="小美 Bot 工作区">
      {!teamCollapsed && (
        <div className="cb-team-col">
          <header className="cb-team-head">
            <strong>Bot 团队</strong>
            <button type="button" className="cb-icon-mini" title="新建永久 Bot" aria-label="新建永久 Bot" onClick={openCreateBot}>
              <IconPlus size={14} />
            </button>
          </header>

          <div className="cb-team-list">
            {visibleBots.map((bot) => (
              <button
                key={bot.id}
                type="button"
                className={`cb-team-card ${bot.id === activeBot.id ? 'active' : ''}`}
                onClick={() => {
                  setActiveBotId(bot.id)
                  setSettingsOpen(false)
                }}
              >
                <span className="cb-avatar" style={{ background: bot.color }} aria-hidden="true">
                  {avatarGlyph(bot.avatar)}
                </span>
                <div className="cb-team-card-copy">
                  <div className="cb-team-card-title">
                    <strong>{bot.name}</strong>
                    {bot.badge && <span className="cb-role-badge">{bot.badge}</span>}
                  </div>
                  <small>{bot.role}</small>
                </div>
              </button>
            ))}
          </div>

          <label className="cb-team-foot">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            <span>显示已归档 Bot</span>
          </label>
        </div>
      )}

      <div className="cb-main-col">
        <header className="cb-main-head">
          <div className="cb-main-head-left">
            <button
              type="button"
              className="cb-icon-mini"
              title={teamCollapsed ? '展开 Bot 团队' : '收起 Bot 团队'}
              onClick={() => setTeamCollapsed((v) => !v)}
            >
              ☰
            </button>
            <div>
              <strong>{activeBot.name}</strong>
              <small>{activeBot.badge || '专业 Bot'} · {busy ? '运行中' : '就绪'}</small>
            </div>
          </div>
          <div className="cb-main-head-right">
            <button
              type="button"
              className={`cb-icon-mini ${settingsOpen ? 'active' : ''}`}
              title="Bot 设置"
              aria-label="Bot 设置"
              onClick={() => (settingsOpen ? setSettingsOpen(false) : openBotSettings(activeBot, 'profile'))}
            >
              ⚙
            </button>
            <button
              type="button"
              className="cb-icon-mini"
              title="切换到经典画布 Agent"
              aria-label="切换到经典画布 Agent"
              onClick={() => setViewMode('classic')}
            >
              ↩
            </button>
            <button type="button" className="cb-icon-mini" title="关闭工作区" aria-label="关闭工作区" onClick={onClose}>
              <IconX size={14} />
            </button>
          </div>
        </header>

        {settingsOpen ? (
          <div className="cb-settings-pane">
            <div className="cb-settings-top">
              <strong>{creatingBot ? '新建永久 Bot' : `Bot 设置 · ${activeBot.name}`}</strong>
              <button type="button" className="cb-icon-mini" onClick={() => setSettingsOpen(false)}>
                <IconX size={13} />
              </button>
            </div>

            {!creatingBot && (
              <div className="cb-settings-tabs" role="tablist">
                {(
                  [
                    ['profile', '档案与模型'],
                    ['skills', 'Skills'],
                    ['memory', '长期记忆'],
                    ['permissions', '权限与任务'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={settingsTab === key}
                    className={settingsTab === key ? 'active' : ''}
                    onClick={() => setSettingsTab(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="cb-settings-scroll">
              {settingsTab === 'profile' && (
                <div className="cb-form-stack">
                  <label className="cb-field">
                    <span>名称</span>
                    <input
                      value={draftBot.name}
                      onChange={(e) => setDraftBot({ ...draftBot, name: e.target.value })}
                      placeholder="例如：电商视觉总监"
                    />
                  </label>
                  <label className="cb-field">
                    <span>角色职责</span>
                    <input
                      value={draftBot.role}
                      onChange={(e) => setDraftBot({ ...draftBot, role: e.target.value })}
                      placeholder="负责画布视觉策划、提示词改写与分镜拆解"
                    />
                  </label>
                  <div className="cb-two-col">
                    <label className="cb-field">
                      <span>形象</span>
                      <select
                        value={draftBot.avatar}
                        onChange={(e) => setDraftBot({ ...draftBot, avatar: e.target.value as BotAvatarId })}
                      >
                        {AVATAR_OPTIONS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                      </select>
                    </label>
                    <label className="cb-field">
                      <span>颜色</span>
                      <input
                        type="color"
                        value={draftBot.color}
                        onChange={(e) => setDraftBot({ ...draftBot, color: e.target.value })}
                        className="cb-color-input"
                      />
                    </label>
                  </div>
                  <label className="cb-field">
                    <span>系统指令</span>
                    <textarea
                      rows={4}
                      value={draftBot.systemPrompt}
                      onChange={(e) => setDraftBot({ ...draftBot, systemPrompt: e.target.value })}
                    />
                  </label>
                  <label className="cb-field">
                    <span>风格与人格</span>
                    <input
                      value={draftBot.style}
                      onChange={(e) => setDraftBot({ ...draftBot, style: e.target.value })}
                    />
                  </label>
                  <div className="cb-two-col">
                    <label className="cb-field">
                      <span>独立对话平台</span>
                      <select
                        value={draftBot.chatProviderId}
                        onChange={(e) => setDraftBot({ ...draftBot, chatProviderId: e.target.value, chatModel: '' })}
                      >
                        <option value="">自动选择动态模型</option>
                        <ProviderSelectOptions providers={chatProviders} />
                      </select>
                    </label>
                    <label className="cb-field">
                      <span>独立对话模型</span>
                      <select
                        value={draftBot.chatModel}
                        onChange={(e) => setDraftBot({ ...draftBot, chatModel: e.target.value })}
                      >
                        <option value="">默认</option>
                        {(chatProviders.find((p) => p.id === draftBot.chatProviderId)?.models ?? []).map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="cb-two-col">
                    <label className="cb-field">
                      <span>独立生图平台</span>
                      <select
                        value={draftBot.imageProviderId}
                        onChange={(e) => setDraftBot({ ...draftBot, imageProviderId: e.target.value, imageModel: '' })}
                      >
                        <option value="">自动选择动态模型</option>
                        <ProviderSelectOptions providers={imageProviders} />
                      </select>
                    </label>
                    <label className="cb-field">
                      <span>独立生图模型</span>
                      <select
                        value={draftBot.imageModel}
                        onChange={(e) => setDraftBot({ ...draftBot, imageModel: e.target.value })}
                      >
                        <option value="">默认</option>
                        {(imageProviders.find((p) => p.id === draftBot.imageProviderId)?.models ?? []).map((m) => (
                          <option key={m} value={m}>{m}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                </div>
              )}

              {settingsTab === 'skills' && (
                <div className="cb-form-stack">
                  <small className="muted">勾选要绑定到此 Bot 的 Skill（已安装 {skills.length} 个）：</small>
                  {skills.length === 0 ? (
                    <p className="muted">还没有安装 Skill，可前往「资产管理 → Skill 管理」添加。</p>
                  ) : (
                    skills.map((skill) => {
                      const checked = draftBot.skillIds.includes(skill.id)
                      return (
                        <label key={skill.id} className="cb-skill-check">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setDraftBot({
                                ...draftBot,
                                skillIds: e.target.checked
                                  ? [...draftBot.skillIds, skill.id]
                                  : draftBot.skillIds.filter((id) => id !== skill.id),
                              })
                            }
                          />
                          <span>
                            <strong>{skill.name}</strong>
                            <small>{skill.description}</small>
                          </span>
                        </label>
                      )
                    })
                  )}
                </div>
              )}

              {settingsTab === 'memory' && (
                <div className="cb-form-stack">
                  <div className="cb-mem-add">
                    <input
                      value={newMemoryText}
                      onChange={(e) => setNewMemoryText(e.target.value)}
                      placeholder="添加该 Bot 的独立长期记忆（禁止填写密钥）"
                    />
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => {
                        if (!newMemoryText.trim()) return
                        setDraftBot({
                          ...draftBot,
                          memories: [
                            { id: crypto.randomUUID(), text: newMemoryText.trim(), source: '手动录入' },
                            ...draftBot.memories,
                          ],
                        })
                        setNewMemoryText('')
                      }}
                    >
                      记住
                    </button>
                  </div>
                  {draftBot.memories.length === 0 ? (
                    <p className="muted">暂无独立长期记忆。</p>
                  ) : (
                    draftBot.memories.map((m) => (
                      <div key={m.id} className="cb-mem-item">
                        <div>
                          <span>{m.text}</span>
                          <small>{m.source}</small>
                        </div>
                        <button
                          type="button"
                          className="btn small"
                          onClick={() =>
                            setDraftBot({ ...draftBot, memories: draftBot.memories.filter((x) => x.id !== m.id) })
                          }
                        >
                          删除
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}

              {settingsTab === 'permissions' && (
                <div className="cb-perm-grid">
                  {PERMISSION_LIST.map((perm) => (
                    <label key={perm} className="cb-perm-item">
                      <input type="checkbox" checked disabled={draftBot.isManager} readOnly />
                      <code>{perm}</code>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <footer className="cb-settings-foot">
              <button type="button" className="btn small" onClick={() => setSettingsOpen(false)}>取消</button>
              <button
                type="button"
                className="cb-save-btn"
                disabled={!draftBot.name.trim()}
                onClick={handleSaveBotConfig}
              >
                {creatingBot ? '创建永久 Bot' : settingsTab === 'skills' ? '保存绑定' : '保存配置'}
              </button>
            </footer>
          </div>
        ) : (
          <>
            <div className="cb-session-bar">
              <select
                aria-label="切换 Bot 会话"
                value={currentSession.id}
                onChange={(e) =>
                  setActiveSessionByBot((curr) => ({ ...curr, [activeBot.id]: e.target.value }))
                }
              >
                {botSessions.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
              </select>
              <button type="button" className="cb-new-session-btn" onClick={handleNewBotSession}>
                + 新会话
              </button>
            </div>

            <div className="cb-chat-scroll">
              {currentSession.messages.length === 0 ? (
                <div className="cb-welcome">
                  <span className="cb-welcome-avatar" style={{ background: activeBot.color }} aria-hidden="true">
                    {avatarGlyph(activeBot.avatar)}
                  </span>
                  <strong>{activeBot.name}</strong>
                  <p>{activeBot.role}</p>
                  <div className="cb-quick-chips">
                    <button type="button" onClick={openCreateBot}>创建专业 Bot</button>
                    <button type="button" onClick={() => void sendPrompt('请汇报当前 Bot 团队成员和已配置的对话/生图模型状态。')}>
                      查看团队状态
                    </button>
                    <button type="button" onClick={() => void sendPrompt('请分析当前画布选中节点的文案和视觉方向，并给出下一步优化建议。')}>
                      分析当前画布
                    </button>
                  </div>
                </div>
              ) : (
                <div className="cb-messages-list">
                  {currentSession.messages.map((m) => (
                    <div key={m.id} className={`cb-msg ${m.role}`}>
                      <div className="cb-bubble">{m.text}</div>
                      {m.role === 'assistant' && (
                        <div className="cb-msg-actions">
                          <button type="button" className="btn small" onClick={() => onInsertPromptNode(`${activeBot.name} 提示词`, m.text)}>
                            生成提示词节点
                          </button>
                          <button type="button" className="btn small primary" onClick={() => onInsertPaintNode(m.text)}>
                            生成绘画节点
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                  {busy && <div className="cb-thinking">{activeBot.name} 正在思考…</div>}
                  {error && <div className="error-line" role="alert">{error}</div>}
                </div>
              )}
            </div>

            <form
              className="cb-composer"
              onSubmit={(e) => {
                e.preventDefault()
                void sendPrompt()
              }}
            >
              <div className="cb-composer-status">
                {refNotice ? (
                  <span className="cb-ref-warn" role="status">{refNotice}</span>
                ) : attachedImages.length > 0 || selectedContext.images.length > 0 ? (
                  <span className="cb-ref-ok">已关联 {Math.max(attachedImages.length, selectedContext.images.length)} 张画布图</span>
                ) : (
                  <span />
                )}
                <small>实时连接</small>
              </div>
              <textarea
                rows={2}
                value={input}
                placeholder="向当前 Bot 发消息...（如让总管理创建专业 Bot 或协作操作画布）"
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleTextareaKeyDown}
              />
              <div className="cb-composer-tools">
                <button type="button" className="cb-pill-tool" onClick={handleRefCanvasImage}>
                  引用画布图
                </button>
                <button
                  type="button"
                  className="cb-pill-tool is-model"
                  onClick={() => openBotSettings(activeBot, 'profile')}
                >
                  {activeBot.chatModel || '自动动态模型（点此配置）'}
                </button>
              </div>
              <div className="cb-composer-actions">
                <button
                  type="button"
                  className="cb-stop-btn"
                  disabled={!busy}
                  onClick={() => {
                    abortFlagRef.current = true
                    setBusy(false)
                  }}
                >
                  停止
                </button>
                <button type="submit" className="cb-send-btn" disabled={busy || !input.trim()}>
                  发送
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </aside>
  )
}
