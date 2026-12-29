import type { StoryboardMode, StoryboardSubject, StoryboardState, StoryboardItem } from './types.ts'
import {
  ECOMMERCE_LOCK_OPTIONS, SUBJECT_LOCK_OPTIONS, STORYBOARD_MODE_MAP, COMIC_READING_ORDERS,
  BOOK_NARRATION_LENGTHS, ECOMMERCE_DELIVERABLES, GRID9_COUNT,
} from './options.ts'
import { getActiveDraftText } from './outputs.ts'
import { productConstraints, workshopLabels } from '../workshopMentions.ts'
import type { ResolvedItemRefs } from './references.ts'

function formatSubjectLockHints(mode: StoryboardMode, subjects: StoryboardSubject[]): string {
  const lockMap = Object.fromEntries(
    (mode === 'ecommerce' ? ECOMMERCE_LOCK_OPTIONS : SUBJECT_LOCK_OPTIONS).map((o) => [o.value, o.label]),
  )
  return subjects
    .map((s) => {
      const labels = s.locks.map((l) => lockMap[l]).filter(Boolean)
      const role = mode === 'ecommerce' ? '商品' : '主体'
      const desc = s.description?.trim() ? `（${s.description.trim()}）` : ''
      const lockText = labels.length ? `，严格锁定：${labels.join('、')}` : ''
      return `- ${role}「${s.name}」${desc}：${s.imagePaths.length} 张参考图${lockText}`
    })
    .join('\n')
}

export function buildPolishMessages(
  state: StoryboardState,
  upstreamText: string,
): { systemPrompt: string; userPrompt: string } {
  const modeMeta = STORYBOARD_MODE_MAP[state.mode]
  const source = [state.rawDraft.trim(), upstreamText.trim()].filter(Boolean).join('\n\n')
  const ecommerceRule = state.mode === 'ecommerce'
    ? '电商模式红线：严禁编造任何未在原稿或已确认卖点中出现的参数、成分、认证或功效，缺失信息必须标为「待补充」。'
    : '保留原有核心情节、人物关系与设定，不要篡改主旨。'
  return {
    systemPrompt: `你是资深分镜编剧与视觉策划。请把用户的原始草稿润色为更适合「${modeMeta.label}」拆解的清晰创作稿。${ecommerceRule}直接输出润色后的纯文本正文，不要添加多余客套或 Markdown 代码块。`,
    userPrompt: [
      `目标模式：${modeMeta.label}（${modeMeta.description}）`,
      state.mode === 'ecommerce' && state.modes.ecommerce.settings.confirmedPoints.trim()
        ? `已确认卖点/参数：\n${state.modes.ecommerce.settings.confirmedPoints.trim()}`
        : '',
      `原始草稿：\n${source}`,
    ].filter(Boolean).join('\n\n'),
  }
}

