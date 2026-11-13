import { useMemo, useState } from 'react'
import { useWorkbench } from '../store'
import { AssetsView } from './AssetsView'
import { PromptsView } from './PromptsView'

/* =========================================================================
 * 1. 商品分析台 (原版 1:1 浏览器标签地址栏 + 左中右三栏 + 小美商品研究助手)
 * ========================================================================= */
export function CommerceAnalysisView() {
  const {
    providers,
    imageCache,
    pickImageFiles,
    ensureImageUrl,
    runMultimodalChat,
    patchDraft,
    setTab,
  } = useWorkbench()

  const activeProvider = providers[0]
  const [urlInput, setUrlInput] = useState(
    'https://item.taobao.com/item.htm?id=8829103941',
  )
  const [recentLinks, setRecentLinks] = useState<string[]>([
    'https://item.taobao.com/item.htm?id=8829103941',
    'https://detail.1688.com/offer/761092831.html',
  ])
  const [productName, setProductName] = useState('手作 DIY 纪念木质相框礼盒')
  const [sellingPoints, setSellingPoints] = useState(
    '一站式配齐、到手直接画、高清透明有机玻璃、天然胡桃木色相框',
  )
  const [imagePaths, setImagePaths] = useState<string[]>([])
  const [report, setReport] = useState('')
  const [busy, setBusy] = useState(false)
  const [showAssistant, setShowAssistant] = useState(true)
  const [chatQuestion, setChatQuestion] = useState('')

  function handleAddLink() {
    const trimmed = urlInput.trim()
    if (!trimmed) return
    if (!recentLinks.includes(trimmed)) {
      setRecentLinks([trimmed, ...recentLinks])
    }
  }

  async function handleStartAnalyze() {
    if (!activeProvider) {
      useWorkbench.setState({ bannerError: '请先在 API 设置中配置模型平台' })
      return
    }
    setBusy(true)
    const res = await runMultimodalChat({
      providerId: activeProvider.id,
      model: activeProvider.models[0] ?? '',
      systemPrompt:
        '你是小美商品研究助手与资深电商视觉策划总监。请结合商品链接、卖点与实拍参考图，输出：一、搜索页竞品差异化洞察；二、目标人群购买痛点；三、5屏高转化主图与详情页视觉分镜脚本（每屏含主副标题文案、构图光影说明、可直接用于生图的完整提示词）。',
      userPrompt: `商品链接：${urlInput}\n商品标题：${productName}\n核心卖点：${sellingPoints}\n附加问题：${chatQuestion}`,
      imagePaths,
    })
    setBusy(false)
    if (res) {
      setReport(res.reply)
    }
  }

  return (
    <div className="commerce-workbench">
      {/* 原版顶部：浏览器式标签栏与地址栏 */}
      <header className="commerce-browser-bar">
        <div className="row">
          <span className="commerce-tab-chip">
            <i className="xm-mini-badge">小</i>
            商品分析台
          </span>
          <button
            type="button"
            className="btn small"
            onClick={() => setUrlInput('')}
          >
            ＋
          </button>
          <button type="button" className="btn small">
            ‹
          </button>
          <button type="button" className="btn small">
            ›
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => void handleStartAnalyze()}
          >
            ↻
          </button>
        </div>

        <div className="commerce-address-box">
          <span>◉</span>
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="输入淘宝 / 天猫 / 1688 / 京东 / 拼多多商品链接…"
          />
          <button
            type="button"
            className="btn small"
            onClick={handleAddLink}
            title="加入工作区链接"
          >
            ↗
          </button>
        </div>

        <div className="row">
          <span className="badge ok">本地分析服务</span>
          <button type="button" className="btn small">
            翻译中文
          </button>
          <button type="button" className="btn small">
            登录当前平台
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => setShowAssistant((v) => !v)}
          >
            ⋮
          </button>
        </div>
      </header>

      {/* 原版二级标题动作条 */}
      <div className="commerce-subbar">
        <div>
          <strong>商品分析台</strong>
          <span className="muted" style={{ marginLeft: 10 }}>
            搜索结果页即时分析 · 商品详情页再进入深度采集 · 只读取真实可见数据
          </span>
        </div>
        <div className="row">
          <button type="button" className="btn small">
            登录当前平台
          </button>
          <button type="button" className="btn small">
            检查状态
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => setReport('')}
          >
            清除会话
          </button>
          <button
            type="button"
            className="btn small primary"
            disabled={busy}
            onClick={() => void handleStartAnalyze()}
          >
            {busy ? '分析中…' : '开始分析'}
          </button>
          <button
            type="button"
            className="btn small"
            onClick={async () => {
              const picked = await pickImageFiles(true)
              for (const p of picked) void ensureImageUrl(p)
              setImagePaths(picked)
            }}
          >
            导入结果 / 商品图
          </button>
        </div>
      </div>

      {/* 原版左中右三栏主体 */}
      <div
        className="commerce-three-col"
        style={{
          gridTemplateColumns: showAssistant
            ? '250px 1fr 360px'
            : '250px 1fr',
        }}
      >
        {/* 左栏：本地工作区与最近访问 */}
        <aside className="card">
          <div className="row between">
            <strong>本地工作区与最近访问</strong>
            <button
              type="button"
              className="btn small primary"
              onClick={handleAddLink}
            >
              添加链接
            </button>
          </div>
          <div className="muted">最近访问</div>
          <ul className="task-list">
            {recentLinks.map((lnk) => (
              <li
                key={lnk}
                className="task-item"
                style={{ cursor: 'pointer' }}
                onClick={() => setUrlInput(lnk)}
              >
                <div className="mono muted" style={{ wordBreak: 'break-all' }}>
                  {lnk}
                </div>
              </li>
            ))}
          </ul>
          <div className="muted">来源概览</div>
          <div className="chips">
            <span className="chip">淘宝 / 天猫</span>
            <span className="chip">1688</span>
            <span className="chip">京东</span>
            <span className="chip">小红书</span>
          </div>
        </aside>

        {/* 中栏：商品页面采集与完整报告 */}
        <section className="card">
          <div className="row between">
            <strong>淘宝 / 1688 商品页面区域</strong>
            <span className="badge ok">
              {report ? '已完成采集分析' : '尚未开始采集'}
            </span>
          </div>

          <div className="two-col">
            <label className="field">
              <span>商品标题</span>
              <input
                value={productName}
                onChange={(e) => setProductName(e.target.value)}
              />
            </label>
            <label className="field">
              <span>核心规格与卖点</span>
              <input
                value={sellingPoints}
                onChange={(e) => setSellingPoints(e.target.value)}
              />
            </label>
          </div>

          {imagePaths.length > 0 && (
            <div className="thumb-row">
              {imagePaths.map((p) =>
                imageCache[p] ? (
                  <img key={p} src={imageCache[p]} alt="商品图" className="thumb" />
                ) : (
                  <span key={p} className="mono muted">
                    {p}
                  </span>
                ),
              )}
            </div>
          )}

          <label className="field" style={{ flex: 1 }}>
            <div className="row between">
              <span>深度研究与五屏主图策划报告</span>
              {report && (
                <button
                  type="button"
                  className="btn small primary"
                  onClick={() => {
                    patchDraft({
                      kind: imagePaths.length > 0 ? 'image2image' : 'text2image',
                      prompt: report,
                      referencePaths: imagePaths,
                    })
                    setTab('canvas')
                  }}
                >
                  查看完整报告并推送到小美画布 →
                </button>
              )}
            </div>
            <textarea
              rows={13}
              value={report}
              onChange={(e) => setReport(e.target.value)}
              placeholder="点击上方「开始分析」或右侧小美商品研究助手生成竞品拆解与主图分镜方案…"
            />
          </label>
        </section>

        {/* 右栏：原版「小美商品研究助手」 */}
        {showAssistant && (
          <aside className="card">
            <div className="row between">
              <strong>小美商品研究助手</strong>
              <div className="row">
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    setChatQuestion('')
                    setReport('')
                  }}
                >
                  新建对话
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => setShowAssistant(false)}
                >
                  关闭
                </button>
              </div>
            </div>

            <div className="task-item">
              <strong>商品档案与资料</strong>
              <div className="muted">
                当前商品：{productName || '未命名'}（参考图 {imagePaths.length} 张）
              </div>
            </div>

            <label className="field">
              <span>向小美助手提问（如：提炼痛点主图、对比同行差评）</span>
              <textarea
                rows={4}
                value={chatQuestion}
                onChange={(e) => setChatQuestion(e.target.value)}
                placeholder="例如：帮我把这款相框拆解成 5 张详情页卖点图，写出每屏文案和生图提示词"
              />
            </label>

            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void handleStartAnalyze()}
            >
              {busy ? '小美助手正在思考…' : '发送给小美研究助手'}
            </button>
          </aside>
        )}
      </div>
    </div>
  )
}

