import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { api, layerMedia as media, type LayerPlane, type LayerTextData } from '../../api'
import { useWorkbench } from '../../store'
import type { StageMode } from './LayerStage'
import { hasColorAdjustments, renderTextLayerCanvas } from './layerRenderUtils'
import { initialPlanes, useLayerImages, DEFAULT_STAGE_SIZE, resetTransform } from './layerWorkspaceModel'
import type { LayerWorkspace } from './LayerStudio'

type SourceProps = Parameters<typeof LayerWorkspace>[0]

interface Inputs {
  job: SourceProps['job']
  models: SourceProps['models']
  source: SourceProps['source']
  visionModels: Exclude<SourceProps['visionModels'], undefined>
  onDraftSaved: SourceProps['onDraftSaved']
  onPublished: SourceProps['onPublished']
}

export function useLayerWorkspaceState({ job, models, source, visionModels, onDraftSaved, onPublished }: Inputs) {

  const [tab, setTab] = useState<'props' | 'ai'>('props')
  const [menu, setMenu] = useState<'export' | 'add' | 'assets' | 'replace'>()
  const [folded, setFolded] = useState<string[]>([])
  const [customBackground, setBackground] = useState(() => localStorage.getItem('layer-background:' + job.id))
  // 外观切换时重新读取主题底色，手选的预览色仍按任务保留。
  useWorkbench(state => state.themeMode)
  const background = customBackground ?? getComputedStyle(document.documentElement).getPropertyValue('--c-bg').trim()
  const [renamingGroup, setRenamingGroup] = useState('')
  const [renaming, setRenaming] = useState('')
  const [layers, setLayers] = useState(() =>
    initialPlanes(job).map((p, i): LayerPlane => ({ ...p, order: p.order ?? i })),
  )
  const [ids, setIds] = useState<string[]>(() => {
    const lead = layers.slice().reverse().find(layer => !layer.hidden) ?? layers.at(-1)
    if (!lead) return []
    return lead.group ? layers.filter(p => p.group === lead.group).map(p => p.uid) : [lead.uid]
  })
  const current = layers.find(p => p.uid === ids.at(-1)) ?? layers.at(-1)
  const selected = layers.filter(p => ids.includes(p.uid))
  const [past, setPast] = useState<LayerPlane[][]>([])
  const [future, setFuture] = useState<LayerPlane[][]>([])
  const initialMode: StageMode = job.settings.materialId ? '2d' : '3d'
  const [mode, setMode] = useState<StageMode>(initialMode)
  const [prompts, setPrompts] = useState<Record<string, string>>({})
  const promptKey = ids.slice().sort().join(':')
  const prompt = prompts[promptKey] ?? ''
  const setPrompt = (text: string) => setPrompts(prev => ({ ...prev, [promptKey]: text }))
  const [modelIndex, setModelIndex] = useState(() =>
    Math.max(
      0,
      models.findIndex(m => m.providerId === job.settings.image.providerId && m.model === job.settings.image.model),
    ),
  )
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState(job.settings.includeMaterialId ? job.error ?? '' : '')
  const [dirty, setDirty] = useState(false)
  const [saved, setSaved] = useState(!!job.draft)
  const revision = useRef(job.revision ?? 0)
  const queue = useRef(Promise.resolve())
  const savedLayers = useRef(layers)
  const lastChange = useRef(layers)
  const dirtyTextUids = useRef(new Set<string>())
  const dragged = useRef<{ uid: string; y: number; active: boolean } | null>(null)
  const [drop, setDrop] = useState('')
  const aiTextareaRef = useRef<HTMLTextAreaElement>(null)
  const textEditorRef = useRef<HTMLTextAreaElement>(null)
  const propsTabId = useId()
  const aiTabId = useId()
  const propsPanelId = useId()
  const aiPanelId = useId()
  const pushToast = useWorkbench(state => state.pushToast)

  const images = useLayerImages([...layers.map(media), source.sourcePath], setMessage)
  const fallback = useCallback(() => {
    setMode('2d')
    setMessage('当前设备不支持 WebGL 3D，已切换为 2D 视图')
  }, [setMode, setMessage])

  const model = models[modelIndex] ?? models[0]
  const ocrModel =
    visionModels.find(
      m => m.providerId === job.settings.analysis?.providerId && m.model === job.settings.analysis?.model,
    ) ?? visionModels[0]
  const size = job.size ?? DEFAULT_STAGE_SIZE
  const movable = selected.filter(p => !p.locked)
  const blocked = !!busy || !movable.length || !current
  const grouped = !!current?.group && selected.every(p => p.group === current.group)
  const multi = selected.length > 1
  const canMerge = multi && selected.every(p => !p.locked) && selected.some(p => !p.hidden)
  const nextOrder = Math.max(0, ...layers.map(p => p.order ?? 0)) + 1
  const visibleCount = layers.filter(p => !p.hidden).length
  const exploded = mode === '3d'

  const rasterizeDirtyTextPlanes = useCallback(
    async (snapshot: LayerPlane[]): Promise<LayerPlane[]> => {
      if (!dirtyTextUids.current.size) return snapshot
      const uidsToFlush = [...dirtyTextUids.current]
      let changed = false
      const updated = await Promise.all(
        snapshot.map(async p => {
          if (!p.textData || !uidsToFlush.includes(p.uid)) return p
          const canvas = renderTextLayerCanvas(p.textData, size[0], size[1], size)
          const dataUrl = canvas.toDataURL('image/png')
          const [path] = await api.layerStudio(source, job.id, {
            action: 'rasterize_text',
            planes: [],
            input: dataUrl,
            revision: revision.current,
          })
          dirtyTextUids.current.delete(p.uid)
          if (!path) return p
          changed = true
          const nextVersions = p.versions.slice()
          nextVersions[p.version] = path
          return { ...p, versions: nextVersions }
        }),
      )
      if (changed) {
        lastChange.current = updated
        setLayers(updated)
      }
      return updated
    },
    [job.id, size, source, setLayers],
  )

  const persist = useCallback(
    (snapshot: LayerPlane[], publish = false) => {
      const task = queue.current.then(async () => {
        if (!publish && savedLayers.current === snapshot && !dirtyTextUids.current.size) return
        const resolved = await rasterizeDirtyTextPlanes(snapshot)
        const [next] = await api.layerStudio(source, job.id, {
          action: publish ? 'publish' : 'draft',
          planes: resolved,
          revision: revision.current,
        })
        revision.current = Number(next)
        savedLayers.current = resolved
        setSaved(lastChange.current === resolved || lastChange.current === snapshot)
        onDraftSaved?.(revision.current, resolved)
        if (publish) {
          setDirty(false)
          onPublished?.(revision.current, resolved)
        }
      })
      queue.current = task.catch(e => setMessage(String(e)))
      return task
    },
    [job.id, onDraftSaved, onPublished, rasterizeDirtyTextPlanes, source, setSaved, setDirty, setMessage],
  )

  useEffect(() => {
    if (!dirty || busy) return
    const timer = window.setTimeout(() => {
      void persist(layers).catch(() => {})
    }, 650)
    return () => window.clearTimeout(timer)
  }, [dirty, busy, layers, persist])

  function begin() {
    setPast(prev => [...prev.slice(-49), layers])
    setFuture([])
  }

  function commit(next: LayerPlane[], record = true, focus?: string) {
    if (!next.length || next.length > Math.max(12, layers.length, job.draft?.length ?? 0)) {
      setMessage('最多支持 12 个图层')
      return
    }
    if (record) begin()
    setDirty(true)
    setSaved(false)
    setMessage('')
    lastChange.current = next
    setLayers(next)
    if (focus || (current && !next.some(p => p.uid === current.uid))) {
      setIds([focus ?? next.at(-1)!.uid])
    }
  }

  function patch(uid: string, props: Partial<LayerPlane>, record = true) {
    commit(
      layers.map(p => (p.uid === uid ? { ...p, ...props } : p)),
      record,
    )
  }

  function patchText(uid: string, props: Partial<LayerTextData>, record = true) {
    dirtyTextUids.current.add(uid)
    commit(
      layers.map(p =>
        p.uid === uid && p.textData
          ? {
              ...p,
              name: props.content !== undefined ? props.content.trim().slice(0, 28) || p.name : p.name,
              textData: { ...p.textData, ...props },
            }
          : p,
      ),
      record,
    )
  }

  function undo(redo = false) {
    const from = redo ? future : past
    const next = from.at(-1)
    if (!next || busy) return
    if (redo) {
      setPast([...past, layers])
      setFuture(future.slice(0, -1))
    } else {
      setFuture([...future, layers])
      setPast(past.slice(0, -1))
    }
    for (const plane of next) {
      if (plane.textData) dirtyTextUids.current.add(plane.uid)
    }
    commit(next, false, current && next.some(p => p.uid === current.uid) ? current.uid : next.at(-1)!.uid)
  }

  const rangeAnchor = useRef('')
  function select(id: string, toggle = false) {
    rangeAnchor.current = id
    if (!id) {
      setIds([])
      return
    }
    const group = layers.find(p => p.uid === id)?.group
    const peers = group ? layers.filter(p => p.group === group).map(p => p.uid) : [id]
    setIds(
      toggle
        ? ids.includes(id)
          ? ids.filter(uid => !peers.includes(uid))
          : [...new Set([...ids, ...peers])]
        : peers,
    )
  }

  function modify(fn: (p: LayerPlane) => Partial<LayerPlane>, record = true) {
    commit(
      layers.map(p => (movable.includes(p) ? { ...p, ...fn(p) } : p)),
      record,
    )
  }

  function groupSelection(forceUngroup = false) {
    if (!multi) return
    const group = grouped || forceUngroup ? undefined : crypto.randomUUID()
    const groupName = group ? `图层组 ${new Set(layers.map(p => p.group).filter(Boolean)).size + 1}` : undefined
    if (!group) {
      commit(layers.map(p => (selected.includes(p) ? { ...p, group: undefined, groupName: undefined } : p)))
      return
    }
    const members = selected.map(p => ({ ...p, group, groupName }))
    commit(layers.flatMap(p => (p === selected.at(-1) ? members : selected.includes(p) ? [] : [p])))
  }

  function removeTargets(targets = movable) {
    if (!targets.length) return
    const next = layers.filter(p => !targets.includes(p))
    if (!next.length) {
      setMessage('至少保留一个图层')
      return
    }
    commit(next, true, next[Math.min(layers.indexOf(targets[0]), next.length - 1)].uid)
  }

  function restoreMerged() {
    if (!current?.sources?.length) return
    const idx = layers.indexOf(current)
    const next = layers.filter(p => p !== current)
    for (const p of current.sources) next.splice(p.restoreAt ?? idx, 0, p)
    commit(next, true, current.sources.at(-1)?.uid)
  }

  function resetSelectedOrAll() {
    if (movable.length) {
      const hasChanges = movable.some(
        l =>
          l.x !== 0 ||
          l.y !== 0 ||
          l.scale !== 1 ||
          l.rotation !== 0 ||
          l.opacity !== 1 ||
          l.feather !== 0 ||
          hasColorAdjustments(l.adjustments),
      )
      if (hasChanges) {
        modify(() => ({ ...resetTransform, adjustments: undefined }))
        return
      }
    }
    const sorted = layers.filter(p => !p.locked).sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    commit(layers.map(p => (p.locked ? p : { ...sorted.shift()!, ...resetTransform, adjustments: undefined })))
  }

  function move(p: LayerPlane, index: number) {
    if (p.locked || index < 0 || index >= layers.length || index === layers.indexOf(p)) return
    const block = p.group ? layers.filter(l => l.group === p.group) : [p]
    if (block.some(l => l.locked) || block.includes(layers[index])) return
    const next = layers.filter(l => !block.includes(l))
    next.splice(next.indexOf(layers[index]) + (index > layers.indexOf(p) ? 1 : 0), 0, ...block)
    commit(next)
    select(p.uid)
  }

  function replacePlanes(items: LayerPlane[], removed = current ? [current] : []) {
    if (!removed.length) return
    const start = layers.indexOf(removed[0])
    const next = layers.slice()
    next.splice(start, removed.length, ...items)
    commit(next, true, items.at(-1)?.uid)
  }

  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return
    setBusy(label)
    setMessage('')
    try {
      await queue.current
      await fn()
    } catch (e) {
      setMessage(String(e))
    } finally {
      setBusy('')
    }
  }

  return {
    layers, setMessage, run, size, revision, nextOrder, commit, setTab, textEditorRef, current,
    ocrModel, images, patch, pushToast, rasterizeDirtyTextPlanes, ids, prompt, multi, model, grouped,
    replacePlanes, busy, modify, persist, setRenaming, menu, setMenu, groupSelection, movable, undo,
    removeTargets, mode, background, setMode, select, begin, exploded, fallback, message, dirty, saved,
    visibleCount, initialMode, canMerge, blocked, past, future, setFolded, folded, renamingGroup,
    setRenamingGroup, drop, dragged, setDrop, move, setIds, rangeAnchor, renaming, propsTabId, tab,
    propsPanelId, aiTabId, aiPanelId, patchText, aiTextareaRef, modelIndex, setModelIndex, setPrompt,
    restoreMerged, setBackground, selected, resetSelectedOrAll,
  }
}
