import type { PromptTemplate, PromptTemplateInput } from '../../types'

export type PromptLibraryScope = 'all' | 'custom' | 'system'

export interface UnifiedPromptTemplate {
  description?: string
  parameters?: string
  id: string
  title: string
  body: string
  negativeBody: string
  category: string
  tags: string[]
  favorite: boolean
  builtin: boolean
  createdAt: number
  updatedAt: number
}

export const BUILTIN_PROMPT_TEMPLATES: readonly UnifiedPromptTemplate[] = [
  {
    id: 'builtin-chat-ref-swap',
    title: '多图对比与局部替换指导',
    category: '对话助手',
    tags: ['对话助手', '电商视觉'],
    favorite: false,
    builtin: true,
    negativeBody: '',
    createdAt: 0,
    updatedAt: 0,
    body: '你是资深商业视觉修图与提示词总监。请仔细对比用户传入的多张参考图，明确指出图 1 与后续图各自承担的角色（主体商品、版式构图、场景氛围、局部替换元素），然后输出一段结构清晰、可直接交给下游生图模型执行的完整中文提示词：明确写清必须严格保留的结构、文字、比例与材质，以及需要替换或融合的光影、色彩和透视关系。',
  },
  {
    id: 'builtin-chat-prompt-polish',
    title: '提示词扩写润色专家',
    category: '对话助手',
    tags: ['对话助手', '提示词优化'],
    favorite: false,
    builtin: true,
    negativeBody: '',
    createdAt: 0,
    updatedAt: 0,
    body: '你是电商商业摄影提示词专家。请将用户的简短想法或粗糙草稿，润色扩写为画面感极强、可直接生图的中文提示词。必须涵盖：主体外观与核心材质纹理、构图与机位视角、主辅布光与阴影层次、背景环境与道具克制搭配、真实商业摄影质感与画质细节。不要输出多余寒暄或解释，直接输出最终提示词正文。',
  },
  {
    id: 'builtin-chat-selling-points',
    title: '商品卖点与主图分镜策划',
    category: '对话助手',
    tags: ['对话助手', '电商视觉'],
    favorite: false,
    builtin: true,
    negativeBody: '',
    createdAt: 0,
    updatedAt: 0,
    body: '你是资深天猫/京东电商视觉策划总监。请结合传入的商品图与用户要求，输出高转化视觉方案：\n1. 核心受众与购买痛点（3 条）；\n2. 5 张主图或详情屏分镜脚本，每屏包含「主标题短文案」「副标题利益点」「构图与道具说明」「可直接生图的完整提示词」。要求文字精炼有冲击力，画面保持品牌视觉统一。',
  },
  {
    id: 'builtin-chat-qc-diagnosis',
    title: '画面质检与返修诊断',
    category: '对话助手',
    tags: ['对话助手', '产品精修'],
    favorite: false,
    builtin: true,
    negativeBody: '',
    createdAt: 0,
    updatedAt: 0,
    body: '你是商业视觉质检专家。请对比原商品图与生成结果图，逐项核查：外形比例是否走形、关键文字/Logo 是否错乱模糊、材质反光是否塑料感过重、透视与落地影是否自然、背景是否出现杂物干扰。先列出需要修正的缺陷清单，再给出一段可直接用于图生图局部返修的精准修改指令。',
  },
  {
    id: 'builtin-reverse-prompt',
    title: '反推提示词',
    category: '电商视觉',
    tags: ['电商视觉', '反推'],
    favorite: false,
    builtin: true,
    negativeBody: '',
    createdAt: 0,
    updatedAt: 0,
    body: '请作为资深商业摄影与视觉提示词分析师，完整拆解参考图的主体材质、构图机位、主辅布光、色彩体系与背景道具，输出一段可直接用于高清商业出图的中文正向提示词，要求自然真实且避免冗余修饰。',
  },
  {
    id: 'builtin-detail-style',
    title: '详情页设计风格复刻',
    category: '电商视觉',
    tags: ['电商视觉', '复刻'],
    favorite: false,
    builtin: true,
    negativeBody: '杂乱水印、畸变、低清模糊、多余文字乱码',
    createdAt: 0,
    updatedAt: 0,
    body: '参考第一张版式图的画面结构、光影氛围与留白节奏，把核心主体替换为第二张商品图中的产品，严格保持商品外形、材质纹理与细节比例不变，营造适合电商首屏的高级商业棚拍质感。',
  },
  {
    id: 'builtin-visual-spec',
    title: '视觉规范',
    category: '电商视觉',
    tags: ['电商视觉', '规范'],
    favorite: false,
    builtin: true,
    negativeBody: '过曝死白、色彩失真、喧宾夺主的杂物',
    createdAt: 0,
    updatedAt: 0,
    body: '统一全套主图与详情页的色温、柔光漫反射方向、景深过渡与留白比例；主商品占比 55%-65%，背景保持低饱和柔和质感，避免过多杂物抢占主体焦点。',
  },
  {
    id: 'builtin-high-ctr-hero',
    title: '高转化电商主图构图',
    category: '电商视觉',
    tags: ['电商视觉', '主图'],
    favorite: false,
    builtin: true,
    negativeBody: '杂乱背景、廉价贴纸感、边缘锯齿、文字畸变',
    createdAt: 0,
    updatedAt: 0,
    body: '电商高点击商业首图构图，产品主体端正居中微斜 15 度展示立体厚度，左上角与顶部预留干净视觉留白位，台面采用哑光暖灰微水泥配克制自然光斑，高清commercial studio 摄影，锐利焦点与真实接触投影。',
  },
  {
    id: 'builtin-product-clean',
    title: '纯净白底标准主图',
    category: '产品精修',
    tags: ['产品精修', '白底'],
    favorite: false,
    builtin: true,
    negativeBody: '灰暗脏底、偏色、杂乱倒影、多余边框',
    createdAt: 0,
    updatedAt: 0,
    body: '纯白无瑕影棚背景，商品居中端正摆放，底部保留克制自然的柔和落地影，表面颜色准确还原不偏色，边缘轮廓利落清晰，适合电商白底主图与 SKU 展示。',
  },
  {
    id: 'builtin-material-retouch',
    title: '材质光影商业精修',
    category: '产品精修',
    tags: ['产品精修', '质感'],
    favorite: false,
    builtin: true,
    negativeBody: '涂抹塑料感、细节丢失、纹理扭曲、过重锐化噪点',
    createdAt: 0,
    updatedAt: 0,
    body: '以商品原图为基准进行商业级精修：去除表面灰尘、杂乱反光与拍摄暗沉，保留真实木纹/金属拉丝/玻璃通透/布艺肌理，重塑柔和渐变高光与干净暗部过渡，严格保持原有形状、尺寸比例与表面文字标识不变。',
  },
  {
    id: 'builtin-lighting',
    title: '柔和漫射商业布光',
    category: '光影与视角',
    tags: ['光影与视角', '布光'],
    favorite: false,
    builtin: true,
    negativeBody: '生硬黑影、刺眼过曝、荧光色偏',
    createdAt: 0,
    updatedAt: 0,
    body: '双侧大型柔光箱主光配合顶部淡暖轮廓补光，在主体边缘形成干净高光线条，暗部保留柔和层次与自然接触阴影，无刺眼过曝。',
  },
  {
    id: 'builtin-camera-angle',
    title: '微距特写视角',
    category: '光影与视角',
    tags: ['光影与视角', '微距'],
    favorite: false,
    builtin: true,
    negativeBody: '整体失焦、涂抹模糊、噪点过多',
    createdAt: 0,
    updatedAt: 0,
    body: '85mm 商业定焦微距镜头，浅景深精准对焦于产品核心工艺与材质接口处，前景与背景呈奶油般柔和虚化，突出高端精致工艺。',
  },
  {
    id: 'builtin-multi-angle',
    title: '多机位九宫格',
    category: '光影与视角',
    tags: ['光影与视角', '分镜'],
    favorite: false,
    builtin: true,
    negativeBody: '主体外观不一致、视角重复、画面割裂',
    createdAt: 0,
    updatedAt: 0,
    body: '同一主体与统一布光环境下，输出 9 宫格多角度商业展示：正视、45 度微俯、侧面轮廓、材质特写、细节纹理、使用场景、比例对比、氛围背光与完整俯拍构图。',
  },
  {
    id: 'builtin-buyer-show',
    title: '买家秀-通用',
    category: '场景氛围',
    tags: ['场景氛围', '买家秀'],
    favorite: false,
    builtin: true,
    negativeBody: '过度精修棚拍感、假人手畸形、网图水印',
    createdAt: 0,
    updatedAt: 0,
    body: '使用手机自然光实拍视角呈现真实居家桌面场景，光线柔和略带生活气息，手部自然拿取或摆放商品，保留细微环境反射与真实生活道具，呈现自然可信的买家实拍质感。',
  },
  {
    id: 'builtin-festive-frame-display',
    title: '节庆文创挂画桌面陈列',
    category: '场景氛围',
    tags: ['场景氛围', '文创陈列'],
    favorite: false,
    builtin: true,
    negativeBody: '比例失调、画面裁切、文字错乱、劣质滤镜',
    createdAt: 0,
    updatedAt: 0,
    body: '温润新中式浅胡桃木桌面与素雅米白墙面背景，自然侧窗暖阳洒在实木相框与喜庆文创画作上，旁侧克制点缀一枝冬青红果或素瓷花器，突出边框倒角木纹与画芯书法色彩层次，真实家装商业摄影质感。',
  },
  {
    id: 'builtin-home-lifestyle',
    title: '自然居家生活场景',
    category: '场景氛围',
    tags: ['场景氛围', '居家'],
    favorite: false,
    builtin: true,
    negativeBody: '杂乱无章、暗沉偏灰、透视穿帮',
    createdAt: 0,
    updatedAt: 0,
    body: '明净北欧原木与奶油白现代客厅场景，午后柔和斜阳透过纱帘在墙面与台面留下细腻光影，商品自然融入空间视觉中心，周围生活陈设留白舒展，85mm 自然景深与真实温暖氛围。',
  },
]

