import { narrationGuide, type NarrationMode } from './scriptTextRules.ts'
import { timeScript, type ScriptBatch } from './scriptTiming'
import type { Table } from './canvasNodeData'
import { durationMs } from './multiTableModel'

export function directorPrompt(mode: NarrationMode) {
  const animation = mode === '纯动画无口播'
  const captions = mode === '口播+字幕'
  return `你是视频分镜导演。将用户的创意、提示词或现成脚本整理成按时间顺序拍摄的分镜表。
如果输入是创意，补全为可拍摄的短视频脚本。如果是已有脚本，保留原有剧情、人物、镜头顺序和时间要求，不擅自改写。按场景或叙事节奏划分切片，每段有简短标题。
逐镜设计可拍摄的画面。按动作起落、视线变化、对白或产品露出划分镜头，每镜一个主要动作。相邻镜头保持人物外观、朝向、道具位置和光线连续，跨镜对白不重复。按用户指定的总时长、切片数、镜数核对，seconds 必须是大于零的整数秒，禁止小数秒，已有明确镜号和时间码时一镜对应一行，不拆短也不合并。按指定画幅构图，把风格落实到光线与色彩，遵循叙事视角、人物关系、主题和场景。逐段核对合计时长，未指定时按动作和对白估算。
口播与字幕要求优先于原稿。${narrationGuide(mode)}
${animation ? 'audio 只写音效或配乐。' : '口播逐字写入 audio，以“口播：”开头，音效和配乐另起一行。'}
${captions ? '每个有口播的镜头在 effects 写“指定字幕：对应台词及显示时间”，不写入 visual、场景或动作。' : '任何字段不得包含叠字指令。'}
每镜逐项填写，不能把所有信息只写进 visual。即使与前镜相同也要简写，不写“同上”。
- visual 简述画面重点，scene 写地点与空间关系，subject 写画面主体的位置、朝向或状态。无人空镜写视觉中心。
- action 写动作起点、变化与落点，静物写保持的状态。scale 同时写景别与角度，movement 写摄影机移动方向、速度和终点，静止写固定机位。区分主体移动和摄影机运动。
- lighting 写光向、明暗或软硬、主色和冷暖。原创脚本主动设计拍法，若要求忠实还原素材，无法确认的细节注明具体缺口。
- props 只写参与画面的产品或道具及其状态，effects 仅写需要的特效，transition 仅写本镜到下镜的特殊衔接。普通直切和末镜无特殊收尾时留空。以上四项不适用时用空字符串，禁止为填表添加物件、特效或转场。
每段 shots 数组不能为空。只返回完整 JSON，不要解释或 Markdown。示例仅示范字段，按需增加切片和镜头：
{"sections":[{"title":"清晨","shots":[{"visual":"晨风吹起窗帘","scene":"卧室窗边","subject":"右侧白纱帘","action":"帘角向左扬起后落回窗台","scale":"近景，平视","movement":"固定机位","lighting":"柔和逆光，白纱与浅蓝阴影","props":"","effects":"${captions ? '指定字幕：清晨，风吹进了房间。0至3秒' : ''}","transition":"","audio":"${!animation ? '口播：清晨，风吹进了房间。' : '风声'}","seconds":3}]}]}`

}

export function validateVoiceover(rows: string[][], mode: NarrationMode) {
  const speech = /(?:口播|旁白|对白|配音|台词)[ \t]*[:：][ \t]*(?!无(?:[\s。；;，,.]|$))\S/
  const spoken = rows.filter(row => speech.test(row[4]))
  if (mode !== '口播+字幕' && rows.some(row => row.some(cell => /(?:字幕|叠字|屏幕文字)\s*[:：]/.test(cell))))
    throw Error('分镜仍含字幕指令，已保留原表，请重新拆镜')
  if (mode === '纯动画无口播') {
    if (spoken.length) throw Error('纯动画分镜仍含台词，已保留原表，请重新拆镜')
    return
  }
  if (!spoken.length) throw Error('未识别到口播台词，已保留原表，请重新拆镜')
  if (mode === '口播+字幕' && spoken.some(row => !/指定字幕[ \t]*[:：][ \t]*(?!无(?:[\s。；;，,.]|$))\S/.test(row[11])))
    throw Error('口播镜头缺少指定字幕，已保留原表，请重新拆镜')
}

