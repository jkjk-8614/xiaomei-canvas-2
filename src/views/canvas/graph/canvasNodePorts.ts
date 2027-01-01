import type { Node } from '@xyflow/react'

export const canvasFilePattern = /\.(png|jpe?g|webp|gif|mp4|mov|webm|mkv|mp3|wav|m4a|aac|ogg|flac|pdf|docx?|wps|xlsx?|et|pptx?|dps|xmind|txt|csv|tsv)$/i

export function canvasFileKind(path: string) {
  if (/\.(png|jpe?g|webp|gif)$/i.test(path)) return 'image'
  if (/\.(mp4|mov|webm|mkv)$/i.test(path)) return 'video'
  if (/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(path)) return 'audio'
  return 'file'
}

export const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path

export type CanvasUploadItem = { path: string; label: string }
export type CanvasFileKind = ReturnType<typeof canvasFileKind>

export function canvasUploadItems(data: Record<string, unknown>): CanvasUploadItem[] {
  if (Array.isArray(data.uploadImages) && data.uploadImages.length > 1) {
    const items = data.uploadImages.filter((item): item is CanvasUploadItem =>
      item && typeof item.path === 'string' && item.path && typeof item.label === 'string')
    if (items.length > 1) return items
  }
  const { path, label } = data
  return typeof path === 'string' && path
    ? [{ path, label: typeof label === 'string' && label ? label : fileName(path) }] : []
}

export function canvasUploadImages(data: Record<string, unknown>) {
  return canvasUploadItems(data).filter(item => canvasFileKind(item.path) === 'image')
}

export function linkedGalleryPaths(source: Pick<Node, 'type' | 'data'>, target?: Pick<Node, 'type' | 'data'>) {
  if (source.type !== 'uploadNode' && source.type !== 'assetNode') return
  const videoTarget = !!target?.data.creativeKind || ['video', 'video_timeline', 'drama_sell', 'drama_remake', 'long_remix'].includes(String(target?.data.kind))
  if (!videoTarget && target?.type !== 'chatNode' && target?.type !== 'paintNode' && target?.type !== 'generatorNode' &&
      target?.data.kind !== 'one_click_clone' && target?.data.kind !== 'product_retouch' && target?.data.kind !== 'multi_table' &&
      target?.data.kind !== 'shot_manager' && target?.data.kind !== 'smart_storyboard' && target?.data.kind !== 'batch_gen' && target?.data.kind !== 'batch_loop') return
  const images = canvasUploadImages(source.data)
  return images.length ? images.map(item => item.path) : undefined
}

export function canvasUploadOutput(data: Record<string, unknown>, kind: CanvasFileKind) {
  const items = canvasUploadItems(data).filter(item => canvasFileKind(item.path) === kind)
  if (Array.isArray(data.uploadSelection)) {
    for (const path of data.uploadSelection) {
      const selected = items.find(item => item.path === path)
      if (selected) return selected.path
    }
  }
  return items[0]?.path
}

export const portType = (handle: string | null | undefined) => handle?.split(':')[0]

export function canvasPortMatches(source: string | null | undefined, target: string | null | undefined) {
  const output = portType(source)
  const input = portType(target)
  if (!output || !input) return false
  if (input === 'visual') return output === 'image' || output === 'video' || output === 'mixed'
  if (output === input) return true
  if (output === 'mixed') {
    return input === 'image' || input === 'video' || input === 'prompt' || input === 'paint-input'
      || input === 'prompt-input' || input === 'chat-input' || input === 'video-input'
      || input === 'fusion-input' || input === 'media' || input === 'table'
  }
  return (input === 'media' && (output === 'image' || output === 'video' || output === 'audio')) ||
    (input === 'paint-input' && (output === 'image' || output === 'prompt')) ||
    (input === 'prompt-input' && (output === 'prompt' || output === 'image')) ||
    (input === 'chat-input' && (output === 'video' || output === 'prompt' || output === 'image' || output === 'file')) ||
    (input === 'fusion-input' && output === 'image') ||
    (input === 'video-input' && (output === 'image' || output === 'video' || output === 'audio' || output === 'prompt')) ||
    (input === 'table' && (output === 'prompt' || output === 'file' || output === 'image'))
}

const imageSlots: Record<string, [string, string][]> = {
  character_views: [['image', '人物参考图']],
  ai_render: [['image', '白模'], ['image:style', '风格'], ['image:product', '产品']],
  one_click_clone: [['image', '产品图'], ['image:template', '版式模板']],
  product_retouch: [['image', '商品原图']],
  color_restore: [['image', '待恢复图'], ['image:reference', '配色参考图']],
  portrait_retouch: [['image', '原图']],
  relight: [['image', '参考图']],
  portrait_texture: [['image', '参考图']],
  expression: [['image', '参考图']],
  camera_control: [['image', '参考图']],
  shot_manager: [['image', '参考图']],
  reverse_prompt: [['image', '源图片']],
  product_guard: [['image', '商品原图']],
  local_fusion: [['image', '原图'], ['image:patch', '修改图']],
  smart_storyboard: [['image', '主体参考'], ['image:style', '画风参考']],
  batch_gen: [['image', '产品图'], ['image:reference', '参考图']],
  batch_gen_sku: [['image', '产品图'], ['image:gift', '赠品图'], ['image:style', '风格参考图']],
}

