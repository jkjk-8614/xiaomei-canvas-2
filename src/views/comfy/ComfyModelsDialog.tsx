import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import { IconRefresh, IconX } from '../../components/NavIcons'
import './ComfyModelsDialog.css'

const labels: Record<string, string> = {
  diffusion_models: '生图主模型',
  checkpoints: '整合主模型',
  text_encoders: '文字理解模型',
  upscale_models: '高清放大模型',
  latent_upscale_models: '清晰度增强模型',
  vae: '色彩解码（VAE）',
  vae_approx: '快速预览解码',
  loras: '风格微调（LoRA）',
  controlnet: '构图与姿势控制',
  seedvr2: '超清修复模型（SeedVR2）',
  llm: '对话语言模型',
  vqa: '看图理解模型',
  clip_vision: '画面识别模型',
  embeddings: '特征词模型',
}

export function ComfyModelsDialog({ url, onClose }: { url: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof api.listComfyModels>>>()
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  useEffect(() => {
    let current = true
    void api.listComfyModels(url).then(
      data => { if (current) setCatalog(data) },
      reason => { if (current) setError(String(reason)) },
    )
    return () => { current = false }
  }, [url, revision])

  const groups = Object.entries(catalog?.groups ?? {})
  const selected = groups.some(([key]) => key === category) ? category : ''
  const total = groups.reduce((sum, [, files]) => sum + files.length, 0)
  const term = query.trim().toLowerCase()
  const matches = groups.filter(([key]) => !selected || selected === key)
    .map(([key, files]) => ({
      key, files: files.filter(file => file.toLowerCase().includes(term)),
    })).filter(group => group.files.length)
  const loading = !catalog && !error

  return (
    <dialog
      className="comfy-models"
      ref={dialog}
      aria-labelledby="comfy-models-title"
      onClose={onClose}
      {...lightDismiss}
    >
      <header className="comfy-models-head">
        <div>
          <h2 id="comfy-models-title">本地模型</h2>
          {catalog && <span className="muted">共 {total} 个已安装文件</span>}
        </div>
        <div className="row">
          <button
            className="btn small"
            type="button"
            disabled={loading}
            onClick={() => {
              setCatalog(undefined)
              setError('')
              setRevision(n => n + 1)
            }}
          >
            <IconRefresh size={13} /> 刷新
          </button>
          <button
            className="comfy-icon-btn"
            type="button"
            aria-label="关闭"
            title="关闭"
            onClick={() => dialog.current?.close()}
          >
            <IconX size={16} />
          </button>
        </div>
      </header>

      {loading && <p role="status" className="muted">正在读取已安装的模型…</p>}
      {error && <p role="alert" className="error-line">暂时读不到模型列表，请确认 ComfyUI 已打开后点刷新。（{error}）</p>}

      {catalog && (
        <>
          <search className="comfy-model-filters">
            <input
              type="search"
              aria-label="搜索模型"
              placeholder="搜文件名…"
              value={query}
              onChange={event => setQuery(event.target.value)}
            />
            <select aria-label="模型分类" value={selected} onChange={event => setCategory(event.target.value)}>
              <option value="">全部分类（{total}）</option>
              {groups.map(([key, files]) => (
                <option key={key} value={key}>{labels[key] ?? key}（{files.length}）</option>
              ))}
            </select>
          </search>

          {!!catalog.skipped.length && (
            <p role="alert" className="error-line">部分目录没读出来，可点刷新再试：{catalog.skipped.join('、')}</p>
          )}

          <div className="comfy-model-results">
            {!matches.length && (
              <p className="comfy-model-empty">
                {total ? '没有匹配的模型' : '当前目录里还没有检测到模型文件'}
              </p>
            )}
            {matches.map(({ key, files }) => (
              <section key={key} className="comfy-model-group">
                <h3>
                  <span>{labels[key] ?? key}</span>
                  <small>{files.length}</small>
                </h3>
                <ul>
                  {files.map(file => <li key={file}>{file}</li>)}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
    </dialog>
  )
}