// 前六列与手工脚本对齐，时长计算和下游输出沿用第六列。
const directorColumns = [
  '镜号', '景别与角度', '摄影机运动', '画面内容', '参考对白 / 音效 / BGM', '时长',
  '场景', '画面主体', '动作过程', '光线与色彩', '产品/道具', '特效', '转场方式',
]

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('分镜结构不完整，请重试')
  return value as Record<string, unknown>
}

function field(value: unknown) {
  if (value == null) return ''
  if (typeof value !== 'string') throw Error('镜头字段格式不正确，请重试')
  return /^(?:[-—–]+|无|不适用|同上|n\/a|null)$/i.test(value.trim()) ? '' : value.trim()
}

function sectionShots(group: Record<string, unknown>): unknown[] {
  const shots = group.shots ?? group.shot ?? group['镜头']
  if (Array.isArray(shots) && shots.length) return shots
  if (shots && typeof shots === 'object' && 'visual' in shots) return [shots]
  if (group.visual != null && group.seconds != null) return [group]
  return []
}

export function parseScriptBreakdown(reply: string, batch?: ScriptBatch): { table: Table; skipped: number[]; incomplete: number[] } {
  const text = reply.replace(/<think>[\s\S]*?<\/think>/gi, '').trim()
  let parsed: unknown
  try {
    parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    throw Error('模型没有返回完整的分镜 JSON，请缩短脚本或更换模型后重试')
  }
  const groups = record(parsed).sections
  if (!Array.isArray(groups) || !groups.length) throw Error('模型没有返回切片，请重试')
  const rows: string[][] = []
  const skipped: number[] = []
  const incomplete: number[] = []
  const sections = groups.flatMap((item, i) => {
    const group = record(item)
    const shots = sectionShots(group)
    if (!shots.length) {
      skipped.push(i + 1)
      return []
    }
    const start = rows.length
    if (start + shots.length > 500) throw Error('镜头超过 500 个，请分批拆镜')
    for (const raw of shots) {
      const shot = record(raw)
      const number = rows.length + 1
      const visual = field(shot.visual ?? shot['画面内容'])
      const ms = durationMs(String(shot.seconds ?? shot['时长'] ?? ''))
      if (!visual || !ms) throw Error(`第 ${number} 镜缺少有效画面或时长，请重试`)
      const scale = field(shot.scale ?? shot.shotAndAngle ?? shot['景别与角度'])
      const movement = field(shot.movement ?? shot.cameraMove ?? shot['摄影机运动'])
      const scene = field(shot.scene ?? shot['场景'])
      const subject = field(shot.subject ?? shot['画面主体'] ?? shot['人物/主体'] ?? shot['产品/主体'])
      const action = field(shot.action ?? shot['动作过程'])
      const lighting = field(shot.lighting ?? shot.lightingAndColor ?? shot['光线与色彩'])
      if (!scale || !movement || !scene || !subject || !action || !lighting) incomplete.push(number)
      rows.push([
        String(number), scale, movement, visual, field(shot.audio ?? shot['声音']), String(ms / 1000),
        scene, subject, action, lighting, field(shot.props ?? shot['产品/道具']),
        field(shot.effects ?? shot['特效']), field(shot.transition ?? shot['转场方式']),
      ])
    }
    return { start, title: field(group.title) || `场景 ${i + 1}` }
  })
  if (!rows.length) throw Error('所有切片都缺少可识别的镜头，请重新拆镜或更换模型')
  const table = { columns: [...directorColumns], rows, sections, shotRows: true }
  if (batch?.end && skipped.length) throw Error('存在空切片，无法完整覆盖指定时长，请重新拆镜')
  timeScript(table, batch)
  return { table, skipped, incomplete }
}
