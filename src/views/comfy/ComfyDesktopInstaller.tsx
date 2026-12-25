import { api } from '../../api'
import type { ComfyInstallProgress } from '../../types'

const COMFY_DESKTOP_URL = 'https://www.comfy.org/download'

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const mb = bytes / (1024 * 1024)
  if (mb >= 1) return `${mb.toFixed(1)} MB`
  const kb = bytes / 1024
  if (kb >= 1) return `${Math.round(kb)} KB`
  return `${bytes} B`
}

export function ComfyDesktopInstallProgressBar({
  progress,
  onCancel,
  onRetry,
  onOpenFolder,
}: {
  progress: ComfyInstallProgress | null
  onCancel: () => void
  onRetry: () => void
  onOpenFolder: () => void
}) {
  if (!progress || progress.state === 'idle') return null

  const percent = progress.totalBytes && progress.totalBytes > 0
    ? Math.min(100, Math.round((progress.downloadedBytes / progress.totalBytes) * 100))
    : null
  const isDownloading = progress.state === 'downloading' || progress.state === 'launching'

  return (
    <div className={`comfy-auto-install-status is-${progress.state}`} role="status">
      <div className="comfy-auto-install-row">
        <span className="comfy-auto-install-msg">{progress.message || '正在准备下载…'}</span>
        {percent !== null && isDownloading && (
          <strong className="comfy-auto-install-pct">{percent}%</strong>
        )}
      </div>

      {isDownloading && (
        <>
          <div className="comfy-auto-install-bar" aria-hidden="true">
            <span
              className={percent === null ? 'is-indeterminate' : undefined}
              style={percent !== null ? { width: `${percent}%` } : undefined}
            />
          </div>
          <div className="comfy-auto-install-meta">
            <span>
              {progress.totalBytes
                ? `${formatBytes(progress.downloadedBytes)} / ${formatBytes(progress.totalBytes)}`
                : formatBytes(progress.downloadedBytes)}
              {progress.speedBytesPerSec > 0 ? ` · ${formatBytes(progress.speedBytesPerSec)}/s` : ''}
            </span>
            <button type="button" className="comfy-auto-install-link" onClick={onCancel}>
              取消下载
            </button>
          </div>
        </>
      )}

      {progress.state === 'launched' && (
        <div className="comfy-auto-install-meta">
          <span className="mono">{progress.fileName}</span>
          <div className="comfy-auto-install-links">
            <button type="button" className="comfy-auto-install-link" onClick={onRetry}>
              重新打开安装程序
            </button>
            {progress.installerPath && (
              <button type="button" className="comfy-auto-install-link" onClick={onOpenFolder}>
                打开所在目录
              </button>
            )}
          </div>
        </div>
      )}

      {(progress.state === 'failed' || progress.state === 'cancelled') && (
        <div className="comfy-auto-install-meta">
          <span>可重试或改用浏览器下载</span>
          <div className="comfy-auto-install-links">
            <button type="button" className="comfy-auto-install-link" onClick={onRetry}>
              重试下载
            </button>
            <button
              type="button"
              className="comfy-auto-install-link"
              onClick={() => void api.openExternalUrl(COMFY_DESKTOP_URL)}
            >
              浏览器打开官网
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
