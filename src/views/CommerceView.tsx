import { useState } from 'react'
import { useWorkbench } from '../store'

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
  const [productName, setProductName] = useState('')
  const [sellingPoints, setSellingPoints] = useState('')
  const [imagePaths, setImagePaths] = useState<string[]>([])
  const [report, setReport] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleAnalyze(e: React.FormEvent) {
    e.preventDefault()
    if (!activeProvider) return
    setBusy(true)
    const res = await runMultimodalChat({
      providerId: activeProvider.id,
      model: activeProvider.models[0] ?? '',
      systemPrompt:
        '你是资深电商视觉总监。请根据商品图与卖点，输出：一、核心受众与视觉痛点；二、5张高转化主图/详情页分镜方案（每张包含：标题文案、副标题文案、画面构图描述、可直接用于生图的完整提示词）。',
      userPrompt: `商品名称：${productName}\n核心卖点与规格：${sellingPoints}`,
      imagePaths,
    })
    setBusy(false)
    if (res) {
      setReport(res.reply)
    }
  }

  return (
    <div className="split-grid">
      <section className="card">
        <h2>商品分析与主图分镜策划</h2>
        <p className="muted">
          上传商品实拍图并填写卖点，自动提炼受众画像与 5 张高点击主图分镜提示词。
        </p>
        <form onSubmit={handleAnalyze} className="stack">
          <label className="field">
            <span>商品名称 / 类目</span>
            <input
              value={productName}
              onChange={(e) => setProductName(e.target.value)}
              placeholder="例如：DIY 手作纪念相框礼盒"
              required
            />
          </label>
          <label className="field">
            <span>核心卖点与材质规格</span>
            <textarea
              rows={4}
              value={sellingPoints}
              onChange={(e) => setSellingPoints(e.target.value)}
              placeholder="例如：一站式配齐、到手直接画、高清透明有机玻璃、实木相框…"
              required
            />
          </label>
          <div className="field">
            <div className="row between">
              <span>商品实拍参考图（{imagePaths.length} 张）</span>
              <button
                type="button"
                className="btn small primary"
                onClick={async () => {
                  const picked = await pickImageFiles(true)
                  for (const p of picked) void ensureImageUrl(p)
                  setImagePaths(picked)
                }}
              >
                选择商品图片…
              </button>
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
          </div>
          <button type="submit" className="btn primary" disabled={busy}>
            {busy ? '正在拆解商品卖点与分镜…' : '生成商品视觉分析报告'}
          </button>
        </form>
      </section>

      <section className="card">
        <div className="row between">
          <h2>分镜策划输出</h2>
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
                setTab('generate')
              }}
            >
              发送到生图工作台
            </button>
          )}
        </div>
        <textarea
          rows={18}
          value={report}
          onChange={(e) => setReport(e.target.value)}
          placeholder="点击左侧按钮后，在此生成人群画像、核心卖点与 5 张主图分镜脚本…"
        />
      </section>
    </div>
  )
}

const INSPIRATION_CASES = [
  {
    id: 'case-frame',
    title: '手作礼盒开箱平铺主图（一站式配齐）',
    tags: ['礼盒', '平铺俯拍', '高转化主图'],
    prompt:
      '商业摄影俯拍平铺构图，中央为胡桃木质感相框，左侧整齐排列彩色丙烯马克笔，右侧摆放卡通贴纸与配件，米白极简台面，柔和自然窗光，高清细节。',
  },
  {
    id: 'case-table',
    title: '温馨桌面第一人称手作场景图',
    tags: ['场景图', '生活氛围', '木质桌面'],
    prompt:
      '温暖午后阳光斜射在原木书桌上，双手正在相框透明板上绘制纪念图案，周围散落彩笔与干花装饰，浅景深，真实自然生活感。',
  },
  {
    id: 'case-cosmetic',
    title: '护肤精华液水波纹光影海报',
    tags: ['美妆', '水波纹', '高级感'],
    prompt:
      '极简商业静物摄影，磨砂玻璃精华液瓶伫立在清澈水面波纹中央，顶部冷白柔光箱折射通透水光，纯净浅米色背景，8K 超清细节。',
  },
]

