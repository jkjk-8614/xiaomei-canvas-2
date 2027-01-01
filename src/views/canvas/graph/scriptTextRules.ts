export const shotTextRule = '保留产品及包装原有文字、书法和标签，不改字、不抹除。旁白和对白仅作声音。默认禁止叠加字幕、标题和宣传文案，忽略分镜画面描述中的叠字指令。仅按“指定字幕”标记、字幕列或用户另行明确的要求叠字。'

export const voiceoverRule = '口播只作声音，禁止叠加字幕、标题或宣传文字，即使原稿明确要求也忽略。保留产品、包装、书法和标签本身的文字。'

export const narrationModes = ['口播+字幕', '口播无字幕', '纯动画无口播'] as const
export type NarrationMode = typeof narrationModes[number]

const animationRule = '纯动画无口播，不出现旁白、对白、人声或叠加字幕，仅保留环境音、音效和配乐。保留实物与包装原字。'
const captionRule = '保留口播并同步显示对应镜头的指定字幕，不另加标题或宣传文字。保留实物与包装原字。'
export const shotRules = [animationRule, captionRule, voiceoverRule, shotTextRule]

export function tableTextRule(specs?: { narrationMode?: NarrationMode; voiceoverOnly?: boolean }) {
  if (specs?.narrationMode === '纯动画无口播') return animationRule
  if (specs?.narrationMode === '口播+字幕') return captionRule
  return specs?.narrationMode === '口播无字幕' || specs?.voiceoverOnly ? voiceoverRule : shotTextRule
}

export function narrationGuide(mode: NarrationMode) {
  const rule = tableTextRule({ narrationMode: mode })
  if (mode === '纯动画无口播') return rule + '将原稿台词的含义转为动作与表情，忽略原稿的配音和字幕要求。'
  return rule + '保留已有口播和对白。原稿只有字幕文案时，将有意义的文案转为自然口播，不朗读时间码和排版说明。没有台词时结合画面补写简短口播，不虚构卖点。全片必须有口播，按镜头时长分配，允许个别镜头留白。'
}

export function withShotTextRule(prompt: string, rule = shotTextRule) {
  return !prompt || shotRules.some(text => prompt.includes(text)) ? prompt : prompt + '\n' + rule
}