export function toUnifiedCustomPrompt(prompt: PromptTemplate): UnifiedPromptTemplate {
  const category = (prompt.category?.trim() || prompt.tags[0]?.trim() || '我的预设')
  const tags = [...new Set([category, ...prompt.tags.map((tag) => tag.trim()).filter(Boolean)])]
  return {
    id: prompt.id,
    description: prompt.description,
    parameters: prompt.parameters,
    title: prompt.title,
    body: prompt.body,
    negativeBody: prompt.negativeBody ?? '',
    category,
    tags,
    favorite: Boolean(prompt.favorite),
    builtin: false,
    createdAt: prompt.createdAt,
    updatedAt: prompt.updatedAt,
  }
}

export function hasImportedLibrary(prompts: PromptTemplate[]) {
  return prompts.some(item => item.id.startsWith('imported-library-'))
}

export function mergePromptTemplates(
  customPrompts: PromptTemplate[],
  scope: PromptLibraryScope = 'all',
  builtinFavoriteIds: readonly string[] = [],
): UnifiedPromptTemplate[] {
  const customItems = customPrompts.map(toUnifiedCustomPrompt)
  const builtinFavSet = builtinFavoriteIds.length ? new Set(builtinFavoriteIds) : null
  const builtinItems = builtinFavSet
    ? BUILTIN_PROMPT_TEMPLATES.map((item) =>
        builtinFavSet.has(item.id) ? { ...item, favorite: true } : item,
      )
    : [...BUILTIN_PROMPT_TEMPLATES]
  if (scope === 'system') return builtinItems
  if (scope === 'custom' || hasImportedLibrary(customPrompts)) return customItems
  return [...customItems, ...builtinItems]
}

