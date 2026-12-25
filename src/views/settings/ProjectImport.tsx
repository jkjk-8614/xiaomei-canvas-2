import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { api } from '../../api'
import { parseCanvasWorkflow } from '../canvas/workflow/canvasWorkflowImport'

type Item = { id: string, name: string, project: string, title: string, exists: boolean }
type Scan = { root: string, items: Item[], errors: string[], other: number }
type Result = { added: number, backup: string | null }

export function ProjectImport({ active }: { active: boolean }) {
  const [scan, setScan] = useState<Scan>()
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result>()
  const [details, setDetails] = useState<string[]>([])
  const [missing, setMissing] = useState(0)
  const groups = new Map<string, Item[]>()
  for (const item of scan?.items ?? []) {
    if (!groups.has(item.project)) groups.set(item.project, [])
    groups.get(item.project)!.push(item)
  }
  const available = [...groups].filter(([, items]) => items.some(i => !i.exists)).map(([id]) => id)
  const rows = scan?.items.filter(i => !i.exists && selected.includes(i.project)) ?? []

  async function search(folder: string | null) {
    setBusy('正在查找智能画布…')
    setError('')
    setScan(undefined)
    setResult(undefined)
    setDetails([])
    try {
      const data = await invoke<Scan>('scan_classic_projects', { folder })
      setScan(data)
      setSelected([...new Set(data.items.filter(i => !i.exists).map(i => i.project))])
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy('')
    }
  }

  useEffect(() => {
    if (!active || scan || error || busy) return
    const timer = window.setTimeout(() => void search(null), 0)
    return () => window.clearTimeout(timer)
  }, [active, scan, error, busy])

  async function migrate() {
    if (!scan || !rows.length || busy) return
    setResult(undefined)
    setError('')
    setDetails([])
    const ready = []
    const messages = []
    let missingCount = 0
    try {
      for (const [index, item] of rows.entries()) {
        setBusy('正在转换画布 ' + (index + 1) + ' / ' + rows.length)
        try {
          const canvas = await invoke('read_classic_canvas', { root: scan.root, id: item.id, project: item.project })
          const { graph, notice, missing, missingNames } = await parseCanvasWorkflow(JSON.stringify(canvas), {}, true)
          ready.push({ ...item, graph: JSON.stringify(graph) })
          missingCount += missing
          if (notice) messages.push([item.name, item.title || item.id, notice, missingNames.join('、')].filter(Boolean).join(' · '))
        } catch (err) {
          messages.push((item.title || item.id) + ' · 未导入 · ' + String(err))
        }
      }
      setDetails(messages)
      if (!ready.length) throw new Error('没有可写入的画布，请查看详情。')
      setBusy('正在备份 2.0 数据库并写入画布…')
      const report = await invoke<Result>('import_classic_projects', { rows: ready })
      const imported = new Set(ready.map(item => item.id))
      setScan({ ...scan, items: scan.items.map(i => imported.has(i.id) ? { ...i, exists: true } : i) })
      setSelected([])
      setMissing(missingCount)
      setResult(report)
      window.dispatchEvent(new Event('canvas-projects-imported'))
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy('')
    }
  }

  return <div className="asset-pref-stack project-import">
    <section className="asset-pref-card">
      <h2>从 1.0 导入智能画布</h2>
      <span className="muted">请先保存 1.0 画布。导入前会自动备份 2.0 数据库，已有画布不会被覆盖。后续修改不会自动同步。</span>
      <strong>图片和视频仍从原位置读取，请保留素材目录。</strong>
      <span className="muted">不导入经典画布、回收站和 API 密钥。部分旧节点仅供查看。</span>
      <div className="row">
        <button className="btn" type="button" disabled={!!busy} onClick={() => void search(null)}>自动查找</button>
        <button className="btn" type="button" disabled={!!busy} onClick={async () => {
          try {
            const folder = await api.pickFolder()
            if (folder) await search(folder)
          } catch (err) { setError(String(err)) }
        }}>选择数据目录…</button>
        {scan && <button className="btn" type="button" disabled={!!busy} onClick={() => void search(scan.root)}>重新扫描</button>}
      </div>
      {scan && <span className="muted">{scan.root}</span>}
    </section>
    <div role="status">
      {busy || (result && <><strong>已新增 {result.added} 张画布</strong>
        {missing > 0 && <span>，有 {missing} 个素材引用未找到文件，请查看下方详情。</span>}
        {result.backup && <div className="muted">数据库备份保存在 {result.backup}</div>}</>)}
    </div>
    {error && <div role="alert" className="asset-settings-alert">{error}</div>}
    {scan && <section className="asset-pref-card">
      <span>找到 {scan.items.length} 张智能画布，已存在 {scan.items.filter(i => i.exists).length} 张，跳过其他画布 {scan.other} 张。</span>
      {!!(details.length || scan.errors.length) && <details>
        <summary>查看导入提示和未读取的文件（{details.length + scan.errors.length}）</summary>
        {[...scan.errors, ...details].map((msg, index) => <p key={index}>{msg}</p>)}
      </details>}
      {!!groups.size && <>
        <div className="row">
          <label><input type="checkbox" disabled={!!busy || !available.length}
            checked={!!available.length && available.length === selected.length}
            onChange={e => setSelected(e.target.checked ? available : [])} /> 全选可导入项目</label>
          <button type="button" className="btn primary" disabled={!!busy || !rows.length}
            onClick={() => void migrate()}>一键导入{rows.length ? '（' + rows.length + ' 张画布）' : ''}</button>
        </div>
        <div role="group" aria-label="选择要导入的项目">
          {[...groups].map(([id, items]) => {
            const count = items.filter(i => !i.exists).length
            return <label key={id} className="project-import-item">
              <input type="checkbox" disabled={!!busy || !count} checked={selected.includes(id)}
                onChange={e => setSelected(e.target.checked ? [...selected, id] : selected.filter(key => key !== id))} />
              <span>{items[0].name}</span>
              <span className="muted">{count ? count + ' 张可导入' : '已全部导入'}</span>
            </label>
          })}
        </div>
      </>}
    </section>}
  </div>
}
