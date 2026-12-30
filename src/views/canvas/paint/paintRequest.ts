import { type Node } from '@xyflow/react'
import { api, type CanvasRegion } from '../../../api'
import { canvasImageEditProviders, supportsNanoBanana3Output } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import { type Provider, type Task, type TaskInput, type TaskParams } from '../../../types'
import { resolveOrderedReferenceImages } from './canvasReferenceImages'
import { multiAngleGridPrompt } from './assetPresets'
import { type SmartEdit } from '../images/CanvasSmartEdit'
import {
  is8KPaintSize, paintCapabilities, pickDefaultImageModel, resolvePaintParams, smartEditDimensions,
  type PaintInputSize, type PaintResolution,
} from './canvasPaintParams'
import { type GuardSettings } from '../graph/canvasNodeData'
import { type PaintNodeData } from '../graph/nodeTypes'

export function buildPaintRequest(data: PaintNodeData, providers: Provider[], prompts: string[], images: string[], referenceSize?: PaintInputSize): TaskInput {
  if ((data.assetKind || data.propAsset) && !paintReferenceImages(data, images).length) {
    throw new Error(data.propAsset ? '请添加或连接道具参考图' : '请添加或连接参考图')
  }
  // Saved grids may still contain the old role-preservation template.
  const gridPrompt = data.assetKind === 'multi_angle_grid'
    ? multiAngleGridPrompt([...prompts, data.extraPrompt])
    : undefined
  if (data.doubaoImage) {
    const prompt = gridPrompt ?? [...prompts, data.renderBasePrompt, data.extraPrompt].filter(Boolean).join('\n').trim()
    if (!prompt) throw new Error('请输入豆包提示词或连接提示词节点')
    const referencePaths = paintReferenceImages(data, images)
    return { providerId:'doubao', model:data.doubaoImage.model, prompt, referencePaths,
      kind:referencePaths.length ? 'image2image' : 'text2image', params:{size:data.doubaoImage.ratio,n:1} }
  }
  if (data.providerId === 'dreamina') throw new Error('旧版即梦 CLI 已移除，请重新选择即梦画布 CLI 和图片模型')
  const provider = providers.find(item => item.id === data.providerId) ?? providers[0]
  if (!provider) throw new Error('请先在 API 设置中添加生图平台')
  const prompt = gridPrompt ?? [...prompts, data.renderBasePrompt, data.extraPrompt?.trim()].filter(Boolean).join('\n')
  if (!prompt) throw new Error('请输入绘画提示词或连接提示词节点')
  if (data.smartEdit) {
    const { source, sourceSize, mask, strokes } = data.smartEdit
    const editProvider = canvasImageEditProviders(providers, { includeDreamina: !mask?.length && !strokes?.length })
      .find(item => item.id === data.providerId)
    if (!editProvider) throw new Error('请选择支持图片编辑的 API 平台')
    const model = pickDefaultImageModel(editProvider, data.model)
    if (!model) throw new Error('请选择支持图片编辑的模型')
    const quality = paintCapabilities(editProvider, model).supportsQuality ? data.quality : undefined
    const inputSize = sourceSize ?? referenceSize
    const size = editProvider.transport === 'dreamina_canvas' && data.size === 'auto' && inputSize
      ? smartEditDimensions('2K', inputSize).size : data.size
    return {
      kind: 'image2image', providerId: editProvider.id, model, prompt, referencePaths: [source],
      params: { size, n: 1, ...(quality ? { quality } : {}),
        ...(editProvider.transport === 'doubao_cli' && data.doubaoDispatchModel ? { doubaoDispatchModel: data.doubaoDispatchModel } : {}),
        ...(editProvider.transport === 'dreamina_canvas' ? { dreaminaCanvasResolution: resolvePaintParams(data, editProvider, model, inputSize).canvasResolution } : {}),
        ...(editProvider.transport === 'http' ? { canvasSmartEdit: smartEditTaskParams(data.smartEdit, data.paintResolution) } : {}) },
    }
  }
  if (data.canvasExpansion) {
    if (provider.transport !== 'http' || provider.id !== data.providerId)
      throw new Error('请选择支持图片编辑的 HTTP 生图模型')
    const { source, margins, initialSize } = data.canvasExpansion
    const resolution = data.size !== initialSize && /^\d+x\d+$/.test(data.size)
      ? Math.max(...data.size.split('x').map(Number)) : data.canvasExpansion.resolution
    const model = pickDefaultImageModel(provider, provider.id === data.providerId ? data.model : undefined)
    const quality = paintCapabilities(provider, model).supportsQuality ? data.quality : undefined
    return {
      kind: 'image2image',
      providerId: provider.id,
      model,
      prompt,
      referencePaths: [source],
      params: { size: data.size, n: data.n || 1, ...(quality ? { quality } : {}), canvasExpansion: { margins, resolution } },
    }
  }
  const referencePaths = paintReferenceImages(data, images)
  const model = pickDefaultImageModel(provider, provider.id === data.providerId ? data.model : undefined)
  const caps = paintCapabilities(provider, model)
  const quality = caps.supportsQuality ? data.quality : undefined
  const outputFormat = supportsNanoBanana3Output(provider, model) ? data.outputFormat : undefined
  const selected8K = data.paintResolution === '8K' || (!data.paintResolution && is8KPaintSize(data.size))
  const resolved = caps.isFlow || caps.isDreaminaCanvas || selected8K || referenceSize
    ? resolvePaintParams(data, provider, model, referenceSize) : undefined
  const size = resolved?.size ?? data.size
  const [width, height] = size?.split('x').map(Number) ?? []
  const gridLayout = gridPrompt && width && height
    ? `整图为${width}×${height}像素，每格均为${width === height ? '正方形' : width < height ? '竖幅' : '横幅'}。三行各占总高度的三分之一，三列各占总宽度的三分之一，每格独立构图，禁止先拼图再居中裁切。`
    : ''
  return {
    kind: referencePaths.length ? 'image2image' : 'text2image',
    providerId: provider.id,
    model,
    prompt: prompt + gridLayout,
    referencePaths,
    params: { size: size || '1024x1024', n: data.assetKind === 'multi_angle_grid' ? 1 : caps.isFlow ? Math.min(data.n || 1, 4) : data.n || 1,
      ...(data.localTypography ? { localTypography: data.localTypography } : {}),
      ...(provider.transport === 'doubao_cli' && data.doubaoDispatchModel ? { doubaoDispatchModel: data.doubaoDispatchModel } : {}),
      ...(resolved?.canvasResolution ? { dreaminaCanvasResolution: resolved.canvasResolution } : {}),
      ...(caps.isFlow && model === 'Nano Banana 3' ? {flowImage: data.flowImage ?? {resolution:'2K',thinking:'medium'}} : {}),
      ...(quality ? { quality } : {}), ...(outputFormat ? { outputFormat } : {}) },
  }
}

