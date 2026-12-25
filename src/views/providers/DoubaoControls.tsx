import { useEffect, useState } from 'react'
import { api, type DoubaoKind, type DoubaoOptions } from '../../api'
import { useWorkbench } from '../../store'
import { closeDialogOrPopover } from '../../components/dialogLightDismiss'
import './DoubaoControls.css'

const defaults = {
  image: ['Seedream 5.5', 'Seedream 5.0 Pro', 'Seedream 5.0 Flash', 'Seedream 4.5', 'Seedream 4.0'],
  video: ['Seedance 2.5', 'Seedance 2.5 Flash', 'Seedance 2.0', 'Seedance 2.0 Fast', 'Seedance 2.0 Mini'],
}
const ratios = ['自动', '3:4', '4:3', '9:16', '16:9', '1:1', '21:9']

export type DoubaoImage = { model: string; ratio: string }
export function DoubaoControls({kind, prompt, pending, value, onSelect}: {kind: DoubaoKind; prompt: string; pending?: string; value?: DoubaoImage; onSelect?: (choice: DoubaoImage)=>void}) {
  const [snapshot, setSnapshot] = useState<DoubaoOptions | null>(null)
  const [selected, select] = useState(value?.model ?? '')
  const [ratio, setRatio] = useState(value?.ratio ?? '自动')
  const [seconds, setSeconds] = useState(10)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const pushToast = useWorkbench(s => s.pushToast)
  const video = kind === 'video'
  useEffect(() => {
    if (busy) return
    let live = true
    let timer: number
    async function refresh() {
      const data = await api.doubaoOptions(kind).catch(() => null)
      if (!live) return
      setSnapshot(data)
      timer = window.setTimeout(refresh, 3000)
    }
    void refresh()
    return () => { live = false; window.clearTimeout(timer) }
  }, [kind, busy])

  const valid = video ? /^Seedance \d+\.\d+(?: (?:Flash|Mini|Fast|Pro))?$/ : /^Seedream \d+\.\d+(?: (?:Flash|Mini|Fast|Pro))?$/
  const available = Array.isArray(snapshot?.models) ? snapshot.models.filter(m => m && valid.test(m.name)) : []
  const models = available.length ? available : defaults[kind].map(name => ({name, locked:false, cost:null}))
  const model = models.find(m => m.name === selected && !m.locked)
    ?? models.find(m => m.name === snapshot?.current && !m.locked)
    ?? models.find(m => m.name === (video ? 'Seedance 2.0 Mini' : 'Seedream 5.5') && !m.locked)
    ?? models.find(m => !m.locked)
  const sizes = Array.isArray(snapshot?.ratios) ? snapshot.ratios.filter(r => /^(自动|\d{1,2}:\d{1,2})$/.test(r)) : []
  const choices = sizes.length > 1 ? sizes : video ? ratios : [...ratios, '2:3', '3:2', '9:21']
  const size = choices.includes(ratio) ? ratio : choices[0]
  const name = model?.name
  useEffect(() => {
    if (name && onSelect && (name !== value?.model || size !== value?.ratio)) onSelect({model:name, ratio:size})
  }, [name, size, onSelect, value])
  const quota = snapshot?.current === model?.name && snapshot?.quota && /^\d{1,7}(次|张|条|点|积分|额度)$/.test(snapshot.quota) ? snapshot.quota : null

  async function prepare(button: HTMLButtonElement) {
    if (!model || busy) return
    setBusy(true)
    try {
      if (prompt && !pending) await navigator.clipboard.writeText(prompt)
      const ok = await api.prepareDoubao(kind, {model:model.name, ratio:size, seconds})
      if (button.isConnected) closeDialogOrPopover(button)
      pushToast({title: ok ? '豆包参数已设置' : '请在豆包核对模型和参数',
        body: [model.name, size, video && seconds + 's', prompt && !pending && '提示词已复制，请粘贴后确认生成'].filter(Boolean).join(' · '),
        tone: ok ? 'success' : 'error'})
    } catch (error) {
      if (button.isConnected) setMessage(String(error))
      pushToast({title:'豆包参数未设置完成',body:String(error),tone:'error'})
    } finally { setBusy(false) }
  }

  return <div className="paint-model-column">
    <span className="paint-model-label">豆包 · {video ? '视频' : '图片'}{quota ? ' · 剩余 ' + quota : ' · 额度以账号为准'}</span>
    <div className="doubao-options nowheel">
      <select aria-label="豆包模型" disabled={busy} value={model?.name ?? ''} onChange={e => select(e.target.value)}>
        {!model && <option value="">暂无可用模型</option>}
        {models.map(m => <option key={m.name} value={m.name} disabled={m.locked}>
          {m.name}{m.locked ? ' · 需升级' : m.cost && /^\d+$/.test(m.cost) ? ' · ' + m.cost + '倍消耗' : ''}
        </option>)}
      </select>
      <div role="group" aria-label="豆包比例">
        {choices.map(r => <button key={r} type="button" disabled={busy} aria-pressed={r === size} onClick={() => setRatio(r)}>{r}</button>)}
      </div>
      {video && <label>时长 <input type="range" aria-label="豆包时长" disabled={busy} min={4} max={15} step={1} value={seconds}
        onChange={e => setSeconds(e.target.valueAsNumber)} />{seconds}s</label>}
      {video && <button type="button" className="doubao-open" disabled={busy || !model || !!pending || (!!quota && parseInt(quota) === 0)}
        onClick={event => void prepare(event.currentTarget)}>
        {busy ? '正在设置…' : prompt ? '复制提示词并打开豆包' : '打开豆包'}
      </button>}
      <small role="status">{message || (pending ? '请先运行上游「' + pending + '」' :
        !video ? '点击画布生成按钮，自动上传参考图、生成并回传原图。' : '参考图需手动上传，请在豆包确认参数后生成。')}</small>
    </div>
  </div>
}
