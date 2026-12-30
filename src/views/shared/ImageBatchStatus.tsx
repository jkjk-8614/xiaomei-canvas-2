import { useState } from 'react'
import { api } from '../../api'
import { useWorkbench } from '../../store'
import type { Task } from '../../types'

export function ImageBatchStatus({ task }: { task: Task }) {
  const [pending, setPending] = useState(false)
  const http = useWorkbench(s => s.providers.some(p => p.id === task.providerId && p.transport === 'http'))
  const total = Math.min(16, task.params?.n ?? 1)
  const count = task.resultPaths.length
  if (!count || total < 2 || task.kind === 'video') return null
  const missing = total - count
  const canFill = missing > 0 && http && task.status === 'succeeded'
    && !task.params.canvasExpansion && !task.params.canvasSmartEdit
  async function fill() {
    if (pending || !window.confirm(`已生成 ${count}/${total} 张。将按原参数逐张补生成 ${missing} 张，可能产生额外费用。确认继续吗？`)) return
    setPending(true)
    const store = useWorkbench.getState()
    try {
      const queued = await api.supplementTask(task.id, missing)
      store.trackSubmittedTask(queued)
      await store.refreshTasks()
    } catch (error) {
      store.pushToast({ title: '补图请求异常，请刷新历史记录核对进度', body: String(error), tone: 'error' })
    } finally {
      setPending(false)
    }
  }
  return <div className="image-batch-status" role="status">
    已生成 {count}/{total} 张
    {canFill && <button type="button" className="nodrag nopan" disabled={pending}
      onClick={e => { e.stopPropagation(); void fill() }}>补齐 {missing} 张</button>}
  </div>
}
