import { useRef, type ReactNode } from 'react'
import type { Camera } from '../graph/canvasNodeData'
import './ImageDirection.css'

type Props = { camera: Camera; change: (value: Camera) => void }

export function CameraTarget({ camera, change }: Props) {
  return <div className="xm-direction-tabs">{(['subject', 'camera'] as const).map(target =>
    <button type="button" key={target} aria-pressed={(camera.target ?? 'camera') === target}
      onClick={() => change({ ...camera, target })}>{target === 'subject' ? '主体' : '摄像头'}</button>)}</div>
}

const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, Math.round(value)))

export function AngleCube({ camera, change, reset, children }: Props & { reset?: () => void; children: ReactNode }) {
  const drag = useRef<{ x: number; y: number; yaw: number; pitch: number; id: number } | null>(null)
  const { yaw, pitch, roll, distance, fov } = camera
  const sign = camera.target === 'subject' ? 1 : -1
  const scale = Math.max(.45, Math.min(1.15, .95 * 6.5 / distance * 50 / fov))
  return <div className="xm-angle-preview" aria-label="拖拽方块调整角度"
    onWheel={e => change({ ...camera, distance: Math.max(1.4, Math.min(18, Math.round((distance + Math.sign(e.deltaY) * .4) * 10) / 10)) })}
    onPointerDown={e => {
      if (e.button || !e.isPrimary) return
      e.currentTarget.setPointerCapture(e.pointerId)
      drag.current = { x: e.clientX, y: e.clientY, yaw, pitch, id: e.pointerId }
    }}
    onPointerMove={e => {
      const d = drag.current
      if (d?.id !== e.pointerId) return
      change({ ...camera, yaw: clamp(d.yaw + e.clientX - d.x, 180), pitch: clamp(d.pitch + e.clientY - d.y, 85) })
    }}
    onLostPointerCapture={() => { drag.current = null }}>
    <div className="xm-angle-cube" style={{ transform: 'scale(' + scale + ') rotateZ(' + roll + 'deg) rotateX(' + (-pitch * sign) + 'deg) rotateY(' + (yaw * sign) + 'deg)' }}>
      {['Y(0deg)','Y(90deg)','Y(180deg)','Y(-90deg)','X(90deg)','X(-90deg)'].map((face,i) =>
        <span key={face} style={{ transform: 'rotate' + face + ' translateZ(41px)' }}>
          {i === 0 && children ? children : ['正','右','背','左','顶','底'][i]}
        </span>)}
    </div>
    {reset && <button type="button" onPointerDown={e => e.stopPropagation()} onClick={reset}>↺ 重置</button>}
  </div>
}
