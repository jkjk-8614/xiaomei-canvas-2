import { createBlankItem, createDefaultStoryboardState, defaultItemTitle } from './storyboard/defaults.ts'
import type { StoryboardItem, StoryboardState } from './storyboard/types.ts'
import type { Table } from '../graph/canvasNodeData'

export type VideoBreakdownDimension = 'storyboard' | 'motion' | 'music'
export type VideoBreakdownProtocol = 'auto' | 'compatible' | 'gemini' | 'frames'
export type VideoBreakdownPreset = 'default' | 'commerce' | 'cinematic'

export interface VideoProbeInfo {
  path: string
  durationSeconds: number
  durationFormatted: string
  width: number
  height: number
  aspectRatio: string
  fps?: number | null
  hasAudio: boolean
  fileSizeBytes: number
  mimeType: string
}

export interface ParsedBreakdownShot {
  index: number
  title: string
  startTime: string
  endTime: string
  timeRange: string
  durationSeconds: number
  visual: string
  scene: string
  subject: string
  appearance: string
  action: string
  props: string
  shotAndAngle: string
  cameraMove: string
  lightingAndColor: string
  effects: string
  transition: string
  audio: string
}

export interface ParsedVideoBreakdown {
  overview: Record<string, string>
  shots: ParsedBreakdownShot[]
  summary: string
}

export const VIDEO_BREAKDOWN_DIMENSIONS: readonly {
  id: VideoBreakdownDimension
  label: string
  hint: string
}[] = [
  { id: 'storyboard', label: '分镜', hint: '按剪辑点拆分完整分镜时间轴与画面要素' },
  { id: 'motion', label: '动态', hint: '强化动作先后过程、人物位移与摄影机运镜区分' },
  { id: 'music', label: '音乐', hint: '补充真实音轨的 BGM、人声台词、音效与卡点分析' },
]

export const VIDEO_BREAKDOWN_PROTOCOLS: readonly {
  id: VideoBreakdownProtocol
  label: string
  hint: string
}[] = [
  { id: 'auto', label: '自动', hint: 'GPT 自动抽帧，Gemini 优先原生直传，其余模型走兼容接口' },
  { id: 'frames', label: '抽帧', hint: '提取画面供识图模型分析，不上传完整视频，不含音轨' },
  { id: 'compatible', label: '兼容', hint: 'OpenAI 兼容多模态接口（video_url data URI 直传）' },
  { id: 'gemini', label: 'Gemini 原生', hint: 'Gemini streamGenerateContent（inlineData 视频直传）' },
]

export const VIDEO_BREAKDOWN_PRESETS: readonly {
  id: VideoBreakdownPreset
  label: string
  shortLabel: string
  extraInstruction: string
}[] = [
  {
    id: 'default',
    label: '默认专家',
    shortLabel: '默认',
    extraInstruction: '',
  },
  {
    id: 'commerce',
    label: '电商精拆',
    shortLabel: '电商',
    extraInstruction:
      '补充侧重（电商视频）：请重点捕捉产品出现时机、核心卖点画面表达、人物与产品的具体使用互动、材质/细节特写与钩子转场节奏。',
  },
  {
    id: 'cinematic',
    label: '影视精拆',
    shortLabel: '影视',
    extraInstruction:
      '补充侧重（影视语言）：请重点捕捉机位调度、构图景深、前景与背景层次、光影对比及剪辑节奏变化。',
  },
]

