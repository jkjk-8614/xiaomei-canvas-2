import { useRef, useState } from 'react'
import { lamp, presets, relightPrompt, vector, type Lamp, type Lighting } from './relighting'
import { tint, useRelightPreview } from './useRelightPreview'
import './RelightPanel.css'

const directions = { 左侧: [-90,0], 顶部: [0,90], 右侧: [90,0], 前方: [0,0], 底部: [0,-90], 后方: [180,0] }
const radius = 94
function rotate(x: number, y: number, angle: number) {
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)]
}

function Globe({ lamps, selected, temperature, url, select, move }: {
  lamps: Lamp[]; selected: number; temperature: number; url?: string
  select: (index: number) => void; move: (patch: Partial<Lamp>) => void
}) {
  const [front, setFront] = useState(false)
  const drag = useRef<{ pointer: number; hemisphere: number } | null>(null)
  const turn = front ? 0 : .64, tilt = front ? 0 : .38
  const points = lamps.map(({ yaw, pitch, color, power, soft }, index) => {
    const [x,y,z] = vector(yaw, pitch)
    const [u,d] = rotate(x,z,turn)
    const [v,depth] = rotate(y,d,tilt)
    const fill = 'rgb(' + tint(color, temperature).map(n => Math.round(n * 255)).join(',') + ')'
    return { x: u * radius, y: -v * radius, depth, fill, power, soft, index }
  }).sort((a,b) => a.depth - b.depth)
  const beams = (near: boolean) => points.filter(p => (p.depth >= 0) === near).map(p =>
    <g key={p.index} transform={'rotate(' + Math.atan2(p.y,p.x) * 180 / Math.PI + ')'}>
      <path d={'M' + Math.hypot(p.x,p.y) + ' 0 L0 -' + (p.soft ? 25 : 11) + ' V' + (p.soft ? 25 : 11) + 'Z'}
        fill={p.fill} opacity={p.power / 350} />
    </g>)
  return <div className="xm-globe">
    <div>{['透视','正面'].map((label,i) => <button key={label} type="button" aria-pressed={front === !!i} onClick={() => setFront(!!i)}>{label}</button>)}</div>
    <svg viewBox="-112 -112 224 224" aria-label="拖动光源调整灯位"
      onPointerDown={e => {
        if (e.button || !e.isPrimary) return
        const index = Number((e.target as Element).getAttribute('data-light') ?? selected)
        select(index)
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { pointer: e.pointerId, hemisphere: points.find(p => p.index === index)!.depth < 0 ? -1 : 1 }
      }}
      onLostPointerCapture={() => { drag.current = null }}
      onPointerMove={e => {
        if (drag.current?.pointer !== e.pointerId) return
        const matrix = e.currentTarget.getScreenCTM()
        if (!matrix) return
        const p = new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse())
        const scale = Math.max(radius, Math.hypot(p.x,p.y))
        const depth = drag.current.hemisphere * Math.sqrt(Math.max(0, 1 - (p.x ** 2 + p.y ** 2) / scale ** 2))
        const [y,d] = rotate(-p.y / scale, depth, -tilt)
        const [x,z] = rotate(p.x / scale, d, -turn)
        move({ yaw: Math.round(Math.atan2(x,z) * 180 / Math.PI), pitch: Math.round(Math.atan2(y, Math.hypot(x,z)) * 180 / Math.PI) })
      }}>
      <g stroke="#ffffff26" fill="none">
        <circle r={radius} fill="#ffffff09" />
        <ellipse rx={radius} ry={front ? 0 : 35} />
        <ellipse rx={front ? 0 : 56} ry={radius} />
      </g>
      {beams(false)}
      <g transform={front ? '' : 'matrix(.74 .22 0 .94 0 0)'}>
        {url ? <image href={url} x="-34" y="-40" width="68" height="80" /> : <rect x="-23" y="-33" width="46" height="66" fill="#888" />}
      </g>
      {beams(true)}
      {points.map(p => <circle key={p.index} cx={p.x} cy={p.y} r={7 + 2 * p.depth} data-light={p.index}
        fill={p.fill} stroke={selected === p.index ? '#ffb448' : '#19191a'} strokeWidth="2">
        <title>{lamps[p.index].name}</title></circle>)}
    </svg>
    <span>{lamps[selected].name} · 拖动灯位</span>
  </div>
}

function Slider({ label, value, min, max, unit, change }: {
  label: string; value: number; min: number; max: number; unit: string; change: (value: number) => void
}) {
  return <label>{label}<input type="range" aria-label={label} min={min} max={max} step={unit === 'K' ? 100 : 1}
    value={value} onChange={e => change(e.target.valueAsNumber)} /><output>{value}{unit}</output></label>
}

