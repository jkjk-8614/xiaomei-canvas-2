import { ClipRunner } from './WorkshopClipRunner'
import { WorkflowRunners } from '../workflow/useWorkflowRunner'
import type { StoryboardItem } from './storyboard/types'
import type { useStoryboard } from './useStoryboard'
import { approvedFrame, clipPending, clipSource, workshopInput } from './workshopPlan'
import type { VideoModeKey } from './canvasVideoOptions'
import { getActiveItemImagePath } from './storyboard/outputs'

type Controller = ReturnType<typeof useStoryboard>

export function useWorkshopQueue(id: string, c: Controller, mode: VideoModeKey) {
  const { state, draft } = c
  const workers = <WorkflowRunners.Provider value={null}>
    {draft.items.map(row => {
      return clipPending(row) ? <ClipRunner key={row.id} {...{ id, c, row }} /> : null
    })}
  </WorkflowRunners.Provider>
  function submit(rows: StoryboardItem[], chain = false) {
    return c.action('正在检查上游素材…', async run => {
      if (!rows.length) throw Error('没有待生成的视频')
      if (chain && state.movie?.direct) throw Error('参考图直出模式不能提交生图任务')
      if (chain && state.executionMode === 'refined') throw Error('精细模式请先逐张确认，再批量生成视频')
      const strict = !!state.movie?.strictProduct
      if (strict && (chain || rows.some(row => !approvedFrame(state, row)))) throw Error('请先逐镜确认商品首帧')
      const upstream = await c.inputs()
      const { subjects, styles } = upstream
      if (run.stopped) return
      await c.prepare(run, rows.map(row => row.id), mode, styles)
      if (!run.batch) throw Error('镜头节点尚未就绪')
      const batch = run.batch
      const current = () => c.latest.current.modes[state.mode].items
      const missing = rows.filter(row => !getActiveItemImagePath(row)).map(row => row.id)
      const awaitingImages = new Set(chain ? missing : [])
      const queue: StoryboardItem[] = []
      const pending = new Set(rows.map(row => row.id))
      let generating = chain && missing.length > 0
      let error = ''
      let done = 0
      function schedule() {
        const items = current()
        for (const [index, row] of items.entries()) {
          if (!pending.has(row.id) || awaitingImages.has(row.id)) continue
          if (mode === 'keyframes' && awaitingImages.has(items[index + 1]?.id)) continue
          const input = workshopInput(c.latest.current, row, mode, subjects, styles)
          if (!strict && mode === 'keyframes' && (!input.videoKeyframes?.[0] || !input.videoKeyframes[1])) continue
          if (!state.movie?.direct && (mode === 'image' || chain) && !getActiveItemImagePath(row)) continue
          if ((state.movie?.direct || mode === 'auto') && !input.videoReferences?.length) continue
          pending.delete(row.id)
          queue.push(row)
        }
      }
      schedule()
      const images = generating ? c.paint(run, missing, false, id => { awaitingImages.delete(id); schedule() }, upstream)
        .catch(e => { error = String(e) }).finally(() => { generating = false }) : Promise.resolve()
      async function worker() {
        while (!run.stopped && (queue.length || generating)) {
          await c.waitForSlot(run)
          if (run.stopped) return
          const row = queue.shift()
          if (!row) {
            await new Promise(resolve => setTimeout(resolve, 250))
            continue
          }
          const input = workshopInput(c.latest.current, row, mode, subjects, styles)
          c.setProgress('视频已处理 ' + done + ' / ' + rows.length)
          try {
            const resultPath = await batch.video(row.id, input)
            c.change(row.id, { clip: { resultPath, videoStatus: 'SUCCEEDED', source: clipSource(input) } }, false)
          } catch (e) {
            c.change(row.id, { clip: { ...row.clip, videoTask: null, videoStatus: run.stopped ? 'CANCELED' : 'FAILED',
              videoError: e instanceof Error ? e.message : String(e) } }, false)
          }
          done++
        }
      }
      await Promise.all([images, ...Array.from({ length: Math.min(4, Math.max(1, Number(state.movie?.parallel) || 2)) }, worker)])
      if (error) throw Error(error)
      if (pending.size && !run.stopped) throw Error(pending.size + ' 个镜头缺图，已跳过。'
        + (mode === 'keyframes' ? '首尾帧需要当前和下一镜均有图片。' : '请添加参考图或先生成分镜图。'))
    })
  }
  return { workers, submit }
}
