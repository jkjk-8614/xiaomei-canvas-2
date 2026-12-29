import { canvasFileKind } from '../graph/canvasNodePorts.ts'
import type { ResolvedItemRefs } from './storyboard/references'

export type WorkshopImageLabel = { path: string; name: string; role: string; description?: string }

export function isGeneratedAssetName(raw: string) {
  const value = raw.trim()
  if (!value) return false
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[-_]\d+)?$/i.test(value)) return true
  if (/^[0-9a-f]{20,}$/i.test(value)) return true
  if (/^(?:img|image|task|gen|asset|output|result|upload|file|clip|frame|tmp|temp|shot|canvas)[-_]?[0-9a-f-]{8,}$/i.test(value)) return true
  if (/^\d{8,}$/.test(value)) return true
  return false
}

export function cleanAssetName(raw: string) {
  const value = raw.trim()
  return isGeneratedAssetName(value) ? '' : value
}

export const WORKSHOP_ROLES = ['人物', '场景', '商品', '道具', '通用'] as const
export const LEGACY_WORKSHOP_ROLES = ['人物', '场景', '道具', '商品', '风格', '通用'] as const

const ROLE_PREFIX_RE = /^(人物|角色|场景|道具|商品|产品|风格|通用)\s*[·•]\s*(.*)$/u

function normalizeRole(raw: string) {
  if (raw === '角色') return '人物'
  if (raw === '产品') return '商品'
  return raw
}

export function parseWorkshopSubjectName(raw: string): { role: string; name: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { role: '人物', name: '' }
  const first = trimmed.match(ROLE_PREFIX_RE)
  if (!first) return { role: '人物', name: trimmed }
  const role = normalizeRole(first[1])
  let rest = first[2].trim()
  // 清洗历史脏数据（例如 "商品 · 商品 ·" 或 "商品·" 反复叠加产生的重复前缀）
  while (rest) {
    const nested = rest.match(ROLE_PREFIX_RE)
    if (nested && normalizeRole(nested[1]) === role) {
      rest = nested[2].trim()
      continue
    }
    if (/^[·•\s]+$/u.test(rest)) {
      rest = ''
      break
    }
    break
  }
  return { role, name: rest }
}

export function formatWorkshopSubjectName(role: string, name: string): string {
  const cleanRole = normalizeRole(role.trim()) || '人物'
  const cleanName = name.trim()
  return cleanName ? `${cleanRole} · ${cleanName}` : `${cleanRole} ·`
}

export const productScanPrompt = '只分析这张商品实拍图中的商品本身，忽略环境。依次简述颜色与材质、结构和各部分比例、可辨文字与数字、图案、版式及各区域相对位置。特别检查边缘、底部、小字、表格和日期。逐字保留可读内容，看不清的只说明位置和形状，不猜测。只输出可见事实，限250字。'

export function workshopLabels(refs: ResolvedItemRefs, profiles: { path: string; description: string }[] = []): WorkshopImageLabel[] {
  const labels: WorkshopImageLabel[] = refs.matchedSubjects.flatMap(subject => {
    const { role, name } = parseWorkshopSubjectName(subject.name)
    const clean = cleanAssetName(name)
    if (!clean && role !== '商品' && role !== '场景') return []
    return subject.imagePaths.map(path => ({ path, name: clean, role,
      description: role === '商品' ? profiles.find(p => p.path === path)?.description : undefined }))
  })
  for (const path of refs.stylePaths) labels.push({ path, role: '画风', name: '画风' })
  return labels
}

export function productConstraints(labels: WorkshopImageLabel[], images: string[], strict = false) {
  const products = labels.filter(l => l.role === '商品')
  if (!products.length && !strict) return ''
  const lines = ['商品一致性优先于运镜和美化。保持原色、结构比例、文字数字、图案和版式，保留边缘及底部细节，不增删、重绘、变形或遮挡。']
  for (const { role, path, description, name } of labels) {
    const i = images.indexOf(path)
    const tag = i < 0 ? '' : '@图片' + (i + 1)
    if (role === '商品') lines.push([tag, '商品', name, description].filter(Boolean).join(' '))
    if (role === '场景' && tag && !products.some(p => p.path === path)) lines.push(tag + ' 仅参考背景空间与光线，忽略其中的商品和装饰图案。')
  }
  if (strict) lines.push('以唯一已确认的首帧为准，商品、背景和光照全程静止。只允许摄影机缓慢轻微推拉，保持商品完整入画，不切镜、不加字幕或特效。')
  return lines.join('\n')
}

// Count only images, in the order actually submitted by this video node.
export function workshopVideoPrompt(raw: string, labels: WorkshopImageLabel[], paths: string[]) {
  if (!labels.length) return raw
  const images = [...new Set(paths.filter(path => canvasFileKind(path) === 'image'))]
  const lock = productConstraints(labels, images)
  const combine = (text: string) => lock ? [lock, text].filter(Boolean).join('\n') : text
  const byName = new Map<string, Set<string>>()
  for (const { name, path } of labels) {
    if (!name.trim()) continue
    const group = byName.get(name) ?? new Set<string>()
    group.add(path)
    byName.set(name, group)
  }
  if (!byName.size) return combine(raw)
  const tags = new Map<string, string>()
  for (const [name, group] of byName) {
    tags.set(name, images.flatMap((path, i) => group.has(path) ? ['@图片' + (i + 1)] : []).join('、'))
  }
  // Match longer names first and consume any old numbering in the same pass.
  const names = [...byName.keys()].sort((a,b) => b.length - a.length)
    .map(name => name.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&'))
  const pattern = new RegExp('(' + names.join('|') + ')(?:[ \\t]*@图(?:片)?\\d+(?:[、,， \\t]*@图(?:片)?\\d+)*)?', 'gu')
  return combine(raw.replace(pattern, (_, name: string) => name + tags.get(name)))
}