export function RelightPanel({ id, path, url, edit, lighting, lightingPreset, patch }: {
  id: string; path: string; url?: string; edit?: (prompt: string) => void
  lighting?: Lighting; lightingPreset?: string; patch?: (settings: import('./imageAdjustments').AdjustmentSettings) => void
}) {
  const scene = lighting ?? presets.三点布光
  const preset = lightingPreset ?? '三点布光'
  const [lampIndex, select] = useState(0)
  const selected = Math.min(lampIndex, scene.lamps.length - 1)
  const [original, compare] = useState(false)
  const previewUrl = useRelightPreview(id, path, scene, original)
  const { lamps, brightness, temperature } = scene
  const active = lamps[selected]
  const rim = lamps.findIndex(l => l.name === '轮廓光')
  function apply(name: string, next: Lighting) {
    patch?.({ lighting: next, lightingPreset: name })
    select(0)
    compare(false)
  }
  function update(change: Partial<Lighting>, index = selected) {
    patch?.({ lighting: { ...scene, ...change }, lightingPreset: '' })
    select(index)
    compare(false)
  }
  const change = (patch: Partial<Lamp>) => update({ lamps: lamps.map((l,i) => i === selected ? { ...l, ...patch } : l) })
  const remove = (index: number) => update({ lamps: lamps.filter((_,i) => i !== index) }, 0)
  const add = (light: Lamp) => update({ lamps: [...lamps, light] }, lamps.length)
  const next = [1,2,3,4,5,6].find(n => !lamps.some(l => l.name === '灯光' + n))
  return <>
    <div className="xm-light">
      <Globe lamps={lamps} selected={selected} temperature={temperature} url={previewUrl || url} select={select} move={change} />
      <section>
        <strong>全局</strong>
        <Slider label="亮度" min={0} max={100} unit="%" value={brightness} change={brightness => update({ brightness })} />
        <Slider label="色温" min={2000} max={10000} unit="K" value={temperature} change={temperature => update({ temperature })} />
        <strong>{active.name}</strong>
        <div className="xm-light-grid">{Object.entries(directions).map(([label,[yaw,pitch]]) =>
          <button type="button" key={label} aria-pressed={active.yaw === yaw && active.pitch === pitch} onClick={() => change({ yaw, pitch })}>{label}</button>)}</div>
        <Slider label="方位" min={-180} max={180} unit="°" value={active.yaw} change={yaw => change({ yaw })} />
        <Slider label="仰角" min={-90} max={90} unit="°" value={active.pitch} change={pitch => change({ pitch })} />
        <label>轮廓光<input type="checkbox" checked={rim >= 0} disabled={rim < 0 && lamps.length >= 6}
          onChange={() => rim >= 0 ? remove(rim) : add(lamp('轮廓光', 145, 30, 65, false, '#cbe6ff'))} /></label>
      </section>
      <section>
        <strong>布光预设</strong>
        <div className="xm-light-grid">{Object.entries(presets).map(([name,data]) =>
          <button type="button" key={name} aria-pressed={preset === name} onClick={() => apply(name,data)}>{name}</button>)}</div>
        <div className="xm-light-row"><strong>灯光</strong>
          <button type="button" disabled={!selected} onClick={() => remove(selected)}>删除</button>
          <button type="button" aria-label="添加灯光" disabled={lamps.length >= 6} onClick={() => add(lamp('灯光' + next, 60 * (next ?? 1) - 180, -25, 40))}>＋</button></div>
        <div className="xm-light-grid">{lamps.map((l,i) => <button key={l.name} type="button" aria-pressed={selected === i} onClick={() => select(i)}>
          <i style={{ background: l.color }} />{l.name}</button>)}</div>
        <div className="xm-light-row">光质{['硬光','柔光'].map((name,i) => <button type="button" key={name} aria-pressed={active.soft === !!i} onClick={() => change({ soft: !!i })}>{name}</button>)}
          <input aria-label="灯光颜色" type="color" value={active.color} onChange={e => change({ color: e.target.value })} /></div>
        <Slider label="强度" min={0} max={100} unit="%" value={active.power} change={power => change({ power })} />
      </section>
    </div>
    <footer><small>{previewUrl ? '本地预览仅供参考' : '预览不可用，仍可设置灯光'}</small>
      <button type="button" onClick={() => apply('三点布光', presets.三点布光)}>重置</button>
      <button type="button" disabled={!previewUrl} onClick={() => compare(!original)}>{original ? '返回预览' : '查看原图'}</button>
      <button type="button" onClick={() => edit?.(relightPrompt(scene,preset))}>进入智能改图</button></footer>
  </>
}
