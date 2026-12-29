export const scriptTextGuide = '默认不添加字幕、片头片尾标题或宣传叠字。旁白和对白只作声音，不能自动转成字幕。保留产品、包装、书法和标签本身的文字及位置，不把原字另做叠字。仅当用户原稿或补充要求明确要求叠字时，按指定镜头、内容和时间保留，补充要求优先。'

export const shotTextRule = '保留产品及包装原有文字、书法和标签，不改字、不抹除。旁白和对白仅作声音。默认禁止叠加字幕、标题和宣传文案，忽略分镜画面描述中的叠字指令。仅按“指定字幕”标记、字幕列或用户另行明确的要求叠字。'

export function withShotTextRule(prompt: string) {
  return !prompt || prompt.includes(shotTextRule) ? prompt : prompt + '\n' + shotTextRule
}
