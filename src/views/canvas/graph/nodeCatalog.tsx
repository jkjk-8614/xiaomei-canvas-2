import { adjustmentLabels, type AdjustmentKind } from '../images/imageAdjustments'
import {
  IconCube,
  IconDoc,
  IconGlobe,
  IconImage,
  IconImagesStack,
  IconImageTool,
  IconMic,
  IconPalette,
  IconSliders,
  IconSun,
  IconTarget,
  IconTimeline,
  IconUpload,
  IconVideoCam,
} from '../../../components/NavIcons'
import { VIDEO_TIMELINE_DESCRIPTION } from './canvasNodeData'

import { assetPresets, type AssetKind } from '../paint/assetPresets'

const adjustments = adjustmentLabels()

export type BlueprintKind =
  | AssetKind
  | 'upload'
  | 'paint'
  | 'video'
  | 'video_breakdown'
  | 'character_views'
  | 'prop_asset'
  | 'ai_render'
  | 'one_click_clone'
  | 'color_restore'
  | AdjustmentKind
  | 'camera_control'
  | 'group_box'
  | 'prompt_text'
  | 'reverse_prompt'
  | 'smart_storyboard'
  | 'batch_gen'
  | 'batch_loop'
  | 'smart_chat'
  | 'video_inference' | 'product_video' | 'video_remix' | 'precise_remix' | 'long_remix' | 'video_dub' | 'drama_sell' | 'drama_remake'
  | 'expert_team'
  | 'compare_slider'
  | 'sketch_board'
  | 'comfy_flow'
  | 'shot_manager'
  | 'multi_table'
  | 'video_timeline'
  | 'product_guard'
  | 'local_fusion'
  | 'product_retouch'

export type NodeCategoryId = 'image' | 'asset' | 'video' | 'text' | 'control'

export interface NodeCategoryDefinition {
  id: NodeCategoryId
  title: string
  description: string
  accent?: string
  kinds: BlueprintKind[]
}

export interface NodeCatalogGroup {
  category: NodeCategoryDefinition
  items: NodeCatalogEntry[]
}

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

export const TOP_LEVEL_DIRECT_KINDS: BlueprintKind[] = ['upload']

export const NODE_CATALOG_CATEGORIES: NodeCategoryDefinition[] = [
  {
    id: 'image',
    title: '图片节点',
    description: '生图、电商视觉、精修、调色、分镜与图像处理',
    accent: 'light-dark(#0891b2, #67e8f9)',
    kinds: [
      'paint',
      'ai_render',
      'one_click_clone',
      'batch_gen',
      'product_retouch',
      'product_guard',
      'local_fusion',
      'color_restore',
      'camera_control',
      ...(Object.keys(adjustments) as AdjustmentKind[]),
      'sketch_board',
      'compare_slider',
    ],
  },
  {
    id: 'asset',
    title: '资产节点',
    description: '参考图生成角色、场景、产品与分镜',
    accent: 'light-dark(#b45309, #fcd34d)',
    kinds: ['character_views', 'prop_asset', ...assetPresets.map(item => item.kind)],
  },
  {
    id: 'video',
    title: '视频节点',
    description: '文生/图生视频、复刻、短剧带货、配音与时间线',
    accent: 'light-dark(#7c3aed, #c4a7ff)',
    kinds: [
      'video',
      'video_inference',
      'product_video',
      'video_remix',
      'precise_remix',
      'long_remix',
      'drama_sell',
      'drama_remake',
      'video_dub',
      'video_breakdown',
      'smart_storyboard',
      'video_timeline',
    ],
  },
  {
    id: 'text',
    title: '文本节点',
    description: '提示词编写、反推、智能对话、专家协作与多维表格',
    accent: 'light-dark(#0f766e, #34d399)',
    kinds: [
      'prompt_text',
      'reverse_prompt',
      'smart_chat',
      'expert_team',
      'multi_table',
    ],
  },
  {
    id: 'control',
    title: '控制节点',
    description: '分组整理、批量循环执行与本地 ComfyUI 工作流',
    accent: 'light-dark(#c2410c, #fb923c)',
    kinds: [
      'group_box',
      'batch_loop',
      'comfy_flow',
    ],
  },
]

