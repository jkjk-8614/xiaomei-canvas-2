export type EcommerceWorkflowId =
  | 'main_image'
  | 'detail_page'
  | 'custom_batch'
  | 'batch_copy'
  | 'batch_sku'
  | 'local_crop'
  | 'local_inpaint'

export interface EcommerceWorkflowMeta {
  id: EcommerceWorkflowId
  group: '主流程' | '批量生产' | '局部处理'
  title: string
  subtitle: string
}

export const ECOMMERCE_WORKFLOWS: EcommerceWorkflowMeta[] = [
  {
    id: 'main_image',
    group: '主流程',
    title: '一键主图',
    subtitle: '智能分析产品名称与卖点，先生成可编辑的主图提示词方案。',
  },
  {
    id: 'detail_page',
    group: '主流程',
    title: '一键详情页',
    subtitle: '智能规划商品卖点节奏，生成可编辑、可确认的详情页分段提示词。',
  },
  {
    id: 'custom_batch',
    group: '批量生产',
    title: '自定分批',
    subtitle: '每行一个提示词，共用参考素材，按队列批量生成。',
  },
  {
    id: 'batch_copy',
    group: '批量生产',
    title: '批量复制',
    subtitle: '每张参考图建立独立任务，可复刻版式、替换产品或统一改尺寸。',
  },
  {
    id: 'batch_sku',
    group: '批量生产',
    title: '批量 SKU',
    subtitle: '结合统一 SKU 模板与产品图属性表，批量生成规范化 SKU 展示图。',
  },
  {
    id: 'local_crop',
    group: '局部处理',
    title: '局部裁切',
    subtitle: '先在场景图中框选目标区域，再结合产品素材生成局部融合构图。',
  },
  {
    id: 'local_inpaint',
    group: '局部处理',
    title: '局部重绘',
    subtitle: '在原图上涂抹遮罩，仅按要求重绘指定局部区域，其余像素保持不变。',
  },
]

export const ASPECT_RATIOS = [
  '1:1',
  '3:4',
  '4:3',
  '2:3',
  '3:2',
  '9:16',
  '16:9',
  '4:5',
  '5:4',
  '21:9',
] as const

export const RESOLUTIONS = ['1K', '2K', '4K'] as const
export type ImageResolution = (typeof RESOLUTIONS)[number]

export const QUALITIES = [
  { value: 'auto', label: '自动' },
  { value: 'low', label: '快速' },
  { value: 'medium', label: '标准' },
  { value: 'high', label: '高清' },
] as const

export const PLATFORM_SCENES = [
  '淘宝 / 主图',
  '天猫 / 主图',
  '京东 / 主图',
  '拼多多 / 主图',
  '亚马逊 / 主图',
  '小红书 / 封面',
] as const

export const DETAIL_FONT_STYLES = [
  '自动判断',
  '现代无衬线',
  '高端衬线体',
  '粗黑促销体',
  '圆润亲和体',
  '手写创意体',
  '国风书法体',
  '极简几何体',
  '复古海报体',
  '科技未来体',
] as const

export function resolveImageSize(ratio: string, resolution: ImageResolution): string {
  const longEdge = resolution === '4K' ? 4096 : resolution === '2K' ? 2048 : 1024
  const [rw, rh] = ratio.split(':').map((n) => Number(n) || 1)
  if (rw === rh) return `${longEdge}x${longEdge}`
  if (rw > rh) {
    const h = Math.max(256, Math.round(((longEdge * rh) / rw) / 16) * 16)
    return `${longEdge}x${h}`
  }
  const w = Math.max(256, Math.round(((longEdge * rw) / rh) / 16) * 16)
  return `${w}x${longEdge}`
}

export interface PlannedPromptItem {
  detail?: import('./detailPlanner').DetailScreen
  id: string
  title: string
  focus: string
  prompt: string
  taskId?: string
}

export function parsePlannedPrompts(raw: string, fallbackPrefix: string): PlannedPromptItem[] {
  const trimmed = raw.trim()
  if (!trimmed) return []

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1] ?? trimmed
  const arrayMatch = fenced.match(/\[[\s\S]*\]/)
  if (arrayMatch) {
    try {
      const parsed = JSON.parse(arrayMatch[0]) as unknown
      if (Array.isArray(parsed)) {
        const items = parsed
          .map((entry, idx): PlannedPromptItem | null => {
            if (typeof entry === 'string' && entry.trim()) {
              return {
                id: `${Date.now()}-${idx}`,
                title: `${fallbackPrefix} ${idx + 1}`,
                focus: '',
                prompt: entry.trim(),
              }
            }
            if (entry && typeof entry === 'object') {
              const obj = entry as Record<string, unknown>
              const prompt = String(obj.prompt ?? obj.visualPrompt ?? obj.description ?? '').trim()
              if (!prompt) return null
              return {
                id: `${Date.now()}-${idx}`,
                title: String(obj.title ?? obj.name ?? `${fallbackPrefix} ${idx + 1}`).trim(),
                focus: String(obj.focus ?? obj.sellingPoint ?? obj.copy ?? '').trim(),
                prompt,
              }
            }
            return null
          })
          .filter((item): item is PlannedPromptItem => item !== null)
        if (items.length > 0) return items
      }
    } catch {
      // 回落到分段文本解析
    }
  }

  const blocks = trimmed
    .split(/\n(?=(?:#{1,3}\s*|(?:\d+|[一二三四五六七八九十]+)[.、：:]\s*|第[0-9一二三四五六七八九十]+[屏张段]))/)
    .map((b) => b.trim())
    .filter(Boolean)

  if (blocks.length > 1) {
    return blocks.map((block, idx) => {
      const lines = block.split('\n').map((l) => l.trim()).filter(Boolean)
      const head = lines[0]?.replace(/^#{1,3}\s*/, '').slice(0, 48) || `${fallbackPrefix} ${idx + 1}`
      const body = lines.slice(1).join('\n').trim() || block
      return {
        id: `${Date.now()}-${idx}`,
        title: head,
        focus: '',
        prompt: body,
      }
    })
  }

  return [
    {
      id: `${Date.now()}-0`,
      title: `${fallbackPrefix} 1`,
      focus: '',
      prompt: trimmed,
    },
  ]
}