export function asPickerPromptTemplates(
  customPrompts: PromptTemplate[],
  builtinFavoriteIds: readonly string[] = [],
): PromptTemplate[] {
  return mergePromptTemplates(customPrompts, 'all', builtinFavoriteIds).map((item) => ({
    id: item.id,
    title: item.title,
    body: item.body,
    negativeBody: item.negativeBody,
    category: item.category,
    favorite: item.favorite,
    tags: item.tags,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  }))
}

export function buildGroupRenameUpdate(
  template: PromptTemplate,
  from: string,
  to: string,
): PromptTemplateInput {
  const trimmedTo = to.trim()
  const nextTags = [
    ...new Set(
      template.tags.flatMap((tag) => (tag !== from ? [tag] : trimmedTo ? [trimmedTo] : [])),
    ),
  ]
  const nextCategory =
    template.category === from
      ? trimmedTo || nextTags[0] || ''
      : (template.category ?? '')
  return {
    title: template.title,
    body: template.body,
    negativeBody: template.negativeBody ?? '',
    description: template.description,
    parameters: template.parameters,
    category: nextCategory,
    favorite: template.favorite,
    tags: nextTags,
  }
}

function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function parseTagList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return [...new Set(value.map(asTrimmedString).filter(Boolean))]
  }
  if (typeof value === 'string') {
    return [...new Set(value.split(/[\n,，;；]/).map((item) => item.trim()).filter(Boolean))]
  }
  return []
}