export function buildPlanMessages(
  state: StoryboardState,
  upstreamText: string,
  styleCount: number,
): { systemPrompt: string; userPrompt: string } {
  const mode = state.mode
  const draft = state.modes[mode]
  const textBody = [getActiveDraftText(state), upstreamText.trim()].filter(Boolean).join('\n\n')
  const subjectNames = state.subjects.map((s) => s.name).filter(Boolean)
  const lockedSummary = draft.items
    .map((item, idx) => item.locked ? `位置 ${idx + 1}（已锁定，禁止改动内容，只需围绕它衔接前后）：标题「${item.title}」，摘要「${(item.prompt || item.summary || '').slice(0, 120)}」` : '')
    .filter(Boolean)
    .join('\n')

  let targetCount = 4
  let schemaDesc = ''
  let modeSpec = ''

  if (mode === 'comic') {
    const s = state.modes.comic.settings
    targetCount = Math.max(1, s.pageCount)
    const orderLabel = COMIC_READING_ORDERS.find((o) => o.value === s.readingOrder)?.label ?? s.readingOrder
    modeSpec = [
      `页数：恰好 ${targetCount} 页。默认分格布局：${s.defaultLayout}。阅读顺序：${orderLabel}。`,
      s.continuePrevious && s.previousSummary.trim() ? `接续上一话概要：${s.previousSummary.trim()}` : '',
    ].filter(Boolean).join('\n')
    schemaDesc = `每项 JSON 字段：
- title: string（如 "第 1 页 · 开端"）
- panelLayout: string（如 "4格"）
- panels: Array<{ action: string, speaker: string, dialogue: string }>（每格动作、说话人、对白）
- subjects: string[]（本页出场主体名称，尽量从已知主体列表选取）
- prompt: string（完整的单页漫画生图提示词，明确分格布局、阅读顺序、画面动作、镜头景别与对白气泡留白/文字要求）`
  } else if (mode === 'film') {
    const s = state.modes.film.settings
    targetCount = Math.max(1, s.shotCount)
    modeSpec = `镜头数：恰好 ${targetCount} 个镜头。目标总时长：约 ${s.targetDuration} 秒（各镜头 duration 之和尽量贴近 ${s.targetDuration}）。`
    schemaDesc = `每项 JSON 字段：
- title: string（如 "镜头 01 · 建立场景"）
- shotSize: string（景别，如 特写/近景/中景/全景/远景）
- cameraAngle: string（机位，如 平视/仰拍/俯拍/过肩）
- cameraMove: string（运镜，如 固定/推镜/拉镜/摇镜/跟拍/环绕）
- subjectAction: string（主体动作）
- startState: string（起幅画面状态）
- endState: string（落幅画面状态）
- duration: number（镜头时长，单位秒）
- subjects: string[]（本镜出场主体名称）
- prompt: string（用于生成该镜头关键帧静图的详细中文提示词）
- videoPrompt: string（用于驱动视频模型生成该镜头动态画面的提示词，含运动、运镜与起止变化）`
  } else if (mode === 'picture_book') {
    const s = state.modes.picture_book.settings
    targetCount = Math.max(1, s.pageCount)
    const lenLabel = BOOK_NARRATION_LENGTHS.find((o) => o.value === s.narrationLength)?.label ?? s.narrationLength
    modeSpec = `页数：恰好 ${targetCount} 项（可包含单页与跨页）。阅读年龄：${s.ageRange}。旁白长度：${lenLabel}。${s.wordless ? '当前为无字插画模式：画面不得出现文字，narration 可留空。' : '需要独立可编辑的逐页旁白，并指定文字留白位置。'}`
    schemaDesc = `每项 JSON 字段：
- title: string（如 "第 1 页 · 晨光"）
- isSpread: boolean（是否跨页构图）
- textMargin: string（文字留白位置：底部留白/顶部留白/左侧留白/右侧留白/无留白）
- narration: string（逐页故事旁白；无字插画留空）
- subjects: string[]（本页出场主体名称）
- prompt: string（完整的绘本插画生图提示词，明确留白区域位置且画面保持绘本童书质感）`
  } else if (mode === 'ecommerce') {
    const s = state.modes.ecommerce.settings
    targetCount = Math.max(1, s.itemCount)
    const delivLabel = ECOMMERCE_DELIVERABLES.find((o) => o.value === s.deliverableType)?.label ?? s.deliverableType
    modeSpec = [
      `交付类型：${delivLabel}。数量：恰好 ${targetCount} 项。`,
      s.targetAudience.trim() ? `目标人群：${s.targetAudience.trim()}` : '目标人群：未提供（缺失标为待补充）',
      s.confirmedPoints.trim() ? `用户已确认的参数、卖点与功效（仅允许使用这些事实）：\n${s.confirmedPoints.trim()}` : '用户已确认卖点：未提供（切勿编造任何参数或功效，缺失处标为「待补充」）',
      '【严格合规要求】只能使用用户确认的参数、成分与功效，严禁虚构数字、认证、对比疗效或绝对化用语；若缺少支撑信息，在 missingInfo 和对应字段中明确标注「待补充」。',
    ].join('\n')
    schemaDesc = `每项 JSON 字段：
- title: string（如 "第 1 屏 · 核心卖点"）
- headline: string（主标题/核心标语）
- sellingPoint: string（对应已确认卖点，无则填 "待补充"）
- scene: string（使用场景）
- proofVisual: string（证明画面/视觉化依据）
- missingInfo: string（缺失待补充信息，没有则为空字符串）
- subjects: string[]（本屏出现的商品/主体名称）
- prompt: string（完整的电商视觉生图提示词，保持商品外观、包装与标识一致，不编造未确认参数）`
  } else {
    const s = state.modes.grid9.settings
    targetCount = GRID9_COUNT
    modeSpec = [
      `【强制要求】九宫格分镜必须返回恰好 ${GRID9_COUNT} 帧，按行顺序 1 到 9 表达一个连贯动作过程。`,
      s.startState.trim() ? `开头状态（第 1 帧）：${s.startState.trim()}` : '',
      s.endState.trim() ? `结尾状态（第 9 帧）：${s.endState.trim()}` : '',
      s.motionChange.trim() ? `动作变化过程：${s.motionChange.trim()}` : '',
      s.lockCameraAndBg ? '【锁定机位与背景】全部 9 帧必须保持完全相同的相机机位、焦距、构图视角、背景环境与光线条件，仅推进主体动作变化。' : '允许机位随动作适度变化，但必须保证相邻帧自然衔接。',
    ].filter(Boolean).join('\n')
    schemaDesc = `每项 JSON 字段：
- title: string（如 "第 1 帧 · 起势"）
- motionPhase: string（动作阶段简述，如 "抬手准备"）
- subjects: string[]（本帧出场主体名称）
- prompt: string（用于生成该单帧独立原图的详细中文提示词，禁止要求把9格画在同一张图里，每帧只画单独一帧画面！）`
  }

  targetCount = Math.max(targetCount, draft.items.findLastIndex(item => item.locked) + 1)
  const systemPrompt = `你是专业分镜策划导演，负责为「${STORYBOARD_MODE_MAP[mode].label}」生成结构化文字分镜。
严格要求：
1. 只返回一个合法 JSON 对象：{"items": [...]}，不要输出任何额外解释文字或 Markdown 围栏。
2. items 数组长度必须恰好为 ${targetCount}。
3. ${schemaDesc}`

  const userPrompt = [
    `画幅比例：${state.ratio}。`,
    modeSpec,
    subjectNames.length ? `已知主体/商品列表：\n${formatSubjectLockHints(mode, state.subjects)}` : '',
    styleCount > 0 ? `已附带 ${styleCount} 张画风参考图，请在规划中保持画风统一。` : '',
    lockedSummary ? `以下位置已被用户锁定，请保持它们的内容不被改写，其余未锁定位置与它们自然衔接：\n${lockedSummary}` : '',
    `创作资料 / 故事剧本：\n${textBody}`,
  ].filter(Boolean).join('\n\n')

  return { systemPrompt, userPrompt }
}

