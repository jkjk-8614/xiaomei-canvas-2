import type { Provider } from '../../../types'
import { buildPaintParamPatch, newCanvasPaintDefaults, paintCapabilities, resolvePaintParams } from './canvasPaintParams'

const continuity = '保持参考图的角色身份、服装、道具、环境方位和画面风格一致。'
const sheet = '视图等高对齐，留足间距，浅灰纯色背景，不加标注或水印。'
const still = '保持原机位、镜头焦距、构图比例和光线。只输出一张完整静帧，不拼图，不标注时间。'

export function multiAngleGridPrompt(instructions: (string | undefined)[]) {
  const request = instructions.map(line => line?.trim()).filter(Boolean).join('\n')
  const scene = request
    ? request + '\n以上是九格共同的用户要求，优先于参考图和默认机位。先按要求编辑场景，再从九个机位拍摄编辑完成后的同一瞬间。'
      + '仅保留未要求改变的内容。要求移除的元素在每一格都必须完全消失，包括局部、倒影与投影，按周围材质和光线补全遮挡区域。'
    : '从九个机位拍摄参考图的同一瞬间，保持主体外观、姿态与环境一致。'
  return scene + '只输出一张严格3行3列的摄影九宫格。统一空间布局、光线与色调。'
    + '默认第一行为环境全景、左前方斜拍、右侧中景，第二行为俯拍、正视、仰拍，第三行选取场景中仍然存在的三个不同细节。'
    + '按整图宽高各三等分，每格宽高比与整图一致。首行和末行完整入画，九格无缝铺满，不裁掉外缘，不跨格，无边框、间距、编号或额外文字。'
}

