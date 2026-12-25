import { useEffect, useRef, useState } from 'react'
import { api, type DreaminaQuote } from '../../api'
import { modelDisplayName } from '../../providerCapabilities'
import type { Task } from '../../types'
import './DreaminaQuoteDialog.css'

export function DreaminaQuoteDialog({ tasks }: { tasks: Task[] }) {
  const [quote, setQuote] = useState<DreaminaQuote | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const answering = useRef(false)
  const task = quote && tasks.find(t => t.id === quote.taskId && t.status === 'running')
  const visibleId = task && quote?.id

  // While a job is running, recover pending quotes even after a webview reload.
  useEffect(() => {
    if (busy) return
    let disposed = false
    let timer: number
    async function poll() {
      try {
        const pending = await api.dreaminaPendingQuote()
        if (!disposed) setQuote(pending)
      } catch {
        if (!disposed) setQuote(null)
      } finally {
        if (!disposed) timer = window.setTimeout(poll, 800)
      }
    }
    void poll()
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [busy])

  useEffect(() => {
    const el = dialog.current
    if (!visibleId || !el) return
    setError('')
    el.showModal()
    return () => el.close()
  }, [visibleId])

  async function answer(approved: boolean) {
    if (!quote || answering.current) return
    answering.current = true
    setBusy(true)
    try {
      await api.answerDreaminaQuote(quote.id, approved)
      setQuote(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      answering.current = false
      setBusy(false)
    }
  }

  if (!quote || !task) return null
  return (
    <dialog ref={dialog} className="dreamina-quote" aria-labelledby="dreamina-quote-title"
      aria-describedby="dreamina-quote-cost dreamina-quote-note"
      onCancel={event => { event.preventDefault(); void answer(false) }}
      onKeyDown={event => event.stopPropagation()}>
      <h2 id="dreamina-quote-title">确认即梦画布生成</h2>
      <p className="dreamina-quote-model">
        {[modelDisplayName('dreamina_canvas', task.model), quote.resolution,
          (task.params.n ?? 1) + ' 张', task.referencePaths.length ? task.referencePaths.length + ' 张参考图' : '文生图']
          .filter(Boolean).join(' · ')}
      </p>
      <p className="dreamina-quote-prompt">{task.prompt}</p>
      <p id="dreamina-quote-cost">本次最多使用 <strong>{quote.credits} 积分</strong></p>
      <p id="dreamina-quote-note">
        {quote.team ? '使用团队「' + quote.team + '」的积分。' : ''}
        确认后才会生成。取消或 5 分钟未确认，草稿仍保留在即梦画布。
      </p>
      {error && <p role="alert">{error}</p>}
      <footer>
        <button className="btn" type="button" disabled={busy} onClick={() => void answer(false)}>取消</button>
        <button className="btn primary" type="button" disabled={busy} onClick={() => void answer(true)}>确认生成</button>
      </footer>
    </dialog>
  )
}
