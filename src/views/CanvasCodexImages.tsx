import { isVideoSource, videoSheet } from './canvasVideoAnalysis'
import { useEffect, useMemo, useState } from 'react'
import type { ClipboardEvent } from 'react'
import { api } from '../api'

type Source = string | File
type Preview = { url: string; thumbnail: string; note?:string; error?:string }
async function preview(source: Source) {
  const image = new Image()
  const sheet = isVideoSource(source) ? await videoSheet(source) : undefined
  const url = typeof source === 'string' ? await api.readImageDataUrl(sheet?.path ?? source) : URL.createObjectURL(source)
  try {
    image.src = url
    await image.decode()
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('无法读取图片')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    const full = canvas.toDataURL('image/jpeg', 0.87)
    const ratio = Math.min(1, 256 / Math.max(canvas.width, canvas.height))
    canvas.width = Math.max(1, Math.round(canvas.width * ratio))
    canvas.height = Math.max(1, Math.round(canvas.height * ratio))
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    return { url: full, note:sheet?.note, thumbnail: canvas.toDataURL('image/jpeg', 0.7) }
  } finally {
    if (typeof source !== 'string') URL.revokeObjectURL(url)
  }
}

export type CodexImageSelection = { nodeId: string; paths: string[]; picked?: string[] }

export function useCodexImages(groups: CodexImageSelection[]) {
  const all = [...new Set(groups.flatMap(group => group.paths))]
  const picked = [...new Set(groups.flatMap(group => group.picked?.length ? group.picked : group.paths))]
  const [pickedGroup, setPickedGroup] = useState('')
  const groupKey = JSON.stringify(all)
  const canSwitch = picked.length < all.length
  const onlyPicked = canSwitch && pickedGroup === groupKey
  const paths = onlyPicked ? picked : all
  const selection = JSON.stringify(paths)
  const [pasted, setPasted] = useState<File[]>([])
  const [removed, setRemoved] = useState<string[]>([])
  const [previous, setPrevious] = useState(selection)
  if (previous !== selection) {
    setPrevious(selection)
    if (pickedGroup && pickedGroup !== groupKey) setPickedGroup('')
    setRemoved(old => old.filter(path => paths.includes(path)))
  }
  const sources = useMemo(() => {
    const selected: string[] = JSON.parse(selection)
    return [...pasted, ...selected.filter(path => !removed.includes(path))]
  }, [selection, pasted, removed])
  const [images, setImages] = useState(new Map<Source, Preview>())
  const [lastSources, setLastSources] = useState(sources)
  if (lastSources !== sources) {
    setLastSources(sources)
    setImages(old => new Map([...old].filter(([source]) => sources.includes(source))))
  }
  const next = sources.find(source => !images.has(source))
  useEffect(() => {
    if (!next) return
    let cancelled = false
    void preview(next).catch(error => ({ url: '', thumbnail: '', error:String(error) })).then(result => {
      if (!cancelled) setImages(old => new Map(old).set(next, result))
    })
    return () => { cancelled = true }
  }, [next])

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/'))
    if (!files.length) return
    event.preventDefault()
    event.stopPropagation()
    setPasted(old => [...old, ...files])
  }
  function remove(source: Source) {
    if (typeof source === 'string') setRemoved(old => [...old, source])
    else setPasted(old => old.filter(file => file !== source))
  }
  const urls = sources.map(source => images.get(source)?.url ?? '')
  const thumbnails = useMemo(() => sources.map(source => images.get(source)?.thumbnail ?? ''), [sources, images])
  return {
    hasVideo:sources.some(isVideoSource),
    notes:sources.flatMap((source,i)=>{
      const note=images.get(source)?.note
      return note ? ['附件 '+(i+1)+' 是视频采样图。'+note] : []
    }),
    origins: sources.map(source => {
      if (typeof source !== 'string') return { pasted: true }
      const group = groups.find(g => g.paths.includes(source))
      return group && (isVideoSource(source) ? {source:group.nodeId,video:true} : { source: group.nodeId, imageIndex: group.paths.indexOf(source) + 1 })
    }),
    paste, clear: () => setPasted([]), urls, thumbnails,
    blocked: urls.some(url => !url),
    tray: (sources.length > 0 || canSwitch) && <div className="xm-codex-attachments">
      <header>
        <span>随消息发送 · {sources.length} 张{sources.some(isVideoSource) ? '（视频仅发采样图）' : ''}</span>
        {canSwitch && <button type="button" onClick={() => {
          setRemoved([])
          setPickedGroup(onlyPicked ? '' : groupKey)
        }}>{onlyPicked ? `全部 ${all.length} 张` : `仅选中 ${picked.length} 张`}</button>}
      </header>
      <div>{sources.map((source, i) => {
        const video = isVideoSource(source)
        const label = video ? '视频采样' : typeof source === 'string' ? '画布选中' : '粘贴'
        const failure = images.get(source)?.error
        return <div key={i} title={failure ?? (typeof source === 'string' ? source.split(/[\\/]/).pop() : source.name)}>
          {thumbnails[i] ? <img src={thumbnails[i]} alt={label + (i + 1)} /> :
            <span>{images.has(source) ? (failure?.replace(/^Error:\s*/i, '').slice(0, 18) || '读取失败') : '读取中'}</span>}
          <small>{label}</small>
          <button type="button" aria-label={'移除' + label + (video ? '' : '图片') + (i + 1)} onClick={() => remove(source)}>×</button>
        </div>
      })}</div>
    </div>,
  }
}