export function paintSizeSource(data: PaintNodeData, providers: Provider[], images: string[]) {
  if (data.smartEdit) {
    const provider = providers.find(item => item.id === data.providerId)
    return provider?.transport === 'dreamina_canvas' && data.size === 'auto' && !data.smartEdit.sourceSize
      ? data.smartEdit.source : undefined
  }
  if (!data.canvasExpansion && data.paintRatio === 'match_input' && data.paintResolution !== 'custom') {
    return paintReferenceImages(data, images)[0]
  }
}

export function cachedPaintSize(path: string | undefined): PaintInputSize | undefined {
  const cached = path ? useWorkbench.getState().canvasPreviewCache[path] : undefined
  return cached?.width && cached.height ? { width: cached.width, height: cached.height } : undefined
}

export async function paintRequest(data: PaintNodeData, providers: Provider[], prompts: string[], images: string[]): Promise<TaskInput> {
  const source = paintSizeSource(data, providers, images)
  let size = cachedPaintSize(source)
  if (source && !size) {
    const [width, height] = await api.canvasImageSize(source).catch(error => {
      if (data.smartEdit) throw error
      return [0, 0]
    })
    if (width > 0 && height > 0) size = { width, height }
    else if (data.assetKind === 'multi_angle_grid') throw new Error('无法读取参考图尺寸，请更换图片或手动选择比例')
  }
  const input = buildPaintRequest(data, providers, prompts, images, size)
  return { ...input, params: { ...input.params, protectCanvasResult: true } }
}

export function paintReferenceImages(data: PaintNodeData, linkedImages = data.linkedImagePaths) {
  return resolveOrderedReferenceImages(linkedImages, data.referencePaths, data.imageOrder, data.excludedLinkedPaths, 'selected-first')
}

function sameExpansion(first: TaskParams['canvasExpansion'], second: TaskParams['canvasExpansion']) {
  if (!first || !second) return first === second
  return first.resolution === second.resolution
    && first.margins.left === second.margins.left && first.margins.right === second.margins.right
    && first.margins.top === second.margins.top && first.margins.bottom === second.margins.bottom
}

