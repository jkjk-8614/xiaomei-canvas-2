import { tableTextRule, withShotTextRule } from './scriptTextRules.ts'
import { shotColumnLabels } from '../video/videoBreakdownModel.ts'
import { wholeSeconds } from './scriptTiming.ts'
import type { Table } from './canvasNodeData'
import { createBlankItem, createDefaultStoryboardState, createStoryboardSubject } from '../video/storyboard/defaults.ts'
import type { StoryboardState } from '../video/storyboard/types'

export type ShotReference = { name: string; paths: string[]; rows: number[] }

export function matchShotFiles(refs: ShotReference[], files: string[]) {
  const filename = (path: string) => path.split(/[\\/]/).pop()!.trim().toLowerCase()
  const stem = (path: string) => filename(path).replace(/\.(png|jpe?g|webp|bmp|gif|avif)$/i, '')
  return refs.map(ref => {
    if (ref.paths.length || !ref.rows.length) return ref
    const name = filename(ref.name.replace(/^[^·]+·\s*/, ''))
    const matches = files.filter(file => (stem(name) === name ? stem(file) : filename(file)) === name)
    return matches.length === 1 ? { ...ref, paths: matches } : ref
  })
}

export function readShotTable(table: Table) {
  const columns = shotColumnLabels(table)
  const refs = new Map<string, ShotReference>()
  const shots = table.rows.flatMap((row, index) => {
    const still: string[] = []
    const motion: string[] = []
    let title = '', prompt = '', video = '', duration = 4, cameraMove = ''
    columns.forEach((label, col) => {
      const key = label.replace(/\s/g, '')
      const value = row[col]?.trim()
      if (!value || /^(—+|-+|无)$/.test(value)) return
      if (/^(镜号|镜头|镜头号|序号|编号|分镜号|镜头编号|#|id)$/i.test(key)) {
        title = /^\d+$/.test(value) ? '镜头 ' + value : value
      } else if (/参考(图|图片|素材|文件)|^(角色|人物|场景|道具|商品|产品)图$/.test(key) && !/对白|音效/.test(key)) {
        const role = key.match(/人物|角色|场景|产品|道具|商品|风格/)?.[0] ?? '参考'
        for (const part of value.split(/[,，、;；\n|]/)) {
          if (!part.trim()) continue
          const name = role + ' · ' + part.trim()
          const ref = refs.get(name) ?? { name, paths: [], rows: [] as number[] }
          if (!ref.rows.includes(index)) ref.rows.push(index)
          refs.set(name, ref)
        }
      } else if (/视频提示词|动态提示词|动态视频描述|图生视频提示/.test(key)) video = value
      else if (/^(生图|图片|图像|分镜图|画面)?提示词$/.test(key)) prompt = value
      else if (/时长/.test(key)) {
        const seconds = Number(value.replace(/\s*(秒|s)$/i, ''))
        if (seconds >= 0.5 && seconds <= 120) duration = seconds
        motion.push('时长：{秒数}秒')
      } else if (/运镜|摄影机运动|镜头运动|音效|对白|台词|旁白|音乐|音频|BGM|转场|时间范围|时间码|时间段/i.test(key)) {
        if (/运镜|摄影机运动|镜头运动/.test(key)) cameraMove = value
        motion.push(label + '：' + value)
      } else still.push(label + '：' + value)
    })
    const visual = prompt || still.join('\n')
    const content = visual && [visual, table.scriptSpecs?.style && '风格：' + table.scriptSpecs.style].filter(Boolean).join('\n')
    if (!content) return []
    const image = table.sections?.length || table.shotRows ? withShotTextRule(content, tableTextRule(table.scriptSpecs)) : content
    return [{ index, ratio: table.scriptSpecs?.ratio, title: title || '镜头 ' + (index + 1), prompt: image, duration, cameraMove,
      videoPrompt: video || [image, ...motion].join('\n') }]
  })
  const seconds = wholeSeconds(shots.map(shot => shot.duration))
  shots.forEach((shot, i) => {
    shot.duration = seconds[i]
    shot.videoPrompt = shot.videoPrompt.replace('时长：{秒数}秒', '时长：' + shot.duration + '秒')
  })
  const indices = new Set(shots.map(shot => shot.index))
  return { shots, refs: [...refs.values()].filter(ref => ref.rows.some(i => indices.has(i))) }
}

export function buildTableStory(shots: ReturnType<typeof readShotTable>['shots'], refs: ShotReference[]): StoryboardState {
  const story = createDefaultStoryboardState()
  story.mode = 'film'
  story.ratio = shots[0]?.ratio || '16:9'
  story.executionMode = 'fast'
  const used = refs.filter(ref => ref.rows.length && ref.paths.length)
  story.subjects = used.map(ref => {
    const subject = createStoryboardSubject(ref.name, 'film', ref.paths)
    if (!/^(角色|人物)/.test(ref.name)) subject.locks = []
    if (ref.name.startsWith('场景')) subject.description = '仅参考空间布局、环境与光线，不引入图中人物'
    if (/^(产品|道具|商品)/.test(ref.name)) subject.description = '保持物品形状、颜色和材质一致'
    return subject
  })
  const film = story.modes.film
  film.items = shots.map(({ index, ...shot }, i) => createBlankItem('film', i,
    story.subjects.filter((_, j) => used[j].rows.includes(index)).map(sub => sub.id), { ...shot, shotSize: '', cameraAngle: '' }))
  film.settings = { shotCount: shots.length, targetDuration: shots.reduce((sum, shot) => sum + shot.duration, 0) }
  film.activeItemId = film.items[0]?.id ?? null
  film.lastPlannedAt = Date.now()
  return story
}

export function tablePaintDrafts(shots: ReturnType<typeof readShotTable>['shots'], refs: ShotReference[]) {
  return shots.map(({ title, prompt, ratio, index }) => {
    const used = refs.filter(ref => ref.rows.includes(index))
    const referencePaths = [...new Set(used.flatMap(ref => ref.paths))]
    const descriptions = referencePaths.map((path, i) => {
      const names = used.filter(ref => ref.paths.includes(path)).map(ref => ref.name)
      return '图' + (i + 1) + '：' + names.join('、')
    })
    return {
      title, ratio: ratio || '16:9', referencePaths,
      prompt: ['绘制单幅分镜画面，不拼图，不添加镜号。', withShotTextRule(prompt),
        ...descriptions, descriptions.length && '按标注使用参考图，保持出镜人物的脸型、五官、发型和服装一致。仅绘制本镜描述的角色。'
      ].filter(Boolean).join('\n'),
    }
  })
}

export type TablePaintRequest = {
  drafts: ReturnType<typeof tablePaintDrafts>
  selection: { providerId?: string; model: string }
  resolution?: '1K' | '2K' | '4K'
  count?: number
  generate: boolean
}
