import type { Node } from '@xyflow/react'
import type { Task } from '../../../types'
import type { Table } from './canvasNodeData'
import { readShotTable, tablePaintDrafts } from './tableStoryboard.ts'

export type ShotBinding = {
  role: string
  name: string
  rows?: number[]
}

function stem(path: string) {
  return path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '').trim()
}

export function planManagedShots(table: Table, paths: string[], bindings: Record<string, ShotBinding> = {}) {
  const { shots, refs } = readShotTable(table)
  const assets = [...new Set(paths)].map(path => {
    const binding = bindings[path] ?? {
      role: '人物', name: stem(path).replace(/[-_ ]*(三视图|正面照?|脸部图?|头像|全身照?)$/u, '') || stem(path),
    }
    const key = binding.name.trim().toLowerCase()
    const rows = shots.filter(({ index }) => {
      if (binding.rows) return binding.rows.includes(index)
      if (binding.role === '风格' || binding.role === '通用') return true
      return key && table.rows[index].some(cell => cell.toLowerCase().includes(key))
    }).map(shot => shot.index)
    return { path, binding, rows }
  })
  const drafts = tablePaintDrafts(shots, assets.map(({ path, binding, rows }) => ({
    name: binding.role + ' · ' + (binding.name.trim() || stem(path)), paths: [path], rows,
  })))
  const missing = refs.filter(ref => ref.rows.some(index => !assets.some(asset => {
    const expected = stem(ref.name.replace(/^[^·]+·\s*/, '')).toLowerCase()
    return asset.rows.includes(index) && [asset.binding.name.trim(), stem(asset.path)].some(name => name.toLowerCase() === expected)
  })))
  return { shots, assets, drafts, missing }
}

export function selectShotTargets(children: ReturnType<typeof managedShots>, excluded: string[], mode: string) {
  return children.filter(c => !excluded.includes(c.id) && !['running', 'queued'].includes(c.status) &&
    (mode === 'all' || (mode === 'failed' ? c.status === 'failed' : ['ready', 'cancelled', 'failed'].includes(c.status))))
}

export function managedShots(manager: Node, nodes: Map<string, Node>, tasks: Map<string, Task>) {
  const batch = manager.data.shotBatch as { owner: string; ids: string[] } | undefined
  if (batch?.owner !== manager.id || !Array.isArray(batch.ids)) return []
  return [...new Set(batch.ids)].flatMap(id => {
    const node = nodes.get(id)
    if (node?.type !== 'paintNode' || node.data.renderResult || node.data.comfyOutcome) return []
    const taskId = String(node.data.lastTaskId ?? '')
    const task = tasks.get(taskId)
    const status = node.data.running ? 'running' : node.data.paintSubmissionError ? 'failed'
      : task?.status ?? (taskId ? 'unknown' : 'ready')
    return [{ id, title: String(node.data.title || '分镜'), count: Number(node.data.n || 1), status, taskId }]
  })
}
