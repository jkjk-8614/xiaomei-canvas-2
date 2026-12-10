import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from 'react'
import { api, type CommerceProductSnapshot } from '../api'
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconFilm,
  IconImage,
  IconImageTool,
  IconLayers,
  IconPlus,
  IconRefresh,
  IconSparkle,
  IconX,
} from '../components/NavIcons'
import { canvasChatOptions } from '../providerCapabilities'
import { useWorkbench } from '../store'
import { appendCollectRecord } from './commerceStorage'
import { commerceHost } from './commerceSources'
import { CommerceArchiveSection } from './CommerceArchiveSection'
import {
  jdAccessMessage,
  RESOURCE_REFS,
  type CommerceProductTab,
  type ResourceRefKey,
  type XiaomeiChatMessage,
} from './commerceXiaomeiUtils'
import type { CommerceAnalyzePayload } from './CommerceDesktop'
import './CommerceXiaomeiPanel.css'

const ANALYSIS_TOOLS: Array<{
  id: string
  title: string
  tone: 'amber' | 'sky' | 'emerald' | 'rose'
  refs: ResourceRefKey[]
  prompt: string
}> = [
  {
    id: 'reviews_qa',
    title: '分析评价/问大家',
    tone: 'amber',
    refs: ['basic', 'reviews', 'qa'],
    prompt: '请结合当前商品的买家评价与问大家内容，提炼核心好评卖点、差评痛点、买家最顾虑的 3 个问题，并给出首图与详情页的信任背书改版建议。',
  },
  {
    id: 'detail_structure',
    title: '详情结构诊断',
    tone: 'sky',
    refs: ['basic', 'detailLong'],
    prompt: '请结合当前商品的详情页长图与基础信息，逐屏拆解现有详情页的视觉结构与逻辑节奏，指出转化流失点，并输出一份高转化 6 屏详情页重构框架。',
  },
  {
    id: 'main_image',
    title: '主图诊断',
    tone: 'emerald',
    refs: ['basic', 'mainImages'],
    prompt: '请仔细观察当前商品的主图，从点击率（CTR）、主体占比、核心卖点传达、光影质感与差异化五个维度打分并给出 5 张高点击主图重拍/重绘提示词建议。',
  },
  {
    id: 'product_video',
    title: '商品视频诊断',
    tone: 'rose',
    refs: ['basic', 'video', 'mainImages'],
    prompt: '请结合当前商品的核心卖点、主图与视频线索，诊断当前短视频的转化表现，并输出一条 15~30 秒高完播电商带货分镜脚本（含前 3 秒黄金钩子与画面镜头）。',
  },
]

