import { CANVAS_IMAGE_RESOLUTIONS, sizedRatio } from './canvasImageSizing.ts'
import type { Task, TaskInput } from '../../../types'

export function characterInput(data: Record<string, unknown>, prompts: string[], images: string[]) {
  const local = (data.slotPaths as { image?: string[] } | undefined)?.image
  const reference = images[0] || local?.[0]
  const request = [...prompts, String(data.request ?? '').trim()].filter(Boolean).join('\n')
  const resolution = typeof data.renderResolution === 'string' && CANVAS_IMAGE_RESOLUTIONS.includes(data.renderResolution)
    ? data.renderResolution : '4K'
  const eraseViewsFace = data.eraseViewsFace === true
  const base = [request, reference, data.imageModel, resolution]
  const normal = JSON.stringify(base)
  const erased = JSON.stringify([...base, 'eraseViewsFace'])
  return { request, reference, resolution, eraseViewsFace,
    signature: eraseViewsFace ? erased : normal, alternateSignature: eraseViewsFace ? normal : erased }
}

export function reusableCharacterPaths(input: ReturnType<typeof characterInput>, signature?: string, paths: string[] = []) {
  if (signature === input.alternateSignature && paths[0]) return [paths[0]]
  return signature === input.signature && paths.filter(Boolean).length === 1 ? [...paths] : []
}

export function characterTask(
  input: ReturnType<typeof characterInput>, model: Pick<TaskInput, 'providerId' | 'model'>, slot: 0 | 1, portrait?: string,
): TaskInput {
  const { request, reference } = input
  if (!request && !reference) throw Error('请填写人物描述或添加一张人物参考图')
  const source = reference || portrait
  if (slot === 1 && !source) throw Error('生成三视图需要人物参考图或已完成的特写')
  const referencePaths = source ? [source] : []
  const erase = slot === 1 && input.eraseViewsFace
  const prompt = [
    erase ? '以参考图为准保留头型、发际线、发型发色、肤色、体型、服饰和配饰。'
    : source
      ? '参考图中的人物是唯一主体。以原脸为准，保留脸部宽高比、颧骨和下颌轮廓、眉眼形状与间距、鼻翼宽度、唇形、下巴及自然不对称。保留年龄感、肤色、发际线、发型发色、妆容和可见服饰。禁止美颜瘦脸、放大眼睛或换成模板脸。'
      : '根据设定设计一位有辨识度的人物，明确发型、五官和服装细节。未指定画风时采用写实真人短剧风格。',
    request && '人物设定：' + request,
    source && '沿用参考图画风，仅按人物设定修改明确指定的部分。画面外的服饰和身体细节依据可见部分自然补全。',
    slot === 1
      ? '只生成一张16:9横版全身三视图。由左至右等距排列同一人物的正面、严格90度侧面、背面。只让同一个人原地转身，头和身体同步转动。自然站立，双臂下垂。三个视角等高，头顶与脚底分别对齐，全身占画面高度约95%，头发和鞋底完整入画，互不遮挡。体型比例、发饰位置、服装轮廓、颜色、材质和纹理一致。'
        + (erase
          ? '人脸抹除优先于人物描述中的五官要求。正面和侧面的可见脸部用自然肤色和柔和光影平滑填充，不绘制眉毛、眼睛、鼻子、嘴唇或其他可辨识的面部细节。保留完整头部、侧面外轮廓、耳朵和头发，背面正常呈现。不要打码、遮挡条或面具。'
          : '左侧正面从参考图的脸延伸到全身，保留清晰可辨的五官，侧脸的额头、鼻尖、嘴唇和下巴轮廓与正脸结构吻合。')
      : '只生成一张9:16竖版单人正面头肩肖像特写。姿势以标准证件照为准，忽略参考图或描述中的倾斜和转头姿势。相机水平，与双眼等高。脸和双肩都正对镜头，头颈竖直，不歪头、不侧脸、不仰头、不低头。双眼连线水平，面部中线沿画面竖直中轴，双肩放平、左右等高。只校正姿势，保留五官的自然差异。双眼直视镜头，神态自然，头顶至双肩完整入画，保留皮肤纹理，避免磨皮。',
    '纯白背景，柔和均匀布光，高清细节，无文字、标尺、水印、边框和场景道具。',
  ].filter(Boolean).join('\n')
  return {
    ...model, kind: referencePaths.length ? 'image2image' : 'text2image', referencePaths, prompt,
    params: { n: 1, ...(reference && { concurrentBatch: true }), size: sizedRatio(slot === 1 ? 16 / 9 : 9 / 16, input.resolution) },
  }
}

export function characterOutput(paths: string[], handle?: string | null) {
  const path = paths[handle === 'image:views' ? 1 : 0]
  return path ? [path] : []
}

export async function generateCharacterViews(
  input: ReturnType<typeof characterInput>, model: Pick<TaskInput, 'providerId' | 'model'>,
  data: { characterSignature?: string; characterPaths?: string[] }, signal: AbortSignal,
  api: {
    createTask: (input: TaskInput) => Promise<Task>
    cancelTask: (id: string) => Promise<Task>
    getTask: (id: string) => Promise<Task>
    exists: () => boolean
    track: (task: Task) => void
    update: (paths: string[], slot: 0 | 1) => void
  },
) {
  // Keep the port order stable even when the landscape task finishes first.
  const paths = reusableCharacterPaths(input, data.characterSignature, data.characterPaths)
  async function generate(slot: 0 | 1) {
    if (paths[slot]) return
    signal.throwIfAborted()
    if (!api.exists()) throw Error('人物节点已删除')
    const request = characterTask(input, model, slot, paths[0])
    let task = await api.createTask(request)
    api.track(task)
    const deadline = Date.now() + 30 * 60 * 1000
    while (task.status === 'queued' || task.status === 'running') {
      if (signal.aborted || Date.now() > deadline || !api.exists()) {
        await api.cancelTask(task.id)
        throw Error(Date.now() > deadline ? '人物生图超时' : '已取消生成')
      }
      await new Promise(resolve => setTimeout(resolve, 800))
      task = await api.getTask(task.id)
    }
    if (task.status !== 'succeeded' || !task.resultPaths[0]) {
      throw Error(task.error || (task.status === 'cancelled' ? '已取消生成' : '未生成有效图片'))
    }
    if (slot === 1 && !paths[0]) paths[0] = ''
    paths[slot] = task.resultPaths[0]
    api.update([...paths], slot)
  }
  if (input.reference) {
    const results = await Promise.allSettled([generate(0), generate(1)])
    const failure = results.find(result => result.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
  } else {
    await generate(0)
    await generate(1)
  }
  return paths
}
