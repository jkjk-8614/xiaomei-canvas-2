import { useWorkflowRunner } from '../workflow/useWorkflowRunner'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, type StoryboardExportFormat } from '../../../api'
import { canvasChatOptions, canvasImageOptions } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import type { AdvancedData } from '../graph/CanvasAdvancedNodes'
import type { NodePatch } from '../graph/CanvasNodeTools'
import { pickDefaultImageModel, paintCapabilities, resolvePaintParams, type PaintRatioKey } from '../paint/canvasPaintParams'
import { productScanPrompt, parseWorkshopSubjectName } from './workshopMentions'
import { workshopVisionError } from './workshopPlan'
import * as M from './canvasStoryboardModel'

type State = M.StoryboardState
type Draft = M.StoryboardModeDraft
type Item = M.StoryboardItem
type Run = { batch?: import('../stage/useWorkshopNodes').WorkshopBatch; controller: AbortController; chatId?: string; stopped: boolean; tasks: Set<string> }
const unique = (paths: string[]) => [...new Set(paths)]
const pause = () => new Promise(resolve => setTimeout(resolve, 1150))
const message = (error: unknown) => error instanceof Error ? error.message : String(error)

export function useStoryboard(nodeId: string, data: AdvancedData, patch: NodePatch) {
  const providers = useWorkbench(store => store.providers)
  const state = useMemo(() => M.normalizeStoryboardState(data.story ?? { mode: 'film', ratio: '16:9', executionMode: 'fast' }), [data.story])
  const { mode } = state
  const draft: Draft = state.modes[mode]
  const chat = canvasChatOptions(providers, state.textModel)
  const visionTarget = [chat.providers.find(p => p.id === chat.selection.providerId)?.name, chat.selection.model].filter(Boolean).join(' / ')
  const image = canvasImageOptions(providers, state.imageModel)
  const provider = image.providers.find(p => p.id === image.selection.providerId)
  const model = pickDefaultImageModel(provider, image.selection.model)
  const caps = paintCapabilities(provider, model)
  const resolutions = caps.isFlow ? (model === 'Nano Banana 3' ? ['1K', '2K'] : ['1K']) : M.STORYBOARD_RESOLUTIONS
  const resolution = resolutions.some(r => r === state.resolution) ? state.resolution : '1K'
  const [progress, setProgress] = useState('')
  const [error, setError] = useState('')
  const running = useRef<Run | null>(null)
  const latest = useRef(state)
  useLayoutEffect(() => { latest.current = state }, [state])
  useEffect(() => () => { if (running.current) running.current.stopped = true }, [])

  function save(fields: Partial<State>, undo = true, extra: Record<string, unknown> = {}) {
    const next = { ...latest.current, ...fields }
    latest.current = next
    const active = next.modes[next.mode]
    patch({ ...extra, story: next, storyImages: M.getOrderedOutputImages(active),
      outputText: active.items.some(i => i.prompt.trim()) ? M.formatStoryboardScriptMarkdown(next) : '',
      taskIds: M.collectStoryboardTaskIds(next) }, undo)
  }
  function update(fields: Partial<Draft>, undo = true) {
    const modes = latest.current.modes
    const previous = modes[mode]
    save({ modes: { ...modes, [mode]: { ...modes[mode], ...fields } } }, undo)
    if (fields.items && mode !== 'film') {
      const images = M.storyboardOutputs(latest.current.modes[mode], previous)
      if (images.length) data.onStoryOutput?.(nodeId, mode, latest.current.ratio, images)
    }
  }
  function change(id: string, fields: Partial<Item>, undo = true) {
    update({ items: latest.current.modes[mode].items.map(i => i.id === id ? { ...i, ...fields } : i) }, undo)
  }
  const automatic = useRef(false)
  useWorkflowRunner(async job=>{
    if (running.current) throw Error('分镜正在运行')
    if (mode === 'film') {
      if (!M.getOrderedOutputImages(draft).length && !draft.items.some(item => item.clip?.resultPath)) {
        throw Error('请先在智能分镜工坊核对镜头与素材并确认生成')
      }
      return
    }
    automatic.current = true
    job.signal.addEventListener('abort',cancel,{once:true})
    try {
      if (!draft.items.some(i=>i.prompt.trim())) await plan()
      job.signal.throwIfAborted()
      const active = latest.current.modes[mode]
      const {targetIds} = M.computePendingItemIds(active,'all',state.skipExisting)
      if (targetIds.length) await generate(targetIds)
      else if (!M.getOrderedOutputImages(active).length) throw Error('没有可生成的分镜')
    } finally {
      automatic.current = false
      job.signal.removeEventListener('abort',cancel)
    }
  })
  function cancel() {
    const run = running.current
    if (!run) return
    run.stopped = true
    run.controller.abort()
    setProgress('正在停止…')
    if (run.chatId) void api.cancelCanvasChat(run.chatId).catch(() => undefined)
    for (const id of run.tasks) void api.cancelTask(id).catch(() => undefined)
  }
  async function action(label: string, work: (run: Run) => Promise<void>) {
    if (running.current) return
    const run: Run = { controller: new AbortController(), stopped: false, tasks: new Set<string>() }
    running.current = run
    setError('')
    setProgress(label)
    try {
      await work(run)
      if (automatic.current && run.stopped) throw Error('分镜生成已停止')
    } catch (e) {
      if (!run.stopped) setError(message(e))
      if (automatic.current) throw e
    } finally {
      run.batch?.release()
      paused.current = false
      setWaiting(false)
      running.current = null
      setProgress('')
    }
  }
  async function inputs() {
    const upstream = await data.onEnsureUpstream?.()
    if (!upstream) throw Error('上游没有完成，请检查输入连线')
    const subjects = upstream.connected.image ?? []
    if (mode === 'film' && (JSON.stringify(subjects) !== JSON.stringify(data.connected.image ?? []) ||
      JSON.stringify(upstream.connected['image:style'] ?? []) !== JSON.stringify(data.connected['image:style'] ?? []))) {
      throw Error('上游素材已更新，请核对后重新确认')
    }
    const styles = unique([...(upstream.connected['image:style'] ?? []), ...state.localStylePaths])
    return { subjects, styles, text: upstream.upstreamText }
  }
  function plan(polish = false) {
    return action('检查上游内容…', async run => {
      const { providerId, model } = chat.selection
      if (!providerId || !model) throw Error('请先在「更多设置」或 API 设置中配好写分镜的对话模型')
      const { subjects, styles, text } = await inputs()
      if (run.stopped) return
      const images = unique([...subjects, ...state.subjects.flatMap(s => s.imagePaths), ...styles])
      const settings = state.modes.grid9.settings
      if (![text, polish ? state.rawDraft : M.getActiveDraftText(state),
        mode === 'ecommerce' && state.modes.ecommerce.settings.confirmedPoints,
        mode === 'grid9' && [settings.startState, settings.endState, settings.motionChange].join(' ')].some(t => t && t.trim())
        && !subjects.length && !state.subjects.some(s => s.imagePaths.length)) throw Error('请先写下你的想法，或添加一张参考图')
      setProgress(polish ? '正在帮你写细想法…' : '正在生成分镜方案…')
      const prompts = polish ? M.buildPolishMessages(state, text) : M.buildPlanMessages(state, text, styles.length)
      run.chatId = crypto.randomUUID()
      const response = await api.runCanvasChatStream({ providerId, model, ...prompts, imagePaths: images, runId: run.chatId })
      if (run.stopped) return
      if (!response.reply.trim()) throw Error('AI 没有返回内容，请重试')
      if (polish) save({ polishedDraft: response.reply.trim(), usePolished: true })
      else {
        const items = M.parseStoryboardPlanResponse(response.reply, mode, draft, state.subjects)
        update({ items, remainingQueueIds: [], awaitingConfirmItemId: null, activeItemId: items[0]?.id, lastPlannedAt: Date.now(),
          videoPickIds: draft.videoPickIds.filter(id => items.some(i => i.id === id)) })
      }
    })
  }

  const paused = useRef(false)
  const [waiting, setWaiting] = useState(false)
  function togglePause() {
    paused.current = !paused.current
    setWaiting(paused.current)
  }
  async function waitForSlot(run: Run) {
    while (paused.current && !run.stopped) await pause()
  }
  async function prepare(run: Run, ids: string[], videoMode: import('./canvasVideoOptions').VideoModeKey, styles: string[]) {
    if (!data.prepareWorkshop) throw Error('画布暂未就绪')
    const snapshot = latest.current
    const selected = new Set(snapshot.modes.film.items.filter(row => ids.includes(row.id)).flatMap(row => row.subjectIds))
    const products = snapshot.subjects.filter(sub => parseWorkshopSubjectName(sub.name).role === '商品')
    const paths = unique(products.filter(sub => selected.has(sub.id)).flatMap(sub => sub.imagePaths))
    const profiles = (snapshot.productProfiles ?? []).filter(p => products.some(sub => sub.imagePaths.includes(p.path)))
    const missing = paths.filter(path => !profiles.some(p => p.path === path))
    for (const [i, path] of missing.entries()) {
      const { providerId, model } = chat.selection
      if (!providerId || !model) throw Error('请先在 API 设置中配置支持识图的对话模型，用于识别商品细节')
      await waitForSlot(run)
      run.controller.signal.throwIfAborted()
      setProgress('正在识别商品细节 ' + (i + 1) + ' / ' + missing.length)
      run.chatId = crypto.randomUUID()
      const result = await api.runCanvasChatStream({
        providerId, model, runId: run.chatId, imagePaths: [path], userPrompt: productScanPrompt,
      }).catch(error => {
        throw Error(workshopVisionError('商品图 ' + (i + 1) + ' 识别', visionTarget, error))
      }).finally(() => { run.chatId = undefined })
      run.controller.signal.throwIfAborted()
      const description = result.reply.trim()
      if (!description) throw Error('未识别到商品细节，请检查识图模型后重试')
      profiles.push({ path, description })
      save({ productProfiles: [...profiles] }, false)
    }
    setProgress('正在右侧创建并连接镜头节点…')
    run.batch = await data.prepareWorkshop(nodeId, { ...latest.current, imageModel:image.selection, resolution }, ids,
      videoMode, styles, run.controller.signal)
  }
  function generate(ids: string[], resume = false, videoMode: import('./canvasVideoOptions').VideoModeKey = 'image') {
    return action('准备开始画图…', async run => {
      if (mode !== 'film') return paint(run, ids, resume)
      const upstream = await inputs()
      await prepare(run, ids, videoMode, upstream.styles)
      await paint(run, ids, resume, undefined, upstream)
    })
  }
  async function paint(run: Run, ids: string[], resume = false, ready?: (id: string) => void, upstream?: Awaited<ReturnType<typeof inputs>>) {
    const { providerId } = image.selection
    if (!provider || !providerId || !model) throw Error('请先在「更多设置」或 API 设置中配好画图模型')
    if (!ids.length) throw Error('没有需要画的分镜')
    const { subjects, styles } = upstream ?? await inputs()
    if (run.stopped) return
    const sequential = state.executionMode !== 'fast'
    const refined = !automatic.current && state.executionMode === 'refined'
    const limits = M.getImageProviderLimits(provider, model)
    const workerCount = sequential ? 1 : Math.min(ids.length, limits.concurrency, Math.max(1, Number(state.movie?.parallel) || 2))
    const concurrentBatch = workerCount > 1
    const current = (): Draft => latest.current.modes[mode]
    for (const id of ids) {
      const item = current().items.find(i => i.id === id)
      if (item?.status === 'running') throw Error('还有上次未完成的画图任务，请先点「同步上次画图结果」')
      if (!item?.prompt.trim()) throw Error('请先生成分镜方案，或为每张卡片填写画面内容')
    }
    const check = M.validateGenerationReferences(provider, model, latest.current, ids, subjects, styles,
      { willUseContinuity: sequential })
    if (!check.ok) throw Error(check.error)
    const flowImage = caps.isFlow && model === 'Nano Banana 3'
      ? { resolution: resolution === '2K' ? '2K' as const : '1K' as const, thinking: 'medium' as const } : undefined
    const { size } = resolvePaintParams({ paintRatio: state.ratio as PaintRatioKey, paintResolution: resolution, flowImage }, provider, model)
    const variants = sequential || mode !== 'film' ? 1 : Math.min(4, Math.max(1, Number(state.movie?.variants) || 1))
    const queue = [...ids]
    let done = 0
    let failure = ''
    async function worker() {
      while (!run.stopped && queue.length && !((sequential || automatic.current) && failure)) {
        await waitForSlot(run)
        if (run.stopped || !queue.length || (sequential && failure)) return
        const id = queue.shift()!
        for (let variant = 0; variant < variants && !run.stopped; variant++) {
          if (variant) await waitForSlot(run)
          if (run.stopped) return
          const { items } = current()
          const index = items.findIndex(i => i.id === id)
          const item = items[index]
          const continuityPath = sequential ? M.findPreviousConfirmedImage(items, index)?.path : undefined
          const refs = M.resolveItemReferences(state, item, subjects, styles, { continuityPath, includeBaseImage: item.baseOnCurrent })
          let taskId: string | undefined
          try {
            setProgress(`正在画图 · ${done + 1} / ${ids.length * variants} 张`)
            if (refs.allPaths.length > limits.maxReferences) throw Error('参考图数量超过当前模型上限，请减少几张参考图')
            const task = run.batch ? await run.batch.paint(id, concurrentBatch) : await api.createTask({
              kind: refs.allPaths.length ? 'image2image' : 'text2image', providerId: providerId!, model: model!,
              prompt: M.buildItemImagePrompt(state, item, index, refs), referencePaths: refs.allPaths,
              params: { size, quality: caps.supportsQuality ? state.quality : undefined, n: 1, concurrentBatch, flowImage },
            })
            taskId = task.id
            run.tasks.add(task.id)
            if (run.stopped) { await api.cancelTask(task.id); return }
            change(id, { taskId, pendingContinuityPath: continuityPath, status: 'running', error: undefined }, false)
            let result = task
            while (!run.stopped && (result.status === 'queued' || result.status === 'running')) {
              await pause()
              result = await api.getTask(task.id)
            }
            if (run.stopped) return
            if (result.status !== 'succeeded' || !result.resultPaths[0]) throw Error(result.error || '任务没有返回图片')
            update({ ...M.applyItemImageResult(current(), id, {
              id: crypto.randomUUID(), taskId, path: result.resultPaths[0], createdAt: Date.now(),
              confirmed: !refined, continuitySourcePath: continuityPath, revisionNote: item.revisionNote,
            }), activeItemId: id, awaitingConfirmItemId: refined ? id : null,
              remainingQueueIds: refined ? (resume || ids.length > 1 ? queue.slice() : draft.remainingQueueIds) : [] }, false)
            done++
            if (variant === variants - 1) ready?.(id)
            if (refined) return
          } catch (e) {
            if (run.stopped) return
            failure = item.title + ' · ' + message(e)
            change(id, { status: 'failed', error: message(e) }, false)
            if (sequential) update({ remainingQueueIds: [id, ...queue] }, false)
          } finally {
            if (taskId) run.tasks.delete(taskId)
          }
        }
      }
    }
    await Promise.all(Array.from({ length: workerCount }, worker))
    if (run.stopped) {
      update({ items: current().items.map(i => ids.includes(i.id) && i.status === 'running'
        ? { ...i, status: 'cancelled' } : i), remainingQueueIds: [] }, false)
    }
    void useWorkbench.getState().refreshTasks()
    if (failure) throw Error(failure)
    if (!run.stopped && mode === 'grid9' && M.getOrderedOutputImages(current()).length === 9) {
      setProgress('正在拼版…')
      await grid()
    }
  }
  function syncPending() {
    return action('同步已有任务…', async run => {
      for (const item of draft.items) {
        if (run.stopped || item.status !== 'running' || !item.taskId) continue
        const task = await api.getTask(item.taskId)
        if (run.stopped) return
        if (task.status === 'succeeded' && task.resultPaths.length) {
          const refined = state.executionMode === 'refined'
          const current: Draft = latest.current.modes[mode]
          update({ ...M.applyItemImageResult(current, item.id, {
            id: crypto.randomUUID(), path: task.resultPaths[0], createdAt: task.updatedAt, taskId: task.id,
            confirmed: !refined, continuitySourcePath: item.pendingContinuityPath,
          }), awaitingConfirmItemId: refined ? item.id : null }, false)
        } else if (task.status === 'cancelled' || task.status === 'failed') {
          change(item.id, { status: task.status, error: task.error ?? '生成已取消' }, false)
        } else setError('仍有任务在运行，请稍后同步')
      }
    })
  }
  function confirm() {
    const id = draft.awaitingConfirmItemId
    update({ awaitingConfirmItemId: null, items: draft.items.map(i => i.id !== id ? i : {
      ...i, imageHistory: i.imageHistory.map((v, n) => n === i.activeVersionIndex ? { ...v, confirmed: true } : v),
    }) })
  }
  async function grid() {
    const snapshot = latest.current.modes.grid9
    const signature = M.getGrid9SlotSignature(snapshot.items)
    if (snapshot.gridPreviewPath && snapshot.gridPreviewSignature === signature) return snapshot.gridPreviewPath
    const path = await api.composeStoryboardGrid(snapshot.items.map(i => M.getActiveItemImagePath(i) ?? null))
    update({ gridPreviewPath: path, gridPreviewSignature: signature }, false)
    return path
  }
  function download(format: StoryboardExportFormat) {
    return action('准备导出…', async run => {
      const items = draft.items.flatMap(i => {
        const path = M.getActiveItemImagePath(i)
        return path ? [{ title: i.title, path }] : []
      })
      const gridPreviewPath = mode === 'grid9' && format === 'zip' ? await grid() : undefined
      if (!run.stopped) await api.exportStoryboard({ format, items, title: M.STORYBOARD_MODE_MAP[mode].label,
        scriptMarkdown: M.formatStoryboardScriptMarkdown(state), gridPreviewPath })
    })
  }
  return { action, inputs, prepare, paint, waitForSlot, togglePause, waiting, latest, setProgress, state, draft, syncPending, resolutions, resolution, caps, image, chat, visionTarget, save, update, change, progress, error, setError, cancel,
    plan, generate, confirm, download, preview: () => action('生成拼版…', async () => { await grid() }) }
}
