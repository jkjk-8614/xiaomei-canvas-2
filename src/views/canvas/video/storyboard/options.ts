import type { StoryboardModeMeta, StoryboardMode, StoryboardExecutionMode, StoryboardSubjectLock } from './types.ts'

export const STORYBOARD_MODES: readonly StoryboardModeMeta[] = [
  {
    id: 'comic',
    label: '漫画创作',
    shortLabel: '漫画',
    unit: '页',
    itemPrefix: '第',
    defaultRatio: '3:4',
    description: '自动分格、人物对白与连续剧情',
  },
  {
    id: 'film',
    label: '影视分镜',
    shortLabel: '影视',
    unit: '镜',
    itemPrefix: '镜头',
    defaultRatio: '16:9',
    description: '景别、运镜、镜头时长与视频提示词',
  },
  {
    id: 'picture_book',
    label: '绘本创作',
    shortLabel: '绘本',
    unit: '页',
    itemPrefix: '第',
    defaultRatio: '4:3',
    description: '故事旁白、跨页构图与插画留白',
  },
  {
    id: 'ecommerce',
    label: '电商分镜',
    shortLabel: '电商',
    unit: '屏',
    itemPrefix: '第',
    defaultRatio: '3:4',
    description: '商品一致性、卖点策划、详情页与广告',
  },
  {
    id: 'grid9',
    label: '九宫格分镜',
    shortLabel: '九宫格',
    unit: '帧',
    itemPrefix: '第',
    defaultRatio: '1:1',
    description: '固定九帧连续动作、独立原图与 3×3 拼版',
  },
] as const

export const STORYBOARD_MODE_MAP: Record<StoryboardMode, StoryboardModeMeta> = Object.fromEntries(
  STORYBOARD_MODES.map((m) => [m.id, m]),
) as Record<StoryboardMode, StoryboardModeMeta>

export const STORYBOARD_RATIOS = ['1:1', '3:4', '4:3', '9:16', '16:9', '2:3', '3:2', '21:9'] as const
export const STORYBOARD_RATIO_OPTIONS: readonly { value: typeof STORYBOARD_RATIOS[number]; label: string }[] = [
  { value: '1:1', label: '方图 1:1' },
  { value: '3:4', label: '竖图 3:4' },
  { value: '4:3', label: '横图 4:3' },
  { value: '9:16', label: '竖屏 9:16' },
  { value: '16:9', label: '横屏 16:9' },
  { value: '2:3', label: '竖图 2:3' },
  { value: '3:2', label: '横图 3:2' },
  { value: '21:9', label: '电影宽屏 21:9' },
] as const
export const STORYBOARD_RESOLUTIONS = ['1K', '2K', '4K'] as const

export const COMIC_LAYOUTS = ['2格', '3格', '4格', '5格', '6格', '单页大图', '自由分格'] as const
export const COMIC_READING_ORDERS = [
  { value: 'ltr', label: '从左到右' },
  { value: 'rtl', label: '从右到左（日漫）' },
  { value: 'vertical', label: '竖排条漫' },
] as const

export const FILM_SHOT_SIZES = ['大特写', '特写', '近景', '中景', '中全景', '全景', '远景', '大远景'] as const
export const FILM_CAMERA_ANGLES = ['平视', '仰拍', '俯拍', '过肩', '主观视角', '侧面', '鸟瞰'] as const
export const FILM_CAMERA_MOVES = ['固定', '推镜', '拉镜', '左摇', '右摇', '横移', '跟拍', '环绕', '升降'] as const

export const BOOK_AGE_RANGES = ['0-3 岁', '3-6 岁', '6-9 岁', '9-12 岁'] as const
export const BOOK_MARGINS = ['底部留白', '顶部留白', '左侧留白', '右侧留白', '无留白'] as const
export const BOOK_NARRATION_LENGTHS = [
  { value: 'minimal', label: '极简一句' },
  { value: 'short', label: '简短（2–3 句）' },
  { value: 'rich', label: '丰富段落' },
] as const

export const ECOMMERCE_DELIVERABLES = [
  { value: 'detail_page', label: '详情页' },
  { value: 'selling_story', label: '卖点故事' },
  { value: 'ad_shot', label: '广告镜头' },
] as const

export const EXECUTION_MODES: readonly { value: StoryboardExecutionMode; label: string; hint: string }[] = [
  { value: 'coherent', label: '自动连贯（推荐）', hint: '依次画图，自动参考上一张，人物和画风最统一' },
  { value: 'fast', label: '同时快画', hint: '多张一起画，速度最快' },
  { value: 'refined', label: '画一张看一张', hint: '每画完一张停下来让你确认，满意再继续' },
] as const

export const SUBJECT_LOCK_OPTIONS: readonly { value: StoryboardSubjectLock; label: string }[] = [
  { value: 'appearance', label: '外观' },
  { value: 'outfit', label: '服装' },
] as const

export const ECOMMERCE_LOCK_OPTIONS: readonly { value: StoryboardSubjectLock; label: string }[] = [
  { value: 'product_appearance', label: '商品外观' },
  { value: 'packaging', label: '包装' },
  { value: 'logo', label: '标识' },
] as const

export const GRID9_COUNT = 9
