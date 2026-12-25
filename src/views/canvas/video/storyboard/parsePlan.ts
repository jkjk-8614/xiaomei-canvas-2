import type {
  StoryboardSubject, StoryboardMode, StoryboardModeDraft, StoryboardItem,
  ComicSettings, FilmSettings, PictureBookSettings, EcommerceSettings,
} from './types.ts'
import { isRecord, str, num } from './normalize.ts'
import { GRID9_COUNT } from './options.ts'
import { defaultItemTitle, makeId, createBlankItem } from './defaults.ts'

function stripThinkBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
}

function extractJsonPayload(raw: string): unknown {
  const cleaned = stripThinkBlocks(raw)
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  try {
    return JSON.parse(cleaned)
  } catch {
    const objStart = cleaned.indexOf('{')
    const arrStart = cleaned.indexOf('[')
    const candidates: string[] = []
    if (objStart >= 0) {
      const objEnd = cleaned.lastIndexOf('}')
      if (objEnd > objStart) candidates.push(cleaned.slice(objStart, objEnd + 1))
    }
    if (arrStart >= 0) {
      const arrEnd = cleaned.lastIndexOf(']')
      if (arrEnd > arrStart) candidates.push(cleaned.slice(arrStart, arrEnd + 1))
    }
    candidates.sort((a, b) => b.length - a.length)
    for (const candidate of candidates) {
      try {
        return JSON.parse(candidate)
      } catch {
        // 继续尝试下一个候选区间
      }
    }
    throw new Error('分析模型返回的内容不是有效的 JSON 分镜格式，已保留原有草稿，请重试或手动编辑。')
  }
}

function matchSubjectIds(rawSubjects: unknown, subjects: StoryboardSubject[]): string[] {
  if (!subjects.length) return []
  if (!Array.isArray(rawSubjects) || !rawSubjects.length) {
    return subjects.map((s) => s.id)
  }
  const names = rawSubjects.map((v) => String(v).trim().toLowerCase()).filter(Boolean)
  const matched = subjects
    .filter((s) => {
      const target = s.name.trim().toLowerCase()
      return target && names.some((n) => n === target || n.includes(target) || target.includes(n))
    })
    .map((s) => s.id)
  return matched.length ? matched : subjects.map((s) => s.id)
}

