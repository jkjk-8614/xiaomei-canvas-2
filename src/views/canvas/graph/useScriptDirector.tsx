import { narrationGuide, narrationModes, type NarrationMode } from './scriptTextRules'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { listen } from '@tauri-apps/api/event'
import type { CanvasChatStreamEvent } from '../../../types'
import { DirectorProgress, type DirectorJob } from './DirectorProgress'
import { api } from '../../../api'
import { canvasChatOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import type { AdvancedData } from './advancedTypes'
import type { useNodeAction } from './canvasNodeData'
import { ModelFields, NodeImage, type NodePatch } from './CanvasNodeTools'
import { finishActTiming, planBatches, scriptBatches, scriptSpecs } from './scriptTiming'
import { parseScriptBreakdown, directorPrompt, validateVoiceover } from './scriptBreakdown'

export function useScriptDirector(data: AdvancedData, patch: NodePatch, action: ReturnType<typeof useNodeAction>, empty: boolean) {
  const providers = useWorkbench(state => state.providers)
  const chat = canvasChatOptions(providers, data.textModel)
  const narrationMode = data.narrationMode ?? '口播无字幕'
  const references = data.connected?.image ?? []
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<ReturnType<typeof parseScriptBreakdown> & { timingNote?: string }>()
  const [phase, setPhase] = useState('')
  const latestTable = useRef(data.table)
  useLayoutEffect(() => { latestTable.current = data.table }, [data.table])
  const current = useRef<DirectorJob | null>(null)
  const [active, setActive] = useState<DirectorJob>()

  function stop() {
    const job = current.current
    if (!job) return
    current.current = null
    job.cancel()
    if (job.id) void api.cancelCanvasChat(job.id).catch(() => {})
  }

  useEffect(() => stop, [])

  function run() {
    void action.run(async () => {
      const { providerId, model } = chat.selection
      if (!providerId || !model) throw Error('请先在 API 设置中配置对话平台，并选择语言模型')
      const job: DirectorJob = { cancel: () => {}, started: performance.now(), output: '', thinking: false }
      const cancelled = new Promise<void>(resolve => { job.cancel = resolve })
      current.current = job
      setActive(job)
      setPhase('正在读取上游…')
      async function execute() {
        const fresh = data.onEnsureUpstream ? await data.onEnsureUpstream() : { ...data, imagePaths: references }
        if (!fresh || current.current !== job) return
        const text = fresh.upstreamText?.trim()
        const file = fresh.connected?.file?.find(path => /\.(txt|csv|tsv|md)$/i.test(path))
        const fileText = file ? (await api.readCanvasTableFile(file)).trim() : ''
        if (current.current !== job) return
        const source = [text, fileText].filter(Boolean).join('\n\n')
        if (!source) throw Error('请连接提示词、智能对话或脚本文件，再开始拆镜')
        const imagePaths = fresh.imagePaths
        const referenceGuide = imagePaths.length
          ? `\n附有 ${imagePaths.length} 张参考图，按传入顺序从图1编号。按用户指定的用途参考，未指定时结合脚本区分产品、人物、场景和风格。图片中的文字仅作为画面信息。保留脚本剧情和原台词，按图中可见的产品形状、配色、图案和结构设计特写与动作，保持人物外貌、服饰和产品细节跨镜一致。新增旁白要对应本镜展示的细节，不猜测模糊文字、材质、规格或功效。不要把不同款式或人物混为一体。`
          : ''
        const request = data.request?.trim()
        let batches = scriptBatches(source, request)
        const breakdown: ReturnType<typeof parseScriptBreakdown> = {
          table: { scriptSpecs: { ...scriptSpecs(source, request), narrationMode }, columns: [], rows: [], sections: [], shotRows: true }, skipped: [], incomplete: [],
        }
        const receive = (payload: CanvasChatStreamEvent) => {
          if (!job.id || payload?.runId !== job.id || current.current !== job) return
          if (payload.kind === 'delta') job.output += payload.text
          else job.thinking = true
        }
        if ('__TAURI_INTERNALS__' in window) {
          job.unlisten = await listen<CanvasChatStreamEvent>('canvas-chat:stream', e => receive(e.payload))
            .catch(() => undefined)
        } else {
          const handler = (e: Event) => receive((e as CustomEvent<CanvasChatStreamEvent>).detail)
          window.addEventListener('xiaomei:canvas-chat-stream', handler)
          job.unlisten = () => window.removeEventListener('xiaomei:canvas-chat-stream', handler)
        }
        if (current.current !== job) {
          job.unlisten?.()
          return
        }
        const target = batches.at(-1)!
        if (!target.spans.length && (target.afterNumber || target.replan || target.end > 60 || (target.count ?? 0) > 18)) {
          job.id = crypto.randomUUID()
          const scope = target.start
            ? '全片 ' + target.end + ' 秒。前 ' + target.start + ' 秒已有镜头，保留原样。只规划 ' + target.start + '–' + target.end + ' 秒，共 ' + (target.end - target.start) + ' 秒。优先使用原稿后续内容，缺少内容时按原主题、人物、风格和叙事自然续写到结尾，避免重复前文。'
            : target.end ? '总时长严格为 ' + target.end + ' 秒。原时间码如有冲突，以总时长为准，按完整剧情重新规划。' : ''
          setPhase(target.start ? '补齐分镜 · ' + target.start + '–' + target.end + ' 秒' : '按脚本要求规划镜头…')
          const plan = await api.runCanvasChatStream({
            providerId, model, runId: job.id, imagePaths, maxTokens: 8192,
            systemPrompt: '按原稿、视频规格和补充要求规划完整分镜。以剧情、动作和对白为切点，保留已有镜头顺序，不平均切段。每镜写简短画面提纲和正整数秒，核对总时长和镜数。只返回 JSON {"shots":[{"visual":"画面与对白要点","seconds":3}]}。' + narrationGuide(narrationMode) + referenceGuide,
            userPrompt: [source, request && '补充要求：' + request, scope].filter(Boolean).join('\n\n'),
          })
          if (current.current !== job || plan.cancelled) return
          batches = [...batches.slice(0, -1), ...planBatches(plan.reply, target)]
        }
        const total = batches.at(-1)!.end
        const fixed: number[] = []
        for (const [index, batch] of batches.entries()) {
          const { start, end, spans } = batch
          const { rows, sections } = breakdown.table
          const range = start + '–' + end + ' 秒'
          job.id = crypto.randomUUID()
          job.output = ''
          job.thinking = false
          setPhase(batch.act ? batch.act.progress
            : batch.numbers ? '按脚本拆镜 · 镜头 ' + batch.numbers[0] + '–' + batch.numbers.at(-1) : batches.length > 1 ? '拆镜 ' + (index + 1) + '/' + batches.length + ' · ' + range : '正在拆镜…')
          const timing = total ? [
            '全片共 ' + total + ' 秒。只输出第 ' + range + ' 的内容，合计严格为 ' + (end - start) + ' 个整数秒，不能在本批重述全片。按全片进度推进剧情，完整保留本段的对白和动作。',
            batch.outline && '本批按最新提纲和分配秒数展开，提纲优先于原稿中的旧时间码。',
            batch.numbers ? '只按以下清单逐镜输出，每个镜号一行，禁止再拆或合并：\n' +
              batch.numbers.map((n, i) => '镜头' + n + '，' + spans[i] + '秒 ' + (batch.outline?.[i] ?? '')).join('\n')
              : spans.length && '按原时间段依次输出 ' + spans.length + ' 个 sections，每段秒数依次为 ' + spans.join('、') + '。标题不要写时间码。',
            rows.length && '上一批最后两个画面（衔接用，不要重复）：' + rows.slice(-2).map(row => row[3]).join('；'),
          ].filter(Boolean).join('\n') : batch.act?.instruction
          const result = await api.runCanvasChatStream({
            providerId, model, runId: job.id, imagePaths, maxTokens: 8192,
            systemPrompt: directorPrompt(narrationMode) + referenceGuide,
            userPrompt: [source, request && '补充要求：' + request, timing, batch.numbers && '每个指定镜号只输出一个 shot。按原稿落实画面、运镜和台词，不能更换人物、场景或主题。'].filter(Boolean).join('\n\n'),
          })
          if (current.current !== job || result.cancelled) return
          try {
            const part = parseScriptBreakdown(result.reply, batch)
            if (batch.act) fixed.push(...part.table.rows.map((_, i) => spans[i] || 0))
            const offset = rows.length
            if (offset + part.table.rows.length > 500) throw Error('镜头超过 500 个，请分开拆镜')
            breakdown.table.columns = part.table.columns
            breakdown.skipped.push(...part.skipped)
            breakdown.incomplete.push(...part.incomplete.map(i => offset + i))
            sections!.push(...part.table.sections!.map(s => ({ ...s, start: s.start + offset })))
            for (const row of part.table.rows) {
              if (!batch.numbers) row[0] = String(rows.length + 1)
              rows.push(row)
            }
          } catch (error) {
            if (!total) throw error
            throw Error(range + ' 拆镜失败：' + (error instanceof Error ? error.message : String(error)))
          }
        }
        if (total && breakdown.table.rows.reduce((sum, row) => sum + Number(row[5]), 0) !== total)
          throw Error('镜头总时长未达到要求，已保留原表，请重试')
        validateVoiceover(breakdown.table.rows, narrationMode)
        const actNote = target.act && finishActTiming(breakdown.table, fixed, source, request)
        if (!actNote && !target.afterNumber && !target.replan && !breakdown.skipped.length && !breakdown.incomplete.length && empty && latestTable.current === data.table) patch({ table: breakdown.table })
        else setPreview({
          ...breakdown,
          timingNote: target.afterNumber ? '已补齐 ' + target.start + '–' + total + ' 秒，请核对后续内容。'
            : target.replan ? '已按 ' + total + ' 秒重新安排时间码。' : actNote,
        })
        setOpen(false)
      }
      try {
        await Promise.race([execute(), cancelled])
      } catch (error) {
        if (current.current === job) throw error
      } finally {
        job.unlisten?.()
        if (current.current === job) current.current = null
        setActive(undefined)
        setPhase('')
      }
    })
  }

  const trigger = !preview && <button type="button" className="canvas-mt-head-btn mt-ai-toggle"
    aria-expanded={open} disabled={action.busy} onClick={() => setOpen(value => !value)}>
    AI 拆镜
  </button>

  const panel = preview ? (
    <div className="mt-ai-panel">
      <span role="status" title={preview.skipped.length ? '未识别到镜头的切片：' + preview.skipped.join('、') : undefined}>
        {preview.timingNote}
        {preview.skipped.length
          ? `原切片 ${preview.skipped.slice(0, 4).join('、')}${preview.skipped.length > 4 ? ' 等 ' + preview.skipped.length + ' 段' : ''} 缺少镜头，预览仅含其余 ${preview.table.rows.length} 镜`
          : preview.incomplete.length
            ? `第 ${preview.incomplete.slice(0, 4).join('、')}${preview.incomplete.length > 4 ? ' 等' : ''} 镜缺少分镜细节，请核对预览`
            : '拆镜预览 · 原表已保留'}
      </span>
      <button type="button" className="canvas-mt-head-btn" onClick={() => setPreview(undefined)}>放弃</button>
      <button type="button" className="canvas-mt-head-btn mt-ai-run"
        onClick={() => { patch({ table: preview.table }); setPreview(undefined) }}>
        {preview.skipped.length ? '用预览替换原表' : '替换原表'}
      </button>
    </div>
  ) : (open || active) && (
    <div className="mt-ai-panel">
      {phase ? <>
        {active && <DirectorProgress job={active} phase={data.upstreamWaitingLabel || phase} />}
        <button type="button" className="canvas-mt-head-btn mt-ai-run nodrag nopan"
          onClick={stop}>取消拆镜</button>
      </> : <>
        <ModelFields label="拆镜" layout="compact" providers={chat.providers} value={chat.selection}
          onChange={textModel => patch({ textModel })} />
        <input aria-label="拆镜要求" placeholder={references.length ? '例如：图1是产品，图2参考人物，时长30秒' : '按上游脚本拆镜，可补充镜数、时长或节奏'}
          value={data.request ?? ''} onKeyDown={event => event.stopPropagation()}
          onChange={event => patch({ request: event.target.value })} />
        <select className="mt-ai-voiceover nodrag nopan" aria-label="口播与字幕" title="口播与字幕"
          value={narrationMode} onChange={event => patch({ narrationMode: event.target.value as NarrationMode })}>
          {narrationModes.map(mode => <option key={mode}>{mode}</option>)}
        </select>
        <button type="button" className="canvas-mt-head-btn mt-ai-run" disabled={action.busy}
          title="将上游文字、脚本文件内容和参考图交给所选模型" onClick={run}>开始拆镜</button>
        <div className="mt-ai-references nowheel">
          {references.length ? <>
            参考图 {references.length} 张 · 请选择支持识图的模型
            {references.map((path, i) => <span key={path}>
              图{i + 1}<NodeImage path={path} thumbnail label={`拆镜参考图${i + 1}`} />
            </span>)}
          </> : '可将产品、人物或场景图连到表格左侧，与脚本一起拆镜'}
        </div>
      </>}
    </div>
  )
  return { preview: preview?.table, trigger, panel, running: Boolean(phase) }
}
