import { useEffect, useState } from 'react'
import { splitStreamingThinkContent } from '../chat/canvasChatUtils'

export type DirectorJob = {
  cancel: () => void
  id?: string
  started: number
  output: string
  thinking: boolean
  unlisten?: () => void
}

export function DirectorProgress({ job, phase }: { job: DirectorJob; phase: string }) {
  const [snapshot, setSnapshot] = useState({ elapsed: 0, output: '', thinking: false })
  useEffect(() => {
    function refresh() {
      setSnapshot({
        elapsed: Math.floor((performance.now() - job.started) / 1000),
        output: job.output,
        thinking: job.thinking,
      })
    }
    refresh()
    const timer = window.setInterval(refresh, 500)
    return () => window.clearInterval(timer)
  }, [job])
  const { elapsed, output, thinking } = snapshot
  const time = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0')
  const { content, thinkingActive } = splitStreamingThinkContent(output)
  const shots = content.match(/(?<!\\)"visual"\s*:\s*"/g)?.length ?? 0
  const status = phase !== '正在拆镜…' ? phase
    : shots ? '正在拆镜 · 已识别 ' + shots + ' 镜'
    : content.trim() ? '正在接收分镜 · ' + content.length + ' 字符'
    : thinking || thinkingActive ? '模型思考中…' : '等待模型返回分镜…'
  return <span className="mt-ai-progress">
    <progress aria-label="拆镜进行中" />
    <span role="status">{status}</span>
    <time>已用 {time}</time>
  </span>
}
