import { Fragment, useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  api,
  layerMedia as media,
  resolveCanvasPreviewUrl,
  type CanvasLayerJob,
  type CanvasLayerModel,
  type CanvasLayerSource,
  type LayerColorAdjustments,
  type LayerPlane,
  type LayerTextData,
  type StudioAction,
} from '../api'
import { isCanvasPreviewProtocolUrl } from '../canvasPreviewLoader'
import { useWorkbench } from '../store'
import { AssetPicker, ExportPreview, Glyph, RangeSlider, Thumbnail, Tool } from './LayerControls'
import { LayerStage, type StageMode } from './LayerStage'
import { measure } from './layerBounds'
import {
  countActiveAdjustments,
  createDefaultTextData,
  DEFAULT_COLOR_ADJUSTMENTS,
  hasColorAdjustments,
  LAYER_FONT_FAMILIES,
  LAYER_TEXT_OCR_PROMPT,
  layerTypeLabel,
  normalizeAdjustments,
  parseRecognizedTextLayer,
  renderTextLayerCanvas,
} from './layerRenderUtils'
import { useLayerDrop } from './useLayerDrop'
import './LayerStudio.css'

const DEFAULT_STAGE_SIZE: [number, number] = [1024, 1024]
const resetTransform = { x: 0, y: 0, rotation: 0, scale: 1, feather: 0, opacity: 1 }

function makePlane(
  name: string,
  path: string,
  uid: string = crypto.randomUUID(),
  kind?: LayerPlane['kind'],
): LayerPlane {
  return { ...resetTransform, name, uid, kind, versions: [path], version: 0, hidden: false, locked: false }
}

function initialPlanes(job: CanvasLayerJob): LayerPlane[] {
  if (job.draft?.length) return job.draft
  return job.layers.flatMap((l, i) =>
    l.path
      ? [
          {
            ...makePlane(l.name, l.path, l.uid ?? String(i), i === 0 ? 'background' : 'image'),
            hidden: !!l.hidden,
          },
        ]
      : [],
  )
}

