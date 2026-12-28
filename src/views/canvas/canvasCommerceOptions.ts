export const BATCH_GENERATION_TYPES = ['详情页', '批量 SKU']
export const AMAZON_A_PLUS = '亚马逊 · A+ 模块'
export function defaultDetailRatio(market: string) {
  return market === AMAZON_A_PLUS ? '21:9' : '9:16'
}

export const BATCH_MARKETS = [
  '淘宝 / 天猫', '京东', '拼多多', '抖音电商', '小红书', '亚马逊 · 主图组', AMAZON_A_PLUS,
  'Shopee', 'Lazada', 'TikTok Shop', 'Temu', 'eBay', 'Etsy', 'AliExpress', '独立站 / Shopify', '通用',
]
export const BATCH_COPY_MODES = ['每屏可加短标题', '每屏只标参数', '全部无文字', '每屏需要文案', '预留文案区域', '文案跟随提示词']
export const BATCH_LANGUAGES = ['中文', '英语', '俄语', '日语', '韩语', '西班牙语', '法语', '德语', '葡萄牙语', '阿拉伯语', '意大利语']
export const BATCH_TYPOGRAPHIES = [
  '自动判断（跟首屏）', '现代中性无衬线', '人文柔和无衬线', '圆润可爱字体', '典雅简约衬线',
  '现代宋意字体', '新中式毛笔字', '几何科技字体', '工业力量字体', '潮流手写展示字体',
  '现代无衬线 · 干净', '粗黑标题 · 有冲击力', '经典衬线 · 沉稳', '圆润黑体 · 亲和',
  '手写书法 · 国风', '科技字体 · 硬朗',
]
export const BATCH_MODEL_STYLES = ['自动判断', '无模特', '允许使用模特']
export const BATCH_COLOR_RHYTHMS = ['错落', '统一', '明暗交替']
export const BATCH_RATIOS = ['1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9', '自定义比例']
export const BATCH_RESOLUTIONS = ['1K', '2K', '4K', '自定义尺寸']
export const CLONE_PAIRINGS = ['单组复刻', '一款多版', '多款同版']
export const RETOUCH_PRESETS = [
  '通用 · 自然提质', '饰品', '金属 · 自然提质', '3C 数码 · 洁净提质', '服饰 · 熨平整形', '箱包 · 平整挺括',
  '玻璃 · 保留透光', '包装袋', '毛绒玩具', '金属厨具 · 去污翻新', '旧物 · 保留包浆', '皮具 · 保留纹理',
  '相框正视图 · 纯白内芯',
]
export function cloneMissing(products: string[], templates: string[], others: string[], pairing?: string) {
  if (!products.length || !templates.length) return '请选择产品图和版式模板'
  if (pairing === '多款同版') {
    if (!others.length) return '请选择其他产品参考，并标明次要产品或赠品'
    if (templates.length !== 1) return '多款同版需选 1 张版式模板'
  }
  if (pairing === '逐一配对' && products.length !== templates.length) return '逐一配对需要相同数量的商品图和版式模板'
  return templates.length > 20 ? '每次最多生成 20 张，请减少已选模板' : ''
}