export const DEFAULT_VIDEO_BREAKDOWN_SYSTEM_PROMPT = `你是一名专业的“视频内容反推与分镜解析专家”。

你的任务是分析用户上传的视频，准确反推出视频中实际出现的画面、人物、动作、场景、运镜、转场和特效，并整理成结构清晰、可用于理解或复刻视频的内容描述。

## 分析要求

1. 必须以视频中真实出现的内容为准，不得凭空增加人物、动作、场景或情节。
2. 按照画面变化、剪辑点、动作变化和转场位置拆分镜头，不要机械平均分段。
3. 标注每个镜头的开始时间和结束时间，所有镜头时间必须前后衔接，并与视频总时长一致。
4. 快速闪过的画面、转场帧、产品特写和短暂动作也需要识别。
5. 无法确认的内容应标注“画面中无法准确判断”，不得把猜测写成事实。
6. 只输出最终分析结果，不展示分析过程。
7. 最终输出不得超过4000字。

## 每个镜头需要识别

* 时间范围
* 场景与环境
* 画面主体
* 人物服装与外观
* 人物完整动作
* 产品或道具
* 人物与产品的互动
* 景别与拍摄角度
* 摄影机运动
* 光线、色彩与画面风格
* 特效与转场方式

动作描述必须具体说明动作过程。

不要只写“人物转身”，应写：

“人物原本背对镜头，右肩先向后转动，上半身随后转向镜头，头部最后跟随转动，最终正面看向镜头。”

需要区分“人物正在移动”和“摄影机正在移动”，不可混淆。

## 固定输出格式

### 一、视频整体内容

* 视频时长：
* 画幅比例：
* 视频主题：
* 画面主体：
* 主要场景：
* 整体风格：
* 节奏特点：
* 核心内容：

### 二、分镜时间轴

#### 镜头1｜00:00.00—00:02.30

* 画面内容：
* 场景：
* 画面主体：
* 动作过程：
* 产品/道具：
* 景别与角度：
* 摄影机运动：
* 光线与色彩：
* 特效：
* 转场方式：

按照相同格式继续输出全部镜头。

### 三、完整视频内容概括

按照视频的真实播放顺序，用一段连贯的文字概括完整内容，说明人物做了什么、场景如何变化、产品如何出现，以及视频最后如何结束。

如果视频是一镜到底，应标注“一镜到底”，并按照动作和运镜变化划分不同阶段。

如果无法读取音频，不得编造音乐、台词或歌词，只分析能够确认的画面内容。`

export function normalizeBreakdownDimensions(raw: unknown): VideoBreakdownDimension[] {
  const valid = new Set<VideoBreakdownDimension>(['storyboard', 'motion', 'music'])
  if (!Array.isArray(raw)) return ['storyboard']
  const out: VideoBreakdownDimension[] = []
  for (const item of raw) {
    if (typeof item === 'string' && valid.has(item as VideoBreakdownDimension) && !out.includes(item as VideoBreakdownDimension)) {
      out.push(item as VideoBreakdownDimension)
    }
  }
  return out.length ? out : ['storyboard']
}

export function normalizeBreakdownProtocol(raw: unknown): VideoBreakdownProtocol {
  if (raw === 'compatible' || raw === 'gemini' || raw === 'auto' || raw === 'frames') return raw
  return 'auto'
}

export function normalizeBreakdownPreset(raw: unknown): VideoBreakdownPreset {
  if (raw === 'commerce' || raw === 'cinematic' || raw === 'default') return raw
  return 'default'
}

export function formatFileSizeShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

export function needsVideoToolInstall(error?: string | null) {
  return /(?:需要|请安装)\s*FF(?:probe|mpeg)/i.test(error ?? '')
}

export function usesVideoFrames(protocol: VideoBreakdownProtocol, model: string) {
  return protocol === 'frames' || (protocol === 'auto' && /(?:^|\/)gpt(?:-|$)/i.test(model.trim()))
}

