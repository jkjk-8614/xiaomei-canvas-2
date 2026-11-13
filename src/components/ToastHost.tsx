import { useEffect } from 'react'
import { IconCheck, IconX } from './NavIcons'
import { useWorkbench, type Toast } from '../store'

function ToastCard({ toast }: { toast: Toast }) {
  const dismissToast = useWorkbench((s) => s.dismissToast)

  useEffect(() => {
    const timer = window.setTimeout(() => dismissToast(toast.id), 6000)
    return () => window.clearTimeout(timer)
  }, [toast.id, dismissToast])

  return (
    <div className={`toast-card ${toast.tone}`} role="status">
      <div className="toast-icon">
        {toast.tone === 'success' ? <IconCheck size={16} /> : <IconX size={16} />}
      </div>
      <div className="toast-text">
        <strong>{toast.title}</strong>
        <span>{toast.body}</span>
      </div>
      <button
        type="button"
        className="toast-close"
        onClick={() => dismissToast(toast.id)}
        aria-label="关闭通知"
      >
        <IconX size={13} />
      </button>
    </div>
  )
}

export function ToastHost() {
  const toasts = useWorkbench((s) => s.toasts)
  if (toasts.length === 0) return null
  return (
    <div className="toast-host">
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} />
      ))}
    </div>
  )
}
