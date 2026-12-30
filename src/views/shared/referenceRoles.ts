export const referenceRoles = ['商品正面', '商品侧面', '包装盒', '模特', '场景', '风格参考', '品牌标识'] as const
export type ReferenceRole = typeof referenceRoles[number]
export type RoleBindings = Record<string, ReferenceRole>

export function activeRoles(paths: string[], bindings: RoleBindings = {}) {
  const groups = new Map<ReferenceRole, number[]>()
  paths.forEach((path, i) => {
    const role = bindings[path]
    if (!referenceRoles.includes(role)) return
    const indexes = groups.get(role) ?? []
    indexes.push(i + 1)
    groups.set(role, indexes)
  })
  return groups
}

export function missingRoles(prompt: string, paths: string[], bindings?: RoleBindings) {
  const groups = activeRoles(paths, bindings)
  return referenceRoles.filter(role => prompt.includes('@' + role) && !groups.has(role))
}

// Resolve only when the actual attachment order (including per-screen filtering) is known.
export function resolveRolePrompt(prompt: string, paths: string[], bindings?: RoleBindings, planning = false) {
  const missing = missingRoles(prompt, paths, bindings)
  if (missing.length) throw Error('本次输入缺少 ' + missing.map(r => '@' + r).join('、') + '，请检查素材用途和实际选图。')
  const groups = activeRoles(paths, bindings)
  if (!groups.size) return prompt
  const hints: string[] = []
  let text = prompt
  for (const [role, indexes] of groups) {
    const images = indexes.map(i => '图' + i).join('、')
    hints.push(images + '为' + role)
    if (!planning) text = text.replaceAll('@' + role, role + '（' + images + '）')
  }
  return text + '\n【参考素材用途】按本次附件顺序，' + hints.join('；') + '。' +
    (planning ? '策划时保留用户的 @用途 引用，不在成图提示词中写死图片编号。' : '用途说明和图片编号不作为画面文字。')
}

export function insertRole(text: string, role: ReferenceRole, start: number, end: number) {
  const before = text.slice(0, start)
  const partial = before.match(/@([^@\s]*)$/)
  const left = partial && role.startsWith(partial[1]) ? before.slice(0, -partial[0].length) : before
  const prefix = left + '@' + role
  return { text: prefix + text.slice(end), cursor: prefix.length }
}