export function renderCategoryIcon(categoryId: NodeCategoryId) {
  switch (categoryId) {
    case 'asset': return <IconCube size={16} />
    case 'image': return <IconImage size={16} />
    case 'video': return <IconVideoCam size={16} />
    case 'text': return <IconDoc size={16} />
    case 'control': return <IconSliders size={16} />
  }
}

export function groupNodeCatalog(entries: NodeCatalogEntry[]): {
  directItems: NodeCatalogEntry[]
  groups: NodeCatalogGroup[]
} {
  const byKind = new Map(entries.map((entry) => [entry.kind, entry]))
  const assigned = new Set<BlueprintKind>()

  const directItems: NodeCatalogEntry[] = []
  for (const kind of TOP_LEVEL_DIRECT_KINDS) {
    const entry = byKind.get(kind)
    if (entry) {
      directItems.push(entry)
      assigned.add(kind)
    }
  }

  const groups: NodeCatalogGroup[] = []
  for (const category of NODE_CATALOG_CATEGORIES) {
    const items: NodeCatalogEntry[] = []
    for (const kind of category.kinds) {
      const entry = byKind.get(kind)
      if (entry) {
        items.push(entry)
        assigned.add(kind)
      }
    }
    if (items.length > 0) {
      groups.push({ category, items })
    }
  }

  const unassigned = entries.filter((entry) => !assigned.has(entry.kind))
  if (unassigned.length > 0) {
    const controlGroup = groups.find((group) => group.category.id === 'control')
    if (controlGroup) {
      controlGroup.items.push(...unassigned)
    } else {
      const controlDef = NODE_CATALOG_CATEGORIES.find((cat) => cat.id === 'control')!
      groups.push({ category: controlDef, items: unassigned })
    }
  }

  return { directItems, groups }
}

const CATEGORY_TITLE_BY_KIND = new Map<BlueprintKind, string>(
  NODE_CATALOG_CATEGORIES.flatMap((category) => category.kinds.map((kind) => [kind, category.title] as const)),
)

export function filterNodeCatalog(entries: NodeCatalogEntry[], rawQuery: string): NodeCatalogEntry[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return []
  const tokens = query.split(/\s+/).filter(Boolean)
  return entries.filter((entry) => {
    const categoryTitle = CATEGORY_TITLE_BY_KIND.get(entry.kind) ?? ''
    const haystack = `${entry.title} ${entry.subtitle} ${categoryTitle} ${entry.kind}`.toLowerCase()
    return tokens.every((token) => haystack.includes(token))
  })
}