function readRecordPrompt(
  record: Record<string, unknown>,
  fallbackCategory: string,
  fallbackTitle: string,
): PromptTemplateInput | null {
  const body =
    asTrimmedString(record.body)
    || asTrimmedString(record.positive)
    || asTrimmedString(record.positivePrompt)
    || asTrimmedString(record.positive_prompt)
    || asTrimmedString(record.prompt)
    || asTrimmedString(record.systemPrompt)
    || asTrimmedString(record.system_prompt)
    || asTrimmedString(record.content)
    || asTrimmedString(record.text)
  if (!body) return null

  const title =
    asTrimmedString(record.title)
    || asTrimmedString(record.name)
    || asTrimmedString(record.label)
    || fallbackTitle
    || body.split(/\r?\n/)[0].slice(0, 28).trim()
    || '导入模板'

  const negativeBody =
    asTrimmedString(record.negativeBody)
    || asTrimmedString(record.negative_body)
    || asTrimmedString(record.negative)
    || asTrimmedString(record.negativePrompt)
    || asTrimmedString(record.negative_prompt)

  const category =
    asTrimmedString(record.category)
    || asTrimmedString(record.group)
    || asTrimmedString(record.groupName)
    || asTrimmedString(record.folder)
    || fallbackCategory

  const rawTags = parseTagList(record.tags ?? record.labels ?? record.keywords)
  const tags = [...new Set([...(category ? [category] : []), ...rawTags])]
  const favorite = typeof record.favorite === 'boolean' ? record.favorite : undefined

  return {
    title,
    body,
    negativeBody,
    description: asTrimmedString(record.description),
    parameters: asTrimmedString(record.parameters),
    category: category || tags[0] || '导入模板',
    favorite,
    tags: tags.length ? tags : [category || '导入模板'],
  }
}

function collectJsonPrompts(
  value: unknown,
  fallbackCategory: string,
  fallbackTitle: string,
  out: PromptTemplateInput[],
) {
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      if (typeof entry === 'string' && entry.trim()) {
        const clean = entry.trim()
        out.push({
          title: `${fallbackTitle || '导入模板'} ${index + 1}`,
          body: clean,
          negativeBody: '',
          category: fallbackCategory || '导入模板',
          tags: [fallbackCategory || '导入模板'],
        })
      } else {
        collectJsonPrompts(entry, fallbackCategory, `${fallbackTitle || '导入模板'} ${index + 1}`, out)
      }
    })
    return
  }

  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>

  const direct = readRecordPrompt(record, fallbackCategory, fallbackTitle)
  if (direct) {
    out.push(direct)
    return
  }

  const nextCategory =
    asTrimmedString(record.category)
    || asTrimmedString(record.group)
    || asTrimmedString(record.name)
    || asTrimmedString(record.title)
    || fallbackCategory

  const nestedKeys = ['libraries', 'templates', 'prompts', 'items', 'groups', 'data', 'list', 'entries']
  let handledNested = false
  for (const key of nestedKeys) {
    if (key in record && record[key] && typeof record[key] === 'object') {
      handledNested = true
      collectJsonPrompts(record[key], nextCategory, fallbackTitle, out)
    }
  }
  if (handledNested) return

  for (const [key, entry] of Object.entries(record)) {
    if (Array.isArray(entry) || (entry && typeof entry === 'object')) {
      collectJsonPrompts(entry, key.trim() || nextCategory, key.trim() || fallbackTitle, out)
    } else if (typeof entry === 'string' && entry.trim()) {
      out.push({
        title: key.trim() || fallbackTitle || '导入模板',
        body: entry.trim(),
        negativeBody: '',
        category: fallbackCategory || '导入模板',
        tags: [fallbackCategory || '导入模板'],
      })
    }
  }
}

function stripFileExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? fileName
  return base.replace(/\.[^.]+$/, '').trim() || '导入模板'
}

