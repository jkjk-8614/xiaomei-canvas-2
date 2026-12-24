import { useRef, useState, type ReactNode } from 'react'
import { changeSettings, classicControls, currentControls, hasCustomTone, previewTone, toggleNavPref, tones, uploadTone, useNavSettings, useSettings } from '../globalSettings'

function Row({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return <div className="gs-row" role="group" aria-label={title}>
    <div>{title}<small>{hint}</small></div><div className="gs-actions">{children}</div>
  </div>
}

function Toggle({ title, checked, change }: { title: string; checked: boolean; change: () => void }) {
  return <button type="button" className="gs-switch" role="switch" aria-label={title} aria-checked={checked} onClick={change} />
}

function Range({ title, value, min, max, step = 1, unit = 'px', change, preview }: {
  title: string; value: number; min: number; max: number; step?: number; unit?: string
  change: (n: number) => void; preview?: () => void
}) {
  return <label className="gs-range"><span>{title}</span><output>{value}{unit}</output>
    <input type="range" min={min} max={max} step={step} value={value} aria-label={title}
      onChange={e => change(e.target.valueAsNumber)} onPointerUp={preview} onKeyUp={preview} />
  </label>
}

function Choices({ items, current, choose }: { items: string[]; current: string; choose: (s: string) => void }) {
  return items.map(item => <button key={item} type="button" aria-pressed={current === item} onClick={() => choose(item)}>{item}</button>)
}

export function InteractionSettings() {
  const p = useSettings()
  function option(key: keyof typeof currentControls, title: string, hint: string, labels?: [string, string]) {
    const change = (value: boolean) => changeSettings({ scheme: '自定义', [key]: value })
    return <Row title={title} hint={hint}>{labels
      ? <Choices items={labels} current={labels[Number(p[key])]} choose={s => change(s === labels[1])} />
      : <Toggle title={title} checked={p[key]} change={() => change(!p[key])} />}</Row>
  }
  return <>
    <Row title="交互方案" hint="当前画布用左键平移、滚轮缩放。经典方案用左键框选、滚轮平移。单独修改任一项会切换到自定义。">
      <Choices items={['当前画布', '经典', '自定义']} current={p.scheme} choose={scheme =>
        changeSettings({ ...(scheme === '经典' ? classicControls : scheme === '当前画布' ? currentControls : {}), scheme })} />
    </Row>
    {option('box', '空白左键拖动', '在画布空白处按住鼠标左键拖动。', ['平移画布', '框选'])}
    {option('ctrlBox', 'Ctrl / ⌘ 框选', '左键平移时，按住 Ctrl 或 ⌘ 拖动可框选节点。')}
    {option('wheelPan', '滚轮', '输入框和列表内仍可独立滚动。', ['缩放', '平移'])}
    {option('ctrlZoom', 'Ctrl / ⌘ 滚轮缩放', '滚轮平移时，按住 Ctrl 或 ⌘ 可围绕指针缩放。')}
    {option('shiftPan', 'Shift 横向平移', '滚轮平移时，按住 Shift 可左右移动。')}
    {option('rightPan', '右键拖动', '在节点或空白处拖动可平移，轻点仍打开右键菜单。', ['仅右键', '拖动平移'])}
    {option('spacePan', '空格', '按住空格再用左键拖动画布，或用空格控制选中视频。', ['播放', '临时平移'])}
  </>
}

type NotificationKind = 'all' | 'image' | 'video'
export function CanvasSettings({ notifications, notify, kind, selectKind }: {
  notifications: boolean; notify: () => void; kind: NotificationKind; selectKind: (kind: NotificationKind) => void
}) {
  const p = useSettings()
  const nav = useNavSettings()
  return <>
    <Row title="任务完成系统通知" hint="图片或视频生成成功时发送 Windows 通知。">
      <Toggle title="任务完成系统通知" checked={notifications} change={notify} />
    </Row>
    {notifications && <Row title="通知类型" hint="通知中会显示模型、生成数量和耗时。">
      <Choices items={['全部', '图片', '视频']} current={{ all: '全部', image: '图片', video: '视频' }[kind]}
        choose={s => selectKind(s === '视频' ? 'video' : s === '图片' ? 'image' : 'all')} />
    </Row>}
    <Row title="生成历史样式" hint="历史侧栏可显示双列缩略图或单列大图。">
      <Choices items={['新版画廊', '旧版卡片']} current={p.cards ? '旧版卡片' : '新版画廊'} choose={s => changeSettings({ cards: s === '旧版卡片' })} />
    </Row>
    <Row title="简约提示词参数" hint="将绘画和视频的生成参数收进「…」，点击展开。">
      <Toggle title="简约提示词参数" checked={p.compact} change={() => changeSettings({ compact: !p.compact })} />
    </Row>
    {([
      ['followDownstream', '跟随', '拖动单个节点时，下游节点一起移动。'],
      ['alignGuides', '对齐辅助线', '拖动时显示参考线并吸附到相邻节点。'],
      ['snapGrid', '网格吸附', '按网格间距对齐节点位置。'],
      ['autoAvoid', '自动避让', '放置新节点时尽量避开已有节点。'],
      ['showMap', '小地图', '在画布中显示缩略导航。'],
    ] as const).map(([key, title, hint]) => <Row key={key} title={title} hint={hint}>
      <Toggle title={title} checked={nav[key]} change={() => toggleNavPref(key)} />
    </Row>)}
  </>
}

export function GridSettings({ dots }: { dots: boolean }) {
  const { gap, dot } = useSettings()
  return <>
    <Range title="网格间隙" min={8} max={80} value={gap} change={gap => changeSettings({ gap })} />
    {dots && <Range title="网格点" min={0.5} max={3} step={0.1} value={dot} change={dot => changeSettings({ dot })} />}
  </>
}

export function SoundSettings() {
  const p = useSettings()
  const input = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  function run(action: Promise<void>) {
    setError('')
    void action.catch(e => setError(e instanceof Error ? e.message : '播放失败，请检查音频。'))
  }
  return <>
    <Row title="完成提示音" hint="同时完成多个任务只响一次。打开项目和读取历史不会响。">
      <Toggle title="完成提示音" checked={p.success} change={() => changeSettings({ success: !p.success })} />
    </Row>
    <Row title="音色" hint="点击音色即可试听并选用。">
      {(Object.keys(tones) as (keyof typeof tones)[]).map(tone => <button key={tone} aria-pressed={tone === p.tone}
        onClick={() => { changeSettings({ tone }); run(previewTone()) }}>{tones[tone]}</button>)}
    </Row>
    <Row title="自定义音频" hint="上传 1 MB 以内的 MP3、WAV 或 OGG 文件后自动选用。">
      {hasCustomTone() && <button aria-pressed={p.tone === 'custom'} onClick={() => { changeSettings({ tone: 'custom' }); run(previewTone()) }}>自定义</button>}
      <button onClick={() => input.current?.click()}>上传</button>
      <input hidden type="file" ref={input} accept=".mp3,.wav,.ogg" onChange={e => {
        const file = e.target.files?.[0]
        if (file) run(uploadTone(file))
        e.target.value = ''
      }} />
    </Row>
    {error && <p role="alert">{error}</p>}
    <Range title="音量" min={0} max={100} unit="%" value={p.volume} change={volume => changeSettings({ volume })} preview={() => run(previewTone())} />
    <Row title="失败提示音" hint="任务失败时播放下行提示音，取消任务时保持静音。">
      <button onClick={() => run(previewTone('fail'))}>试听</button>
      <Toggle title="失败提示音" checked={p.failure} change={() => changeSettings({ failure: !p.failure })} />
    </Row>
    <Row title="仅在后台时提示" hint="窗口在前台且获得焦点时静音，切换到其他应用后才提醒。">
      <Toggle title="仅在后台时提示" checked={p.backgroundOnly} change={() => changeSettings({ backgroundOnly: !p.backgroundOnly })} />
    </Row>
  </>
}