export function renderCatalogIcon(kind: BlueprintKind, size = 16) {
  switch (kind) {
    case 'upload': return <IconUpload size={size} />
    /* 图片节点 */
    case 'paint': return <IconPalette size={size} />
    case 'ai_render': return <IconImageTool tool="aiRender" size={size} />
    case 'one_click_clone': return <IconImageTool tool="cloneStamp" size={size} />
    case 'batch_gen': return <IconImagesStack size={size} />
    case 'product_retouch': return <IconImageTool tool="retouchWand" size={size} />
    case 'product_guard': return <IconImageTool tool="shield" size={size} />
    case 'local_fusion': return <IconImageTool tool="localFusion" size={size} />
    case 'color_restore': return <IconImageTool tool="eyedropper" size={size} />
    case 'portrait_retouch': case 'expression': case 'portrait_texture': case 'relight':
      return <IconImageTool tool={kind} size={size} />
    case 'camera_control': return <IconImageTool tool="cameraOrbit" size={size} />
    case 'smart_storyboard': return <IconImageTool tool="storyboardStrip" size={size} />
    case 'sketch_board': return <IconImageTool tool="pencil" size={size} />
    case 'compare_slider': return <IconImageTool tool="compare" size={size} />
    /* 资产节点（14） */
    case 'character_views': return <IconImageTool tool="portraitFrame" size={size} />
    case 'prop_asset': return <IconImageTool tool="propAsset" size={size} />
    case 'role_views': return <IconImageTool tool="roleViews" size={size} />
    case 'role_design': return <IconImageTool tool="roleDesign" size={size} />
    case 'face_views': return <IconImageTool tool="faceViews" size={size} />
    case 'multi_angle_grid': return <IconImageTool tool="grid" size={size} />
    case 'plot_quad': return <IconImageTool tool="gridQuad" size={size} />
    case 'scene_design': return <IconImageTool tool="sceneDesign" size={size} />
    case 'product_design': return <IconImageTool tool="productBlueprint" size={size} />
    case 'cinema_light': return <IconSun size={size} />
    case 'storyboard_25': return <IconImageTool tool="gridDense" size={size} />
    case 'frame_after_3': return <IconImageTool tool="timeForward" size={size} />
    case 'frame_before_5': return <IconImageTool tool="timeRewind" size={size} />
    case 'panorama_720': return <IconGlobe size={size} />
    /* 视频节点（11） */
    case 'video': return <IconImageTool tool="videoPlay" size={size} />
    case 'video_inference': return <IconImageTool tool="scanSearch" size={size} />
    case 'product_video': return <IconImageTool tool="productVideo" size={size} />
    case 'video_remix': return <IconImageTool tool="autoRemix" size={size} />
    case 'precise_remix': return <IconTarget size={size} />
    case 'long_remix': return <IconImageTool tool="longRemix" size={size} />
    case 'drama_sell': return <IconImageTool tool="dramaSell" size={size} />
    case 'drama_remake': return <IconImageTool tool="dramaRemake" size={size} />
    case 'video_dub': return <IconMic size={size} />
    case 'video_breakdown': return <IconImageTool tool="videoBreakdown" size={size} />
    case 'video_timeline': return <IconTimeline size={size} />
    /* 文本节点（5） */
    case 'prompt_text': return <IconImageTool tool="promptCursor" size={size} />
    case 'reverse_prompt': return <IconImageTool tool="scanText" size={size} />
    case 'smart_chat': return <IconImageTool tool="robot" size={size} />
    case 'expert_team': return <IconImageTool tool="flow" size={size} />
    case 'shot_manager': return <IconImageTool tool="storyboardStrip" size={size} />
    case 'multi_table': return <IconImageTool tool="table" size={size} />
    /* 控制节点（3） */
    case 'group_box': return <IconImageTool tool="groupFrame" size={size} />
    case 'batch_loop': return <IconImageTool tool="batchQueue" size={size} />
    case 'comfy_flow': return <IconImageTool tool="workflow" size={size} />
  }
}

const ASSET_PRESET_ACCENTS: Record<AssetKind, string> = {
  role_views: 'light-dark(#b45309, #fcd34d)',
  role_design: 'light-dark(#a16207, #facc15)',
  face_views: 'light-dark(#c2410c, #fb923c)',
  multi_angle_grid: 'light-dark(#b45309, #fbbf24)',
  plot_quad: 'light-dark(#c2410c, #fdba74)',
  scene_design: 'light-dark(#92400e, #f59e0b)',
  product_design: 'light-dark(#a16207, #fcd34d)',
  cinema_light: 'light-dark(#a16207, #fde047)',
  storyboard_25: 'light-dark(#92400e, #fbbf24)',
  frame_after_3: 'light-dark(#b45309, #fcd34d)',
  frame_before_5: 'light-dark(#9a3412, #fb923c)',
  panorama_720: 'light-dark(#b45309, #f59e0b)',
}

