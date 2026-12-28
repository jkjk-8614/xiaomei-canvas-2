import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useReactFlow, type Rect } from '@xyflow/react'
import { api } from '../../../api'
import type { Task } from '../../../types'
import type { BatchScreenItem } from './CanvasBatchOverview'

export function useBatchResults({ items, tasks, isSku, locked, onStitched }: {
  items: BatchScreenItem[]
  tasks: Task[]
  isSku: boolean
  locked: boolean
  onStitched?: (path: string, placement?: Rect) => void
}) {
  const flow = useReactFlow()
  const panel = useRef<HTMLElement>(null)
  const [busyAction, setBusyAction] = useState<'download' | 'stitch' | null>(null)
  const [actionError, setActionError] = useState('')
  const [actionNotice, setActionNotice] = useState('')

  const entries = items.map((item, index) => {
    const task = item.taskId ? tasks.find(candidate => candidate.id === item.taskId) : undefined
    const status = task?.status
    const resultPath = task?.status === 'succeeded' ? task.resultPaths[0] : undefined
    const isWorking = status === 'queued' || status === 'running'
    return { item, index, task, resultPath, status, isWorking }
  })

  const completed = entries.flatMap(({ resultPath, index, item }) => resultPath ? [{
    path: resultPath,
    number: index + 1,
    title: item.headline.trim() || item.detail?.scene || '',
  }] : [])
  const completedPaths = completed.map(entry => entry.path)
  const unfinished = entries.flatMap(({ index, resultPath }) => resultPath ? [] : [index + 1])
  const doneCount = completedPaths.length
  const totalCount = items.length
  const canDownload = doneCount > 0 && !busyAction
  const canStitch = Boolean(onStitched) && !isSku && totalCount >= 2 && unfinished.length === 0 && !locked && !busyAction
  const stitchHint = totalCount < 2
    ? '至少需要两屏才能拼接长图'
    : unfinished.length ? `第 ${unfinished.join('、')} 屏尚未完成，请先生成或重试` : '可将全部分屏按顺序拼接为长图'

  async function handleDownloadAll() {
    if (!completedPaths.length) return
    setBusyAction('download')
    setActionError('')
    setActionNotice('')
    try {
      const screens = isSku ? undefined : completed.map(({ number, title }) => ({ number, title }))
      const saved = await api.saveCanvasFiles(completedPaths, screens)
      if (saved > 0) setActionNotice(`已保存 ${saved} 张结果图`)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusyAction(null)
    }
  }

  async function handleStitch() {
    if (!onStitched || !canStitch) return
    setBusyAction('stitch')
    setActionError('')
    setActionNotice('')
    try {
      const path = await api.editCanvasImage({ operation: 'stitch_vertical', sources: completedPaths })
      const dimensions = await api.canvasImageSize(path).catch(() => null)
      // 完成提示会撑高自动布局的总览，等面板恢复最终布局再量取右上角和高度。
      flushSync(() => {
        setBusyAction(null)
        setActionNotice('已生成详情长图并投放到画布右侧')
      })
      const bounds = panel.current?.getBoundingClientRect()
      if (!bounds?.height || !dimensions || dimensions[0] <= 0 || dimensions[1] <= 0) {
        onStitched(path)
        return
      }
      const anchor = flow.screenToFlowPosition({ x: bounds.right, y: bounds.top }, { snapToGrid: false })
      const height = bounds.height / flow.getZoom()
      onStitched(path, { ...anchor, height, width: height * dimensions[0] / dimensions[1] })
    } catch (error) {
      setActionNotice('')
      setActionError(error instanceof Error ? error.message : String(error))
      setBusyAction(null)
    }
  }
  return {
    panel, entries, completedPaths, doneCount, totalCount, canDownload, canStitch, stitchHint,
    busyAction, actionError, actionNotice, handleDownloadAll, handleStitch,
  }
}