export const assetPresets = [
  {
    kind: 'role_views', title: '角色三视图', subtitle: '参考人物 · 一张全身正侧背视图', ratio: '16:9',
    prompt: continuity + '提取主角，按正面、严格侧面、背面从左至右排列同一角色的全身正交视图。姿态自然，双臂略离躯干，完整展示头顶到鞋底，注意服饰左右不对称的细节。' + sheet,
  },
  {
    kind: 'role_design', title: '角色设定图', subtitle: '全身造型、表情、服饰与随身配件', ratio: '16:9',
    prompt: continuity + '制作一张角色美术设定板。左半为主角全身标准立姿，右上为平静、喜悦、紧张三种表情头像，右下展示服装层次、面料纹理和随身配件特写。统一五官比例与发型。' + sheet,
  },
  {
    kind: 'face_views', title: '角色脸部三视图', subtitle: '同一张脸的正面、45° 和侧面', ratio: '16:9',
    prompt: '以参考人物面部为准，在一张图中从左至右排列正面、转头45度、严格90度侧面三个头颈特写。视线平齐、自然闭嘴、表情一致，保持骨相、肤色、发际线和皮肤标记，头顶与下颌完整可见。' + sheet,
  },
  {
    kind: 'multi_angle_grid', title: '多机位九宫格', subtitle: '连接参考图，生成同一场景的九个视角', ratio: 'match_input', grid: 3,
    prompt: multiAngleGridPrompt([]),
  },
  {
    kind: 'plot_quad', title: '剧情推演四宫格', subtitle: '从参考画面推演起因、发展、转折和结果', ratio: '16:9', grid: 2,
    prompt: continuity + '制作严格2行2列的四宫格。以参考画面为首格，从左到右逐行展示事件起因、动作发展、关键转折与结果。相邻格的视线和动作衔接自然。四格等宽等高、无缝直切，不跨格，不加边框、编号或文字。',
  },
  {
    kind: 'scene_design', title: '场景设定图', subtitle: '环境全貌、空间关系与局部细节', ratio: '16:9',
    prompt: '根据参考图制作环境美术设定板。上方用大幅广角全景交代空间层次、动线和主要光源，下方并排展示反向视角、俯视布局与关键材质细节。保持建筑比例、陈设位置和时间天气一致，移除过路人物，不添加标注。',
  },
  {
    kind: 'product_design', title: '产品设定图', subtitle: '商品主视图、结构与材质细节', ratio: '16:9',
    prompt: '仅提取参考图的主商品，制作工业设计展示板。左侧是完整的四分之三角度主视图，右侧展示侧面、背面及两处关键结构和表面材质特写。准确保留外形比例、配色、接口位置和原有商标，不臆造功能或文案。' + sheet,
  },
  {
    kind: 'cinema_light', title: '电影级光影校正', subtitle: '保留原构图，调整曝光、色温和光影层次', ratio: 'match_input',
    prompt: '只对参考画面做电影级调光调色。锁定人物身份、物体、文字、镜头和构图。沿原有光源方向柔化高光过渡，恢复暗部层次，校正偏色和肤色，适度增强主体与背景的明暗分离。保留纹理和自然颗粒，避免过度锐化。输出单幅成片，不要对比图。',
  },
  {
    kind: 'storyboard_25', title: '25宫格连贯分镜', subtitle: '5×5 连续镜头，可按宫格切分', ratio: '16:9', grid: 5,
    prompt: continuity + '生成一张严格5行5列、共25个镜头的连贯故事板。参考画面作为开场，从左到右逐行阅读。第一行建立场景，第二行动作展开，第三行冲突升级，第四行高潮，第五行收束。每行五个不同瞬间，保持运动方向与轴线连续。所有格子等宽等高、无缝直切，不跨格，不加边框、文字或编号。',
  },
  {
    kind: 'frame_after_3', title: '画面推演-3秒后', subtitle: '沿当前动作和运动方向推演下一刻', ratio: 'match_input',
    prompt: continuity + '把参考画面作为零时刻，根据重心、视线、物体速度和惯性，推演3秒后最合理的画面。表现动作自然延续的结果，更新相应遮挡和投影，避免突然引入新角色。' + still,
  },
  {
    kind: 'frame_before_5', title: '画面推演-5秒前', subtitle: '从当前画面反推前一个动作', ratio: 'match_input',
    prompt: continuity + '把参考画面作为零时刻，逆向推断5秒前的情境。根据人物姿态、物体轨迹和事件因果，还原导致当前瞬间的准备动作与物体位置，尚未发生的结果不要出现。' + still,
  },
  {
    kind: 'panorama_720', title: '720度全景图', subtitle: '补全四周和天地，预览时可环视', ratio: 'custom',
    prompt: '将参考场景扩展为单张2:1等距柱状投影全景贴图，水平360度、垂直180度。参考画面位于正前方，地平线居中，以固定观察点补全两侧、后方、天顶和脚下。左右边缘的几何、光线与纹理无缝衔接，极点符合球面投影。不要小行星、鱼眼、立方体展开或分屏。',
  },
] as const

export type AssetKind = typeof assetPresets[number]['kind']

export function assetPaintDefaults(kind: string, provider?: Provider) {
  const defaults = newCanvasPaintDefaults(provider)
  const preset = assetPresets.find(item => item.kind === kind)
  if (!preset) return { ...defaults, extraPrompt: '' }
  const caps = paintCapabilities(provider, defaults.model)
  const ratio = caps.ratios.some(option => option.key === preset.ratio) ? preset.ratio : '16:9'
  const multiAngle = kind === 'multi_angle_grid'
  const params = resolvePaintParams({
    paintResolution: multiAngle ? '4K' : '2K',
    ...(multiAngle && caps.canvasModel?.resolutions.includes('4K') && { dreaminaCanvasResolution: '4K' as const }),
    paintRatio: ratio, paintRatioW: 2, paintRatioH: 1,
  }, provider, defaults.model)
  return {
    ...defaults, ...buildPaintParamPatch({}, params),
    assetKind: preset.kind,
    ...(multiAngle ? { renderBasePrompt: preset.prompt, extraPrompt: '' } : { extraPrompt: preset.prompt }),
  }
}

export function assetGridSize(kind?: AssetKind) {
  const preset = assetPresets.find(item => item.kind === kind)
  return preset && 'grid' in preset ? preset.grid : undefined
}
