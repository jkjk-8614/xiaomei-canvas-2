import { useEffect, useState } from 'react'
import { api } from '../../api'
import { useCanvasMedia } from '../canvas/media/useCanvasMedia'
import { useWorkbench } from '../../store'
import type { Asset } from '../../types'

export function AssetVideoPoster({ asset, detail = false, onPlay }: {
  asset: Asset; detail?: boolean; onPlay?: (asset: Asset) => void
}) {
  const { path, name } = asset
  const url = useWorkbench((state) => state.canvasPreviewCache[path]?.url)
  const ensurePreview = useWorkbench((state) => state.ensureCanvasPreview)

  useEffect(() => {
    void ensurePreview(path, 'video', { priority: detail ? 'high' : 'normal' })
  }, [path, detail, ensurePreview])

  return <>
    {url ? <img className="am-video-poster" src={url} alt={name} decoding="async" />
      : <span className="am-media-placeholder is-video">视频</span>}
    {onPlay && <button type="button" className="am-video-trigger" aria-label={`播放 ${name}`}
      title="播放视频" onClick={(event) => {
        event.stopPropagation()
        onPlay(asset)
      }}>
      <span className="am-video-play-circle">▶</span>
    </button>}
  </>
}

export function AssetVideoPlayer({ asset }: { asset: Asset }) {
  const media = useCanvasMedia(asset.path)
  const [error, setError] = useState('')
  if (error || media?.error) return <div className="am-video-error" role="alert">
    <p>{error || media?.error}</p>
    <button type="button" className="btn" onClick={() => {
      void api.openCanvasFile(asset.path).catch(() => setError('无法打开视频，请检查文件和系统播放器。'))
    }}>用系统播放器打开</button>
  </div>
  if (!media?.url) return <span role="status">正在加载视频…</span>
  return <video controls autoPlay playsInline src={media.url} aria-label={asset.name}
    onError={() => setError('当前播放器无法解码此视频。')} />
}