export const NODE_CATALOG: NodeCatalogEntry[] = [
  {
    kind: 'upload',
    icon: '☁️',
    title: '上传节点',
    subtitle: '图片、影音、WPS / Office、PDF、XMind',
    accent: 'light-dark(#2563eb, #60a5fa)',
    engineType: 'uploadNode',
  },
  {
    kind: 'paint',
    icon: '🎨',
    title: '绘画',
    subtitle: '使用模型生成或编辑图片',
    accent: 'light-dark(#0284c7, #38bdf8)',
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
    kind: 'video_inference',
    icon: '🎞️',
    title: '视频推理',
    subtitle: '分析镜头，提取视频提示词',
    accent: 'light-dark(#4f46e5, #818cf8)',
    engineType: 'chatNode',
  },
  {
    kind: 'product_video',
    icon: '🎬',
    title: '一键带货视频',
    subtitle: '商品图生成口播与分镜脚本',
    accent: 'light-dark(#be185d, #f472b6)',
    engineType: 'chatNode',
  },
  {
    kind: 'video_remix',
    icon: '🎥',
    title: '自动复刻',
    subtitle: '视频复刻 · 替换主体与重构分镜',
    accent: 'light-dark(#6d28d9, #a78bfa)',
    engineType: 'chatNode',
  },
  {
    kind: 'video_dub',
    icon: '🎙️',
    title: '视频配音',
    subtitle: '原声转写、台词合成与参考音色配音',
    accent: 'light-dark(#0d9488, #2dd4bf)',
    engineType: 'specialistNode',
  },
  {
    kind: 'drama_sell',
    icon: '🎬',
    title: '短剧带货',
    subtitle: '人物和商品 · 对白策划与分段生成',
    accent: 'light-dark(#db2777, #f472b6)',
    engineType: 'specialistNode',
  },
  {
    kind: 'drama_remake',
    icon: '🎥',
    title: '短剧复刻',
    subtitle: '原片推理、对白切点与角色替换',
    accent: 'light-dark(#7e22ce, #d8b4fe)',
    engineType: 'specialistNode',
  },
  {
    kind: 'precise_remix',
    icon: '🎞️',
    title: '精准复刻',
    subtitle: '视频复刻 · 选帧、重绘与运镜',
    accent: 'light-dark(#0284c7, #38bdf8)',
    engineType: 'chatNode',
  },
  {
    kind: 'long_remix',
    icon: '🎬',
    title: '长视频复刻',
    subtitle: '检测切点、分段复刻与合片',
    accent: 'light-dark(#9333ea, #c084fc)',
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
  ...assetPresets.map(({ kind, title, subtitle }) => ({
    kind,
    title,
    subtitle,
    icon: '🖼️',
    accent: ASSET_PRESET_ACCENTS[kind],
    engineType: 'paintNode' as const,
  })),
  {
    kind: 'prop_asset',
    icon: '📦',
    title: '道具资产',
    subtitle: '添加道具参考图，生成正面、侧面和背面三视图',
    accent: 'light-dark(#c2410c, #fb923c)',
    engineType: 'paintNode',
  },
  {
    kind: 'character_views',
    icon: '👤',
    title: '人物三视图与特写',
    subtitle: '人物资产 · 用参考图或描述生成正面特写和全身三视图',
    accent: 'light-dark(#b45309, #fbbf24)',
    engineType: 'specialistNode',
  },
  {
    kind: 'ai_render',
    icon: '✨',
    title: 'AI 渲染',
    subtitle: '白模、风格和产品参考，生成电商视觉',
    accent: 'light-dark(#0891b2, #67e8f9)',
    engineType: 'specialistNode',
  },
  {
    kind: 'one_click_clone',
    icon: '❐',
    title: '一键复刻',
    subtitle: '用商品图替换版式模板中的商品',
    accent: 'light-dark(#0e7490, #22d3ee)',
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
  ...(Object.keys(adjustments) as AdjustmentKind[]).map(kind => ({
    kind, title: adjustments[kind], icon: '✧',
    subtitle: kind === 'portrait_retouch' ? '本地精修并输出人像' : '设置' + adjustments[kind] + '参数，传给下游绘画',
    accent: 'light-dark(#be185d, #f9a8d4)',
    engineType: 'specialistNode' as const,
  })),
  {
    kind: 'camera_control',
    icon: '⌖',
    title: '视角控制',
    subtitle: '内置相机控制，参考图可传递到绘画',
    accent: 'light-dark(#2563eb, #60a5fa)',
    engineType: 'specialistNode',
  },
  {
    kind: 'group_box',
    icon: '⊞',
    title: '分组',
    subtitle: '把提示词、图片、循环收进同一组',
    accent: 'light-dark(#c2410c, #fb923c)',
    engineType: 'group',
  },
  {
    kind: 'prompt_text',
    icon: '¶',
    title: '提示词',
    subtitle: '手写或用 LLM 生成文本',
    accent: 'light-dark(#0f766e, #34d399)',
    engineType: 'promptNode',
  },
  {
    kind: 'reverse_prompt',
    icon: '✦',
    title: '反推提示词',
    subtitle: '连接图片，一键生成生图提示词',
    accent: 'light-dark(#059669, #6ee7b7)',
    engineType: 'specialistNode',
  },
  {
    kind: 'smart_storyboard',
    icon: '▦',
    title: '智能分镜工坊',
    subtitle: '连接分镜脚本「全部」，核对人物和场景后批量出图或生成视频',
    accent: 'light-dark(#4f46e5, #818cf8)',
    engineType: 'specialistNode',
  },
  {
    kind: 'batch_gen',
    icon: '▤',
    title: '一键套图',
    subtitle: '规划并生成商品详情页、主图和 SKU 图',
    accent: 'light-dark(#0369a1, #38bdf8)',
    engineType: 'specialistNode',
  },
  {
    kind: 'batch_loop',
    icon: '⇄',
    title: '批量执行',
    subtitle: '循环执行绘画节点，生成多张图片',
    accent: 'light-dark(#b45309, #fbbf24)',
    engineType: 'specialistNode',
  },
  {
    kind: 'smart_chat',
    icon: '🤖',
    title: '智能对话',
    subtitle: '持久分析节点；仅用于高级工作流',
    accent: 'light-dark(#0d9488, #2dd4bf)',
    engineType: 'chatNode',
  },
  {
    kind: 'expert_team',
    icon: '品',
    title: '专家协作',
    subtitle: '在一个节点内连接多位 Skill 专家',
    accent: 'light-dark(#047857, #34d399)',
    engineType: 'specialistNode',
  },
  {
    kind: 'compare_slider',
    icon: '◫',
    title: '对比',
    subtitle: '滑动对比两张图片',
    accent: 'light-dark(#0369a1, #7dd3fc)',
    engineType: 'specialistNode',
  },
  {
    kind: 'sketch_board',
    icon: '✒️',
    title: '手绘板',
    subtitle: '支持鼠绘、手写和数位板压感',
    accent: 'light-dark(#0e7490, #38bdf8)',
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
    subtitle: '分段编写视频脚本，整理商品和提示词',
    accent: 'light-dark(#0f766e, #5eead4)',
    engineType: 'specialistNode',
  },
  {
    kind: 'video_timeline',
    icon: '🎬',
    title: '视频时间线',
    subtitle: VIDEO_TIMELINE_DESCRIPTION,
    accent: 'light-dark(#4338ca, #818cf8)',
    engineType: 'specialistNode',
  },
  {
    kind: 'product_guard',
    icon: '🛡️',
    title: '产品保护',
    subtitle: '保护产品形状、文字和花纹',
    accent: 'light-dark(#0f766e, #5eead4)',
    engineType: 'specialistNode',
  },
  {
    kind: 'local_fusion',
    icon: '⬚',
    title: '智能局部融合',
    subtitle: '修好局部，再无缝融回完整原图',
    accent: 'light-dark(#0284c7, #7dd3fc)',
    engineType: 'specialistNode',
  },
  {
    kind: 'product_retouch',
    icon: '✦',
    title: '产品精修',
    subtitle: '连接商品图，优化材质、光影与清晰度',
    accent: 'light-dark(#0d9488, #2dd4bf)',
    engineType: 'specialistNode',
  },
]
