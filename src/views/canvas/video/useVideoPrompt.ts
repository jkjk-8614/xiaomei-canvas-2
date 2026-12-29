import { useVideoDownloads } from '../../video/useVideoDownloads'
import { frameRequirement } from '../../video/videoFrameSlots'
import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { api } from '../../../api'
import { providerDisplayName } from '../../../providerCapabilities'
import type { NodePatch } from '../graph/CanvasNodeTools'
import { missingVideoTask, videoResultPatch, TERMINAL_STATES, VIDEO_PROVIDER_REQUIRED, formatVideoError, type VideoRun } from './videoModel'
import type { useCanvasVideoNodeState } from './useCanvasVideoNodeState'
import type { CanvasVideoNode } from './CanvasVideoNode'

type SourceProps = Parameters<typeof CanvasVideoNode>[0]

interface Inputs {
  canvasVideoNodeState: ReturnType<typeof useCanvasVideoNodeState>
  id: SourceProps['id']
  data: SourceProps['data']
}

export function useVideoPrompt({ canvasVideoNodeState, id, data }: Inputs) {
  const {
    expandedPromptId, caps, findQuery, promptInputRef, findIndex, setFindIndex, patch,
    setExpandedPromptId, active, keyframeMode, frames, selectedMode, reference, mediaIssue, model, flow,
    updateNodeInternals,
  } = canvasVideoNodeState

  const [copiedError, setCopiedError] = useState(false)
  const promptExpanded = expandedPromptId === id
  const findInputRef = useRef<HTMLInputElement>(null)
  const promptText = data.request ?? ''
  const combinedPromptLength = [canvasVideoNodeState.productPrompt, data.upstreamText?.trim(), promptText.trim()].filter(Boolean).join('\n').length
  const promptOverLimit = Boolean(caps.promptLimit && combinedPromptLength > caps.promptLimit)

  const findMatches = useMemo(() => {
    const q = findQuery.trim().toLocaleLowerCase()
    if (!q) return []
    const lower = promptText.toLocaleLowerCase()
    const hits: number[] = []
    for (let pos = lower.indexOf(q); pos >= 0; pos = lower.indexOf(q, pos + q.length)) hits.push(pos)
    return hits
  }, [findQuery, promptText])

  function jumpFind(step: number) {
    if (!findMatches.length || !promptInputRef.current) return
    const next = findIndex < 0
      ? (step < 0 ? findMatches.length - 1 : 0)
      : (findIndex + step + findMatches.length) % findMatches.length
    setFindIndex(next)
    promptInputRef.current.focus({ preventScroll: true })
    promptInputRef.current.setSelectionRange(findMatches[next], findMatches[next] + findQuery.trim().length)
  }

  function insertMention(token: string) {
    const current = data.request ?? ''
    const el = promptInputRef.current
    if (el && document.activeElement === el) {
      const start = el.selectionStart ?? current.length
      const end = el.selectionEnd ?? current.length
      const prefix = start > 0 && !/\s$/.test(current.slice(0, start)) ? ' ' : ''
      const next = `${current.slice(0, start)}${prefix}${token} ${current.slice(end)}`
      patch({ request: next })
      const cursor = start + prefix.length + token.length + 1
      window.requestAnimationFrame(() => {
        el.focus()
        el.setSelectionRange(cursor, cursor)
      })
      return
    }
    const sep = current.trim() ? ' ' : ''
    patch({ request: `${current.trimEnd()}${sep}${token} ` })
    setExpandedPromptId(id)
    window.requestAnimationFrame(() => {
      const target = promptInputRef.current
      if (!target) return
      target.focus()
      target.setSelectionRange(target.value.length, target.value.length)
    })
  }

  const remote = data.videoTask
  const polling = Boolean(remote && !TERMINAL_STATES.includes(data.videoStatus ?? ''))
  const [submitting, setSubmitting] = useState<VideoRun>()
  const [queryError, setQueryError] = useState<string>()
  const [refresh, setRefresh] = useState(0)
  const [now, setNow] = useState(Date.now)
  const running = Boolean(submitting || polling)
  const failed = !running && data.videoStatus === 'FAILED'
  const cancelled = !running && data.videoStatus === 'CANCELED'
  const taskCard = running || failed || cancelled
  const placeholder = !taskCard && !data.resultPath
  const pendingInputs = Boolean(data.upstreamWaitingLabel || data.pendingUpstreamNames?.length)
  const missingKey = Boolean(active && active.transport === 'http' && !active.hasKey)
  const inputHint = !active
    ? VIDEO_PROVIDER_REQUIRED
    : missingKey
      ? `请先在 API 设置中为「${providerDisplayName(active)}」配置密钥`
      : pendingInputs
        ? ''
        : (keyframeMode && frameRequirement(frames.frameMode, caps.frameRequirementKind))
          || (selectedMode === 'image' && !reference && '请选择参考图')
          || mediaIssue
          || (promptOverLimit && `提示词超出 ${model} 上限（${combinedPromptLength}/${caps.promptLimit} 字）`)
          || (!promptText.trim() && !data.upstreamText?.trim() && '请输入视频提示词或连接上游文本')
          || ''

  const attempt = submitting ?? data.videoRun
  const elapsed = attempt ? Math.max(0, Math.floor(((attempt.finishedAt ?? now) - attempt.startedAt) / 1000)) : undefined
  const [pausedAt, setPausedAt] = useState<number>()
  const downloads = useVideoDownloads(Boolean(polling && !remote?.queued && !submitting))
  const download = remote && downloads?.[remote.id]
  const retrying = !download && pausedAt !== refresh && polling && remote?.workbench && queryError
  const fetchingResult = Boolean(download) || (retrying && /^(成片暂不可用|下载视频失败|下载成片失败|保存成片失败)/.test(retrying))
  const status = download ?? (submitting || (polling && remote?.workbench && data.videoStatus === 'QUEUED' && !queryError)
    ? (flow ? 'Flow 视频生成中…' : '正在提交视频…')
    : fetchingResult
      ? '视频已生成，正在重试下载…'
    : retrying
      ? '正在自动重试查询…'
    : queryError && polling
      ? '查询中断'
      : polling
        ? data.videoStatus === 'RUNNING' ? '视频生成中…' : '等待队列处理…'
        : cancelled
          ? '已取消生成'
          : '生成失败')
  const rawFault = failed ? data.videoError || '视频生成失败，请检查模型和素材后重试' : fetchingResult ? undefined : queryError
  const parsedFault = rawFault ? formatVideoError(rawFault) : undefined
  const modelChangedSinceFailure = Boolean(
    (failed || cancelled)
    && attempt
    && (attempt.model !== model || (attempt.providerId && active && attempt.providerId !== active.id)),
  )

  const applyPoll = useEffectEvent((change: Parameters<NodePatch>[0]) => patch(change, false))
  useEffect(() => {
    if (!polling || !remote) return
    let timer: number | undefined
    let activePoll = true
    let lastStatus: string | undefined
    let errors = 0
    const attempt = { videoRun: data.videoRun, videoTask: remote }
    async function poll() {
      if (!remote) return
      try {
        const local = remote.queued ? await api.getTask(remote.id) : null
        const job = remote.workbench ? await api.pollVideoWorkbenchJob(remote.id) : null
        const value = local
          ? {
              status: local.status === 'cancelled' ? 'CANCELED' : local.status.toUpperCase(),
              path: local.resultPaths[0],
              error: local.error,
            }
          : job
            ? {
                status: job.status === 'cancelled' ? 'CANCELED' : job.status.toUpperCase(),
                path: job.resultPath,
                error: job.error,
              }
            : await api.canvasVideoStatus(remote.providerId, remote.id)
        if (!activePoll) return
        errors = 0
        setPausedAt(undefined)
        setQueryError(job?.status === 'running' ? job.error ?? undefined : undefined)
        const result = videoResultPatch(attempt, value.status, value.path, value.error, local?.resultPaths)
        const finished = TERMINAL_STATES.includes(result.videoStatus)
        if (result.videoStatus !== lastStatus) {
          lastStatus = result.videoStatus
          applyPoll(result)
        }
        if (!finished) timer = window.setTimeout(poll, job?.status === 'queued' ? 1000 : remote.workbench ? 10000 : 5000 + Math.random() * 750)
      } catch (error) {
        if (activePoll) {
          const message = error instanceof Error ? error.message : String(error)
          if (missingVideoTask(message)) {
            setQueryError(undefined)
            applyPoll(videoResultPatch(attempt, 'FAILED', null, message))
            return
          }
          setQueryError(message)
          if (++errors <= 3) timer = window.setTimeout(poll, remote.workbench ? 10000 : 5000 * errors)
          else setPausedAt(refresh)
        }
      }
    }
    void poll()
    return () => { activePoll = false; window.clearTimeout(timer) }
  }, [polling, remote, refresh, data.videoRun])

  useEffect(() => {
    if (!running) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [running])
  useEffect(() => { updateNodeInternals(id) }, [id, taskCard, data.resultPath, updateNodeInternals])

  return {
    remote, setQueryError, running, inputHint, setNow, submitting, setSubmitting, setRefresh, taskCard, placeholder,
    failed, elapsed, queryError: download ? undefined : queryError, retrying, status, attempt, parsedFault, rawFault, setCopiedError,
    copiedError, modelChangedSinceFailure, polling, fetchingResult, cancelled, missingKey,
    insertMention, promptExpanded, combinedPromptLength, promptOverLimit, findInputRef, jumpFind,
    findMatches,
  }
}