function parsePlainTextOrMarkdown(fileName: string, raw: string): PromptTemplateInput[] {
  const text = raw.replace(/^\uFEFF/, '').trim()
  if (!text) return []

  const baseTitle = stripFileExtension(fileName)
  let frontmatterTitle = ''
  let frontmatterCategory = ''
  let frontmatterTags: string[] = []
  let content = text

  const fmMatch = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (fmMatch) {
    const headerLines = fmMatch[1].split(/\r?\n/)
    for (const line of headerLines) {
      const pair = line.match(/^([a-zA-Z_\u4e00-\u9fa5]+)\s*:\s*(.+)$/)
      if (!pair) continue
      const key = pair[1].toLowerCase()
      const val = pair[2].trim().replace(/^["']|["']$/g, '')
      if (key === 'title' || key === 'name' || key === '标题') frontmatterTitle = val
      else if (key === 'category' || key === 'group' || key === '分类' || key === '分组') frontmatterCategory = val
      else if (key === 'tags' || key === '标签') frontmatterTags = parseTagList(val.replace(/^\[|\]$/g, ''))
    }
    content = fmMatch[2].trim()
  }

  // 支持按二级标题 `## 模板名` 拆解多条模板
  const sections = content.split(/(?=^##\s+)/m).map((part) => part.trim()).filter(Boolean)
  if (sections.length > 1 && sections.every((part) => /^##\s+/.test(part))) {
    const items: PromptTemplateInput[] = []
    for (const sec of sections) {
      const lines = sec.split(/\r?\n/)
      const heading = lines[0].replace(/^##\s+/, '').trim()
      const bodyText = lines.slice(1).join('\n').trim()
      if (!heading || !bodyText) continue
      const splitNeg = bodyText.split(/^(?:负向提示词|反向提示词|negative(?:\s+prompt)?)\s*[:：]\s*/im)
      const positive = splitNeg[0].replace(/^(?:正向提示词|positive(?:\s+prompt)?)\s*[:：]\s*/im, '').trim()
      const negativeBody = (splitNeg[1] ?? '').trim()
      if (!positive) continue
      const cat = frontmatterCategory || baseTitle
      items.push({
        title: heading,
        body: positive,
        negativeBody,
        category: cat,
        tags: [...new Set([cat, ...frontmatterTags])],
      })
    }
    if (items.length > 0) return items
  }

  let title = frontmatterTitle || baseTitle
  let body = content
  const h1Match = body.match(/^#\s+(.+)\r?\n+([\s\S]+)$/)
  if (h1Match) {
    if (!frontmatterTitle) title = h1Match[1].trim()
    body = h1Match[2].trim()
  }

  const splitNeg = body.split(/^(?:负向提示词|反向提示词|negative(?:\s+prompt)?)\s*[:：]\s*/im)
  const positive = splitNeg[0].replace(/^(?:正向提示词|positive(?:\s+prompt)?)\s*[:：]\s*/im, '').trim()
  const negativeBody = (splitNeg[1] ?? '').trim()
  if (!positive) return []

  const category = frontmatterCategory || frontmatterTags[0] || '导入模板'
  return [{
    title,
    body: positive,
    negativeBody,
    category,
    tags: [...new Set([category, ...frontmatterTags])],
  }]
}

export function parseImportedPromptContent(fileName: string, rawContent: string): PromptTemplateInput[] {
  const trimmed = rawContent.replace(/^\uFEFF/, '').trim()
  if (!trimmed) return []
  const isJsonLike = /\.json$/i.test(fileName) || trimmed.startsWith('{') || trimmed.startsWith('[')
  if (isJsonLike) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      const results: PromptTemplateInput[] = []
      collectJsonPrompts(parsed, '', stripFileExtension(fileName), results)
      return results
    } catch {
      if (/\.json$/i.test(fileName)) return []
    }
  }
  return parsePlainTextOrMarkdown(fileName, trimmed)
}

function promptDedupeKey(title: string, body: string): string {
  return `${title.trim().toLowerCase()}\0${body.trim()}`
}

export interface ImportPromptFilesSummary {
  imported: PromptTemplate[]
  skippedDuplicates: number
  invalidFiles: string[]
}

export async function importPromptFiles(
  files: Iterable<{ name: string; text: () => Promise<string> }>,
  existingPrompts: PromptTemplate[],
  createPromptTemplate: (input: PromptTemplateInput) => Promise<PromptTemplate | null>,
): Promise<ImportPromptFilesSummary> {
  const seen = new Set(existingPrompts.map((item) => promptDedupeKey(item.title, item.body)))
  const imported: PromptTemplate[] = []
  let skippedDuplicates = 0
  const invalidFiles: string[] = []

  for (const file of files) {
    let text = ''
    try {
      text = await file.text()
    } catch {
      invalidFiles.push(file.name)
      continue
    }
    const parsed = parseImportedPromptContent(file.name, text)
    if (!parsed.length) {
      invalidFiles.push(file.name)
      continue
    }
    for (const entry of parsed) {
      const key = promptDedupeKey(entry.title, entry.body)
      if (seen.has(key)) {
        skippedDuplicates += 1
        continue
      }
      seen.add(key)
      const created = await createPromptTemplate(entry)
      if (created) imported.push(created)
    }
  }

  return { imported, skippedDuplicates, invalidFiles }
}
