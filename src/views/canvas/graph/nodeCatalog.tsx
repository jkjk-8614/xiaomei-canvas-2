import { IconFilm, IconImageTool, IconPalette, IconUpload } from '../../../components/NavIcons'
import { VIDEO_TIMELINE_DESCRIPTION } from './canvasNodeData'

export type BlueprintKind =
  | 'upload'
  | 'paint'
  | 'video'
  | 'video_breakdown'
  | 'ai_render'
  | 'one_click_clone'
  | 'color_restore'
  | 'camera_control'
  | 'group_box'
  | 'prompt_text'
  | 'reverse_prompt'
  | 'smart_storyboard'
  | 'batch_gen'
  | 'batch_loop'
  | 'smart_chat'
  | 'expert_team'
  | 'compare_slider'
  | 'sketch_board'
  | 'comfy_flow'
  | 'multi_table'
  | 'video_timeline'
  | 'product_guard'
  | 'local_fusion'
  | 'product_retouch'

export interface NodeCatalogEntry {
  kind: BlueprintKind
  icon: string
  title: string
  subtitle: string
  accent?: string
  engineType:
    | 'uploadNode'
    | 'paintNode'
    | 'chatNode'
    | 'promptNode'
    | 'group'
    | 'specialistNode'
}

export function renderCatalogIcon(kind: BlueprintKind) {
  switch (kind) {
    case 'upload': return <IconUpload size={16} />
    case 'paint': return <IconPalette size={16} />
    case 'video': return <IconImageTool tool="video" size={16} />
    case 'video_breakdown': return <IconFilm size={16} />
    case 'ai_render': return <IconImageTool tool="generate" size={16} />
    case 'one_click_clone': return <IconImageTool tool="copy" size={16} />
    case 'color_restore': return <IconPalette size={16} />
    case 'camera_control': return <IconImageTool tool="camera" size={16} />
    case 'group_box': return <IconImageTool tool="groupFrame" size={16} />
    case 'prompt_text': return <IconImageTool tool="promptCursor" size={16} />
    case 'reverse_prompt': return <IconImageTool tool="scanText" size={16} />
    case 'smart_storyboard': return <IconImageTool tool="table" size={16} />
    case 'batch_gen': return <IconImageTool tool="copy" size={16} />
    case 'batch_loop': return <IconImageTool tool="batchQueue" size={16} />
    case 'smart_chat': return <IconImageTool tool="robot" size={16} />
    case 'expert_team': return <IconImageTool tool="flow" size={16} />
    case 'compare_slider': return <IconImageTool tool="compare" size={16} />
    case 'sketch_board': return <IconImageTool tool="pencil" size={16} />
    case 'comfy_flow': return <IconImageTool tool="workflow" size={16} />
    case 'multi_table': return <IconImageTool tool="table" size={16} />
    case 'video_timeline': return <IconImageTool tool="video" size={16} />
    case 'product_guard': return <IconImageTool tool="shield" size={16} />
    case 'local_fusion': return <IconImageTool tool="repair" size={16} />
    case 'product_retouch': return <IconImageTool tool="generate" size={16} />
  }
}