export function parseStoryboardPlanResponse(
  rawReply: string,
  mode: StoryboardMode,
  currentDraft: StoryboardModeDraft,
  subjects: StoryboardSubject[],
): StoryboardItem[] {
  if (!rawReply.trim()) {
    throw new Error('分析模型返回为空，已保留原有草稿，请重试。')
  }
  const parsed = extractJsonPayload(rawReply)
  const rawList = Array.isArray(parsed)
    ? parsed
    : (isRecord(parsed) && Array.isArray(parsed.items) ? parsed.items : null)

  if (!rawList || !rawList.length) {
    throw new Error('分析结果中缺少 items 分镜数组，已保留原有草稿，请重试。')
  }

  const desiredCount = mode === 'grid9'
    ? GRID9_COUNT
    : mode === 'comic'
      ? (currentDraft.settings as ComicSettings).pageCount
      : mode === 'film'
        ? (currentDraft.settings as FilmSettings).shotCount
        : mode === 'picture_book'
          ? (currentDraft.settings as PictureBookSettings).pageCount
          : (currentDraft.settings as EcommerceSettings).itemCount

  if (mode === 'grid9' && rawList.length < GRID9_COUNT) {
    throw new Error(`九宫格分镜需要返回 9 帧，但模型仅返回了 ${rawList.length} 帧，已保留原有草稿，请重试。`)
  }

  const finalCount = mode === 'grid9'
    ? GRID9_COUNT
    : Math.max(desiredCount, currentDraft.items.reduce((max, item, idx) => item.locked ? Math.max(max, idx + 1) : max, 0))

  const existing = currentDraft.items
  const result: StoryboardItem[] = []

  // 若模型返回条数恰好等于「未锁定条数」，按顺序填入未锁定槽位；否则按位置映射
  const unlockedIndices: number[] = []
  for (let i = 0; i < finalCount; i += 1) {
    if (!existing[i]?.locked) unlockedIndices.push(i)
  }
  const fillUnlockedOnly = mode !== 'grid9' && rawList.length === unlockedIndices.length && unlockedIndices.length !== finalCount
  if (!fillUnlockedOnly && rawList.length !== finalCount) {
    throw Error('规划数量与设置不一致，请重试。原分镜已保留。')
  }
  let unlockedCursor = 0

  for (let idx = 0; idx < finalCount; idx += 1) {
    const prev = existing[idx]
    if (prev?.locked) {
      result.push(prev)
      continue
    }
    const candidateRaw = fillUnlockedOnly ? rawList[unlockedCursor++] : rawList[idx]
    const candidate = isRecord(candidateRaw) ? candidateRaw : null
    if (!candidate) {
      throw Error('分镜格式有误，已保留原稿，请重试')
    }
    const prompt = str(candidate.prompt).trim()
    if (!prompt) {
      throw new Error(`第 ${idx + 1} 项缺少生图提示词，已保留原有草稿，请重试。`)
    }
    const isSpread = mode === 'picture_book' ? Boolean(candidate.isSpread) : undefined
    const title = str(candidate.title).trim() || prev?.title || defaultItemTitle(mode, idx, isSpread)
    const subjectIds = matchSubjectIds(candidate.subjects, subjects)
    const wordless = mode === 'picture_book' && (currentDraft.settings as PictureBookSettings).wordless

    const panels = mode === 'comic' && Array.isArray(candidate.panels)
      ? candidate.panels.filter(isRecord).map((p) => ({
          id: makeId('pnl'),
          action: str(p.action).trim(),
          speaker: str(p.speaker).trim(),
          dialogue: str(p.dialogue).trim(),
        })).filter((p) => p.action || p.dialogue)
      : undefined

    const next = createBlankItem(mode, idx, subjectIds, {
      id: prev?.id ?? makeId(mode),
      title,
      prompt: prompt || prev?.prompt || '',
      subjectIds,
      useStyleRef: prev ? prev.useStyleRef : true,
      locked: false,
      selected: prev?.selected ?? false,
      // 保留历史成图引用（避免意外丢失）
      imageHistory: prev?.imageHistory ?? [],
      activeVersionIndex: prev?.activeVersionIndex ?? -1,
      status: prev?.imageHistory.length ? 'succeeded' : 'idle',
      stale: prev?.imageHistory.length ? true : false,
      staleReason: prev?.imageHistory.length ? '分镜文案已重新规划，可按需重绘' : undefined,
      panelLayout: mode === 'comic' ? str(candidate.panelLayout, (currentDraft.settings as ComicSettings).defaultLayout) : undefined,
      panels: mode === 'comic' ? (panels?.length ? panels : [{ id: makeId('pnl'), action: prompt, speaker: '', dialogue: '' }]) : undefined,
      shotSize: mode === 'film' ? str(candidate.shotSize, '中景') : undefined,
      cameraAngle: mode === 'film' ? str(candidate.cameraAngle, '平视') : undefined,
      cameraMove: mode === 'film' ? str(candidate.cameraMove, '固定') : undefined,
      subjectAction: mode === 'film' ? str(candidate.subjectAction) : undefined,
      startState: mode === 'film' ? str(candidate.startState) : undefined,
      endState: mode === 'film' ? str(candidate.endState) : undefined,
      duration: mode === 'film' ? num(candidate.duration, 4, 0.5, 120) : undefined,
      videoPrompt: mode === 'film' ? str(candidate.videoPrompt, prompt) : undefined,
      isSpread,
      textMargin: mode === 'picture_book' ? str(candidate.textMargin, wordless ? '无留白' : '底部留白') : undefined,
      narration: mode === 'picture_book' ? (wordless ? '' : str(candidate.narration)) : undefined,
      headline: mode === 'ecommerce' ? str(candidate.headline) : undefined,
      sellingPoint: mode === 'ecommerce' ? str(candidate.sellingPoint, '待补充') : undefined,
      scene: mode === 'ecommerce' ? str(candidate.scene) : undefined,
      proofVisual: mode === 'ecommerce' ? str(candidate.proofVisual) : undefined,
      missingInfo: mode === 'ecommerce' ? str(candidate.missingInfo) : undefined,
      motionPhase: mode === 'grid9' ? str(candidate.motionPhase, idx === 0 ? '起始姿态' : idx === GRID9_COUNT - 1 ? '结束姿态' : `过渡帧 ${idx + 1}`) : undefined,
    })
    result.push(next)
  }

  return mode === 'grid9' ? result.slice(0, GRID9_COUNT) : result
}