function smartEditTaskParams({ mask, strokes }: Pick<SmartEdit, 'mask' | 'strokes'>, resolution?: PaintResolution): NonNullable<TaskParams['canvasSmartEdit']> {
  return { regions: mask ?? [], ...(strokes?.length ? { strokes } : {}),
    ...(resolution === '1K' || resolution === '2K' || resolution === '4K' ? { resolution } : {}) }
}

function sameSmartEdit(first: TaskParams['canvasSmartEdit'], second: TaskParams['canvasSmartEdit']) {
  if (!first || !second) return first === second
  if (Boolean(first.transparentLayer) !== Boolean(second.transparentLayer) || first.resolution !== second.resolution) return false
  const sameRegion = (region?: CanvasRegion, other?: CanvasRegion) => !region || !other ? region === other
    : region.x === other.x && region.y === other.y && region.width === other.width && region.height === other.height
  if (first.regions.length !== second.regions.length || !first.regions.every((region, index) => sameRegion(region, second.regions[index]))) return false
  const strokes = first.strokes ?? [], others = second.strokes ?? []
  return strokes.length === others.length && strokes.every((stroke, index) => {
    const other = others[index]
    return stroke.erase === other.erase && stroke.size === other.size && sameRegion(stroke.region, other.region)
      && stroke.points.length === other.points.length
      && stroke.points.every((point, i) => point.x === other.points[i].x && point.y === other.points[i].y)
  })
}

export function samePaintRequest(input: TaskInput, task: Task) {
  return input.kind === task.kind && input.prompt.trim() === task.prompt && input.providerId === task.providerId
    && input.model === task.model && (input.params?.size ?? '1024x1024') === (task.params.size ?? '1024x1024')
    && (input.params?.n ?? 1) === (task.params.n ?? 1)
    && (input.params?.quality ?? 'auto') === (task.params.quality ?? 'auto')
    && input.params?.outputFormat === task.params.outputFormat
    && input.params?.localTypography?.family === task.params.localTypography?.family
    && input.params?.localTypography?.title === task.params.localTypography?.title
    && input.params?.localTypography?.body === task.params.localTypography?.body
    && input.params?.localTypography?.align === task.params.localTypography?.align
    && input.params?.localTypography?.titleScale === task.params.localTypography?.titleScale
    && input.params?.localTypography?.bodyRatio === task.params.localTypography?.bodyRatio
    && (['titleColor', 'bodyColor', 'barColor'] as const).every(key =>
      JSON.stringify(input.params?.localTypography?.[key]) === JSON.stringify(task.params.localTypography?.[key]))
    && JSON.stringify(input.params?.localTypography?.area) === JSON.stringify(task.params.localTypography?.area)
    && input.params?.doubaoDispatchModel === task.params.doubaoDispatchModel
    && input.params?.dreaminaCanvasResolution === task.params.dreaminaCanvasResolution
    && input.params?.flowImage?.resolution === task.params.flowImage?.resolution
    && input.params?.flowImage?.thinking === task.params.flowImage?.thinking
    && sameExpansion(input.params?.canvasExpansion, task.params.canvasExpansion)
    && sameSmartEdit(input.params?.canvasSmartEdit, task.params.canvasSmartEdit)
    && JSON.stringify(input.referencePaths ?? []) === JSON.stringify(task.referencePaths)
}

export function guardPrompt(node: Node) {
  const mode = node.data.guardMode ?? '光影融合'
  const settings = node.data.guardSettings as GuardSettings | undefined
  const effectiveMode = settings?.allowChanges === false ? '仅换背景' : mode
  const shape = settings?.shapeEnabled !== false
    ? settings?.shapeRules ? settings.shapeRules.join('、') : '保持商品结构和比例'
    : ''
  return [
    `商品保护：按${effectiveMode}处理。`,
    shape && `${shape}。`,
    settings?.allowChanges !== false && settings?.changeScope && `改动范围仅限${settings.changeScope}。`,
    settings?.productEnabled !== false && settings?.category && `商品类目：${settings.category}。`,
    settings?.productEnabled !== false && settings?.shape && settings.shape !== '不指定形状' && `商品外形：${settings.shape}。`,
    node.data.keepMarks !== false ? '保留原有文字及花纹。' : '',
    settings?.allowChanges !== false && (settings?.angleEnabled ?? mode === '换拍摄角度') &&
      node.data.guardAngle ? `拍摄角度：${node.data.guardAngle}。` : '',
    node.data.physicalSize && node.data.guardIncludeSize !== false ? `商品尺寸：${node.data.physicalSize}。` : '',
  ].join('')
}
