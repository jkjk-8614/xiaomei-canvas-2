import type { Task } from '../../types'

export function ImageBatchStatus({ task }: { task: Task }) {
  const total = Math.min(16, task.params?.n ?? 1)
  const count = task.resultPaths.length
  if (!count || total < 2 || task.kind === 'video') return null
  return <div className="image-batch-status" role="status">
    已生成 {count}/{total} 张{count < total && task.status === 'succeeded' && ' · 部分完成'}
  </div>
}