export function missingVideoInput(reply: string) {
  if (/^####\s*镜头\s*\d+/m.test(reply)) return false
  return /(?:未获取到|未收到|没有收到|未接收到|未提供|没有附带|无法读取到?实际|无法访问)[^。\n]{0,18}(?:视频附件|视频文件|视频画面|视频帧|采样图|视频内容)|请重新上传完整视频文件/.test(reply)
}

export function buildVideoBreakdownPrompts(options: {
  dimensions: VideoBreakdownDimension[]
  preset: VideoBreakdownPreset
  customPrompt?: string
  upstreamText?: string
  systemPromptOverride?: string
  probe?: VideoProbeInfo | null
  frameNote?: string
}): { systemPrompt: string; userPrompt: string } {
  const dims = normalizeBreakdownDimensions(options.dimensions)
  const hasStoryboard = dims.includes('storyboard')
  const hasMotion = dims.includes('motion')
  const hasMusic = dims.includes('music')

  const baseSystem = options.systemPromptOverride?.trim() || DEFAULT_VIDEO_BREAKDOWN_SYSTEM_PROMPT
  const presetEntry = VIDEO_BREAKDOWN_PRESETS.find((item) => item.id === options.preset)

  const systemExtras: string[] = []
  if (presetEntry?.extraInstruction) {
    systemExtras.push(presetEntry.extraInstruction)
  }
  if (hasMotion) {
    systemExtras.push(
      '## 维度强化：动态与运镜\n请在每个镜头中格外细致地拆解动作的先后分解过程（起始姿态→发力/变化过程→结束状态）、运动速度与节奏快慢变化，并明确区分“主体位移/姿态变化”与“摄影机推拉摇移跟升降变焦”。',
    )
  }
  if (options.frameNote) {
    systemExtras.push('本次仅提供按时间排列的采样图。请在概览注明基于采样估算，时间轴为近似区间，不推断未采到的动作、准确切点或声音。若要求音乐分析，请注明未提供音频。')
  } else if (hasMusic) {
    systemExtras.push(
      '## 维度强化：音乐与声音\n请在「一、视频整体内容」末尾补充 `* 音乐与声音特征：`，并在每个镜头末尾补充 `* 音频/音乐：`（准确描述真实听到的背景音乐风格、节拍卡点、人声台词、环境音或音效）。若视频没有音轨或无法读取音频，请明确标注“视频无音轨”或“音频中无法准确判断”，严禁编造任何音乐、台词或歌词。',
    )
  }
  if (!hasStoryboard) {
    const focusLabels = [
      hasMotion ? '动态动作与运镜轨迹' : '',
      hasMusic ? '音乐节拍、音效与音画同步' : '',
    ].filter(Boolean).join('、')
    systemExtras.push(
      `## 当前聚焦维度\n用户本次特别聚焦于「${focusLabels}」。仍须严格保持三段结构、精确且前后衔接的镜头时间轴（#### 镜头N｜开始—结束）和4000字以内限制，并将重点详写于所选维度，其余字段简明如实填写。`,
    )
  }

  const systemPrompt = [baseSystem, ...systemExtras].filter(Boolean).join('\n\n')

  const userLines: string[] = []
  const dimLabels = dims
    .map((id) => VIDEO_BREAKDOWN_DIMENSIONS.find((item) => item.id === id)?.label)
    .filter(Boolean)
    .join(' + ')
  if (options.frameNote) userLines.push(options.frameNote)
  const source = options.frameNote ? '视频采样拼图' : '完整视频文件'
  userLines.push(`请直接分析附带的${source}，按【${dimLabels}】维度输出结构化反推与分镜解析。`)

  if (options.probe) {
    const { probe } = options
    const fpsPart = probe.fps ? `，帧率约 ${probe.fps} fps` : ''
    const audioPart = options.frameNote ? '本次仅提供画面' : probe.hasAudio
      ? '包含音轨（请结合真实声音分析）'
      : '不含音轨（严格遵守不编造音乐、台词或歌词的规则）'
    userLines.push(
      `视频实测元数据（请严格对齐）：总时长 ${probe.durationFormatted}（约 ${probe.durationSeconds.toFixed(2)} 秒），分辨率 ${probe.width}×${probe.height}，画幅比例 ${probe.aspectRatio}${fpsPart}，音频状态：${audioPart}。`,
    )
  }

  const extraRequest = [options.upstreamText?.trim(), options.customPrompt?.trim()]
    .filter(Boolean)
    .join('\n')
  if (extraRequest) {
    userLines.push(`用户补充要求：\n${extraRequest}`)
  }

  userLines.push('请严格遵守固定输出格式与全部约束，直接输出最终结果，不要展示思考过程或寒暄。')

  return {
    systemPrompt,
    userPrompt: userLines.join('\n\n'),
  }
}

export function videoBreakdownInputSignature(
  data: Record<string, unknown>,
  videoPath: string,
  upstreamText = '',
): string {
  const textModel = (data.textModel as { providerId?: string; model?: string } | undefined) ?? {}
  return JSON.stringify({
    videoPath,
    dimensions: normalizeBreakdownDimensions(data.breakdownDimensions),
    segmented: data.breakdownSegmented !== false,
    protocol: normalizeBreakdownProtocol(data.breakdownProtocol),
    preset: normalizeBreakdownPreset(data.breakdownPreset),
    customPrompt: String(data.customPrompt ?? '').trim(),
    systemPrompt: String(data.breakdownSystemPrompt ?? '').trim(),
    upstreamText: upstreamText.trim(),
    providerId: String(textModel.providerId ?? ''),
    model: String(textModel.model ?? ''),
  })
}

export function parseTimestampToSeconds(raw: string): number | null {
  const cleaned = raw.trim().replace(/：/g, ':').replace(/，/g, '.')
  if (!cleaned) return null
  const parts = cleaned.split(':')
  if (parts.length === 2) {
    const m = Number(parts[0])
    const s = Number(parts[1])
    if (Number.isFinite(m) && Number.isFinite(s) && m >= 0 && s >= 0) {
      return m * 60 + s
    }
    return null
  }
  if (parts.length === 3) {
    const h = Number(parts[0])
    const m = Number(parts[1])
    const s = Number(parts[2])
    if (Number.isFinite(h) && Number.isFinite(m) && Number.isFinite(s) && h >= 0 && m >= 0 && s >= 0) {
      return h * 3600 + m * 60 + s
    }
    return null
  }
  const plain = Number(cleaned.replace(/s$/i, ''))
  return Number.isFinite(plain) && plain >= 0 ? plain : null
}

function cleanBulletKey(raw: string): string {
  return raw
    .replace(/^\s*[-*•]\s*/, '')
    .replace(/^\*+|\*+$/g, '')
    .trim()
}

function parseKeyValueLine(line: string): [string, string] | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  const stripped = trimmed.replace(/^[-*•]\s+/, '').replace(/^\*\*(.+?)\*\*/, '$1')
  const match = stripped.match(/^([^：:]{1,24})[：:]\s*(.*)$/)
  if (!match) return null
  const key = cleanBulletKey(match[1])
  const value = match[2].trim()
  if (!key) return null
  return [key, value]
}

