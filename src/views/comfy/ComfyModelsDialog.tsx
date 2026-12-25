import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import './ComfyModelsDialog.css'

const labels: Record<string, string> = {
  diffusion_models: '扩散模型', text_encoders: '文本编码器', checkpoints: '基础模型',
  upscale_models: '放大模型', latent_upscale_models: '潜空间放大模型', vae: 'VAE',
  vae_approx: 'VAE 预览', loras: 'LoRA', controlnet: 'ControlNet', seedvr2: 'SeedVR2',
  llm: '语言模型', vqa: '视觉问答', clip_vision: '视觉编码器', embeddings: '嵌入模型',
}

export function ComfyModelsDialog({ url, onClose }: { url: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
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

  return <dialog className="comfy-models" ref={dialog} aria-labelledby="comfy-models-title" onClose={onClose}>
    <header className="row">
      <h2 id="comfy-models-title">本地模型</h2>
      <button className="btn small" type="button" disabled={loading} onClick={() => {
        setCatalog(undefined)
        setError('')
        setRevision(n => n + 1)
      }}>刷新</button>
      <button className="btn small" type="button" onClick={() => dialog.current?.close()}>关闭</button>
    </header>
    <p className="muted">ComfyUI 服务 · {url}</p>
    {loading && <p role="status">正在读取模型列表…</p>}
    {error && <p role="alert" className="error-line">无法读取模型，请检查服务连接后刷新。{error}</p>}
    {catalog && <>
      <div className="comfy-model-filters">
        <input type="search" aria-label="搜索模型" placeholder="搜索模型文件名" value={query}
          onChange={event => setQuery(event.target.value)} />
        <select aria-label="模型类型" value={selected} onChange={event => setCategory(event.target.value)}>
          <option value="">全部类型（{total}）</option>
          {groups.map(([key, files]) => <option key={key} value={key}>{labels[key] ?? key}（{files.length}）</option>)}
        </select>
      </div>
      {!!catalog.skipped.length && <p role="alert">以下分类未能读取，请刷新重试。{catalog.skipped.join('、')}</p>}
      <div className="comfy-model-results">
        {!matches.length && <p className="muted">{total ? '没有匹配的模型' : '当前服务未返回可用的模型文件'}</p>}
        {matches.map(({ key, files }) => <section key={key}>
          <h3>{labels[key] ?? key} · {files.length}</h3>
          <ul>{files.map(file => <li key={file}>{file}</li>)}</ul>
        </section>)}
      </div>
    </>}
  </dialog>
}
