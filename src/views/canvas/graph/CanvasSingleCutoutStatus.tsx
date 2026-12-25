import { useEffect, useState } from 'react'

export function CanvasSingleCutoutStatus({ startedAt, preparing }: { startedAt: number; preparing: boolean }) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [startedAt])
  return <div className="canvas-group-cutout-status canvas-single-cutout-status" role="status">
    <strong><i aria-hidden="true" />{preparing ? '准备本地抠图模型' : '正在去背景'}</strong>
    <small aria-hidden="true">已用时 {seconds} 秒</small>
    <progress aria-label="去背景处理进度" />
  </div>
}
