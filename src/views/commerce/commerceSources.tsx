import type { ReactNode } from 'react'

import { IconBag, IconChart, IconGlobe, IconPlay } from '../../components/NavIcons'

export type SourceMark = {
  background: string
  color: string
  outlined?: boolean
  text?: string
  short?: string
  textSize?: string
  icon?: ReactNode
}

export type CommerceSource = {
  name: string
  url: string
  detail: string
  mark: SourceMark
  aliases?: string[]
}

export type CommerceSourceGroup = {
  id: string
  title: string
  description: string
  tone: string
  icon: ReactNode
  wide?: boolean
  sources: CommerceSource[]
}

const musicNote = (stroke: string, x: number, y: number) => (
  <g transform={`translate(${x} ${y})`} stroke={stroke} fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 18V5l12-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="18" cy="16" r="3" />
  </g>
)

const tiktokIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {musicNote('#25f4ee', -0.8, -0.8)}
    {musicNote('#fe2c55', 0.8, 0.8)}
    {musicNote('#ffffff', 0, 0)}
  </svg>
)

const compassIcon = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="12" r="8.5" />
    <path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" fill="currentColor" />
  </svg>
)

const grapesIcon = (
  <svg viewBox="0 0 24 24" fill="#7c3aed" aria-hidden="true">
    <circle cx="12" cy="6.5" r="2.4" />
    <circle cx="8.4" cy="9.6" r="2.4" />
    <circle cx="15.6" cy="9.6" r="2.4" />
    <circle cx="6.8" cy="13.4" r="2.3" />
    <circle cx="12" cy="13.4" r="2.3" />
    <circle cx="17.2" cy="13.4" r="2.3" />
    <circle cx="8.4" cy="17.2" r="2.2" />
    <circle cx="15.6" cy="17.2" r="2.2" />
    <circle cx="12" cy="20.6" r="2" />
  </svg>
)

const amazonIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <text x="12" y="14" textAnchor="middle" fontSize="13" fontWeight="700" fill="#111111">a</text>
    <path d="M5 17.5q7 4.5 14 0" fill="none" stroke="#ff9900" strokeWidth="1.8" strokeLinecap="round" />
  </svg>
)

const ebayIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <text x="12" y="14.6" textAnchor="middle" fontSize="7.6" fontWeight="800">
      <tspan fill="#e53238">e</tspan><tspan fill="#0064d2">B</tspan><tspan fill="#f5af02">a</tspan><tspan fill="#86b817">y</tspan>
    </text>
  </svg>
)