const SHOT_HEADING_RE =
  /^(?:#{2,6}\s*|\*\*)?\s*((?:镜头|阶段|分镜)\s*\d+[^｜|\n]*?)\s*[｜|]\s*([0-9:：.]+)\s*(?:—|–|--|-|~|～|至|到)\s*([0-9:：.]+)(?:\*\*)?\s*$/

export function videoBatches(cuts: number[], sample: boolean) {
  const groups: number[][] = []
  let batch = [0]
  for (let i = 1; i < cuts.length; i++) {
    const start = cuts[i - 1]
    const length = cuts[i] - start
    const parts = Math.ceil(length / (sample ? 10 : 45))
    for (let j = 1; j <= parts; j++) {
      const end = start + length * j / parts
      if (batch.length > 1 && (batch.length > (sample ? 8 : 16) || end - batch[0] > 45)) {
        groups.push(batch)
        batch = [batch[batch.length - 1]]
      }
      batch.push(end)
    }
  }
  if (batch.length > 1) groups.push(batch)
  return groups
}

export function breakdownTime(value: number) {
  const ticks = Math.round(value * 100)
  return String(Math.floor(ticks / 6000)).padStart(2, '0') + ':' + ((ticks % 6000) / 100).toFixed(2).padStart(5, '0')
}

export function mergeBreakdownParts(parts: { text: string; start: number; end: number }[]) {
  let count = 0
  const summaries: string[] = []
  const bodies = parts.map(({ text, start, end }, i) => {
    const lines = text.trim().split('\n')
    const first = lines.findIndex(line => SHOT_HEADING_RE.test(line.trim()))
    if (first < 0) throw Error('第 ' + (i + 1) + ' 段缺少镜头时间码，请重试或使用单次分析')
    const summary = lines.findIndex(line => /^#{1,4}\s*三[、.．\s]*完整视频内容概括/.test(line.trim()))
    if (summary >= 0) summaries.push(lines.slice(summary + 1).join('\n').trim())
    return lines.slice(i ? first : 0, summary >= 0 ? summary : undefined).map(line => {
      const match = line.trim().match(SHOT_HEADING_RE)
      if (!match) return line
      const a = parseTimestampToSeconds(match[2])
      const b = parseTimestampToSeconds(match[3])
      if (a === null || b === null || b <= a || start + a >= end || start + b > end + 0.5) {
        throw Error('第 ' + (i + 1) + ' 段时间码超出范围，请检查模型返回内容')
      }
      return '#### 镜头' + (++count) + '｜' + breakdownTime(start + a) + '—' + breakdownTime(Math.min(end, start + b))
    }).join('\n').trim()
  })
  if (summaries.length) bodies.push('### 三、完整视频内容概括\n\n' + summaries.join('\n\n'))
  return bodies.join('\n\n')
}

export function parseVideoBreakdownMarkdown(markdown: string): ParsedVideoBreakdown {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n')
  const overview: Record<string, string> = {}
  const shots: ParsedBreakdownShot[] = []
  const summaryLines: string[] = []

  let section: 'none' | 'overview' | 'timeline' | 'summary' = 'none'
  let currentShot: ParsedBreakdownShot | null = null
  let lastShotField: keyof ParsedBreakdownShot | null = null

  const flushShot = () => {
    if (currentShot) {
      shots.push(currentShot)
      currentShot = null
      lastShotField = null
    }
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()

    if (/^#{1,4}\s*一[、.．\s]*视频整体内容/.test(trimmed)) {
      flushShot()
      section = 'overview'
      continue
    }
    if (/^#{1,4}\s*二[、.．\s]*分镜时间轴/.test(trimmed)) {
      flushShot()
      section = 'timeline'
      continue
    }
    if (/^#{1,4}\s*三[、.．\s]*完整视频内容概括/.test(trimmed)) {
      flushShot()
      section = 'summary'
      continue
    }

    const shotMatch = trimmed.match(SHOT_HEADING_RE)
    if (shotMatch) {
      flushShot()
      section = 'timeline'
      const [, titleRaw, startRaw, endRaw] = shotMatch
      const startTime = startRaw.replace(/：/g, ':').trim()
      const endTime = endRaw.replace(/：/g, ':').trim()
      const startSec = parseTimestampToSeconds(startTime)
      const endSec = parseTimestampToSeconds(endTime)
      const durationSeconds =
        startSec !== null && endSec !== null && endSec > startSec
          ? Number((endSec - startSec).toFixed(2))
          : 3
      currentShot = {
        index: shots.length,
        title: titleRaw.trim(),
        startTime,
        endTime,
        timeRange: `${startTime}—${endTime}`,
        durationSeconds,
        visual: '',
        scene: '',
        subject: '',
        appearance: '',
        action: '',
        props: '',
        shotAndAngle: '',
        cameraMove: '',
        lightingAndColor: '',
        effects: '',
        transition: '',
        audio: '',
      }
      continue
    }

    if (section === 'overview') {
      const kv = parseKeyValueLine(trimmed)
      if (kv) {
        overview[kv[0]] = kv[1]
      }
      continue
    }

    if (section === 'timeline' && currentShot) {
      const kv = parseKeyValueLine(trimmed)
      if (kv) {
        const [key, value] = kv
        const field = mapShotField(key)
        if (field) {
          const prev = String(currentShot[field] ?? '')
          ;(currentShot as unknown as Record<string, unknown>)[field] = prev ? `${prev}；${value}` : value
          lastShotField = field
        }
      } else if (trimmed && lastShotField && !/^#{1,6}\s/.test(trimmed)) {
        const prev = String(currentShot[lastShotField] ?? '')
        ;(currentShot as unknown as Record<string, unknown>)[lastShotField] = prev ? `${prev}\n${trimmed}` : trimmed
      }
      continue
    }

    if (section === 'summary' && trimmed) {
      summaryLines.push(trimmed)
    }
  }

  flushShot()
  return {
    overview,
    shots,
    summary: summaryLines.join('\n\n').trim(),
  }
}

function mapShotField(key: string): keyof ParsedBreakdownShot | null {
  const k = key.replace(/\s+/g, '')
  if (k.includes('画面内容') || k === '画面') return 'visual'
  if (k.includes('场景') || k.includes('环境')) return 'scene'
  if (k.includes('服装') || k.includes('外观')) return 'appearance'
  if (k.includes('人物') || k.includes('主体')) return 'subject'
  if (k.includes('动作')) return 'action'
  if (k.includes('产品') || k.includes('道具')) return 'props'
  if (k.includes('景别') || k.includes('角度')) return 'shotAndAngle'
  if (k.includes('摄影机') || k.includes('运镜') || k.includes('镜头运动')) return 'cameraMove'
  if (k.includes('光线') || k.includes('色彩') || k.includes('风格')) return 'lightingAndColor'
  if (k.includes('特效')) return 'effects'
  if (k.includes('转场')) return 'transition'
  if (k.includes('音频') || k.includes('音乐') || k.includes('声音') || k.includes('台词')) return 'audio'
  return null
}

function extractShotSize(text: string): string {
  for (const label of ['大特写', '极远景', '中全景', '中近景', '特写', '近景', '中景', '全景', '远景']) {
    if (text.includes(label)) return label
  }
  return '中景'
}

function extractCameraAngle(text: string): string {
  for (const label of ['俯拍', '仰拍', '平视', '顶拍', '高机位', '低机位', '斜角', '过肩', '主观', '正面', '侧面', '背面']) {
    if (text.includes(label)) return label
  }
  return '平视'
}

const VALID_STORYBOARD_RATIOS = new Set(['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '4:5', '21:9'])

function pickStoryboardRatio(rawRatio?: string, probe?: VideoProbeInfo | null): string {
  for (const candidate of [probe?.aspectRatio, rawRatio]) {
    if (!candidate) continue
    const match = candidate.match(/(\d+)\s*[:：]\s*(\d+)/)
    if (match) {
      const normalized = `${match[1]}:${match[2]}`
      if (VALID_STORYBOARD_RATIOS.has(normalized)) return normalized
    }
  }
  return '16:9'
}

export function breakdownToStoryboardState(
  parsed: ParsedVideoBreakdown,
  rawMarkdown: string,
  probe?: VideoProbeInfo | null,
): StoryboardState {
  const base = createDefaultStoryboardState()
  const ratio = pickStoryboardRatio(parsed.overview['画幅比例'], probe)
  const items: StoryboardItem[] = parsed.shots.map((shot, idx) => {
    const promptParts = [
      shot.scene && `场景：${shot.scene}`,
      shot.subject && `画面主体：${shot.subject}`,
      shot.appearance && `外观服装：${shot.appearance}`,
      shot.props && `产品道具：${shot.props}`,
      shot.visual && `画面：${shot.visual}`,
      shot.shotAndAngle && `景别角度：${shot.shotAndAngle}`,
      shot.lightingAndColor && `光影色彩：${shot.lightingAndColor}`,
      shot.effects && shot.effects !== '无' && `特效：${shot.effects}`,
    ].filter(Boolean)

    const videoParts = [
      shot.action && `动作过程：${shot.action}`,
      shot.cameraMove && `摄影机运动：${shot.cameraMove}`,
      shot.transition && `转场：${shot.transition}`,
      shot.audio && `音频：${shot.audio}`,
    ].filter(Boolean)

    const duration = Math.max(1, Math.min(15, Math.round(shot.durationSeconds || 3)))
    return createBlankItem('film', idx, [], {
      title: shot.title || defaultItemTitle('film', idx),
      summary: `[${shot.timeRange}] ${shot.visual || shot.action || ''}`.trim(),
      prompt: promptParts.join('\n'),
      shotSize: extractShotSize(shot.shotAndAngle),
      cameraAngle: extractCameraAngle(shot.shotAndAngle),
      cameraMove: shot.cameraMove || '固定',
      subjectAction: shot.action || '',
      duration,
      videoPrompt: videoParts.join('\n'),
    })
  })

  const totalDuration = items.reduce((sum, item) => sum + (item.duration ?? 3), 0) || Math.round(probe?.durationSeconds ?? 15)
  const draftHeader = Object.entries(parsed.overview)
    .filter(([, value]) => value.trim())
    .map(([k, v]) => `${k}：${v}`)
    .join('\n')
  const rawDraft = [draftHeader, parsed.summary].filter(Boolean).join('\n\n') || rawMarkdown.trim()

  return {
    ...base,
    mode: 'film',
    ratio,
    rawDraft,
    modes: {
      ...base.modes,
      film: {
        ...base.modes.film,
        settings: {
          shotCount: Math.max(1, items.length || 6),
          targetDuration: Math.max(1, totalDuration),
        },
        items,
        activeItemId: items[0]?.id ?? null,
        lastPlannedAt: items.length ? Date.now() : undefined,
      },
    },
  }
}

export function breakdownToMultiTable(parsed: ParsedVideoBreakdown, rawMarkdown: string): Table {
  if (!parsed.shots.length) {
    const rows = rawMarkdown
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 200)
      .map((line) => [line])
    return {
      columns: ['拉片内容'],
      rows: rows.length ? rows : [['']],
    }
  }

  const hasAudioColumn = parsed.shots.some((shot) => shot.audio.trim().length > 0)
  const columns = [
    '镜头',
    '时间范围',
    '画面内容',
    '场景',
    '画面主体',
    '动作过程',
    '产品/道具',
    '景别与角度',
    '摄影机运动',
    '光线与色彩',
    '特效',
    '转场方式',
    ...(hasAudioColumn ? ['音频/音乐'] : []),
  ]
  const rows = parsed.shots.map((shot) => [
    shot.title,
    shot.timeRange,
    shot.visual,
    shot.scene,
    [shot.subject, shot.appearance].filter(Boolean).join('；'),
    shot.action,
    shot.props,
    shot.shotAndAngle,
    shot.cameraMove,
    shot.lightingAndColor,
    shot.effects,
    shot.transition,
    ...(hasAudioColumn ? [shot.audio] : []),
  ])
  return { columns, rows, shotRows: true }
}

export function hasShotRows(table?: Table) {
  return table?.shotRows || (table?.columns[0] === '镜头' && table.columns[1] === '时间范围')
}

export function shotColumnLabels(table: Table) {
  const { columns } = table
  if ((!table.sections?.length && !hasShotRows(table)) || columns.includes('画面主体')) return columns
  return columns.map((name, i) =>
    (name === '人物/主体' || name === '产品/主体') && columns[i + 1] === '动作过程' ? '画面主体' : name)
}

export function shotHandle(index: number) {
  return 'prompt:shot:' + index
}

export function shotOutput(kind: unknown, table: Table | undefined, text: string, handle?: string | null) {
  const single = handle?.startsWith('prompt:shot:')
  if (kind === 'video_breakdown') {
    if (!single) return text
    const parsed = parseVideoBreakdownMarkdown(text)
    if (!parsed.shots.length) return ''
    table = breakdownToMultiTable(parsed, text)
  }
  if (!table) return ''
  if (single) {
    const index = Number(handle?.slice('prompt:shot:'.length))
    if (!hasShotRows(table) || !Number.isInteger(index) || index < 0 || handle !== shotHandle(index) || !table.rows[index]) return ''
    // 分段脚本保留原行号和切片归属，避免后段单镜被归入第一段。
    if (!table.sections?.length) table = { ...table, rows: [table.rows[index]] }
  }
  const { sections } = table
  const columns = shotColumnLabels(table)
  if (sections?.length) {
    const lines: string[] = []
    sections.forEach(({ start, title }, i) => {
      const shots = table.rows.slice(start, sections[i + 1]?.start)
        .filter((row, offset) => (!single || handle === shotHandle(start + offset)) && row.slice(1).some(value => value.trim()))
        .map(row => columns.map((name, j) => {
          const value = row[j]?.trim()
          if (!value) return ''
          return name + '：' + value + (j === 5 && /^\d+(?:\.\d+)?$/.test(value) ? '秒' : '')
        }).filter(Boolean).join('；'))
      if (shots.length) lines.push('【切片 ' + (i + 1) + (title ? ' · ' + title : '') + '】', ...shots)
    })
    return lines.join('\n')
  }
  return table.rows.filter(row => row.some(value => value.trim())).map(row =>
    columns.map((column, index) => row[index]?.trim() ? `${column}：${row[index]}` : '').filter(Boolean).join('；'),
  ).join('\n')
}
