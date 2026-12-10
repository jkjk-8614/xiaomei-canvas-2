import { useEffect, useId, useRef, useState } from 'react'
import { useStore } from '@xyflow/react'
import { api } from '../api'
import { IconImageTool, IconX } from '../components/NavIcons'
import { canvasChatOptions, canvasImageEditProviders, imageModelsForProvider } from '../providerCapabilities'
import { useWorkbench } from '../store'
import { NodeError } from './CanvasNodeTools'
import { useNodeAction } from './canvasNodeData'
import { imageTextRecognitionPrompt, readImageTextGroups, type ImageTextGroup } from './canvasImageText'
import './CanvasImageOcr.css'

const introduction = '选择平台和识字模型后，点击识别文字'

export type OcrEdit = { providerId: string; model: string; prompt: string }

export function CanvasImageOcr({ id, path, preferred, onGenerate, onClose }: {
  id: string; path: string; preferred?: { providerId?: string; model?: string }
  onGenerate: (input: OcrEdit) => Promise<void>; onClose: () => void
}) {
  const node = useStore(state => state.nodeLookup.get(id))
  const [viewportX, viewportY, zoom] = useStore(state => state.transform)
  const stageWidth = useStore(state => state.width)
  const stageHeight = useStore(state => state.height)
  const providers = useWorkbench(state => state.providers)
  const image = useWorkbench(state => state.imageCache[path])
  const ensureImage = useWorkbench(state => state.ensureImageUrl)
  const action = useNodeAction()
  const [working, setWorking] = useState<'recognize' | 'generate'>()
  const [providerId, setProvider] = useState('')
  const [model, setModel] = useState('')
  const [editModel, setEditModel] = useState<string>()
  const [groups, setGroups] = useState<ImageTextGroup[]>([])
  const [recognized, setRecognized] = useState(false)
  const [showModels, setShowModels] = useState(true)
  const [focusedGroup, setFocusedGroup] = useState<number>()
  const closeButton = useRef<HTMLButtonElement>(null)
  const titleId = useId()
  const settingsId = useId()
  const recognitionProviders = canvasChatOptions(providers.filter(p => p.transport !== 'http' || p.hasKey)).providers
    .filter(p => p.models.length > 0)
  const availableModels = recognitionProviders.find(p => p.id === providerId)?.models ?? []
  const editProviders = [
    ...canvasImageEditProviders(providers),
    ...providers
      .filter(p => p.transport === 'dreamina')
      .map(p => ({ ...p, models: imageModelsForProvider(p) }))
      .filter(p => p.models.length > 0),
  ]
  const editModels = editProviders.flatMap(provider => provider.models.map(name => ({
    key: JSON.stringify([provider.id, name]), providerId: provider.id, model: name, label: `${provider.name} · ${name}`,
  })))
  const edit = editModels.find(option => option.key === editModel)
    ?? editModels.find(option => option.providerId === preferred?.providerId && option.model === preferred?.model)
    ?? editModels[0]
  const edits = groups.filter(group => group.edited !== group.text)
  const busy = action.busy
  const width = Math.max(0, Math.min(360, stageWidth - 24))
  const height = Math.max(0, Math.min(650, stageHeight - 24))
  const source = node?.internals.positionAbsolute
  const nextToSource = (source?.x ?? 0) * zoom + viewportX + (node?.measured.width ?? 0) * zoom + 12
  const left = Math.max(12, Math.min(nextToSource, stageWidth - width - 12))
  const top = Math.max(12, Math.min((source?.y ?? 0) * zoom + viewportY - 28, stageHeight - height - 12))

  useEffect(() => { closeButton.current?.focus({ preventScroll: true }) }, [])
  useEffect(() => { void ensureImage(path) }, [ensureImage, path])

  function recognizeText() {
    if (busy || !availableModels.includes(model)) return
    setWorking('recognize')
    void action.run(async () => {
      const { reply } = await api.runMultimodalChat({ providerId, model, userPrompt: imageTextRecognitionPrompt, imagePaths: [path] })
      setGroups(readImageTextGroups(reply))
      setRecognized(true)
      setFocusedGroup(undefined)
    })
  }

  const subtitle = busy && working === 'recognize' ? '正在识别文字…' : action.error ||
    (recognized && !groups.length ? '没有识别到可编辑文字' : introduction)

  return <section className="canvas-ocr-panel nodrag nopan nowheel" role="dialog" aria-labelledby={titleId}
    style={{ left, top, width, height }} onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape' && !busy) onClose()
    }}>
    <header>
      <span className="canvas-ocr-icon"><IconImageTool tool="scanText" size={21} /></span>
      <div><h2 id={titleId}>OCR 智能改字</h2><p role="status">{subtitle}</p></div>
      <button type="button" ref={closeButton} aria-label="关闭 OCR 面板" disabled={busy} onClick={onClose}><IconX size={20} /></button>
    </header>
    <form aria-labelledby={titleId} onSubmit={event => {
      event.preventDefault()
      if (!edit || !edits.length || busy) return
      setWorking('generate')
      void action.run(async () => {
        const changes = edits.map(({ text, edited, box }) => ({ 原文: text, 替换为: edited, 位置: box }))
        const prompt = `在原图中修改指定文字，保留其他区域、排版、字形风格和光照。位置为从左上角起的相对坐标。替换为空时去除该处文字。\n${JSON.stringify(changes)}`
        await onGenerate({ providerId: edit.providerId, model: edit.model, prompt })
        onClose()
      })
    }}>
      <div className="canvas-ocr-results">
        {!groups.length ? <div className="canvas-ocr-empty"><IconImageTool tool="scanSearch" size={23} />{introduction}</div> : <>
          {image && <div className="canvas-ocr-preview">
            <img alt="待改字原图" src={image} draggable={false} />
            {groups.map((group, index) => group.box && <span key={index} className={index === focusedGroup ? 'is-active' : ''}
              style={{ left: `${group.box.x * 100}%`, top: `${group.box.y * 100}%`,
                width: `${group.box.width * 100}%`, height: `${group.box.height * 100}%` }} />)}
          </div>}
          {groups.map((group, index) => <label key={index} className="canvas-ocr-group">
            <span>{group.text}</span>
            <textarea name={`text-${index + 1}`} aria-label={`修改第 ${index + 1} 组文字`} rows={1}
              disabled={busy} value={group.edited} onFocus={() => setFocusedGroup(index)} onChange={event => {
                setGroups(current => current.map((item, i) => i === index ? { ...item, edited: event.target.value } : item))
              }} />
          </label>)}
        </>}
      </div>
      <div className="canvas-ocr-settings">
        <div className="canvas-ocr-settings-heading">
          <strong>识别 {groups.length} 组 · 已改 {edits.length} 组</strong>
          <button type="button" aria-expanded={showModels} aria-controls={settingsId} onClick={() => setShowModels(!showModels)}>
            模型 <span aria-hidden="true">{showModels ? '⌃' : '⌄'}</span>
          </button>
        </div>
        <div id={settingsId} className="canvas-ocr-fields" hidden={!showModels}>
          <label>API 平台<span className="canvas-ocr-select"><IconImageTool tool="server" size={15} /><select name="provider" disabled={busy} value={providerId} onChange={event => {
            setProvider(event.target.value)
            setModel('')
          }}>
            <option value="">请选择 API 平台</option>
            {recognitionProviders.map(provider => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
          </select></span></label>
          <label>识字模型<span className="canvas-ocr-select"><IconImageTool tool="scanText" size={15} /><select name="recognition-model" disabled={!providerId || busy} value={model} onChange={event => setModel(event.target.value)}>
            <option value="">{providerId ? '请选择识字模型' : '请先选择 API 平台'}</option>
            {availableModels.map(name => <option key={name} value={name}>{name}</option>)}
          </select></span></label>
          <small>请选择支持图片输入的 API 或 CLI 模型。CLI 使用当前登录的账户识别文字。</small>
          <label>改字模型<span className="canvas-ocr-select"><IconImageTool tool="generate" size={15} /><select name="edit-model" disabled={!editModels.length || busy} value={edit?.key ?? ''} onChange={event => setEditModel(event.target.value)}>
            {!editModels.length && <option value="">请先配置生图模型</option>}
            {editModels.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select></span></label>
          <small>模型列表来自当前 API 设置，可随平台配置更新</small>
        </div>
      </div>
      <footer>
        <button type="button" disabled={busy || !availableModels.includes(model)} onClick={recognizeText}>
          <IconImageTool tool="scanText" />识别文字
        </button>
        <button type="submit" disabled={busy || !edits.length || !edit}>
          <IconImageTool tool="edit" />{busy && working === 'generate' ? '正在提交…' : '生成改字图'}
        </button>
      </footer>
      {!edit && !!edits.length && <NodeError error="请先配置支持图片编辑的生图模型" />}
    </form>
  </section>
}