export const commerceSourceGroups: CommerceSourceGroup[] = [
  {
    id: 'sourcing',
    title: '选品与货源',
    description: '打开商品链接，收集研究资料',
    tone: '#c54c16',
    icon: <IconBag size={15} />,
    sources: [
      {
        name: '淘宝网',
        url: 'https://www.taobao.com/',
        detail: '商品选品 · 价格参考 · 趋势观察',
        aliases: ['tmall.com'],
        mark: { background: '#ff5000', color: '#ffffff', text: '淘', textSize: '1.3rem' },
      },
      {
        name: '1688',
        url: 'https://www.1688.com/',
        detail: '源头厂家 · 批发货源 · 供应链资源',
        mark: { background: '#ff6a00', color: '#ffffff', text: '1688', textSize: '0.78rem' },
      },
      {
        name: '京东',
        url: 'https://www.jd.com/',
        detail: '正品标品 · 品牌对标 · 评价参考',
        aliases: ['item.jd.com'],
        mark: { background: '#e1251b', color: '#ffffff', text: 'JD', short: '京', textSize: '1.02rem' },
      },
    ],
  },
  {
    id: 'operations',
    title: '经营数据',
    description: '进入店铺与人群报表',
    tone: '#3460ad',
    icon: <IconChart size={15} />,
    sources: [
      {
        name: '千牛工作台',
        url: 'https://myseller.taobao.com/',
        detail: '店铺管理 · 订单处理 · 经营概览',
        mark: { background: '#2f6fea', color: '#ffffff', text: '千', textSize: '1.15rem' },
      },
      {
        name: '生意参谋',
        url: 'https://sycm.taobao.com/',
        detail: '数据分析 · 市场洞察 · 竞品对比',
        mark: { background: '#5b6cf0', color: '#ffffff', icon: compassIcon },
      },
      {
        name: '达摩盘',
        url: 'https://dmp.taobao.com/',
        detail: '人群运营 · 营销分析',
        mark: { background: '#ffffff', color: '#7c3aed', outlined: true, icon: grapesIcon },
      },
    ],
  },
  {
    id: 'content',
    title: '内容平台',
    description: '查找内容与视频线索',
    tone: '#bf3150',
    icon: <IconPlay size={15} />,
    sources: [
      {
        name: '小红书',
        url: 'https://www.xiaohongshu.com/',
        detail: '内容选题 · 热门趋势 · 达人参考',
        mark: { background: '#ff2442', color: '#ffffff', text: '小红书', short: '红', textSize: '0.6875rem' },
      },
      {
        name: '抖音',
        url: 'https://www.douyin.com/',
        detail: '热门视频 · 内容创意 · 趋势观察',
        mark: { background: '#121418', color: '#ffffff', icon: tiktokIcon },
      },
    ],
  },
  {
    id: 'crossborder',
    title: '跨境平台',
    description: '查看目标市场与商品',
    tone: '#13776b',
    icon: <IconGlobe size={15} />,
    sources: [
      {
        name: '亚马逊',
        url: 'https://www.amazon.com/',
        detail: '全球市场 · 热销商品',
        mark: { background: '#ffffff', color: '#111111', outlined: true, icon: amazonIcon },
      },
      {
        name: '速卖通',
        url: 'https://www.aliexpress.com/',
        detail: '跨境货源 · 商品价格',
        mark: { background: '#ff4747', color: '#ffffff', text: 'Ali', textSize: '0.8125rem' },
      },
      {
        name: '虾皮 Shopee',
        url: 'https://shopee.com/',
        detail: '东南亚市场 · 本地趋势',
        mark: { background: '#ee4d2d', color: '#ffffff', text: 'S', textSize: '1.25rem' },
      },
      {
        name: 'Temu',
        url: 'https://www.temu.com/',
        detail: '海外市场 · 选品参考',
        mark: { background: '#fb7701', color: '#ffffff', text: 'TEMU', short: 'T', textSize: '0.6875rem' },
      },
      {
        name: 'Ozon',
        url: 'https://www.ozon.ru/',
        detail: '俄罗斯市场 · 热销品类',
        mark: { background: '#ffffff', color: '#005bff', outlined: true, text: 'OZON', short: 'O', textSize: '0.7rem' },
      },
      {
        name: 'eBay',
        url: 'https://www.ebay.com/',
        detail: '全球商品 · 市场参考',
        mark: { background: '#ffffff', color: '#111111', outlined: true, icon: ebayIcon },
      },
      {
        name: 'SHEIN',
        url: 'https://www.shein.com/',
        detail: '时尚服装 · 款式趋势',
        mark: { background: '#ffffff', color: '#111111', outlined: true, text: 'S', textSize: '1.25rem' },
      },
      {
        name: 'TikTok Shop',
        url: 'https://shop.tiktok.com/',
        detail: '内容电商 · 达人合作',
        mark: { background: '#121418', color: '#ffffff', icon: tiktokIcon },
      },
    ],
  },
]

export function commerceHost(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

const commerceSources = commerceSourceGroups.flatMap((group) => group.sources)

export function findCommerceSource(url: string) {
  const host = commerceHost(url)
  return commerceSources.find((source) => commerceHost(source.url) === host)
    ?? commerceSources.find((source) => host.endsWith(`.${commerceHost(source.url)}`)
      || source.aliases?.some((alias) => host === alias || host.endsWith(`.${alias}`)))
}

export function sourceNameFor(url: string) {
  return findCommerceSource(url)?.name ?? commerceHost(url)
}

export function sourceMarkFor(url: string): SourceMark {
  return findCommerceSource(url)?.mark ?? {
    background: 'var(--desktop-neutral)',
    color: 'var(--desktop-muted)',
    text: commerceHost(url).charAt(0).toUpperCase(),
  }
}
