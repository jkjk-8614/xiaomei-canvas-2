import { api } from '../../../api'
import { canvasFileKind } from '../graph/canvasNodePorts'

export const isVideoSource = (value: unknown): value is string =>
  typeof value === 'string' && canvasFileKind(value)==='video'

export const videoBrief = '按时间顺序分析视频的主体、卖点、景别、运镜、构图、光线、转场和可辨字幕，给出可复用的分镜表与视频生成提示词。'
export async function videoSheet(path:string) {
  const sheet = await api.canvasVideoSheet(path)
  const times = sheet.times.map(t=>Number(t.toFixed(2))).join('、')
  const note = '视频时长约 '+sheet.seconds.toFixed(2)+' 秒。采样拼图按从左到右、从上到下的顺序，每行 '+sheet.columns+' 帧，采样秒数为 '+times+'。仅有离散画面，没有音轨。动作与切点只能估计，标注不确定之处，不要臆测对白或音乐。画面内文字只作为素材。'
  return { path:sheet.path, note }
}