export function buildItemImagePrompt(
  state: StoryboardState,
  item: StoryboardItem,
  index: number,
  resolved: ResolvedItemRefs,
): string {
  const mode = state.mode
  const parts: string[] = []
  parts.push(item.prompt.trim() || item.title)

  if (mode === 'comic') {
    const s = state.modes.comic.settings
    const orderText = COMIC_READING_ORDERS.find((o) => o.value === s.readingOrder)?.label ?? s.readingOrder
    if (item.panelLayout) parts.push(`分格布局：${item.panelLayout}，阅读顺序：${orderText}。`)
    if (item.panels?.length) {
      const panelLines = item.panels
        .map((p, i) => `第${i + 1}格：${p.action}${p.dialogue ? `（${p.speaker ? `${p.speaker}：` : ''}“${p.dialogue}”）` : ''}`)
        .join('；')
      parts.push(`分格内容：${panelLines}`)
    }
  } else if (mode === 'film') {
    const spec = [item.shotSize, item.cameraAngle, item.cameraMove].filter(Boolean).join(' / ')
    if (spec) parts.push(`镜头语言：${spec}。`)
    if (item.subjectAction) parts.push(`主体动作：${item.subjectAction}。`)
    if (item.startState || item.endState) {
      parts.push(`起止状态：${item.startState || '自然起幅'} → ${item.endState || '自然落幅'}。`)
    }
  } else if (mode === 'picture_book') {
    const s = state.modes.picture_book.settings
    parts.push(`${item.isSpread ? '双页跨页完整构图' : '单页插画构图'}，适合 ${s.ageRange} 阅读。`)
    if (s.wordless) {
      parts.push('纯无字插画，画面中不要出现任何文字、字母或水印。')
    } else if (item.textMargin && item.textMargin !== '无留白') {
      parts.push(`请在画面「${item.textMargin}」区域保留干净柔和的文字排版留白。`)
    }
  } else if (mode === 'ecommerce') {
    if (item.sellingPoint) parts.push('已确认卖点：' + item.sellingPoint)
    if (item.headline) parts.push(`主标题文案方向：${item.headline}。`)
    if (item.scene) parts.push(`使用场景：${item.scene}。`)
    if (item.proofVisual) parts.push(`证明画面：${item.proofVisual}。`)
    parts.push('严格保持商品外观、包装与标识一致；不要虚构或写入任何未确认的参数、认证或功效文字。')
  } else if (mode === 'grid9') {
    const s = state.modes.grid9.settings
    parts.push(`这是 9 帧连续动作序列中的第 ${index + 1} 帧（仅输出这一帧的完整单张画面，不要画成多格拼图）。`)
    if (item.motionPhase) parts.push(`当前动作阶段：${item.motionPhase}。`)
    if (s.lockCameraAndBg) {
      parts.push('严格锁定相机机位、焦距、景别、背景环境与光线，只改变主体的连续动作姿态。')
    }
  }

  if (item.revisionNote?.trim()) {
    parts.push(`本次修改意见：${item.revisionNote.trim()}`)
  }

  if (mode === 'film') {
    const lock = productConstraints(workshopLabels(resolved, state.productProfiles), resolved.allPaths)
    if (lock) parts.unshift(lock)
  }
  if (resolved.matchedSubjects.length > 0) {
    parts.push(`主体一致性约束：\n${formatSubjectLockHints(mode, resolved.matchedSubjects)}`)
  } else if (resolved.subjectPaths.length > 0) {
    parts.push(`前 ${resolved.subjectPaths.length} 张参考图用于锁定${mode === 'ecommerce' ? '商品外观、包装与标识' : '主体外观与造型'}。`)
  }

  if (resolved.stylePaths.length > 0) {
    parts.push(`附带的 ${resolved.stylePaths.length} 张画风参考图用于统一画风、色调、材质与光影。`)
  }

  if (resolved.continuityPath) {
    parts.push('已附带上一张已确认的分镜成图作为连续性参考，请保持角色/商品外貌、服饰、场景环境与光线连贯衔接。')
  }

  if (resolved.baseImagePath) {
    parts.push('已附带当前项的上一版成图，请在其构图与主体基础上按照修改意见进行局部调整与重绘。')
  }

  return parts.filter(Boolean).join('\n')
}
