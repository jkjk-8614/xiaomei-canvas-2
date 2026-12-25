import type * as M from './canvasStoryboardModel'

export const MODE_PLACEHOLDERS: Record<M.StoryboardMode, string> = {
  comic: '写下想画的漫画故事，比如：小猫第一次去超市买鱼，发生了一连串乌龙…',
  film: '写下想拍的镜头故事，比如：女孩在雨夜街头撑伞回眸，路灯拉近特写…',
  picture_book: '写下绘本故事，比如：怕黑的小熊和萤火虫一起寻找月亮的睡前故事…',
  ecommerce: '写下商品和想拍的画面，比如：宝宝周岁成长纪念相框，展现温馨回忆与细节质感…',
  grid9: '写下想拆成 9 格的连贯动作，比如：小猫蹲下蓄力、起跳、伸爪扑向蝴蝶的全过程…',
}

export function toggle<T>(arr: T[], value: T) {
  return arr.includes(value) ? arr.filter(v => v !== value) : [...arr, value]
}
