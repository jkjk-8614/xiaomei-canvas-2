import { useEffect, useEffectEvent } from 'react'
import type { AdvancedData } from '../graph/advancedTypes'
import { buildTableStory, matchShotFiles, readShotTable } from '../graph/tableStoryboard'
import { planManagedShots } from '../graph/shotManagerModel'
import type { useCanvasStoryboardState } from './useCanvasStoryboardState'
import { createStoryboardSubject, type StoryboardSubject } from './canvasStoryboardModel'

import { cleanAssetName, isGeneratedAssetName } from './workshopMentions'

export { cleanAssetName, isGeneratedAssetName }
export const roles = ['人物', '场景', '道具', '商品', '风格', '通用']

export function splitSubject(sub: StoryboardSubject) {
  const [prefix, ...rest] = sub.name.split(' · ')
  return rest.length ? { role: prefix, name: rest.join(' · ') } : { role: '人物', name: prefix }
}

export function useWorkshopScript(data: AdvancedData, ui: ReturnType<typeof useCanvasStoryboardState>) {
  const { s, d, save, busy, linkedSubjects, subjectImages } = ui
  const tables = data.shotTables ?? []
  const table = tables.length === 1 ? tables[0] : undefined
  const script = table ? JSON.stringify([table.columns, table.rows, table.scriptSpecs]) : ''
  const { shots, refs } = table ? readShotTable(table) : { shots: [], refs: [] }
  const previous = data.workshopLinked ?? []
  const paths = [...new Set(linkedSubjects)]
  const pathKey = JSON.stringify(paths)
  const changed = !!table && script !== data.workshopScript
  const autoLoad = changed && !!shots.length && !d.items.length
  const blocked = tables.length > 1 || changed || (!!data.workshopScript && !table)
  const matched = matchShotFiles(refs, subjectImages)
  const assets = planManagedShots(table ?? { columns: [], rows: [] }, subjectImages, data.shotBindings).assets
  function bind(sub: StoryboardSubject, role: string, name: string) {
    const next = createStoryboardSubject(role + ' · ' + name, 'film', sub.imagePaths)
    if (role !== '人物') next.locks = []
    if (role === '场景') next.description = '仅参考空间布局、环境和光线'
    if (role === '风格') next.description = '仅参考画风和色调'
    return { ...next, id: sub.id }
  }
  function applies(sub: StoryboardSubject, index: number, title: string, prompt: string) {
    const { role, name } = splitSubject(sub)
    if (role === '风格' || role === '通用') return true
    const shot = shots[index]
    const exact = matched.filter(ref => ref.paths.some(path => sub.imagePaths.includes(path)) &&
      ref.name.split(' · ')[1] === name)
    if (exact.length && shot) return exact.some(ref => ref.rows.includes(shot.index))
    const text = shot && table ? table.rows[shot.index].join(' ') : title + ' ' + prompt
    return !!name.trim() && text.toLowerCase().includes(name.trim().toLowerCase())
  }
  function sync(reload: boolean) {
    const fresh = reload ? buildTableStory(shots, []) : undefined
    const subjects = s.subjects.map(sub => ({ ...sub, imagePaths: sub.imagePaths.filter(path =>
      !previous.includes(path) || paths.includes(path)) })).filter((sub, i) => sub.imagePaths.length || !s.subjects[i].imagePaths.length)
    const added = new Set<string>()
    for (const path of paths) {
      if (subjects.some(sub => sub.imagePaths.includes(path))) continue
      const ref = matched.find(ref => ref.paths.includes(path))
      const asset = assets.find(asset => asset.path === path)!
      const label = ref?.name.split(' · ')
      const role = label?.[0] === '角色' ? '人物' : label?.[0] === '产品' ? '商品' : label?.[0]
      const initialName = label?.[1] || cleanAssetName(asset.binding.name)
      const sub = bind(createStoryboardSubject('', 'film', [path]),
        role && roles.includes(role) ? role : asset.binding.role, initialName)
      added.add(sub.id)
      subjects.push(sub)
    }
    const film = fresh?.modes.film ?? s.modes.film
    const reused = new Set<string>()
    const items = film.items.map((row, index) => {
      const old = fresh && d.items.find(item => !reused.has(item.id) && item.title === row.title && item.prompt === row.prompt &&
        item.videoPrompt === row.videoPrompt && item.duration === row.duration)
      if (old) reused.add(old.id)
      const item = old || row
      const subjectIds = subjects.filter(sub => {
        if (!added.has(sub.id) && (!reload || old)) return item.subjectIds.includes(sub.id)
        const manual = data.shotBindings?.[sub.imagePaths[0]]?.rows
        if (manual && shots[index]) return manual.includes(shots[index].index)
        return applies(sub, index, item.title, item.prompt)
      }).map(sub => sub.id)
      return { ...item, subjectIds }
    })
    save({ subjects, ...(fresh && { ratio: data.shotRatio || fresh.ratio, executionMode: 'fast' }),
      modes: { ...s.modes, film: { ...film, items, activeItemId: items[0]?.id ?? null } } },
      reload && !!d.items.length, { workshopLinked: paths, ...(fresh && { workshopScript: script }) })
  }
  const refresh = useEffectEvent(() => {
    if (busy) return
    if (autoLoad || pathKey !== JSON.stringify(previous)) sync(autoLoad)
  })
  useEffect(() => { refresh() }, [pathKey, script, busy, autoLoad])
  function rename(sub: StoryboardSubject, role: string, name: string) {
    const updated = bind(sub, role, name)
    const items = d.items.map((row, i) => {
      if (row.locked) return row
      const ids = row.subjectIds.filter(id => id !== sub.id)
      if (applies(updated, i, row.title, row.prompt)) ids.push(sub.id)
      return { ...row, subjectIds: ids }
    })
    save({ subjects: s.subjects.map(item => item.id === sub.id ? updated : item),
      modes: { ...s.modes, film: { ...s.modes.film, items } } })
  }
  const missing = matched.filter(ref => !ref.paths.length && !s.subjects.some(sub =>
    splitSubject(sub).name.trim().toLowerCase() === (ref.name.split(' · ')[1] ?? '').trim().toLowerCase()))
  const missingSuggestions = missing.map(ref => {
    const [rawRole, ...rest] = ref.name.split(' · ')
    const normalizedRole = rawRole === '角色' ? '人物' : rawRole === '产品' ? '商品' : rawRole
    const role = roles.includes(normalizedRole) ? normalizedRole : '人物'
    const name = rest.join(' · ').trim() || ref.name.trim()
    return { key: ref.name, role, name }
  }).filter(item => Boolean(item.name))
  return { blocked, changed, missing, missingSuggestions, shots, rename, sync, table, tables }
}
