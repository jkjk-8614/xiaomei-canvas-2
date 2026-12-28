import { categories, type DetailScreen, type DetailSettings } from './detailPlanner.ts'

export const scenes = {
  首屏主视觉图: ['封面', '完整展示主商品，突出最有辨识度的外观'],
  核心卖点图: ['分区', '以商品为视觉中心，分区解释有依据的卖点'],
  '成分/工艺图': ['微距', '近拍可见材质与工艺细节，不推测成分或内部结构'],
  对比图: ['对页', '同一商品的全貌与局部相互对照，不虚构竞品或效果'],
  信任背书图: ['情境', '用包装与标识说明可核对的信息，未提供凭证时不画证书或奖章'],
  使用场景图: ['情境', '展示与商品用途相符的真实环境和比例'],
  细节特写图: ['微距', '聚焦一个可见细节，展示表面质感'],
  操作步骤图: ['步骤', '仅分解已知操作，不虚构使用步骤'],
  搭配展示图: ['环绕', '用少量环境道具衬托商品，不暗示赠品'],
  产品信息: ['收束', '正面展示包装，仅列已提供的参数与规格'],
} as const

export type Scene = keyof typeof scenes
const middle = (Object.keys(scenes) as Scene[]).slice(1, -1)

export function sceneFields(scene: Scene) {
  const [layout, subject] = scenes[scene]
  return { scene, layout, subject }
}

export function customRows(settings: DetailSettings, request: string, upstream = '', references: string[] = []) {
  const count = Math.min(20, Math.max(1, Math.trunc(settings.count) || 1))
  const points = [request, upstream].join('\n').split(/[\n；;]+/).map(s => s.trim()).filter(Boolean)
  const category = Object.hasOwn(categories, settings.category)
    ? settings.category as DetailScreen['category'] : '通用商品'
  return Array.from({ length: count }, (_, i) => {
    const scene = i === 0 ? '首屏主视觉图' : i === count - 1 ? '产品信息' : middle[(i - 1) % middle.length]
    const detail: DetailScreen = {
      ...sceneFields(scene), category, reference: references[i] ?? null, visible: true,
      art: '围绕商品固有色组织背景，保持全套材质、光向和文字层级一致',
      subtitle: '', tags: '', specs: '',
    }
    return { headline: '', prompt: '', detail, focus: points.length === 1 ? points[0] : points[i] ?? '' }
  })
}