export const NODE_CATALOG: NodeCatalogEntry[] = [
  {
    kind: 'upload',
    icon: '☁️',
    title: '上传节点',
    subtitle: '图片、影音、WPS / Office、PDF、XMind',
    engineType: 'uploadNode',
  },
  {
    kind: 'paint',
    icon: '🎨',
    title: '绘画',
    subtitle: '使用模型生成或编辑图片',
    engineType: 'paintNode',
  },
  {
    kind: 'video',
    icon: '🎞️',
    title: '视频',
    subtitle: '文生视频、图生视频和参考视频',
    accent: 'light-dark(#7c3aed, #c4a7ff)',
    engineType: 'specialistNode',
  },
  {
    kind: 'video_breakdown',
    icon: '🎬',
    title: '逐帧拉片',
    subtitle: '直传视频反推分镜时间轴、动作运镜与音画结构',
    accent: 'light-dark(#0f766e, #5eead4)',
    engineType: 'specialistNode',
  },
  {
    kind: 'ai_render',
    icon: '✨',
    title: 'AI 渲染',
    subtitle: '白模、风格和产品参考，生成电商视觉',
    engineType: 'specialistNode',
  },
  {
    kind: 'one_click_clone',
    icon: '❐',
    title: '一键复刻',
    subtitle: '用商品图替换版式模板中的商品',
    engineType: 'specialistNode',
  },
  {
    kind: 'color_restore',
    icon: '🎨',
    title: '色彩还原',
    subtitle: '参考图调色，保留原有明暗',
    accent: 'light-dark(#0891b2, #67e8f9)',
    engineType: 'specialistNode',
  },
  {
    kind: 'camera_control',
    icon: '⌖',
    title: '视角控制',
    subtitle: '内置相机控制，参考图可传递到绘画',
    engineType: 'specialistNode',
  },
  {
    kind: 'group_box',
    icon: '⊞',
    title: '分组',
    subtitle: '把提示词、图片、循环收进同一组',
    engineType: 'group',
  },
  {
    kind: 'prompt_text',
    icon: '¶',
    title: '提示词',
    subtitle: '手写或用 LLM 生成文本',
    engineType: 'promptNode',
  },
  {
    kind: 'reverse_prompt',
    icon: '✦',
    title: '反推提示词',
    subtitle: '连接图片，一键生成生图提示词',
    engineType: 'specialistNode',
  },
  {
    kind: 'smart_storyboard',
    icon: '▦',
    title: '智能分镜',
    subtitle: '漫画、影视、绘本、电商与九宫格',
    engineType: 'specialistNode',
  },
  {
    kind: 'batch_gen',
    icon: '▤',
    title: '一键详情',
    subtitle: '规划并生成商品详情页、主图和 SKU 图',
    engineType: 'specialistNode',
  },
  {
    kind: 'batch_loop',
    icon: '⇄',
    title: '批量执行',
    subtitle: '循环执行绘画节点，生成多张图片',
    engineType: 'specialistNode',
  },
  {
    kind: 'smart_chat',
    icon: '🤖',
    title: '智能对话',
    subtitle: '持久分析节点；仅用于高级工作流',
    engineType: 'chatNode',
  },
  {
    kind: 'expert_team',
    icon: '品',
    title: '专家协作',
    subtitle: '在一个节点内连接多位 Skill 专家',
    engineType: 'specialistNode',
  },
  {
    kind: 'compare_slider',
    icon: '◫',
    title: '对比',
    subtitle: '滑动对比两张图片',
    engineType: 'specialistNode',
  },
  {
    kind: 'sketch_board',
    icon: '✒️',
    title: '手绘板',
    subtitle: '支持鼠绘、手写和数位板压感',
    engineType: 'specialistNode',
  },
  {
    kind: 'comfy_flow',
    icon: '☍',
    title: 'ComfyUI',
    subtitle: '调用本地工作流，接入上游素材',
    accent: 'light-dark(#ea580c, #ffad73)',
    engineType: 'specialistNode',
  },
  {
    kind: 'multi_table',
    icon: '田',
    title: '多维表格',
    subtitle: '整理商品、镜头和提示词数据',
    engineType: 'specialistNode',
  },
  {
    kind: 'video_timeline',
    icon: '🎬',
    title: '视频时间线',
    subtitle: VIDEO_TIMELINE_DESCRIPTION,
    engineType: 'specialistNode',
  },
  {
    kind: 'product_guard',
    icon: '🛡️',
    title: '产品保护',
    subtitle: '保护产品形状、文字和花纹',
    engineType: 'specialistNode',
  },
  {
    kind: 'local_fusion',
    icon: '⬚',
    title: '智能局部融合',
    subtitle: '修好局部，再无缝融回完整原图',
    engineType: 'specialistNode',
  },
  {
    kind: 'product_retouch',
    icon: '✦',
    title: '产品精修',
    subtitle: '连接商品图，优化材质、光影与清晰度',
    engineType: 'specialistNode',
  },
]