export function InspirationView() {
  const { patchDraft, setTab, createPromptTemplate } = useWorkbench()

  return (
    <section className="card">
      <h2>灵感案例库（高转化电商视觉配方）</h2>
      <p className="muted">
        精选电商主图与场景配方，支持一键套用到生图工作台或存入提示词库。
      </p>
      <div className="case-grid">
        {INSPIRATION_CASES.map((c) => (
          <div key={c.id} className="task-item">
            <strong>{c.title}</strong>
            <div className="chips">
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
                  setTab('generate')
                }}
              >
                一键做同款
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() =>
                  createPromptTemplate({
                    title: c.title,
                    body: c.prompt,
                    tags: c.tags,
                  })
                }
              >
                收藏到提示词库
              </button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export function DesignBrainView() {
  const { skills, createSkill, setTab } = useWorkbench()
  const [brandRule, setBrandRule] = useState(
    '品牌主色调：暖米白与胡桃木色；排版要求：顶部留白 20% 放置主标题；画面严禁出现杂乱背景与过曝高光。',
  )

  return (
    <section className="card">
      <h2>设计大脑（品牌视觉规范与策划规则库）</h2>
      <p className="muted">
        定义店铺/品牌的统一色彩、构图留白与禁忌规则，保存为全局 Skill 供画布「智能对话节点」与「商品分析」随时调用。
      </p>
      <label className="field">
        <span>当前品牌视觉规范指令</span>
        <textarea
          rows={5}
          value={brandRule}
          onChange={(e) => setBrandRule(e.target.value)}
        />
      </label>
      <div className="row">
        <button
          type="button"
          className="btn primary"
          onClick={async () => {
            await createSkill({
              name: '品牌视觉规范守卫',
              description: '设计大脑全局品牌色调与构图留白规则',
              systemPrompt: brandRule,
            })
          }}
        >
          保存为设计大脑 Skill（已存 {skills.length} 项）
        </button>
        <button type="button" className="btn" onClick={() => setTab('canvas')}>
          前往小美画布使用
        </button>
      </div>
    </section>
  )
}

export function ExternalBridgeView({
  mode,
}: {
  mode: 'comfyui' | 'ps' | 'soft3d'
}) {
  const [comfyUrl, setComfyUrl] = useState('http://127.0.0.1:8188')
  const [psPort, setPsPort] = useState('17890')

  if (mode === 'soft3d') {
    return (
      <section className="card">
        <h2>🧊 3D 软装与相机视角工作台</h2>
        <p className="muted">
          调整商品 3D 摆放角度、焦距与环境光，可在小美画布中添加「视角控制」或「AI 渲染」节点联动生图。
        </p>
      </section>
    )
  }

  if (mode === 'comfyui') {
    return (
      <section className="card">
        <h2>ComfyUI 独立引擎连接器</h2>
        <p className="muted">
          以独立外部进程方式连接本机或局域网 ComfyUI 服务（不将 GPL 代码并入主程序，保持主程序 100% 独立版权）。
        </p>
        <div className="row">
          <input
            style={{ width: 320 }}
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
            在新窗口打开 ComfyUI
          </a>
        </div>
      </section>
    )
  }

  return (
    <section className="card">
      <h2>PS 修图双向桥接工作台</h2>
      <p className="muted">
        通过本地端口与 Photoshop UXP 插件通信，支持将当前选中图层拉入小美画布作为参考图，或将生成图一键推回 PS 新图层。
      </p>
      <div className="row">
        <label className="field">
          <span>本地桥接监听端口</span>
          <input value={psPort} onChange={(e) => setPsPort(e.target.value)} />
        </label>
      </div>
    </section>
  )
}
