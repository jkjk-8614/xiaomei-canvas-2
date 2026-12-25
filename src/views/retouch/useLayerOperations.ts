import { api, layerMedia as media, type LayerPlane, type StudioAction } from '../../api'
import { useWorkbench } from '../../store'
import { createDefaultTextData, LAYER_TEXT_OCR_PROMPT, parseRecognizedTextLayer, renderTextLayerCanvas } from './layerRenderUtils'
import { useLayerDrop } from './useLayerDrop'
import { makePlane } from './layerWorkspaceModel'
import type { useLayerWorkspaceState } from './useLayerWorkspaceState'
import type { LayerWorkspace } from './LayerStudio'

type SourceProps = Parameters<typeof LayerWorkspace>[0]

interface Inputs {
  layerWorkspaceState: ReturnType<typeof useLayerWorkspaceState>
  source: SourceProps['source']
  job: SourceProps['job']
  onExtractToCanvas: SourceProps['onExtractToCanvas']
  variant: Exclude<SourceProps['variant'], undefined>
}

export function useLayerOperations({ layerWorkspaceState, source, job, onExtractToCanvas, variant }: Inputs) {
  const {
    layers, setMessage, run, size, revision, nextOrder, commit, setTab, textEditorRef, current,
    ocrModel, images, patch, pushToast, rasterizeDirtyTextPlanes, ids, prompt, multi, model, grouped,
    replacePlanes, busy,
  } = layerWorkspaceState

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

  return { operate, addNewTextLayer, extractPlanesToCanvas, revertTextToImage, recognizeLayerAsText }
}