function useLayerImages(paths: string[], report: (message: string) => void) {
  const [images, setImages] = useState(new Map<string, HTMLImageElement>())
  const key = JSON.stringify([...new Set(paths.filter(Boolean))].sort())
  useEffect(() => {
    let stopped = false
    const needed: string[] = JSON.parse(key)
    const missing = needed.filter(path => !images.has(path))
    if (!missing.length) return
    const load = async () => {
      while (!stopped && missing.length) {
        const path = missing.shift()!
        try {
          const preview = await api.readCanvasImagePreview(path, 1200)
          const resolved = resolveCanvasPreviewUrl(preview)
          if (!resolved) throw new Error('preview unavailable')
          const img = new Image()
          if (isCanvasPreviewProtocolUrl(resolved.url)) img.crossOrigin = 'anonymous'
          img.src = resolved.url
          await img.decode()
          if (!stopped) {
            setImages(prev => new Map([...prev].filter(([p]) => needed.includes(p))).set(path, img))
          }
        } catch {
          if (!stopped) report('部分图层无法预览，请检查本地文件')
        }
      }
    }
    void load()
    void load()
    return () => {
      stopped = true
    }
    // 仅在待加载路径集合变化时重启并发预览队列。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, report])
  return images
}

export type LayerWorkspaceProps = {
  job: CanvasLayerJob
  source: CanvasLayerSource
  models: (CanvasLayerModel & { label: string })[]
  visionModels?: (CanvasLayerModel & { label: string })[]
  variant?: 'embedded' | 'fullscreen'
  onExtractToCanvas?: (items: { path: string; name: string }[]) => void
  onPublished?: (revision: number, draft: LayerPlane[]) => void
  onDraftSaved?: (revision: number, draft: LayerPlane[]) => void
  onExpand?: () => void
  onClose?: () => void
  onOpenSettings?: () => void
  onDeleteNode?: () => void
  stageTopLeft?: React.ReactNode
}

export function LayerWorkspace({
  job,
  source,
  models,
  visionModels = [],
  variant = 'embedded',
  onExtractToCanvas,
  onPublished,
  onDraftSaved,
  onExpand,
  onClose,
  onOpenSettings,
  onDeleteNode,
  stageTopLeft,
}: LayerWorkspaceProps) {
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
  const initialMode = job.settings.materialId ? '2d' : '3d'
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

  function addNewTextLayer() {
    if (layers.length >= 12) {
      setMessage('最多支持 12 个图层')
      return
    }
    void run('正在创建文字图层…', async () => {
      const textData = createDefaultTextData('双击或右侧编辑文字')
      const canvas = renderTextLayerCanvas(textData, size[0], size[1], size)
      const [path] = await api.layerStudio(source, job.id, {
        action: 'rasterize_text',
        planes: [],
        input: canvas.toDataURL('image/png'),
        revision: revision.current,
      })
      if (!path) return
      const item: LayerPlane = {
        ...makePlane('文字图层', path, crypto.randomUUID(), 'text'),
        order: nextOrder,
        textData,
      }
      commit([...layers, item], true, item.uid)
      setTab('props')
      window.setTimeout(() => textEditorRef.current?.focus(), 60)
    })
  }

  function recognizeLayerAsText() {
    if (!current || current.locked) return
    if (!ocrModel) {
      setMessage('请先在 API 设置中配置支持识图的模型')
      return
    }
    void run('正在识别可编辑文字…', async () => {
      const targetPath = media(current)
      const { reply } = await api.runMultimodalChat({
        providerId: ocrModel.providerId,
        model: ocrModel.model,
        userPrompt: LAYER_TEXT_OCR_PROMPT,
        imagePaths: [targetPath],
      })
      const textData = parseRecognizedTextLayer(reply, images.get(targetPath), size, targetPath)
      const canvas = renderTextLayerCanvas(textData, size[0], size[1], size)
      const [renderedPath] = await api.layerStudio(source, job.id, {
        action: 'rasterize_text',
        planes: [],
        input: canvas.toDataURL('image/png'),
        revision: revision.current,
      })
      if (!renderedPath) return
      patch(current.uid, {
        kind: 'text',
        textData,
        versions: [...current.versions, renderedPath],
        version: current.versions.length,
      })
      pushToast({ title: '已转换为可编辑文字图层', body: '可在右侧直接修改内容与样式', tone: 'success' })
      window.setTimeout(() => textEditorRef.current?.focus(), 60)
    })
  }

  function revertTextToImage() {
    if (!current?.textData) return
    const originPath = current.textData.sourceImagePath
    const idx = originPath ? current.versions.indexOf(originPath) : -1
    patch(current.uid, {
      kind: 'image',
      textData: undefined,
      ...(idx >= 0 ? { version: idx } : {}),
    })
  }

  function extractPlanesToCanvas(targets: LayerPlane[]) {
    if (!targets.length || !onExtractToCanvas) return
    void run('正在提取到画布…', async () => {
      const resolvedAll = await rasterizeDirtyTextPlanes(layers)
      const resolvedTargets = targets.map(t => resolvedAll.find(p => p.uid === t.uid) ?? t)
      const paths = await api.layerStudio(source, job.id, {
        action: 'extract_canvas',
        planes: resolvedTargets,
        revision: revision.current,
      })
      const items = paths.map((path, index) => ({
        path,
        name: resolvedTargets[index]?.name ?? `图层 ${index + 1}`,
      }))
      if (items.length) {
        onExtractToCanvas(items)
        pushToast({ title: `已提取 ${items.length} 个图层到画布`, body: '', tone: 'success' })
      }
    })
  }

  function operate(
    action: StudioAction,
    add = false,
    target = current,
    file?: string,
    library = false,
  ) {
    if (!target && !['png', 'psd', 'photoshop', 'zip', 'import'].includes(action)) return
    void run(
      ['split', 'edit', 'enhance', 'extract'].includes(action) ? '正在调用图片编辑模型…' : '正在处理…',
      async () => {
        const resolvedLayers = await rasterizeDirtyTextPlanes(layers)
        const resolvedTarget = target ? resolvedLayers.find(p => p.uid === target.uid) ?? target : resolvedLayers[0]
        const resolvedSelected = resolvedLayers.filter(p => ids.includes(p.uid))
        const resolvedMovable = resolvedSelected.filter(p => !p.locked)

        const input =
          action === 'import'
            ? (file ?? (await api.pickImageFiles(false))[0])
            : action === 'extract'
              ? prompt.trim() || resolvedTarget.name
              : prompt
        if (action === 'import' && !input) return

        const planes =
          action === 'merge'
            ? resolvedSelected
            : ['png', 'jpg', 'psd', 'zip', 'photoshop'].includes(action)
              ? resolvedLayers
              : [resolvedTarget]

        if (action === 'edit' && multi) {
          const updated = new Map<string, string>()
          const failures: string[] = []
          for (const item of resolvedMovable) {
            try {
              const [path] = await api.layerStudio(source, job.id, {
                action,
                planes: [item],
                model,
                input,
                revision: revision.current,
              })
              if (path) updated.set(item.uid, path)
            } catch (e) {
              failures.push(`${item.name} · ${String(e)}`)
            }
          }
          if (updated.size) {
            commit(
              resolvedLayers.map(p =>
                updated.has(p.uid)
                  ? {
                      ...p,
                      kind: 'image',
                      textData: undefined,
                      versions: [...p.versions, updated.get(p.uid)!],
                      version: p.versions.length,
                    }
                  : p,
              ),
            )
          }
          setMessage(failures.join('，') || `已更新 ${updated.size} 个图层`)
          return
        }

        const paths = await api.layerStudio(source, job.id, {
          action: action === 'import' && !add ? 'replace' : action,
          planes,
          model,
          input,
          library,
          scale: action === 'png' ? 1 : undefined,
          revision: revision.current,
        })
        if (!paths.length) return
        if (library) {
          await useWorkbench.getState().refreshAssets()
          pushToast({ title: '已保存到素材库', body: '', tone: 'success' })
          return
        }
        if (add) {
          const item = makePlane(
            input?.split(/[\\/]/).at(-1)?.slice(0, 80) ?? '新图层',
            paths[0],
            undefined,
            'image',
          )
          commit([...resolvedLayers, { ...item, order: nextOrder }], true, item.uid)
        } else if (action === 'merge') {
          const top = resolvedSelected.at(-1)!
          const merged: LayerPlane = {
            ...makePlane(
              (grouped ? resolvedTarget.groupName : `${resolvedSelected[0].name} + ${top.name}`)?.slice(0, 80) ||
                '合并图层',
              paths[0],
              undefined,
              'image',
            ),
            order: top.order,
            sources: resolvedSelected.map(p => ({ ...p, restoreAt: resolvedLayers.indexOf(p) })),
          }
          commit(
            resolvedLayers.flatMap(p => (p === top ? [merged] : resolvedSelected.includes(p) ? [] : [p])),
            true,
            merged.uid,
          )
        } else if (action === 'split') {
          replacePlanes(
            paths.map((path, i) => ({
              ...resolvedTarget,
              uid: crypto.randomUUID(),
              kind: 'image',
              textData: undefined,
              name: `${resolvedTarget.name.slice(0, 72)}${i ? ' · 提取' : ' · 剩余'}`,
              versions: [path],
              version: 0,
              sources: undefined,
            })),
            [resolvedTarget],
          )
        } else if (['edit', 'import', 'upscale', 'enhance', 'extract'].includes(action)) {
          patch(resolvedTarget.uid, {
            kind: 'image',
            textData: undefined,
            versions: [...resolvedTarget.versions, paths[0]],
            version: resolvedTarget.versions.length,
          })
        } else {
          pushToast({
            title: action === 'photoshop' ? '已交给 Photoshop 打开' : action === 'psd' ? '已导出分层 PSD' : '已导出 PNG',
            body: '',
            tone: 'success',
          })
        }
      },
    )
  }

  useLayerDrop(path => operate('import', true, current, path), variant === 'fullscreen' && !busy && layers.length < 12)

  function transformScale(p: LayerPlane, value: number): Partial<LayerPlane> {
    const image = images.get(media(p))
    if (!image || p.textData) return { scale: value }
    const [x, y, w, h] = measure(image)
    const dx = ((x + w / 2) / image.naturalWidth - 0.5) * size[0] * (p.scale - value)
    const dy = ((y + h / 2) / image.naturalHeight - 0.5) * size[1] * (p.scale - value)
    const angle = (p.rotation * Math.PI) / 180
    return {
      scale: value,
      x: Math.round(p.x + dx * Math.cos(angle) - dy * Math.sin(angle)),
      y: Math.round(p.y + dx * Math.sin(angle) + dy * Math.cos(angle)),
    }
  }

  function origin(axis: 'x' | 'y') {
    if (!current) return 0
    const img = images.get(media(current))
    if (!img) return 0
    const [x, y, w, h] = measure(img)
    const a = (current.rotation * Math.PI) / 180
    const sx = size[0] / img.naturalWidth
    const sy = size[1] / img.naturalHeight
    const dx = ((x + w / 2) * sx - size[0] / 2) * current.scale
    const dy = ((y + h / 2) * sy - size[1] / 2) * current.scale
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    return Math.round(
      axis === 'x'
        ? size[0] / 2 + dx * cos - dy * sin - (current.scale * (Math.abs(cos) * w * sx + Math.abs(sin) * h * sy)) / 2
        : size[1] / 2 + dx * sin + dy * cos - (current.scale * (Math.abs(sin) * w * sx + Math.abs(cos) * h * sy)) / 2,
    )
  }

  function center(axis: 'x' | 'y') {
    modify(item => {
      const img = images.get(media(item))
      if (!img) return { [axis]: 0 }
      const [x, y, w, h] = measure(img)
      const dx = ((x + w / 2) / img.naturalWidth - 0.5) * size[0] * item.scale
      const dy = ((y + h / 2) / img.naturalHeight - 0.5) * size[1] * item.scale
      const a = (item.rotation * Math.PI) / 180
      return {
        [axis]: Math.round(axis === 'x' ? dy * Math.sin(a) - dx * Math.cos(a) : -dx * Math.sin(a) - dy * Math.cos(a)),
      }
    })
  }

  function syncCanvas() {
    void run('正在同步画布…', async () => {
      await persist(layers, true)
      pushToast({ title: '已更新节点合成图', body: '', tone: 'success' })
    })
  }

  function renameLayer(name: string) {
    if (current && name.trim() && name.trim() !== current.name) {
      patch(current.uid, { name: name.trim() })
    }
    setRenaming('')
  }

  const updateAdjustment = (field: keyof LayerColorAdjustments, value: number, committed: boolean) => {
    modify(
      p => {
        const next = { ...normalizeAdjustments(p.adjustments), [field]: value }
        return { adjustments: hasColorAdjustments(next) ? next : undefined }
      },
      committed,
    )
  }

  const index = current ? layers.indexOf(current) : -1
  const currentAdj = normalizeAdjustments(current?.adjustments)
  const activeAdjCount = countActiveAdjustments(current?.adjustments)
  const toggleMenu = (next: typeof menu) => setMenu(menu === next ? undefined : next)

  const handleKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (
      busy ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      return
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'g') {
      e.preventDefault()
      groupSelection(e.shiftKey)
    }
    if (e.key.startsWith('Arrow') && movable.length && !menu) {
      e.preventDefault()
      const step = e.shiftKey ? 10 : 1
      modify(p => ({
        x: p.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0),
        y: p.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0),
      }))
    }
    if (e.ctrlKey && ['z', 'y'].includes(e.key.toLowerCase())) {
      e.preventDefault()
      undo(e.shiftKey || e.key === 'y')
    }
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      syncCanvas()
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      removeTargets()
    }
  }

  return (
    <div
      className={`ls-workspace is-${variant} nodrag nopan nowheel`}
      tabIndex={-1}
      onKeyDown={handleKeyDown}
      onPointerDown={e => {
        if (!(e.target as Element).closest('.ls-flyout,.ls-trigger')) setMenu(undefined)
      }}
    >
      {/* 左侧：3D/2D 分层交互主舞台 */}
      <div className="ls-stage-wrap">
        <LayerStage
          layers={
            mode === 'original'
              ? [{ ...makePlane('原图', source.sourcePath, 'original', 'background'), locked: true }]
              : layers
          }
          selected={mode === 'original' ? [] : ids}
          background={background}
          mode={mode}
          setMode={setMode}
          images={images}
          size={size}
          compact={variant === 'embedded'}
          select={(id, toggle) => {
            if (mode !== 'original') select(id, toggle)
          }}
          change={(id, props) => {
            const lead = layers.find(p => p.uid === id)
            if (!lead) return
            if (props.scale != null || !ids.includes(id)) patch(id, props, false)
            else
              modify(
                p => ({
                  x: p.x + (props.x ?? lead.x) - lead.x,
                  y: p.y + (props.y ?? lead.y) - lead.y,
                }),
                false,
              )
          }}
          begin={begin}
          exploded={exploded}
          fallback={fallback}
          busy={!!busy}
          topLeftSlot={stageTopLeft}
          onTextDoubleClick={uid => {
            select(uid)
            setTab('props')
            window.setTimeout(() => textEditorRef.current?.focus(), 40)
          }}
        />
        {(busy || message || (dirty && !saved)) && (
          <button
            type="button"
            className="ls-notice"
            role="status"
            onClick={() => setMessage('')}
          >
            {busy || message || '正在保存草稿…'}
          </button>
        )}
      </div>

      {/* 右侧：图1同款「图层 + 图层属性 / 智能编辑 + 底部提取/复位/删除」检查器 */}
      <aside className="ls-panel" aria-label="图层与属性面板" inert={!!busy}>
        <header className="ls-panel-top">
          <div className="ls-panel-title-row">
            <strong>图层</strong>
            <span className="ls-visible-stat">
              {visibleCount}/{layers.length} 可见
            </span>
          </div>
          <div className="ls-panel-quick-tools">
            <Tool
              label={mode === 'original' ? '退出原图对比' : '原图对比'}
              name="eye"
              size={14}
              aria-pressed={mode === 'original'}
              onClick={() => setMode(mode === 'original' ? initialMode : 'original')}
            />
            {onOpenSettings && <Tool label="分层设置" name="settings" size={14} onClick={onOpenSettings} />}
            <Tool
              label="导出 PSD / PNG"
              name="download"
              size={14}
              className="ls-trigger"
              aria-expanded={menu === 'export'}
              onClick={() => toggleMenu('export')}
            />
            {variant === 'embedded' && onExpand && (
              <Tool label="全屏精修" name="expand" size={14} onClick={onExpand} />
            )}
            {variant === 'fullscreen' && onClose && (
              <Tool label="退出全屏" name="shrink" size={14} onClick={onClose} />
            )}
          </div>
        </header>

        {/* 图层操作图标栏 */}
        <div className="ls-head-bar" role="toolbar" aria-label="图层管理操作">
          <Tool
            label="添加图层"
            name="add"
            disabled={layers.length >= 12}
            className="ls-trigger"
            onClick={() => toggleMenu('add')}
          />
          <Tool
            label="复制图层"
            name="copy"
            disabled={!current || layers.length >= 12}
            onClick={() => {
              if (!current) return
              replacePlanes(
                [
                  current,
                  {
                    ...current,
                    order: nextOrder,
                    group: undefined,
                    groupName: undefined,
                    uid: crypto.randomUUID(),
                    name: `${current.name.slice(0, 74)} 副本`,
                    sources: undefined,
                  },
                ],
                [current],
              )
            }}
          />
          <Tool
            label={multi ? '合并所选图层' : 'AI 拆分图层'}
            name={multi ? 'merge' : 'split'}
            disabled={multi ? !canMerge : blocked || !model || layers.length >= 12}
            onClick={() => operate(multi ? 'merge' : 'split')}
          />
          <Tool label="撤销 (Ctrl+Z)" name="undo" disabled={!past.length} onClick={() => undo()} />
          <Tool label="重做 (Ctrl+Shift+Z)" name="redo" disabled={!future.length} onClick={() => undo(true)} />
          <Tool label="同步合成图到画布" name="reset" onClick={syncCanvas} />
        </div>

        {/* 弹出菜单：添加图层 / 素材库 / 导出 PSD 与 PNG */}
        {menu === 'add' && (
          <div className="ls-flyout ls-add">
            <button
              type="button"
              onClick={() => {
                setMenu(undefined)
                addNewTextLayer()
              }}
            >
              <Glyph name="textType" size={15} />
              新建可编辑文字图层
            </button>
            <button type="button" onClick={() => setMenu('assets')}>
              <Glyph name="front" size={15} />
              从素材库添加图片
            </button>
            <button
              type="button"
              onClick={() => {
                setMenu(undefined)
                operate('import', true)
              }}
            >
              <Glyph name="upload" size={15} />
              从本地文件添加
            </button>
          </div>
        )}
        {(menu === 'assets' || menu === 'replace') && (
          <AssetPicker
            onPick={path => {
              setMenu(undefined)
              if (path) operate('import', menu === 'assets', current, path)
            }}
          />
        )}
        {menu === 'export' && (
          <div className="ls-flyout ls-export-menu">
            <div className="ls-row">
              <strong>导出分层结果</strong>
              <Tool name="close" label="关闭导出菜单" onClick={() => setMenu(undefined)} />
            </div>
            <ExportPreview layers={layers} size={size} images={images} />
            <small className="ls-export-meta">
              {size[0]} × {size[1]} px · {visibleCount} 层可见
            </small>
            <div className="ls-export-btns">
              <button
                type="button"
                className="ls-primary-btn"
                onClick={() => {
                  setMenu(undefined)
                  operate('psd')
                }}
              >
                <Glyph name="download" size={15} />
                导出分层 PSD
              </button>
              <button
                type="button"
                className="ls-outline-btn"
                onClick={() => {
                  setMenu(undefined)
                  operate('png')
                }}
              >
                <Glyph name="download" size={15} />
                导出合成 PNG
              </button>
              {current && (
                <button
                  type="button"
                  className="ls-outline-btn"
                  onClick={() => {
                    setMenu(undefined)
                    operate('single', false, current)
                  }}
                >
                  导出当前图层 PNG
                </button>
              )}
              <button
                type="button"
                className="ls-subtle-btn"
                onClick={() => {
                  setMenu(undefined)
                  operate('png', false, current, undefined, true)
                }}
              >
                保存合成图到素材库
              </button>
            </div>
          </div>
        )}

        {/* 图层列表 */}
        <div className="ls-list" role="listbox" aria-label="图层列表">
          {[...layers].reverse().map(p => {
            const isBg = p.kind === 'background' || layers[0]?.uid === p.uid
            return (
              <Fragment key={p.uid}>
                {p.group && layers.findLast(item => item.group === p.group) === p && (
                  <div className="ls-group">
                    <button
                      type="button"
                      onClick={() =>
                        setFolded(folded.includes(p.group!) ? folded.filter(g => g !== p.group) : [...folded, p.group!])
                      }
                    >
                      {folded.includes(p.group) ? '▸' : '▾'}
                    </button>
                    {renamingGroup === p.group ? (
                      <input
                        autoFocus
                        defaultValue={p.groupName}
                        maxLength={45}
                        onKeyDown={e => {
                          if (e.key === 'Enter') e.currentTarget.blur()
                        }}
                        onBlur={e => {
                          const groupName = e.target.value.trim()
                          if (groupName) commit(layers.map(l => (l.group === p.group ? { ...l, groupName } : l)))
                          setRenamingGroup('')
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        onDoubleClick={() => setRenamingGroup(p.group!)}
                        onClick={() => select(p.uid)}
                      >
                        {p.groupName}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        commit(layers.map(l => (l.group === p.group ? { ...l, group: undefined, groupName: undefined } : l)))
                      }
                    >
                      解组
                    </button>
                  </div>
                )}
                <div
                  hidden={!!p.group && folded.includes(p.group)}
                  data-group={!!p.group}
                  className="ls-item"
                  data-selected={ids.includes(p.uid)}
                  data-drop={drop === p.uid}
                  data-hidden={p.hidden}
                  data-uid={p.uid}
                  onPointerDown={e => {
                    if (e.button === 0 && !p.locked && (e.target as Element).closest('.ls-select')) {
                      dragged.current = { uid: p.uid, y: e.clientY, active: false }
                    }
                  }}
                  onPointerMove={e => {
                    const d = dragged.current
                    if (!d || d.uid !== p.uid || !(e.buttons & 1)) return
                    if (!d.active && Math.abs(e.clientY - d.y) < 5) return
                    d.active = true
                    e.currentTarget.setPointerCapture(e.pointerId)
                    const list = e.currentTarget.parentElement!
                    const rect = list.getBoundingClientRect()
                    if (e.clientY < rect.top + 24) list.scrollTop -= 12
                    if (e.clientY > rect.bottom - 24) list.scrollTop += 12
                    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.ls-item')
                    setDrop(target?.dataset.uid ?? '')
                  }}
                  onPointerUp={() => {
                    if (dragged.current?.active && drop) move(p, layers.findIndex(l => l.uid === drop))
                    dragged.current = null
                    setDrop('')
                  }}
                  onPointerCancel={() => {
                    dragged.current = null
                    setDrop('')
                  }}
                >
                  <button
                    type="button"
                    className="ls-select"
                    aria-label={p.name}
                    onDoubleClick={() => {
                      if (!p.locked) {
                        setIds([p.uid])
                        setRenaming(p.uid)
                      }
                    }}
                    onClick={e => {
                      if (e.shiftKey) {
                        const anchor = layers.find(l => l.uid === rangeAnchor.current) ?? current ?? p
                        rangeAnchor.current = anchor.uid
                        const from = layers.indexOf(anchor)
                        const to = layers.indexOf(p)
                        setIds(layers.slice(Math.min(from, to), Math.max(from, to) + 1).map(l => l.uid))
                      } else if (e.ctrlKey || e.metaKey) {
                        rangeAnchor.current = p.uid
                        setIds(ids.includes(p.uid) ? ids.filter(uid => uid !== p.uid) : [...ids, p.uid])
                      } else {
                        select(p.uid)
                      }
                    }}
                  >
                    <Thumbnail plane={p} image={images.get(media(p))} size={size} />
                    {renaming === p.uid ? (
                      <input
                        className="ls-inline-rename"
                        aria-label="图层名称"
                        autoFocus
                        defaultValue={p.name}
                        maxLength={80}
                        onClick={e => e.stopPropagation()}
                        onBlur={e => renameLayer(e.target.value)}
                        onKeyDown={e => {
                          e.stopPropagation()
                          if (e.key === 'Enter') e.currentTarget.blur()
                          if (e.key === 'Escape') setRenaming('')
                        }}
                      />
                    ) : (
                      <span className="ls-item-name">{p.name}</span>
                    )}
                    <small className="ls-item-kind">
                      {layerTypeLabel(p, isBg)}
                      {p.versions.length > 1 ? ` · v${p.version + 1}` : ''}
                    </small>
                  </button>
                  <div className="ls-actions">
                    {onExtractToCanvas && (
                      <Tool
                        label={`提取「${p.name}」到画布`}
                        name="extractCanvas"
                        size={13}
                        onClick={() => extractPlanesToCanvas([p])}
                      />
                    )}
                    <Tool
                      label={(p.locked ? '解锁 ' : '锁定 ') + p.name}
                      name={p.locked ? 'lock' : 'unlock'}
                      size={13}
                      aria-pressed={p.locked}
                      onClick={() => patch(p.uid, { locked: !p.locked })}
                    />
                    <Tool
                      label={(p.hidden ? '显示 ' : '隐藏 ') + p.name}
                      name={p.hidden ? 'hidden' : 'eye'}
                      size={13}
                      aria-pressed={p.hidden}
                      onClick={() => patch(p.uid, { hidden: !p.hidden })}
                    />
                    <Tool
                      label={`删除 ${p.name}`}
                      name="trash"
                      size={13}
                      disabled={p.locked || layers.length <= 1}
                      onClick={() => removeTargets([p])}
                    />
                  </div>
                </div>
              </Fragment>
            )
          })}
        </div>

        {/* 双 Tab 分段切换：图层属性 | 智能编辑 */}
        <div className="ls-seg-tabs" role="tablist" aria-label="检查器面板切换">
          <button
            id={propsTabId}
            type="button"
            role="tab"
            aria-selected={tab === 'props'}
            aria-controls={propsPanelId}
            onClick={() => setTab('props')}
          >
            图层属性
          </button>
          <button
            id={aiTabId}
            type="button"
            role="tab"
            aria-selected={tab === 'ai'}
            aria-controls={aiPanelId}
            onClick={() => setTab('ai')}
          >
            <Glyph name="wand" size={13} />
            智能编辑
          </button>
        </div>

        {/* 检查器主体滚区 */}
        <div className="ls-inspector-scroll">
          {!current || ids.length === 0 ? (
            <p className="ls-empty-tip">点击画布或上方列表选择一个图层开始编辑</p>
          ) : tab === 'props' ? (
            <section
              id={propsPanelId}
              role="tabpanel"
              aria-labelledby={propsTabId}
              className="ls-props-panel"
            >
              <fieldset disabled={blocked} className="ls-fieldset">
                {/* 排列与居中 6 按钮行 */}
                <div className="ls-arrange-row" role="group" aria-label="层级排列与居中">
                  <Tool
                    name="front"
                    label="置于顶层"
                    size={14}
                    disabled={multi || index === layers.length - 1}
                    onClick={() => move(current, layers.length - 1)}
                  />
                  <Tool
                    name="up"
                    label="上移一层"
                    size={14}
                    disabled={multi || index === layers.length - 1}
                    onClick={() => move(current, index + 1)}
                  />
                  <Tool
                    name="down"
                    label="下移一层"
                    size={14}
                    disabled={multi || index <= 0}
                    onClick={() => move(current, index - 1)}
                  />
                  <Tool
                    name="back"
                    label="置于底层"
                    size={14}
                    disabled={multi || index <= 0}
                    onClick={() => move(current, 0)}
                  />
                  <Tool name="centerX" label="水平居中" size={14} onClick={() => center('x')} />
                  <Tool name="centerY" label="垂直居中" size={14} onClick={() => center('y')} />
                </div>

                {/* X / Y 坐标双列输入框 */}
                <div className="ls-xy-grid">
                  {(['x', 'y'] as const).map(axis => (
                    <label
                      key={axis}
                      className="ls-xy-box"
                      onPointerDown={e => {
                        if (blocked || e.button !== 0 || e.target instanceof HTMLInputElement) return
                        const element = e.currentTarget
                        const start = e.clientX
                        let started = false
                        element.setPointerCapture(e.pointerId)
                        element.onpointermove = event => {
                          const dx = event.clientX - start
                          if (!started && Math.abs(dx) < 3) return
                          if (!started) begin()
                          started = true
                          modify(p => ({ [axis]: p[axis] + Math.round(dx * (event.shiftKey ? 2 : 1)) }), false)
                        }
                        element.onlostpointercapture = () => {
                          element.onpointermove = null
                          element.onlostpointercapture = null
                        }
                      }}
                    >
                      <span className="ls-xy-axis">{axis.toUpperCase()}</span>
                      <input
                        type="number"
                        value={Math.round(current[axis] + origin(axis))}
                        onChange={e =>
                          modify(p => ({
                            [axis]: p[axis] + Number(e.target.value) - origin(axis) - current[axis],
                          }))
                        }
                      />
                      <span className="ls-xy-unit">px</span>
                    </label>
                  ))}
                </div>

                {/* 缩放 / 不透明度 / 羽化 三组彩色填充滑块 */}
                <div className="ls-sliders-stack">
                  <RangeSlider
                    label="缩放"
                    value={Math.round(current.scale * 100)}
                    min={5}
                    max={500}
                    unit="%"
                    disabled={blocked}
                    onStart={begin}
                    onChange={(val, committed) => modify(p => transformScale(p, val / 100), committed)}
                  />
                  <RangeSlider
                    label="不透明度"
                    value={Math.round(current.opacity * 100)}
                    min={0}
                    max={100}
                    unit="%"
                    disabled={blocked}
                    onStart={begin}
                    onChange={(val, committed) => modify(() => ({ opacity: val / 100 }), committed)}
                  />
                  <RangeSlider
                    label="羽化"
                    value={Math.round(current.feather)}
                    min={0}
                    max={40}
                    unit="px"
                    disabled={blocked}
                    onStart={begin}
                    onChange={(val, committed) => modify(() => ({ feather: val }), committed)}
                  />
                </div>

                {/* 文字图层专属编辑区块 */}
                {!multi && current.textData ? (
                  <div className="ls-text-editor">
                    <div className="ls-row">
                      <span className="ls-sub-label">可编辑文字</span>
                      {current.textData.sourceImagePath && (
                        <button type="button" className="ls-text-link" onClick={revertTextToImage}>
                          恢复图片图层
                        </button>
                      )}
                    </div>
                    <textarea
                      ref={textEditorRef}
                      rows={2}
                      className="ls-text-area"
                      value={current.textData.content}
                      placeholder="输入图层文字内容…"
                      onChange={e => patchText(current.uid, { content: e.target.value })}
                    />
                    <div className="ls-text-style-grid">
                      <label className="ls-mini-field">
                        <span>字号</span>
                        <input
                          type="number"
                          min={10}
                          max={320}
                          value={Math.round(current.textData.fontSize)}
                          onChange={e =>
                            patchText(current.uid, {
                              fontSize: Math.max(10, Math.min(320, Number(e.target.value) || 24)),
                            })
                          }
                        />
                      </label>
                      <label className="ls-mini-field">
                        <span>字重</span>
                        <select
                          value={current.textData.fontWeight}
                          onChange={e => patchText(current.uid, { fontWeight: Number(e.target.value) })}
                        >
                          <option value={400}>常规</option>
                          <option value={500}>中等</option>
                          <option value={700}>粗体</option>
                        </select>
                      </label>
                      <label className="ls-mini-field">
                        <span>颜色</span>
                        <input
                          type="color"
                          value={current.textData.color}
                          onChange={e => patchText(current.uid, { color: e.target.value })}
                        />
                      </label>
                      <label className="ls-mini-field">
                        <span>对齐</span>
                        <select
                          value={current.textData.align}
                          onChange={e =>
                            patchText(current.uid, { align: e.target.value as LayerTextData['align'] })
                          }
                        >
                          <option value="left">左对齐</option>
                          <option value="center">居中</option>
                          <option value="right">右对齐</option>
                        </select>
                      </label>
                    </div>
                    <div className="ls-text-style-row">
                      <label className="ls-mini-field">
                        <span>字体</span>
                        <select
                          aria-label="字体"
                          value={current.textData.fontFamily}
                          onChange={e => patchText(current.uid, { fontFamily: e.target.value })}
                        >
                          {LAYER_FONT_FAMILIES.map(f => (
                            <option key={f.label} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="ls-stroke-toggle">
                        <span>描边</span>
                        <input
                          type="number"
                          min={0}
                          max={20}
                          value={Math.round(current.textData.strokeWidth)}
                          onChange={e =>
                            patchText(current.uid, {
                              strokeWidth: Math.max(0, Math.min(20, Number(e.target.value) || 0)),
                            })
                          }
                        />
                        <span>px</span>
                      </label>
                    </div>
                  </div>
                ) : (
                  /* 图1同款双并排快捷按钮：识别为可编辑文字 | 重绘图片 */
                  <div className="ls-quick-pair">
                    <button
                      type="button"
                      className="ls-pair-btn"
                      disabled={multi || !ocrModel}
                      title={!ocrModel ? '请先在 API 设置配置识图模型' : '识别该图层文字并转为可编辑文字层'}
                      onClick={recognizeLayerAsText}
                    >
                      <Glyph name="textScan" size={14} />
                      <span>识别为可编辑文字</span>
                    </button>
                    <button
                      type="button"
                      className="ls-pair-btn"
                      onClick={() => {
                        setTab('ai')
                        window.setTimeout(() => aiTextareaRef.current?.focus(), 40)
                      }}
                    >
                      <Glyph name="repaint" size={14} />
                      <span>重绘图片</span>
                    </button>
                  </div>
                )}

                {/* 可折叠区块：图像调色（原生 details + summary + ::details-content 动画） */}
                <details className="ls-accordion">
                  <summary className="ls-accordion-summary">
                    <span className="ls-accordion-title">
                      <Glyph name="palette" size={14} />
                      <span>图像调色</span>
                    </span>
                    <span className="ls-accordion-meta">
                      {activeAdjCount ? `已调 ${activeAdjCount} 项` : '无调整'}
                    </span>
                  </summary>
                  <div className="ls-accordion-body">
                    <RangeSlider
                      label="亮度"
                      value={Math.round(currentAdj.brightness)}
                      min={-100}
                      max={100}
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('brightness', val, committed)}
                    />
                    <RangeSlider
                      label="对比度"
                      value={Math.round(currentAdj.contrast)}
                      min={-100}
                      max={100}
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('contrast', val, committed)}
                    />
                    <RangeSlider
                      label="饱和度"
                      value={Math.round(currentAdj.saturation)}
                      min={-100}
                      max={100}
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('saturation', val, committed)}
                    />
                    <RangeSlider
                      label="色相"
                      value={Math.round(currentAdj.hue)}
                      min={-180}
                      max={180}
                      unit="°"
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('hue', val, committed)}
                    />
                    <RangeSlider
                      label="色温"
                      value={Math.round(currentAdj.temperature)}
                      min={-100}
                      max={100}
                      disabled={blocked}
                      onStart={begin}
                      onChange={(val, committed) => updateAdjustment('temperature', val, committed)}
                    />
                    {activeAdjCount > 0 && (
                      <button
                        type="button"
                        className="ls-subtle-btn"
                        onClick={() => modify(() => ({ adjustments: { ...DEFAULT_COLOR_ADJUSTMENTS } }))}
                      >
                        重置图像调色
                      </button>
                    )}
                  </div>
                </details>
              </fieldset>
            </section>
          ) : (
            /* 智能编辑 Tab */
            <section id={aiPanelId} role="tabpanel" aria-labelledby={aiTabId} className="ls-ai-panel">
              <fieldset disabled={blocked} className="ls-fieldset">
                <div className="ls-row">
                  <span className="ls-sub-label">编辑模型</span>
                  {!multi && current.versions.length > 1 && (
                    <select
                      className="ls-ver-select"
                      aria-label="图层版本"
                      value={current.version}
                      onChange={e => patch(current.uid, { version: Number(e.target.value) })}
                    >
                      {current.versions.map((path, i) => (
                        <option key={path} value={i}>
                          v{i + 1}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <select
                  aria-label="图片编辑模型"
                  className="ls-select-field"
                  value={modelIndex}
                  onChange={e => setModelIndex(Number(e.target.value))}
                >
                  {!models.length && <option>请先配置图片编辑模型</option>}
                  {models.map((m, i) => (
                    <option key={i} value={i}>
                      {m.label}
                    </option>
                  ))}
                </select>

                <div className="ls-prompt">
                  <textarea
                    ref={aiTextareaRef}
                    rows={2}
                    placeholder={
                      multi
                        ? `描述如何批量重绘这 ${movable.length} 个图层…`
                        : `描述如何重绘或修改「${current.name}」…`
                    }
                    value={prompt}
                    onChange={e => setPrompt(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && model && prompt.trim()) {
                        e.preventDefault()
                        operate('edit')
                      }
                    }}
                  />
                  <Tool
                    name="arrow"
                    label="执行 AI 重绘"
                    disabled={!model || !prompt.trim()}
                    onClick={() => operate('edit')}
                  />
                </div>

                <div className="ls-ai-grid">
                  {!multi && (
                    <button type="button" className="ls-pair-btn" onClick={() => operate('import')}>
                      <Glyph name="upload" size={14} />
                      <span>本地替换</span>
                    </button>
                  )}
                  {!multi && (
                    <button type="button" className="ls-pair-btn" onClick={() => setMenu('replace')}>
                      <Glyph name="front" size={14} />
                      <span>素材库替换</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ls-pair-btn"
                    disabled={multi || !model || layers.length >= 12}
                    onClick={() => operate('split')}
                  >
                    <Glyph name="split" size={14} />
                    <span>拆分图层</span>
                  </button>
                  <button
                    type="button"
                    className="ls-pair-btn"
                    disabled={multi}
                    onClick={() => operate(model ? 'enhance' : 'upscale')}
                  >
                    <Glyph name="spark" size={14} />
                    <span>{model ? 'AI 高清放大' : '本地 2×'}</span>
                  </button>
                  <button
                    type="button"
                    className="ls-pair-btn"
                    disabled={multi || !model}
                    onClick={() => operate('extract')}
                  >
                    <Glyph name="reset" size={14} />
                    <span>重提原图</span>
                  </button>
                  {multi ? (
                    <button type="button" className="ls-pair-btn" onClick={() => groupSelection()}>
                      <span>{grouped ? '取消编组' : '编组图层'}</span>
                    </button>
                  ) : current.sources?.length ? (
                    <button type="button" className="ls-pair-btn" onClick={restoreMerged}>
                      <span>恢复合并前</span>
                    </button>
                  ) : (
                    <button type="button" className="ls-pair-btn" disabled={multi} onClick={() => operate('upscale')}>
                      <span>本地 2× 放大</span>
                    </button>
                  )}
                </div>

                <div className="ls-extra-controls">
                  <label className="ls-row">
                    <span>旋转角度</span>
                    <span className="ls-inline-num">
                      <input
                        type="number"
                        disabled={multi}
                        value={Math.round(current.rotation)}
                        min={-180}
                        max={180}
                        onChange={e =>
                          patch(current.uid, {
                            rotation: Math.max(-180, Math.min(180, Number(e.target.value) || 0)),
                          })
                        }
                      />
                      °
                    </span>
                  </label>
                  <label className="ls-row">
                    <span>预览底色</span>
                    <span className="ls-color">
                      <input
                        type="color"
                        value={background}
                        onChange={e => {
                          setBackground(e.target.value)
                          localStorage.setItem('layer-background:' + job.id, e.target.value)
                        }}
                      />
                      {background.toUpperCase()}
                    </span>
                  </label>
                </div>
              </fieldset>
            </section>
          )}
        </div>

        {/* 图1同款底部三键操作栏：提取到画布 | 复位 | 删除 */}
        <footer className="ls-foot-bar">
          <button
            type="button"
            className="ls-foot-extract"
            disabled={!!busy || (!selected.length && !layers.length) || !onExtractToCanvas}
            title={
              selected.length > 1
                ? `将选中的 ${selected.length} 个图层提取为画布独立图片节点`
                : selected.length === 1
                  ? `将「${selected[0].name}」提取到画布`
                  : '将全部可见图层提取到画布'
            }
            onClick={() => extractPlanesToCanvas(selected.length ? selected : layers.filter(l => !l.hidden))}
          >
            <Glyph name="extractCanvas" size={14} />
            <span>提取到画布</span>
          </button>
          <button
            type="button"
            className="ls-foot-btn"
            disabled={!!busy}
            title="复位当前选中图层参数（若无变化则复位全部）"
            onClick={resetSelectedOrAll}
          >
            <Glyph name="reset" size={14} />
            <span>复位</span>
          </button>
          <button
            type="button"
            className="ls-foot-btn is-danger"
            disabled={!!busy || (!movable.length && !onDeleteNode) || (movable.length > 0 && layers.length <= 1 && !onDeleteNode)}
            title={movable.length && layers.length > 1 ? '删除所选图层' : '删除此图层分解节点'}
            onClick={() => {
              if (movable.length && layers.length > 1) removeTargets()
              else onDeleteNode?.()
            }}
          >
            <Glyph name="trash" size={14} />
            <span>删除</span>
          </button>
        </footer>
      </aside>
    </div>
  )
}

type FullscreenProps = LayerWorkspaceProps & {
  onClose: () => void
  onSettings?: (revision: number, draft: CanvasLayerJob['draft']) => void
}

export function LayerStudio(props: FullscreenProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const latestRef = useRef<{ revision: number; draft: CanvasLayerJob['draft'] }>({
    revision: props.job.revision ?? 0,
    draft: props.job.draft,
  })

  useEffect(() => {
    const node = dialog.current
    if (node && !node.open) node.showModal()
  }, [])

  const closeAndSync = () => {
    props.onSettings?.(latestRef.current.revision, latestRef.current.draft)
    props.onClose()
  }

  return (
    <dialog
      ref={dialog}
      className="layer-studio nodrag nopan nowheel"
      aria-label="图层分解全屏精修"
      onCancel={e => {
        e.preventDefault()
        closeAndSync()
      }}
    >
      <div className="ls-dialog-topbar">
        <div className="ls-dialog-title">
          <Glyph name="layers" size={16} />
          <h1>图层分解 · {props.job.draft?.length ?? props.job.layers.filter(l => l.path).length} 层</h1>
          {props.job.size && (
            <span>
              {props.job.size[0]} × {props.job.size[1]}
            </span>
          )}
        </div>
        <button type="button" className="ls-dialog-close" aria-label="关闭全屏精修" onClick={closeAndSync}>
          <Glyph name="close" size={16} />
          <span>返回画布</span>
        </button>
      </div>
      <div className="ls-dialog-body">
        <LayerWorkspace
          {...props}
          variant="fullscreen"
          onClose={closeAndSync}
          onDraftSaved={(rev, draft) => {
            latestRef.current = { revision: rev, draft }
            props.onDraftSaved?.(rev, draft)
          }}
          onPublished={(rev, draft) => {
            latestRef.current = { revision: rev, draft }
            props.onPublished?.(rev, draft)
          }}
        />
      </div>
    </dialog>
  )
}
