import { isVideoSource, videoSheet } from '../video/canvasVideoAnalysis'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ClipboardEvent } from 'react'
import { api } from '../../../api'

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

export function resolveCodexSelection(
  groups: CodexImageSelection[],
  pickedGroup: string,
  sent: readonly string[],
) {
  const all = [...new Set(groups.flatMap(group => group.paths))]
  const picked = [...new Set(groups.flatMap(group => group.picked?.length ? group.picked : group.paths))]
  // Moving selected nodes changes attachment order, not the gallery selection mode.
  const groupKey = JSON.stringify([...all].sort())
  const hasDistinctPick = picked.length < all.length
  const onlyPicked = hasDistinctPick && pickedGroup === groupKey
  const sentSet = new Set(sent)
  const unsentAll = all.filter(path => !sentSet.has(path))
  const unsentPicked = picked.filter(path => !sentSet.has(path))
  const paths = onlyPicked ? unsentPicked : unsentAll
  const canSwitch = onlyPicked
    ? unsentAll.length > unsentPicked.length
    : unsentPicked.length > 0 && unsentPicked.length < unsentAll.length
  return { groupKey, onlyPicked, unsentAll, unsentPicked, paths, canSwitch }
}

export function useCodexImages(groups: CodexImageSelection[]) {
  const [pickedGroup, setPickedGroup] = useState('')
  const [pasted, setPasted] = useState<File[]>([])
  const [removed, setRemoved] = useState<string[]>([])
  const [sent, setSent] = useState<string[]>([])
  const { groupKey, onlyPicked, unsentAll, unsentPicked, paths, canSwitch } = resolveCodexSelection(groups, pickedGroup, sent)
  const selection = JSON.stringify(paths)
  const [previous, setPrevious] = useState(selection)
  if (pickedGroup && pickedGroup !== groupKey) setPickedGroup('')
  if (previous !== selection) {
    setPrevious(selection)
    setRemoved(old => old.filter(path => paths.includes(path)))
  }
  const selectedSources = useMemo(() => {
    const selected: string[] = JSON.parse(selection)
    return selected.filter(path => !removed.includes(path))
  }, [selection, removed])
  const sources = useMemo<Source[]>(() => [...pasted, ...selectedSources], [pasted, selectedSources])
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
  const clearPasted = useCallback((files: readonly File[]) => {
    if (!files.length) return
    const set = new Set(files)
    setPasted(old => {
      const nextPasted = old.filter(file => !set.has(file))
      return nextPasted.length === old.length ? old : nextPasted
    })
  }, [])
  const markSent = useCallback((sentPaths: readonly string[]) => {
    if (!sentPaths.length) return
    setSent(old => {
      const nextSent = [...old]
      for (const path of sentPaths) if (!nextSent.includes(path)) nextSent.push(path)
      return nextSent.length === old.length ? old : nextSent
    })
  }, [])
  const unmarkSent = useCallback((sentPaths: readonly string[]) => {
    if (!sentPaths.length) return
    const set = new Set(sentPaths)
    setSent(old => {
      const nextSent = old.filter(path => !set.has(path))
      return nextSent.length === old.length ? old : nextSent
    })
  }, [])
  const reattach = useCallback((path: string) => {
    unmarkSent([path])
    setRemoved(old => old.includes(path) ? old.filter(item => item !== path) : old)
  }, [unmarkSent])
  const resetSent = useCallback(() => {
    setSent(old => old.length ? [] : old)
  }, [])
  const reset = useCallback(() => {
    setPasted(old => old.length ? [] : old)
    setSent(old => old.length ? [] : old)
    setRemoved(old => old.length ? [] : old)
    setPickedGroup(old => old ? '' : old)
  }, [])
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
    snapshot: () => ({ pasted: [...pasted], selected: [...selectedSources] }),
    paste, clearPasted, markSent, unmarkSent, reattach, resetSent, reset, urls, thumbnails,
    blocked: urls.some(url => !url),
    tray: sources.length > 0 && <div className="xm-codex-attachments">
      <header>
        <span>随消息发送 · {sources.length} 张{sources.some(isVideoSource) ? '（视频仅发采样图）' : ''}</span>
        {canSwitch && <button type="button" onClick={() => {
          setRemoved([])
          setPickedGroup(onlyPicked ? '' : groupKey)
        }}>{onlyPicked ? `全部 ${unsentAll.length} 张` : `仅选中 ${unsentPicked.length} 张`}</button>}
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
