import { useState } from 'react'
import { api } from '../../api'
import { type CliUpdate, type CliTransport } from '../../types'

export const updateKinds = ['codex', 'antigravity'] as const
export type UpdateKind = typeof updateKinds[number]
type UpdateRow = { info?: CliUpdate; error?: string; busy?: 'checking' | 'installing'; installed?: boolean }

export function useCliUpdates() {
  const [installingKind, setInstallingKind] = useState<Exclude<CliTransport, 'flow'>>()
  const [rows, setRows] = useState<Partial<Record<UpdateKind, UpdateRow>>>({})
  const [revisions, setRevisions] = useState<Partial<Record<UpdateKind, number>>>({})
  function put(kind: UpdateKind, row: UpdateRow) {
    setRows(current => ({ ...current, [kind]: row }))
  }
  async function check(kind: UpdateKind, expected?: CliUpdate) {
    put(kind, expected ? { info: expected, busy: 'installing' } : { busy: 'checking' })
    let failure = ''
    if (expected) {
      try {
        await api.installCliUpdate(kind, expected)
      } catch (err) {
        failure = String(err)
      } finally {
        setRevisions(current => ({ ...current, [kind]: (current[kind] ?? 0) + 1 }))
      }
    }
    try {
      const info = await api.checkCliUpdate(kind)
      put(kind, { info, error: failure, installed: Boolean(expected && !failure && !info.available) })
    } catch (err) {
      put(kind, { error: failure || (expected ? '更新后复查失败，请重新检查。' : '') + String(err) })
    }
  }
  async function install(kind: Exclude<CliTransport, 'flow'>) {
    setInstallingKind(kind)
    try {
      await api.installLocalCli(kind)
    } finally {
      setInstallingKind(undefined)
    }
  }
  return { rows, revisions, check, installingKind, install, busy: !!installingKind || Object.values(rows).some(row => row.busy) }
}
