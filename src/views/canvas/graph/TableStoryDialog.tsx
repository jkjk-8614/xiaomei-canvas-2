import { useWorkbench } from '../../../store'
import { canvasImageOptions, imageModelsForProvider } from '../../../providerCapabilities'
import { useImperativeHandle, useRef, useState, type Ref } from 'react'
import { api } from '../../../api'
import { ModelFields, NodeDialogFrame, NodeImage, type NodePatch } from './CanvasNodeTools'
import type { AdvancedData } from './advancedTypes'
import type { Table } from './canvasNodeData'
import { parseMultiTableText } from './multiTableModel'
import { buildTableStory, matchShotFiles, readShotTable, tablePaintDrafts, type ShotReference } from './tableStoryboard'
import './TableStoryDialog.css'

export function TableStoryDialog({ ref, table, data, patch, disabled, onDone }: {
  ref?: Ref<(index: number) => void>
  table: Table; data: AdvancedData; patch: NodePatch; disabled: boolean; onDone?: () => void
}) {
  const providers = useWorkbench(state => state.providers)
  const image = canvasImageOptions(providers, data.imageModel)
  const [choosing, setChoosing] = useState<number>()
  const [single, setSingle] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState<ReturnType<typeof readShotTable>>()
  const [incoming, setIncoming] = useState<Table>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { shots = [], refs = [] } = draft ?? {}
  const missing = refs.filter(ref => ref.rows.length && !ref.paths.length)
  const all = shots.map(s => s.index)

  function open(index?: number) {
    const next = readShotTable(table)
    if (index !== undefined) {
      next.shots = next.shots.filter(s => s.index === index)
      next.refs = next.refs.filter(r => r.rows.includes(index)).map(r => ({ ...r, rows: [index] }))
    }
    setSingle(index !== undefined)
    setDraft(next)
    setIncoming(undefined)
    setChoosing(undefined)
    setError('')
    dialog.current?.showModal()
  }
  useImperativeHandle(ref, () => open)

  const blocked = busy || !!error || !shots.length || !!missing.length
  function paint(generate: boolean) {
    if (incoming) patch({ table: incoming })
    data.onTablePaint?.({ drafts: tablePaintDrafts(shots, refs), selection: image.selection, generate })
    dialog.current?.close()
    onDone?.()
  }

  function change(i: number, values: Partial<ShotReference>) {
    setDraft({ shots, refs: refs.map((ref, j) => i === j ? { ...ref, ...values } : ref) })
  }

  async function pick(i: number | 'match', role = '') {
    setBusy(true)
    setError('')
    try {
      const paths = await api.pickImageFiles(true)
      if (!paths.length) return
      if (i === 'match') setDraft({ shots, refs: matchShotFiles(refs, paths) })
      else if (i >= 0) change(i, { paths })
      else setDraft({ shots, refs: [...refs, ...paths.map(path => ({
        name: role + ' · ' + path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, ''), paths: [path], rows: all,
      }))] })
    } catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }

  async function load(file: File) {
    setBusy(true)
    setError('')
    try {
      const text = (await file.text()).replace(/^\uFEFF/, '')
      if (!text.trim()) throw Error('文件为空')
      const next = parseMultiTableText(text)
      setChoosing(undefined)
      setIncoming(next)
      setDraft(readShotTable(next))
    } catch (e) { setError(String(e)) }
    finally { setBusy(false) }
  }

  return <>
    <button type="button" className="canvas-mt-head-btn" disabled={disabled || busy} onClick={() => open()}>转分镜</button>
    <NodeDialogFrame dialog={dialog} title="表格转分镜" className="canvas-mt-dialog mt-story"
      onOpenChange={open => { if (!open) setDraft(undefined) }} closeIcon
      heading={<span>{shots.length} 镜</span>}>
      {draft && <>
        <fieldset disabled={busy} className="mt-story-body">
          <aside>
            <ModelFields label="生图" providers={image.providers} modelsFor={imageModelsForProvider}
              value={image.selection} onChange={imageModel => patch({ imageModel })} />
            {!image.selection.model && <p>配置生图模型后可批量生成，也可以先创建绘画节点。</p>}
            {!single && <details><summary>导入其他分镜表</summary>
              <input type="file" aria-label="导入分镜表" accept=".csv,.tsv,.md,.txt" onChange={event => {
              const file = event.target.files?.[0]
              if (file) void load(file)
              event.target.value = ''
            }} />
            <p>支持 CSV、TSV 和 Markdown。用「人物参考图」「场景参考图」等列填写名称，多张用顿号分隔。同名只需选图一次。</p></details>}
            {missing.length > 0 && <button onClick={() => void pick('match')}>按文件名批量匹配（待选 {missing.length}）</button>}
            <div><strong>参考图</strong></div>
            <div className="mt-story-actions">{['人物','场景','其他'].map(role =>
              <button key={role} onClick={() => void pick(-1, role)}>＋{role}</button>)}</div>
            {!!data.canvasImages?.length && <button onClick={() => {
              setChoosing(refs.length)
              setDraft({ shots, refs: [...refs, { name: '人物 ' + (refs.length + 1), paths: [], rows: all }] })
            }}>＋ 从画布添加人物</button>}
            <p>同一人物可同时选头像和三视图。请改成人物名，默认用于全部镜头，可在右侧逐镜调整。</p>
            {refs.map((ref, i) => {
              const name = ref.name.replace(/^[^·]+·\s*/, '').trim()
              const matches = name ? shots.filter(s => s.prompt.includes(name)).map(s => s.index) : []
              return <div className="mt-story-ref" key={i}>
              <input aria-label="参考图名称" value={ref.name} onChange={e => change(i, { name: e.target.value })} />
              <div className="mt-story-actions">
                {ref.paths.map(path => <span key={path}><NodeImage path={path} label={ref.name} /></span>)}
                {!!data.canvasImages?.length && <button onClick={() => setChoosing(choosing === i ? undefined : i)}>
                  {choosing === i ? '完成选图' : '画布选图'}</button>}
                <button onClick={() => void pick(i)}>{ref.paths.length ? '换图' : '选图'}</button>
                <button onClick={() => change(i, { rows: ref.rows.length ? [] : all })}>{ref.rows.length ? '清空勾选' : '选全部'}</button>
                {shots.length > 1 && <button disabled={!matches.length}
                  title="只勾选画面提示词包含该名称的镜头" onClick={() => change(i, { rows: matches })}>
                  按名称勾选（{matches.length} 镜）</button>}
                <button aria-label={'移除' + ref.name} onClick={() => { setChoosing(undefined); setDraft({ shots, refs: refs.filter((_, j) => j !== i) }) }}>×</button>
              </div>
              {choosing === i && <div className="mt-story-gallery">
                {data.canvasImages?.map(({ path, label }) => {
                  const checked = ref.paths.includes(path)
                  return <button key={path} title={label} aria-pressed={checked}
                    onClick={() => change(i, { paths: checked ? ref.paths.filter(p => p !== path) : [...ref.paths, path] })}>
                    <NodeImage path={path} label={label} thumbnail />
                  </button>
                })}
              </div>}
            </div>
            })}
          </aside>
          <section>
            {!shots.length && <p>请先填写画面内容或生图提示词。</p>}
            {shots.map(shot => <article key={shot.index}>
              <strong>{shot.title} · {shot.duration} 秒</strong>
              <p>{shot.prompt}</p>
              <div className="mt-story-actions">{refs.map((ref, i) =>
                <label key={i}><input type="checkbox" checked={ref.rows.includes(shot.index)}
                  onChange={e => change(i, { rows: e.target.checked ? [...ref.rows, shot.index] : ref.rows.filter(n => n !== shot.index) })} />
                  {ref.name}</label>)}</div>
              <details><summary>视频提示词</summary><p>{shot.videoPrompt}</p></details>
            </article>)}
          </section>
        </fieldset>
        <footer>
          <span role="status">{error || (missing.length ? '还有 ' + missing.length + ' 项参考图待选择' :
            (incoming ? '创建时将替换当前表格。' : '') + '每镜一张。生成将调用所选平台，可能产生费用。')}</span>
          <button disabled={blocked || !data.onTableStory}
            onClick={() => {
              if (incoming) patch({ table: incoming })
              data.onTableStory?.(buildTableStory(shots, refs))
              dialog.current?.close()
              onDone?.()
            }}>创建智能分镜工坊</button>
          <button disabled={blocked || !data.onTablePaint} onClick={() => paint(false)}>创建 {shots.length} 个绘画节点</button>
          <button className="primary" disabled={blocked || !data.onTablePaint || !image.selection.model}
            onClick={() => paint(true)}>创建并生成 {shots.length} 张</button>
        </footer>
      </>}
    </NodeDialogFrame>
  </>
}