function formatClockTime(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 独立原创矢量小美头像徽标 */
export function XiaomeiAvatar({ size = 28 }: { size?: number }) {
  return (
    <span className="cxm-avatar" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 40 40" width={size} height={size}>
        <defs>
          <linearGradient id="xmAvatarBg" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#dff5fb" />
            <stop offset="100%" stopColor="#9cd9ea" />
          </linearGradient>
          <linearGradient id="xmHair" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#0f7690" />
            <stop offset="100%" stopColor="#1d4f6b" />
          </linearGradient>
        </defs>
        <rect width="40" height="40" rx="12" fill="url(#xmAvatarBg)" />
        <path d="M9 21c0-8 5-13 11-13s11 5 11 13v9c-2 2-5 3-11 3s-9-1-11-3v-9Z" fill="url(#xmHair)" />
        <circle cx="20" cy="21" r="8.2" fill="#fff3e6" />
        <path d="M11.8 18.5c2.2-3.5 5.4-5.2 8.8-5.2 3.4 0 6.2 1.8 7.6 5.2-2.2-1.4-4.7-2.2-7.8-2.2-3.2 0-6.1.8-8.6 2.2Z" fill="url(#xmHair)" />
        <circle cx="17" cy="21.5" r="1.35" fill="#172536" />
        <circle cx="23" cy="21.5" r="1.35" fill="#172536" />
        <circle cx="17.45" cy="21.05" r="0.45" fill="#ffffff" />
        <circle cx="23.45" cy="21.05" r="0.45" fill="#ffffff" />
        <ellipse cx="14.6" cy="23.4" rx="1.4" ry="0.8" fill="#fda4af" opacity="0.7" />
        <ellipse cx="25.4" cy="23.4" rx="1.4" ry="0.8" fill="#fda4af" opacity="0.7" />
        <path d="M18.2 24.4c1 .9 2.6.9 3.6 0" stroke="#c26d5a" strokeWidth="1.2" strokeLinecap="round" fill="none" />
      </svg>
    </span>
  )
}

/** 收起态右侧停靠轨右下角的「小美」悬浮唤起球（不与原生 WebView2 区域重叠，100% 可点击） */
export function CommerceXiaomeiDockOrb({
  hasProduct,
  onOpen,
}: {
  hasProduct: boolean
  onOpen: () => void
}) {
  return (
    <aside className="cxm-collapsed-rail" aria-label="小美商品助手入口">
      <button
        type="button"
        className={`cxm-float-orb ${hasProduct ? 'is-ready' : ''}`}
        title="展开小美商品分析助手"
        aria-label="展开小美商品分析助手"
        onClick={onOpen}
      >
        <XiaomeiAvatar size={36} />
        <span className="cxm-float-orb-dot" aria-hidden="true" />
      </button>
    </aside>
  )
}

function buildProductContextText(
  tab: CommerceProductTab,
  refs: ResourceRefKey[],
): string {
  const snap = tab.snapshot
  const blocks: string[] = []
  blocks.push(`商品链接：${tab.url}`)
  blocks.push(`商品标题：${snap?.title || tab.title || commerceHost(tab.url)}`)
  if (snap?.price) blocks.push(`售价：¥${snap.price}`)
  if (snap?.sales) blocks.push(`销量热度：${snap.sales}`)
  if (snap?.description) blocks.push(`页面摘要：${snap.description}`)
  if (snap?.params?.length) blocks.push(`参数属性：${snap.params.slice(0, 12).join('；')}`)
  if (tab.materials['商品信息']?.trim()) {
    blocks.push(`手动补充商品信息：${tab.materials['商品信息'].trim()}`)
  }
  if (refs.includes('skus')) {
    const skuList = snap?.skus?.length ? snap.skus.join('、') : tab.materials['规格型号']?.trim()
    if (skuList) blocks.push(`SKU 规格（共 ${snap?.skus?.length || 0} 个）：${skuList}`)
  }
  if (refs.includes('reviews')) {
    const rv = snap?.reviews?.length ? snap.reviews.join('\n- ') : tab.materials['用户评价']?.trim()
    if (rv) blocks.push(`用户评价摘录：\n- ${rv}`)
  }
  if (refs.includes('qa')) {
    const qaText = snap?.qa?.length ? snap.qa.join('\n- ') : tab.materials['问大家']?.trim()
    if (qaText) blocks.push(`问大家摘录：\n- ${qaText}`)
  }
  if (refs.includes('video')) {
    const vid = snap?.videos?.length ? snap.videos.join('\n') : tab.materials['商品视频']?.trim()
    if (vid) blocks.push(`商品视频线索：${vid}`)
  }
  if (refs.includes('mainImages') && snap?.mainImages?.length) {
    blocks.push(`已识别商品主图 ${snap.mainImages.length} 张`)
  }
  if (refs.includes('detailLong') && snap?.detailImages?.length) {
    blocks.push(`已识别详情页图片 ${snap.detailImages.length} 张`)
  }
  return blocks.join('\n')
}

export function CommerceXiaomeiPanel({
  tab,
  extracting,
  onRefreshSnapshot,
  onUpdateTab,
  onClose,
  onOpenReport,
  onOpenImageTab,
}: {
  tab: CommerceProductTab
  extracting: boolean
  onRefreshSnapshot: (loadJdDetails?: boolean) => Promise<CommerceProductSnapshot | undefined>
  onUpdateTab: (updater: (curr: CommerceProductTab) => CommerceProductTab) => void
  onClose: () => void
  onOpenReport: (payload: CommerceAnalyzePayload) => void
  onOpenImageTab: (url: string) => void
}) {
  const providers = useWorkbench((s) => s.providers)
  const skills = useWorkbench((s) => s.skills)
  const imageCache = useWorkbench((s) => s.imageCache)
  const pickImageFiles = useWorkbench((s) => s.pickImageFiles)
  const ensureImageUrl = useWorkbench((s) => s.ensureImageUrl)
  const runMultimodalChat = useWorkbench((s) => s.runMultimodalChat)
  const pushToast = useWorkbench((s) => s.pushToast)

  const chatProviders = useMemo(() => canvasChatOptions(providers).providers.flatMap((provider) => {
    const models = provider.models.filter((model) => provider.modelKinds?.[model] === 'chat')
    return models.length ? [{ ...provider, models }] : []
  }), [providers])
  const [chatSelection, setChatSelection] = useState({ providerId: '', model: '' })
  const chatProvider = chatProviders.find((provider) => provider.id === chatSelection.providerId)
    ?? chatProviders.find((provider) => provider.hasKey || provider.transport !== 'http')
    ?? chatProviders[0]
  const chatModels = chatProvider?.models ?? []
  const chatModel = chatProvider?.id === chatSelection.providerId && chatModels.includes(chatSelection.model)
    ? chatSelection.model
    : chatModels[0] ?? ''

  const [toolsOpen, setToolsOpen] = useState(true)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [refMenuOpen, setRefMenuOpen] = useState(false)
  const [skillMenuOpen, setSkillMenuOpen] = useState(false)
  const [mentionOpen, setMentionOpen] = useState(false)

  const [selectedRefs, setSelectedRefs] = useState<ResourceRefKey[]>(['basic'])
  const [selectedSkillId, setSelectedSkillId] = useState('')
  const [draft, setDraft] = useState('')
  const [pastedImages, setPastedImages] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [busyHint, setBusyHint] = useState('')
  const [openedAt] = useState(() => Date.now())

  const chatScrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const composerFormRef = useRef<HTMLFormElement>(null)

  const snap = tab.snapshot
  const productTitle = snap?.title || tab.title || commerceHost(tab.url)
  const activeSkill = skills.find((s) => s.id === selectedSkillId)

  useEffect(() => {
    const el = chatScrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [tab.messages.length, busy])

  function toggleRef(key: ResourceRefKey) {
    setSelectedRefs((prev) =>
      prev.includes(key)
        ? (prev.length > 1 ? prev.filter((item) => item !== key) : prev)
        : [...prev, key],
    )
  }

  function insertRefChip(key: ResourceRefKey) {
    setSelectedRefs((prev) => (prev.includes(key) ? prev : [...prev, key]))
    const meta = RESOURCE_REFS.find((r) => r.key === key)
    if (meta) {
      setDraft((prev) => {
        const cleaned = prev.endsWith('@') ? prev.slice(0, -1) : prev
        if (cleaned.includes(meta.tag)) return cleaned
        return `${cleaned}${cleaned && !cleaned.endsWith(' ') ? ' ' : ''}${meta.tag} `
      })
    }
    setMentionOpen(false)
    textareaRef.current?.focus()
  }

  function handleNewConversation() {
    if (tab.messages.length > 0) {
      const firstUser = tab.messages.find((m) => m.role === 'user')?.text
      const snapSession = {
        id: `hs-${Date.now()}`,
        title: (firstUser || productTitle).slice(0, 28),
        updatedAt: Date.now(),
        messages: tab.messages,
      }
      onUpdateTab((curr) => ({
        ...curr,
        messages: [],
        historySessions: [snapSession, ...curr.historySessions].slice(0, 12),
      }))
    }
    setHistoryOpen(false)
    setDraft('')
    setPastedImages([])
    pushToast({ title: '已新建商品研究对话', body: productTitle.slice(0, 28), tone: 'success' })
  }

  async function handlePasteImage(event: ClipboardEvent<HTMLTextAreaElement>) {
    const items = Array.from(event.clipboardData?.items ?? [])
    const imgItem = items.find((item) => item.type.startsWith('image/'))
    if (!imgItem) return
    event.preventDefault()
    const file = imgItem.getAsFile()
    if (!file) return
    try {
      const reader = new FileReader()
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('读取剪贴板图片失败'))
        reader.readAsDataURL(file)
      })
      const savedPath = await api.saveCanvasClipboardImage(dataUrl)
      void ensureImageUrl(savedPath)
      setPastedImages((prev) => Array.from(new Set([...prev, savedPath])).slice(0, 6))
      pushToast({ title: '已粘贴参考图', body: '发送问题时将一并交给小美多模态分析', tone: 'success' })
    } catch (err) {
      pushToast({ title: '粘贴图片失败', body: String(err), tone: 'error' })
    }
  }

  async function handlePickArchiveImages() {
    const picked = await pickImageFiles(true)
    if (!picked.length) return
    for (const p of picked) void ensureImageUrl(p)
    onUpdateTab((curr) => ({
      ...curr,
      localImages: Array.from(new Set([...curr.localImages, ...picked])).slice(0, 12),
    }))
  }

  async function sendQuestion(questionText: string, overrideRefs?: ResourceRefKey[]) {
    const cleanQ = questionText.trim()
    if (!cleanQ || busy) return
    if (!chatProvider || !chatModel) {
      pushToast({ title: '尚未配置聊天模型', body: '请前往「API 设置」，为平台添加聊天模型。', tone: 'error' })
      return
    }

    const refsToUse = Array.from(new Set(overrideRefs && overrideRefs.length > 0 ? overrideRefs : selectedRefs))
    // 自动识别用户输入文本中的 @主图 / @详情页长图 等标签
    for (const meta of RESOURCE_REFS) {
      if (cleanQ.includes(meta.tag) && !refsToUse.includes(meta.key)) {
        refsToUse.push(meta.key)
      }
    }

    const userMsg: XiaomeiChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      kind: 'user',
      text: cleanQ,
      refs: refsToUse,
      imageCount: pastedImages.length,
      createdAt: Date.now(),
    }

    onUpdateTab((curr) => ({ ...curr, messages: [...curr.messages, userMsg] }))
    if (!overrideRefs) setDraft('')
    setBusy(true)
    setMentionOpen(false)
    setRefMenuOpen(false)
    setSkillMenuOpen(false)

    try {
      const imagePaths: string[] = [...pastedImages, ...tab.localImages]

      // 如引用了 @主图，自动把商品主图下载为本地图片交给多模态模型
      if (refsToUse.includes('mainImages') && snap?.mainImages?.length) {
        setBusyHint('正在准备商品主图用于 AI 视觉分析…')
        const mainLocal = await api.prepareCommerceReferenceImages(snap.mainImages, false).catch(() => [])
        imagePaths.push(...mainLocal)
      }
      // 如引用了 @详情页长图，自动把详情图纵向拼接为完整详情长图交给多模态模型
      if (refsToUse.includes('detailLong') && snap?.detailImages?.length) {
        setBusyHint('正在拼接详情页长图用于结构诊断…')
        const longLocal = await api.prepareCommerceReferenceImages(snap.detailImages, true).catch(() => [])
        imagePaths.push(...longLocal)
      }

      const uniqueImages = Array.from(new Set(imagePaths)).slice(0, 6)
      setBusyHint('小美正在深度分析商品资料…')

      const systemPrompt = [
        '你是「小美」，小美画布内置的资深电商商品研究专家与视觉策划总监。',
        '请结合提供的商品档案、真实主图/详情长图、买家评价与问大家，给出条理清晰、可执行、直接提升点击率与转化率的专业分析。',
        activeSkill?.systemPrompt ? `附加专业技能规范（${activeSkill.name}）：\n${activeSkill.systemPrompt}` : '',
      ].filter(Boolean).join('\n\n')

      const contextText = buildProductContextText(tab, refsToUse)
      const historyLines = tab.messages
        .slice(-6)
        .map((m) => `${m.role === 'user' ? '用户' : '小美'}：${m.text}`)
        .join('\n')

      const userPrompt = [
        '【当前商品上下文】',
        contextText,
        historyLines ? `【近期对话】\n${historyLines}` : '',
        `【本次分析需求】\n${cleanQ}`,
      ].filter(Boolean).join('\n\n')

      const res = await runMultimodalChat({
        providerId: chatProvider.id,
        model: chatModel,
        systemPrompt,
        userPrompt,
        imagePaths: uniqueImages,
      })

      if (res?.reply) {
        const replyMsg: XiaomeiChatMessage = {
          id: `a-${Date.now()}`,
          role: 'assistant',
          kind: 'reply',
          text: res.reply,
          imageCount: uniqueImages.length,
          createdAt: Date.now(),
        }
        onUpdateTab((curr) => ({ ...curr, messages: [...curr.messages, replyMsg] }))
        appendCollectRecord(tab.url, `${productTitle.slice(0, 32)} · ${cleanQ.slice(0, 26)}`, res.reply)
        setPastedImages([])
      }
    } catch (err) {
      pushToast({ title: '商品分析请求失败', body: String(err), tone: 'error' })
    } finally {
      setBusy(false)
      setBusyHint('')
    }
  }

  function handleComposerSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void sendQuestion(draft)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Escape' && mentionOpen) {
      event.preventDefault()
      setMentionOpen(false)
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (event.nativeEvent.isComposing || event.keyCode === 229) return
      composerFormRef.current?.requestSubmit()
    }
  }

  const latestReply = [...tab.messages].reverse().find((m) => m.role === 'assistant' && m.kind !== 'intro')?.text ?? ''
  const extraRefCount = selectedRefs.filter((k) => k !== 'basic').length
  const accessMessage = jdAccessMessage(tab.url)
  const statusText = accessMessage || (extracting
    ? '正在读取商品信息…'
    : snap && (snap.price || snap.sales || snap.mainImages.length > 0)
      ? `已抓取 ${snap.mainImages.length} 张主图 · ${snap.detailImages.length} 张详情图`
      : '已连接当前商品页 · 可随时刷新抓取')

  return (
    <aside className="cxm-panel" aria-label="小美商品分析助手">
      {/* 1. 通顶标题行：小美头像 + 标题 + 新建 / 历史 / 关闭 */}
      <header className="cxm-header">
        <div className="cxm-header-brand">
          <XiaomeiAvatar size={26} />
          <strong>小美</strong>
        </div>
        <div className="cxm-header-ops">
          <button
            type="button"
            className="cxm-icon-btn"
            title="新建商品研究对话"
            aria-label="新建对话"
            onClick={handleNewConversation}
          >
            <IconPlus size={15} />
          </button>
          <button
            type="button"
            className={`cxm-icon-btn ${historyOpen ? 'is-active' : ''}`}
            title="当前商品历史对话"
            aria-label="历史对话"
            onClick={() => setHistoryOpen((v) => !v)}
          >
            <IconRefresh size={14} />
          </button>
          <button
            type="button"
            className="cxm-icon-btn"
            title="收起小美面板"
            aria-label="关闭小美面板"
            onClick={onClose}
          >
            <IconX size={15} />
          </button>
        </div>
      </header>

      {/* 2. 可折叠「商品档案与资料」三段式资产卡片视图 */}
      <CommerceArchiveSection
        tab={tab}
        extracting={extracting}
        onRefreshSnapshot={onRefreshSnapshot}
        onUpdateTab={onUpdateTab}
        onPickLocalImages={() => void handlePickArchiveImages()}
        onOpenImageTab={onOpenImageTab}
        onInsertRef={insertRefChip}
        onQuickAnalyze={(prompt, refs) => {
          setSelectedRefs(refs)
          void sendQuestion(prompt, refs)
        }}
      />

      {/* 3. 研究状态与导出行 */}
      <div className="cxm-status-row">
        <div className="cxm-status-copy">
          <strong>商品研究</strong>
          <span>{statusText}</span>
        </div>
        <div className="cxm-export-wrap">
          <button
            type="button"
            className="cxm-icon-btn"
            title="导出报告或发送到画布 / 电商工作台"
            aria-label="导出商品研究报告"
            aria-expanded={exportMenuOpen}
            onClick={() => setExportMenuOpen((v) => !v)}
          >
            <IconDownload size={14} />
          </button>
          {exportMenuOpen && (
            <div className="cxm-popover-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setExportMenuOpen(false)
                  onOpenReport({
                    link: tab.url,
                    title: productTitle,
                    materials: tab.materials,
                    imagePaths: tab.localImages,
                    report: latestReply || buildProductContextText(tab, selectedRefs),
                  })
                }}
              >
                进入深度报告与画布发送
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setExportMenuOpen(false)
                  const text = latestReply || buildProductContextText(tab, selectedRefs)
                  void navigator.clipboard?.writeText(text).then(() => {
                    pushToast({ title: '已复制研究内容', body: productTitle.slice(0, 28), tone: 'success' })
                  })
                }}
              >
                复制当前研究总结
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setExportMenuOpen(false)
                  onRefreshSnapshot()
                }}
              >
                重新抓取商品页面数据
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 4. 主对话区 / 历史会话列表 */}
      <div className="cxm-chat-body" ref={chatScrollRef}>
        {historyOpen ? (
          <div className="cxm-history-list">
            <div className="cxm-history-head">
              <strong>当前标签历史对话</strong>
              <button type="button" className="cxm-mini-btn" onClick={() => setHistoryOpen(false)}>返回对话</button>
            </div>
            {tab.historySessions.length === 0 ? (
              <p className="cxm-history-empty">暂无历史对话，点击右上角「+」新建对话后会自动归档在此。</p>
            ) : (
              tab.historySessions.map((hs) => (
                <button
                  key={hs.id}
                  type="button"
                  className="cxm-history-item"
                  onClick={() => {
                    onUpdateTab((curr) => ({ ...curr, messages: hs.messages }))
                    setHistoryOpen(false)
                  }}
                >
                  <strong>{hs.title}</strong>
                  <small>{hs.messages.length} 条消息 · {formatClockTime(hs.updatedAt)}</small>
                </button>
              ))
            )}
          </div>
        ) : (
          <>
            {/* 首条自动洞察卡片（1:1 对齐旧版图 2！） */}
            {!accessMessage && <article className="cxm-intro-msg">
              <p className="cxm-intro-lead">已经帮你看了这个商品 👇</p>
              <p className="cxm-intro-title">
                <span>商品：</span>
                {productTitle}
              </p>
              <ul className="cxm-intro-metrics">
                <li>
                  <span className="cxm-metric-emoji" aria-hidden="true">💰</span>
                  <span>{snap?.price ? `价格从 ${snap.price}` : '价格将在页面加载完成后自动识别'}</span>
                </li>
                <li>
                  <span className="cxm-metric-emoji" aria-hidden="true">🎨</span>
                  <span>
                    {snap?.skus?.length
                      ? `一共有 ${snap.skus.length} 个 SKU`
                      : '可点开「商品档案与资料」查看或刷新 SKU'}
                  </span>
                </li>
                <li>
                  <span className="cxm-metric-emoji" aria-hidden="true">🔥</span>
                  <span>{snap?.sales ? snap.sales : `主图 ${snap?.mainImages?.length ?? 0} 张 · 详情图 ${snap?.detailImages?.length ?? 0} 张`}</span>
                </li>
              </ul>
              <p className="cxm-intro-tip">
                在对话中可以通过{' '}
                <button type="button" className="cxm-ref-chip" onClick={() => setMentionOpen(true)}>@</button>{' '}
                来引用页面上的资源/数据，比如{' '}
                <button type="button" className="cxm-ref-chip" onClick={() => insertRefChip('mainImages')}>@主图</button>{' '}
                可以把主图发给 AI 进行分析，{' '}
                <button type="button" className="cxm-ref-chip" onClick={() => insertRefChip('detailLong')}>@详情页长图</button>{' '}
                可以发送详情页长图
              </p>
              <footer className="cxm-msg-foot">
                <span>小美 · {formatClockTime(tab.snapshotUpdatedAt ?? openedAt)}</span>
                <button
                  type="button"
                  className="cxm-copy-mini"
                  title="复制商品摘要"
                  aria-label="复制商品摘要"
                  onClick={() => {
                    void navigator.clipboard?.writeText(buildProductContextText(tab, ['basic', 'skus'])).then(() => {
                      pushToast({ title: '已复制商品摘要', body: productTitle.slice(0, 26), tone: 'success' })
                    })
                  }}
                >
                  <IconImageTool tool="copy" size={12} />
                </button>
              </footer>
            </article>}

            {/* 后续真实对话流 */}
            {tab.messages.map((msg) => (
              <article key={msg.id} className={`cxm-msg is-${msg.role}`}>
                {msg.role === 'user' ? (
                  <div className="cxm-user-bubble">
                    <div>{msg.text}</div>
                    {msg.imageCount ? <small>附带 {msg.imageCount} 张图片</small> : null}
                  </div>
                ) : (
                  <div className="cxm-ai-reply">
                    <div className="cxm-ai-reply-text">{msg.text}</div>
                    <footer className="cxm-msg-foot">
                      <span>小美 · {formatClockTime(msg.createdAt)}</span>
                      <button
                        type="button"
                        className="cxm-copy-mini"
                        title="复制回复"
                        onClick={() => {
                          void navigator.clipboard?.writeText(msg.text).then(() => {
                            pushToast({ title: '已复制分析内容', body: '', tone: 'success' })
                          })
                        }}
                      >
                        <IconImageTool tool="copy" size={12} />
                      </button>
                      <button
                        type="button"
                        className="cxm-inline-action"
                        onClick={() =>
                          onOpenReport({
                            link: tab.url,
                            title: productTitle,
                            materials: tab.materials,
                            imagePaths: tab.localImages,
                            report: msg.text,
                          })
                        }
                      >
                        发送到画布 / 工作台 →
                      </button>
                    </footer>
                  </div>
                )}
              </article>
            ))}

            {busy && (
              <div className="cxm-thinking" role="status">
                <span className="cxm-pulse-dot" aria-hidden="true" />
                <span>{busyHint || '小美正在思考…'}</span>
              </div>
            )}
          </>
        )}
      </div>

      {/* 5. 可折叠「| 分析工具」快捷诊断卡片 */}
      <section className="cxm-tools-section">
        <button
          type="button"
          className="cxm-tools-head"
          aria-expanded={toolsOpen}
          onClick={() => setToolsOpen((v) => !v)}
        >
          <span className="cxm-tools-label">
            <i className="cxm-tools-bar" aria-hidden="true" />
            <strong>分析工具</strong>
          </span>
          {toolsOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
        </button>

        {toolsOpen && (
          <div className="cxm-tools-grid">
            {ANALYSIS_TOOLS.map((tool) => (
              <button
                key={tool.id}
                type="button"
                className="cxm-tool-card"
                disabled={busy}
                onClick={() => {
                  setSelectedRefs(tool.refs)
                  void sendQuestion(tool.prompt, tool.refs)
                }}
              >
                <span className={`cxm-tool-icon tone-${tool.tone}`} aria-hidden="true">
                  {tool.id === 'reviews_qa' && <IconImageTool tool="text" size={14} />}
                  {tool.id === 'detail_structure' && <IconLayers size={14} />}
                  {tool.id === 'main_image' && <IconImage size={14} />}
                  {tool.id === 'product_video' && <IconFilm size={14} />}
                </span>
                <span className="cxm-tool-name">{tool.title}</span>
                <IconChevronRight size={13} />
              </button>
            ))}
          </div>
        )}
      </section>

      {/* 6. 底部对话输入与工具栏 */}
      <footer className="cxm-composer-wrap">
        {/* @ 引用上拉浮窗 */}
        {(mentionOpen || refMenuOpen) && (
          <div className="cxm-floating-pop" role="listbox" aria-label="引用页面资源">
            <div className="cxm-floating-pop-head">
              <strong>引用当前页面资源</strong>
              <button
                type="button"
                className="cxm-pop-close"
                aria-label="关闭引用菜单"
                onClick={() => {
                  setMentionOpen(false)
                  setRefMenuOpen(false)
                }}
              >
                <IconX size={12} />
              </button>
            </div>
            {RESOURCE_REFS.map((meta) => {
              const checked = selectedRefs.includes(meta.key)
              return (
                <button
                  key={meta.key}
                  type="button"
                  className={`cxm-pop-option ${checked ? 'is-selected' : ''}`}
                  onClick={() => {
                    if (mentionOpen) insertRefChip(meta.key)
                    else toggleRef(meta.key)
                  }}
                >
                  <span className="cxm-pop-opt-main">
                    <strong>{meta.tag}</strong>
                    <small>{meta.hint}</small>
                  </span>
                  {checked && <IconCheck size={13} />}
                </button>
              )
            })}
          </div>
        )}

        {/* 技能选择浮窗 */}
        {skillMenuOpen && (
          <div className="cxm-floating-pop" role="listbox" aria-label="选择分析技能">
            <div className="cxm-floating-pop-head">
              <strong>选择电商分析技能</strong>
              <button type="button" className="cxm-pop-close" onClick={() => setSkillMenuOpen(false)}>
                <IconX size={12} />
              </button>
            </div>
            <button
              type="button"
              className={`cxm-pop-option ${!selectedSkillId ? 'is-selected' : ''}`}
              onClick={() => { setSelectedSkillId(''); setSkillMenuOpen(false) }}
            >
              <span className="cxm-pop-opt-main">
                <strong>默认小美商品专家</strong>
                <small>通用电商选品、卖点拆解与视觉诊断</small>
              </span>
              {!selectedSkillId && <IconCheck size={13} />}
            </button>
            {skills.map((sk) => (
              <button
                key={sk.id}
                type="button"
                className={`cxm-pop-option ${selectedSkillId === sk.id ? 'is-selected' : ''}`}
                onClick={() => { setSelectedSkillId(sk.id); setSkillMenuOpen(false) }}
              >
                <span className="cxm-pop-opt-main">
                  <strong>{sk.name}</strong>
                  <small>{sk.description || '自定义专业技能'}</small>
                </span>
                {selectedSkillId === sk.id && <IconCheck size={13} />}
              </button>
            ))}
          </div>
        )}

        {/* 已粘贴图片预览条 */}
        {pastedImages.length > 0 && (
          <div className="cxm-pasted-row">
            {pastedImages.map((path) => (
              <div key={path} className="cxm-pasted-chip">
                {imageCache[path] ? <img src={imageCache[path]} alt="粘贴截图" /> : <span>图</span>}
                <button
                  type="button"
                  aria-label="移除参考图"
                  onClick={() => setPastedImages((prev) => prev.filter((p) => p !== path))}
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        <form ref={composerFormRef} className="cxm-input-card" onSubmit={handleComposerSubmit}>
          <label htmlFor="cxm-chat-input" className="cxm-sr-only">向小美提问商品分析问题</label>
          <textarea
            id="cxm-chat-input"
            ref={textareaRef}
            placeholder="输入问题，粘贴图片，或用 @ 引用页面资源"
            value={draft}
            disabled={busy}
            onChange={(e) => {
              const next = e.target.value
              setDraft(next)
              if (next.endsWith('@')) {
                setMentionOpen(true)
                setRefMenuOpen(false)
                setSkillMenuOpen(false)
              } else if (mentionOpen && !next.includes('@')) {
                setMentionOpen(false)
              }
            }}
            onKeyDown={handleKeyDown}
            onPaste={(e) => void handlePasteImage(e)}
          />

          <div className="cxm-composer-bar">
            <div className="cxm-composer-left">
              <button
                type="button"
                className="cxm-base-pill"
                aria-expanded={refMenuOpen}
                title="点击勾选要带入对话的页面资源"
                onClick={() => {
                  setRefMenuOpen((v) => !v)
                  setSkillMenuOpen(false)
                  setMentionOpen(false)
                }}
              >
                <span>基础信息{extraRefCount > 0 ? ` +${extraRefCount}` : ''}</span>
              </button>

              <button
                type="button"
                className="cxm-skill-btn"
                aria-expanded={skillMenuOpen}
                onClick={() => {
                  setSkillMenuOpen((v) => !v)
                  setRefMenuOpen(false)
                  setMentionOpen(false)
                }}
              >
                <IconSparkle size={13} />
                <span>{activeSkill ? activeSkill.name.slice(0, 6) : '技能'}</span>
                <IconChevronDown size={11} />
              </button>

              <span className="cxm-resource-hint">
                {extraRefCount > 0
                  ? selectedRefs
                      .filter((k) => k !== 'basic')
                      .map((k) => RESOURCE_REFS.find((r) => r.key === k)?.label)
                      .filter(Boolean)
                      .join(' · ')
                  : '未选择资源'}
              </span>
            </div>

            <div className="cxm-composer-right">
              <label htmlFor="cxm-chat-provider" className="cxm-sr-only">API 平台</label>
              <select
                id="cxm-chat-provider"
                name="providerId"
                className="cxm-provider-select"
                title={chatProvider ? `API 平台 · ${chatProvider.name}` : '请在 API 设置中配置聊天模型'}
                value={chatProvider?.id ?? ''}
                disabled={busy || !chatProvider}
                onChange={(e) => setChatSelection({ providerId: e.target.value, model: '' })}
              >
                {!chatProvider && <option value="">暂无聊天平台</option>}
                {chatProviders.map((provider) => (
                  <option key={provider.id} value={provider.id}>{provider.name}</option>
                ))}
              </select>

              <label htmlFor="cxm-chat-model" className="cxm-sr-only">聊天模型</label>
              <select
                id="cxm-chat-model"
                name="model"
                className="cxm-model-select"
                title={chatModel ? `聊天模型 · ${chatModel}` : undefined}
                value={chatModel}
                disabled={busy || !chatModel}
                onChange={(e) => setChatSelection({ providerId: chatProvider.id, model: e.target.value })}
              >
                {!chatModel && <option value="">暂无聊天模型</option>}
                {chatModels.map((model) => (
                  <option key={model} value={model}>{model}</option>
                ))}
              </select>

              <button
                type="submit"
                className="cxm-send-btn"
                aria-label="发送商品分析请求"
                title="发送（Enter）"
                disabled={busy || !draft.trim()}
              >
                ↑
              </button>
            </div>
          </div>
        </form>
      </footer>
    </aside>
  )
}