/* =========================================================================
 * 2. 资产管理 (原版 1:1 四标签页：素材 / 工作流 / 提示词模板 / Skill 管理)
 * ========================================================================= */
export function AssetManagerHubView() {
  const {
    canvases,
    skills,
    createSkill,
    deleteSkill,
    deleteCanvas,
    setTab,
  } = useWorkbench()

  const [subTab, setSubTab] = useState<'assets' | 'workflows' | 'prompts' | 'skills'>('assets')
  const [skillName, setSkillName] = useState('')
  const [skillDesc, setSkillDesc] = useState('')
  const [skillPrompt, setSkillPrompt] = useState('')

  async function handleAddSkill(e: React.FormEvent) {
    e.preventDefault()
    const ok = await createSkill({
      name: skillName,
      description: skillDesc,
      systemPrompt: skillPrompt,
    })
    if (ok) {
      setSkillName('')
      setSkillDesc('')
      setSkillPrompt('')
    }
  }

  return (
    <div className="page-container">
      <header className="page-banner">
        <div>
          <h1>资产管理</h1>
          <p className="muted">统一管理素材、提示词模板、工作流与 Skill。</p>
        </div>
        <span className="badge ok">准备就绪</span>
      </header>

      <div className="segmented" style={{ alignSelf: 'flex-start' }}>
        <button
          type="button"
          className={subTab === 'assets' ? 'active' : ''}
          onClick={() => setSubTab('assets')}
        >
          素材
        </button>
        <button
          type="button"
          className={subTab === 'workflows' ? 'active' : ''}
          onClick={() => setSubTab('workflows')}
        >
          工作流
        </button>
        <button
          type="button"
          className={subTab === 'prompts' ? 'active' : ''}
          onClick={() => setSubTab('prompts')}
        >
          提示词模板
        </button>
        <button
          type="button"
          className={subTab === 'skills' ? 'active' : ''}
          onClick={() => setSubTab('skills')}
        >
          Skill 管理
        </button>
      </div>

      {subTab === 'assets' && <AssetsView />}
      {subTab === 'prompts' && <PromptsView />}

      {subTab === 'workflows' && (
        <section className="card">
          <div className="row between">
            <h2>已保存的画布工作流（{canvases.length}）</h2>
            <button
              type="button"
              className="btn small primary"
              onClick={() => setTab('canvas')}
            >
              前往小美画布编辑
            </button>
          </div>
          {canvases.length === 0 ? (
            <p className="muted">
              暂无已保存的工作流，可在「小美画布 → 工作流」中将当前节点连线保存为模板。
            </p>
          ) : (
            <ul className="task-list">
              {canvases.map((c) => (
                <li key={c.id} className="task-item row between">
                  <div>
                    <strong>{c.title}</strong>
                    <div className="muted mono">
                      更新于 {new Date(c.updatedAt * 1000).toLocaleString()}
                    </div>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => setTab('canvas')}
                    >
                      在画布中打开
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={() => deleteCanvas(c.id)}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {subTab === 'skills' && (
        <div className="split-grid">
          <section className="card">
            <h2>安装 / 新建 Skill</h2>
            <form onSubmit={handleAddSkill} className="stack">
              <label className="field">
                <span>Skill 名称</span>
                <input
                  value={skillName}
                  onChange={(e) => setSkillName(e.target.value)}
                  placeholder="例如：电商精修光影指导"
                  required
                />
              </label>
              <label className="field">
                <span>功能说明</span>
                <input
                  value={skillDesc}
                  onChange={(e) => setSkillDesc(e.target.value)}
                  placeholder="简述适用场景"
                />
              </label>
              <label className="field">
                <span>元提示词（系统指令）</span>
                <textarea
                  rows={5}
                  value={skillPrompt}
                  onChange={(e) => setSkillPrompt(e.target.value)}
                  required
                />
              </label>
              <button type="submit" className="btn primary">
                保存 Skill
              </button>
            </form>
          </section>

          <section className="card">
            <h2>Skill 库（{skills.length}）</h2>
            <ul className="task-list">
              {skills.map((s) => (
                <li key={s.id} className="task-item">
                  <div className="row between">
                    <strong>{s.name}</strong>
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={() => deleteSkill(s.id)}
                    >
                      删除
                    </button>
                  </div>
                  {s.description && <div className="muted">{s.description}</div>}
                  <p className="prompt-line">{s.systemPrompt}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      )}
    </div>
  )
}

/* =========================================================================
 * 3. 灵感案例 (原版 1:1 发现·学习·应用 + 筛选栏 + 案例网格)
 * ========================================================================= */
const INSPIRATION_CASES = [
  {
    id: 'case-frame',
    title: '手作礼盒开箱平铺主图（一站式配齐）',
    model: 'gpt-image-1',
    taskType: '电商主图',
    source: '官方精选',
    favorite: true,
    tags: ['礼盒', '平铺俯拍', '高转化主图'],
    prompt:
      '商业摄影俯拍平铺构图，中央为胡桃木质感相框，左侧整齐排列彩色丙烯马克笔，右侧摆放卡通贴纸与配件，米白极简台面，柔和自然窗光，高清细节。',
  },
  {
    id: 'case-table',
    title: '温馨桌面第一人称手作场景图',
    model: 'gemini-3-pro-image',
    taskType: '场景详情页',
    source: '官方精选',
    favorite: true,
    tags: ['场景图', '生活氛围', '木质桌面'],
    prompt:
      '温暖午后阳光斜射在原木书桌上，双手正在相框透明板上绘制纪念图案，周围散落彩笔与干花装饰，浅景深，真实自然生活感。',
  },
  {
    id: 'case-cosmetic',
    title: '护肤精华液水波纹光影海报',
    model: 'gpt-image-1',
    taskType: '美妆海报',
    source: '社区案例',
    favorite: false,
    tags: ['美妆', '水波纹', '高级感'],
    prompt:
      '极简商业静物摄影，磨砂玻璃精华液瓶伫立在清澈水面波纹中央，顶部冷白柔光箱折射通透水光，纯净浅米色背景，8K 超清细节。',
  },
]

export function InspirationView() {
  const { patchDraft, setTab, createPromptTemplate } = useWorkbench()
  const [query, setQuery] = useState('')
  const [taskFilter, setTaskFilter] = useState('全部任务')
  const [sourceFilter, setSourceFilter] = useState('全部来源')
  const [onlyFav, setOnlyFav] = useState(false)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return INSPIRATION_CASES.filter((c) => {
      if (taskFilter !== '全部任务' && c.taskType !== taskFilter) return false
      if (sourceFilter !== '全部来源' && c.source !== sourceFilter) return false
      if (onlyFav && !c.favorite) return false
      if (!q) return true
      return (
        c.title.toLowerCase().includes(q) ||
        c.prompt.toLowerCase().includes(q)
      )
    })
  }, [query, taskFilter, sourceFilter, onlyFav])

  return (
    <div className="page-container">
      <header className="page-banner">
        <div>
          <div className="eyebrow">发现 · 学习 · 应用</div>
          <h1>灵感案例</h1>
          <p className="muted">按模型和任务查找提示词、参考素材与制作步骤。</p>
        </div>
        <div className="row">
          <button type="button" className="btn">
            管理来源
          </button>
          <button type="button" className="btn primary">
            同步全部
          </button>
        </div>
      </header>

      <section className="card">
        <div className="row between">
          <div className="row">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索提示词或案例标题…"
            />
            <select
              value={taskFilter}
              onChange={(e) => setTaskFilter(e.target.value)}
            >
              <option value="全部任务">全部任务</option>
              <option value="电商主图">电商主图</option>
              <option value="场景详情页">场景详情页</option>
              <option value="美妆海报">美妆海报</option>
            </select>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
            >
              <option value="全部来源">全部来源</option>
              <option value="官方精选">官方精选</option>
              <option value="社区案例">社区案例</option>
            </select>
          </div>
          <label className="row" style={{ cursor: 'pointer', fontSize: 13 }}>
            <input
              type="checkbox"
              checked={onlyFav}
              onChange={(e) => setOnlyFav(e.target.checked)}
            />
            <span>只看收藏</span>
          </label>
        </div>

        <div className="case-grid">
          {filtered.map((c) => (
            <div key={c.id} className="task-item">
              <div className="row between">
                <strong>{c.title}</strong>
                <span className="badge ok">{c.taskType}</span>
              </div>
              <div className="chips">
                <span className="chip">{c.model}</span>
                {c.tags.map((t) => (
                  <span key={t} className="chip">
                    {t}
                  </span>
                ))}
              </div>
              <p className="prompt-line">{c.prompt}</p>
              <div className="row">
                <button
                  type="button"
                  className="btn small primary"
                  onClick={() => {
                    patchDraft({ prompt: c.prompt })
                    setTab('canvas')
                  }}
                >
                  应用到小美画布
                </button>
                <button
                  type="button"
                  className="btn small"
                  onClick={() =>
                    void createPromptTemplate({
                      title: c.title,
                      body: c.prompt,
                      tags: c.tags,
                    })
                  }
                >
                  收藏到模板库
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

/* =========================================================================
 * 4. 设计大脑 (原版 1:1 工作室左栏 + 设计讨论/灵感与资产/项目记录 + 团队协作)
 * ========================================================================= */
export function DesignBrainView() {
  const {
    providers,
    skills,
    createSkill,
    runMultimodalChat,
    setTab,
  } = useWorkbench()

  const [brainModule, setBrainModule] = useState<'discuss' | 'assets' | 'records'>('discuss')
  const [brief, setBrief] = useState(
    '产品：DIY 手作纪念相框礼盒；目标：打造一套有温暖礼物感的 5 屏详情页视觉方案。',
  )
  const [discussionOut, setDiscussionOut] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleStartDesign() {
    const p = providers[0]
    if (!p) {
      useWorkbench.setState({ bannerError: '请先在 API 设置中添加模型平台' })
      return
    }
    setBusy(true)
    const res = await runMultimodalChat({
      providerId: p.id,
      model: p.models[0] ?? '',
      systemPrompt:
        '你是「设计大脑」多角色视觉工作室（包含：策略总监、美术指导、摄影布光师、文案策划）。请按四位专家的视角依次输出讨论结论，并给出最终成图提示词方案。',
      userPrompt: brief,
      imagePaths: [],
    })
    setBusy(false)
    if (res) {
      setDiscussionOut(res.reply)
    }
  }

  return (
    <div className="brain-layout">
      {/* 原版左侧：设计大脑 · 工作室导航栏 */}
      <aside className="card brain-sidebar">
        <div className="row between">
          <strong>设计大脑</strong>
          <span className="badge ok">工作室</span>
        </div>

        <button
          type="button"
          className="btn primary"
          onClick={() => {
            setBrief('')
            setDiscussionOut('')
          }}
        >
          ＋ 开始新设计
        </button>

        <div className="nav-section">
          <button
            type="button"
            className={`side-item ${brainModule === 'discuss' ? 'active' : ''}`}
            onClick={() => setBrainModule('discuss')}
          >
            设计讨论
          </button>
          <button
            type="button"
            className={`side-item ${brainModule === 'assets' ? 'active' : ''}`}
            onClick={() => setBrainModule('assets')}
          >
            灵感与资产
          </button>
          <button
            type="button"
            className={`side-item ${brainModule === 'records' ? 'active' : ''}`}
            onClick={() => setBrainModule('records')}
          >
            项目记录
          </button>
        </div>

        <div className="side-divider" />
        <div className="muted">设计任务</div>
        <input type="search" placeholder="搜索任务历史…" />
        <div className="task-item">
          <strong>手作相框礼盒全案</strong>
          <div className="muted">4 位专家协同 · 进行中</div>
        </div>

        <div className="muted" style={{ marginTop: 'auto' }}>
          档案与项目保存在本机
        </div>
      </aside>

      {/* 原版右侧：设计讨论主工作区 */}
      <section className="card">
        <div className="row between">
          <h2>
            {brainModule === 'discuss'
              ? '设计讨论'
              : brainModule === 'assets'
                ? '灵感与资产'
                : '项目记录'}
          </h2>
          <div className="row">
            <button type="button" className="btn small">
              动态
            </button>
            <button type="button" className="btn small">
              查看用量
            </button>
            <button type="button" className="btn small">
              团队 ({skills.length})
            </button>
            <button
              type="button"
              className="btn small primary"
              onClick={() => setTab('canvas')}
            >
              方案与成图 →
            </button>
          </div>
        </div>

        <label className="field">
          <span>设计需求与参考图</span>
          <textarea
            rows={4}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="输入本轮品牌视觉设计需求、调性要求与目标人群…"
          />
        </label>

        <div className="row">
          <button
            type="button"
            className="btn primary"
            disabled={busy}
            onClick={() => void handleStartDesign()}
          >
            {busy ? '设计团队正在研讨…' : '启动多角色设计团队研讨'}
          </button>
          {discussionOut && (
            <button
              type="button"
              className="btn"
              onClick={async () => {
                await createSkill({
                  name: '设计大脑全案规范',
                  description: brief.slice(0, 40),
                  systemPrompt: discussionOut,
                })
              }}
            >
              沉淀为全局 Skill
            </button>
          )}
        </div>

        <label className="field">
          <span>研讨方案与成图提示词输出</span>
          <textarea
            rows={13}
            value={discussionOut}
            onChange={(e) => setDiscussionOut(e.target.value)}
            placeholder="策略总监、美术指导、摄影布光师与文案策划的协同方案将输出在这里…"
          />
        </label>
      </section>
    </div>
  )
}

/* =========================================================================
 * 5. 3D 软装实验室 & ComfyUI & PS 修图 (原版 1:1 布局)
 * ========================================================================= */
export function ExternalBridgeView({
  mode,
}: {
  mode: 'comfyui' | 'ps' | 'soft3d'
}) {
  const { setTab, pickImageFiles } = useWorkbench()
  const [comfyUrl, setComfyUrl] = useState('http://127.0.0.1:8188')
  const [psPort, setPsPort] = useState('17890')
  const [labMode, setLabMode] = useState<'product' | 'room'>('product')
  const [rotY, setRotY] = useState(25)
  const [scalePct, setScalePct] = useState(100)

  if (mode === 'soft3d') {
    return (
      <div className="page-container">
        <header className="page-banner">
          <div>
            <div className="eyebrow">PRODUCT TO SCENE</div>
            <h1>3D 软装实验室</h1>
            <p className="muted">
              同一份商品资产贯穿 3D 预演与空间编排；导出的只是可控参考图，最终质感由画布生图完成。
            </p>
          </div>
          <div className="workflow-steps">
            <span className="step-pill active">1 商品资产</span>
            <span className="step-pill active">2 3D 预演</span>
            <span className="step-pill">3 软装编排</span>
            <span
              className="step-pill"
              style={{ cursor: 'pointer' }}
              onClick={() => setTab('canvas')}
            >
              4 小美画布
            </span>
          </div>
        </header>

        <div className="commerce-three-col" style={{ gridTemplateColumns: '260px 1fr 280px' }}>
          <aside className="card">
            <strong>商品与场景资源</strong>
            <button
              type="button"
              className="btn primary"
              onClick={() => void pickImageFiles(false)}
            >
              ＋ 添加商品资产
            </button>
            <p className="muted">
              至少添加产品图或 GLB / GLTF / OBJ。未上传 3D 模型时，仍可先用产品图绑定的占位体编排。
            </p>
            <div className="side-divider" />
            <button type="button" className="btn">
              ＋ 新建软装场景
            </button>
            <span className="muted">新建一个房间编排方案</span>
          </aside>

          <section className="card">
            <div className="row between">
              <div className="segmented">
                <button
                  type="button"
                  className={labMode === 'product' ? 'active' : ''}
                  onClick={() => setLabMode('product')}
                >
                  3D 商品工作台
                </button>
                <button
                  type="button"
                  className={labMode === 'room' ? 'active' : ''}
                  onClick={() => setLabMode('room')}
                >
                  软装实验室
                </button>
              </div>
              <button
                type="button"
                className="btn small primary"
                onClick={() => setTab('canvas')}
              >
                导出透视参考图到小美画布 →
              </button>
            </div>

            <div className="stage-3d-preview">
              <div
                className="cube-wireframe"
                style={{
                  transform: `rotateX(-14deg) rotateY(${rotY}deg) scale(${scalePct / 100})`,
                }}
              >
                <span>{labMode === 'product' ? '商品 3D 预演体' : '空间软装透视网格'}</span>
                <small>旋转 {rotY}° · 缩放 {scalePct}%</small>
              </div>
            </div>
          </section>

          <aside className="card">
            <strong>设置 · 产品模型</strong>
            <p className="muted">
              商品可编辑尺寸与分类；对象可调整位置、旋转和缩放。
            </p>
            <label className="field">
              <span>水平旋转角度 ({rotY}°)</span>
              <input
                type="range"
                min={-180}
                max={180}
                value={rotY}
                onChange={(e) => setRotY(Number(e.target.value))}
              />
            </label>
            <label className="field">
              <span>模型缩放比例 ({scalePct}%)</span>
              <input
                type="range"
                min={50}
                max={150}
                value={scalePct}
                onChange={(e) => setScalePct(Number(e.target.value))}
              />
            </label>
          </aside>
        </div>
      </div>
    )
  }

  if (mode === 'comfyui') {
    return (
      <div className="page-container">
        <header className="page-banner">
          <div>
            <h1>ComfyUI 工作台</h1>
            <p className="muted">
              连接本机或局域网独立运行的 ComfyUI 节点引擎，支持工作流调用与生成结果回传。
            </p>
          </div>
          <div className="row">
            <input
              style={{ width: 260 }}
              value={comfyUrl}
              onChange={(e) => setComfyUrl(e.target.value)}
            />
            <a
              href={comfyUrl}
              target="_blank"
              rel="noreferrer"
              className="btn primary"
              style={{ textDecoration: 'none' }}
            >
              新窗口打开 ComfyUI
            </a>
          </div>
        </header>
      </div>
    )
  }

  return (
    <div className="page-container">
      <header className="page-banner">
        <div>
          <h1>PS 修图连接器</h1>
          <p className="muted">
            通过本地桥接端口与 Photoshop 双向同步当前选中图层与小美画布生成结果。
          </p>
        </div>
        <div className="row">
          <span className="muted">本地桥接端口</span>
          <input
            style={{ width: 110 }}
            value={psPort}
            onChange={(e) => setPsPort(e.target.value)}
          />
        </div>
      </header>
    </div>
  )
}