export function canvasImageSlots(kind: unknown) {
  return imageSlots[String(kind)] ?? []
}

export function canvasPorts(node: Pick<Node, 'type' | 'data'>) {
  const kind = String(node.data.kind ?? '')
  const slots = canvasImageSlots(kind).map(([id]) => id)
  switch (node.type) {
    case 'assetNode':
    case 'uploadNode': {
      const items = canvasUploadItems(node.data)
      const outputs = items.length ? [...new Set(items.map(item => canvasFileKind(item.path)))] : []
      const imported = Array.isArray(node.data.importedMedia) && node.data.importedMedia.length > 0
      const pendingOutput = Boolean(node.data.cloneBatch || node.data.retouchRunId || node.data.retouchTask || node.data.videoFrameSlot)
      const hasInput = !items.length || pendingOutput || (outputs.includes('image') && !imported)
      return { inputs: hasInput ? ['image'] : [], outputs: outputs.length ? outputs : pendingOutput ? ['image'] : [] }
    }
    case 'promptNode': return { inputs: ['prompt-input'], outputs: ['prompt'] }
    case 'chatNode': {
      const inputs = ['chat-input']
      switch (node.data.creativeKind ?? kind) {
        case 'video_inference': inputs.unshift('video'); break
        case 'video_remix': {
          const settings = node.data.creative as { direct?: boolean; strategy?: string } | undefined
          if (!settings?.direct && settings?.strategy !== '音频卡点') inputs.unshift('image')
          if (settings?.strategy === '深度复刻') inputs.push('video:depth')
          inputs.unshift('video')
          break
        }
        case 'precise_remix':
          inputs.unshift('video', 'image', 'video:frames', 'image:frames')
          if ((node.data.creative as { referenceMode?: string })?.referenceMode === '深度视频') inputs.push('video:depth')
          break
        case 'product_video': inputs.unshift('image'); break
      }
      return { inputs, outputs: ['mixed'] }
    }
    case 'layerOutputNode': return { inputs: ['image'], outputs: ['image'] }
    case 'paintNode':
    case 'generatorNode': return { inputs: node.data.comfyOutcome ? ['image'] : ['paint-input'], outputs: ['image'] }
    case 'group': return { inputs: ['image'], outputs: ['image'] }
    case 'storyboardNode': return { inputs: [], outputs: [] }
    case 'specialistNode':
      switch (kind) {
        case 'compare_slider': return { inputs: ['image'], outputs: [] }
        case 'sketch_board': return { inputs: [], outputs: ['image'] }
        case 'comfy_flow': return { inputs: ['image'], outputs: ['image'] }
        case 'shot_manager': return { inputs: ['prompt', 'image'], outputs: [] }
        case 'multi_table': return { inputs: ['table'], outputs: ['prompt'] }
        case 'reverse_prompt': return { inputs: slots, outputs: ['prompt'] }
        case 'expert_team': return { inputs: ['chat-input'], outputs: ['mixed'] }
        case 'video': return { inputs: ['video-input'], outputs: ['video'] }
        case 'video_dub': return { inputs: ['video', 'audio', 'prompt'], outputs: ['video'] }
        case 'drama_sell':
        case 'drama_remake': return {
          inputs: [...(kind === 'drama_remake' ? ['video'] : []), 'image', 'image:person', 'image:product', 'image:fixed', 'chat-input'],
          outputs: ['video'],
        }
        case 'long_remix': return { inputs: ['video', 'image', 'chat-input'], outputs: ['video'] }
        case 'video_breakdown': return { inputs: ['video'], outputs: ['prompt'] }
        case 'video_timeline': return { inputs: ['visual', 'audio', 'media'], outputs: ['video'] }
        case 'portrait_retouch': return { inputs: ['image'], outputs: ['image'] }
        case 'relight': case 'portrait_texture': case 'expression':
        case 'camera_control':
        case 'product_guard': return { inputs: ['image'], outputs: ['mixed'] }
        case 'color_restore': return { inputs: slots, outputs: ['image'] }
        case 'character_views': return { inputs: ['image', 'prompt'], outputs: ['image:portrait', 'image:views'] }
        case 'ai_render': return { inputs: slots, outputs: ['image'] }
        case 'one_click_clone': return {
          inputs: node.data.pairing === '多款同版' ? [...slots, 'image:other'] : slots, outputs: ['image'],
        }
        case 'local_fusion': return { inputs: ['fusion-input'], outputs: ['image'] }
        case 'product_retouch': return { inputs: ['image'], outputs: ['image'] }
        case 'smart_storyboard': return { inputs: [...slots, 'prompt'], outputs: ['mixed'] }
        case 'batch_loop': return { inputs: ['paint-input'], outputs: ['image'] }
        case 'batch_gen': {
          const isSku = node.data.generationType === 'SKU' || node.data.generationType === '批量 SKU'
          const skuSlots = canvasImageSlots('batch_gen_sku').map(([id]) => id)
          return {
            inputs: isSku ? [...skuSlots, 'prompt'] : [...slots, 'prompt'],
            outputs: ['image'],
          }
        }
        default: return { inputs: [...slots, 'prompt'], outputs: ['image'] }
      }
    default: return { inputs: [], outputs: [] }
  }
}
