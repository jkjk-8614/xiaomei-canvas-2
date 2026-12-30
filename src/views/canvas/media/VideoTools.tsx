import { useState, type FormEvent } from 'react'
import { IconFilm, IconX } from '../../../components/NavIcons'
import type { VideoEdit } from './videoEdit'

const videoTools = {
  highlight: '高亮显示', interpolate: '即梦 CLI 补帧', depth: '深度提取', crop: '画幅裁切',
  trim: '时长裁切', reverse: '时序倒置', audio: '提取音频', compress: '视频压缩',
  gif: '动图导出', lut: 'LUT 调色', order: '排列顺序', hd: '高清放大', tag: '视频标签',
}
export type Tool = keyof typeof videoTools
export type Panel = Tool | 'frames' | 'tools'
const glyphs = ['M4 16L15 5l4 4L8 20H4zM13 7l4 4', '', 'M12 3a9 9 0 1 0 .01 0M6 6l9 13M18 6L4 11M12 21l7-12',
  'M6 2v16h16M2 6h16v16','M12 5a8 8 0 1 0 .01 0M10 2h4M12 9v4l3 2',
  'M8 5L3 10l5 5M3 10h11a5 5 0 0 1 0 10','M3 10v4M7 6v12M12 3v18M17 7v10M21 10v4',
  'M14 2L4 14h7l-1 8 10-12h-7z','M6 3h15v14H6zM3 7v14h14M9 14l4-5 3 3 2-2',
  'M4 3h16v18H4zM8 3v18M16 3v18M4 9h4M16 9h4M4 15h4M16 15h4',
  'M4 5h1M4 12h1M4 19h1M9 5h11M9 12h11M9 19h11']
export function ToolMenu({ choose, highlight }: { choose: (tool: Tool) => void; highlight: boolean }) {
  return <div className="uv-menu nowheel">
    {(Object.keys(videoTools) as Tool[]).slice(0, 11).map((key, i) =>
      <button type="button" key={key} onClick={() => choose(key)}>
        {glyphs[i] ? <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={glyphs[i]} /></svg> : <IconFilm size={15} />}
        {key === 'highlight' && highlight ? '取消高亮' : videoTools[key]}
      </button>)}
  </div>
}

export function ToolForm({ tool, width, height, duration, tag, submit, close }: {
  tool: Tool; width: number; height: number; duration: number; tag: string
  submit: (value: VideoEdit | { kind: 'depth' } | { order: 'front' | 'back' } | { videoTag: string }) => void
  close: () => void
}) {
  const [error, setError] = useState('')
  const number = (name: string, label: string, value: number, max: number, min = 0, step = 1) =>
    <label>{label}<input required name={name} type="number" min={min} max={max} step={step} defaultValue={value} /></label>
  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const n = (field: string) => Number(form.get(field))
    switch (tool) {
      case 'crop': {
        const x = n('x'), y = n('y'), w = n('w'), h = n('h')
        if (x + w > width || y + h > height) return setError('裁切区域超出原片范围')
        return submit({ kind: tool, x, y, width: w, height: h })
      }
      case 'trim': case 'gif':
        if (n('end') <= n('start')) return setError('结束时间应晚于开始时间')
        return submit({ kind: tool, start: n('start'), end: n('end') })
      case 'interpolate': return submit({ kind: tool, credits: n('credits'), fps: n('fps') })
      case 'order': return submit({ order: form.get('order') === 'front' ? 'front' : 'back' })
      case 'compress': return submit({ kind: tool, crf: n('crf') })
      case 'tag': return submit({ videoTag: String(form.get('tag')).trim() })
      case 'lut': {
        const file = form.get('lut')
        if (!(file instanceof File) || file.size > 16777216) return setError('请选择 16 MB 以内的 .cube 文件')
        try { submit({ kind: tool, cube: await file.text() }) } catch { setError('读取调色文件失败') }
        return
      }
      case 'highlight': return
      default: return submit({ kind: tool })
    }
  }
  return <form className="uv-form nowheel" onSubmit={confirm}>
    <header><strong>{videoTools[tool]}</strong><button type="button" onClick={close} aria-label="关闭"><IconX /></button></header>
    {tool === 'crop' && <>{number('x','左边距 px',0,width)}{number('y','上边距 px',0,height)}
      {number('w','宽度 px',width - width % 2,width,2,2)}{number('h','高度 px',height - height % 2,height,2,2)}</>}
    {(tool === 'trim' || tool === 'gif') && <>
      {number('start','开始（秒）',0,duration,0,0.001)}
      {number('end','结束（秒）',Math.min(tool === 'gif' ? 30 : Infinity, Math.floor(duration * 1000) / 1000),duration,0,0.001)}
      {tool === 'gif' && <small>循环 GIF · 最长 30 秒 · 宽度最多 640 px</small>}</>}
    {tool === 'compress' && <>{number('crf','压缩强度',28,40,20)}<small>数值越高，画质越低</small></>}
    {tool === 'lut' && <input required name="lut" type="file" accept=".cube" aria-label="选择 3D LUT" />}
    {tool === 'tag' && <input name="tag" aria-label="视频标签" placeholder="输入标签，留空清除" maxLength={36} defaultValue={tag} />}
    {tool === 'order' && <select aria-label="节点层级" name="order"><option value="front">置于顶层</option><option value="back">置于底层</option></select>}
    {tool === 'depth' && <small>使用本地模型提取深度视频，首次使用需下载约 99 MB。</small>}
    {tool === 'hd' && <small>长边不足 1920 px 时在本地放大，锐化后输出新视频。</small>}
    {tool === 'reverse' && <small>倒放画面和原声音轨，保留原片。</small>}
    {tool === 'audio' && <small>提取为 M4A 音频，添加到画布。</small>}
    {tool === 'interpolate' && <>
      <label>目标帧率<select name="fps"><option>60</option><option>30</option></select></label>
      {number('credits','积分上限',0,100000)}
      <small>将原片上传至即梦并创建云端项目。使用当前 CLI 账号，可能扣除积分。上限 0 仅允许免费处理。</small>
    </>}
    {error && <small role="alert">{error}</small>}
    <button type="submit" className="uv-primary">{tool === 'interpolate' ? '同意上传并补帧' : '确认'}</button>
  </form>
}
