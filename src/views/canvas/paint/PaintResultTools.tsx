import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { api, type CanvasImageRotation } from '../../../api'
import { IconImageTool, IconLayers, IconX } from '../../../components/NavIcons'
import { ImageDirection, type ImageDirectionTool } from '../images/ImageDirection'
import { useWorkbench } from '../../../store'
import { CanvasNodeImageEditor, type CanvasImageEditorHandle, type CanvasImageEditorMode } from '../images/CanvasImageCrop'
import { CanvasImageCompression } from '../images/CanvasImageCompression'
import { CanvasImageVector } from '../images/CanvasImageVector'
import { NodeError } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { type PaintNodeData } from '../graph/nodeTypes'
import { emptyRotation, type RotationPreview } from '../media/uploadGeometry'

export function PaintResultTools({ id, path, originalPath, data, onReplace, onPreviewRotation, style, tallImage, gridImages, gridFold, downloadPaths, svgPath }: {
  id: string; path: string; originalPath?: string
  data: Pick<PaintNodeData, 'assetKind' | 'canvasImages' | 'onChange' | 'onCrop' | 'onCreateMask' | 'onDetailRepair' | 'onEditImage' | 'onSaveBrush' | 'onEraseRegion' | 'onExpandImage' | 'onOpenOcr' | 'onOpenSmartEdit' | 'onAddCamera' | 'onOpenLayers' | 'onOpenLongSlices' | 'onRemoveImageBackground' | 'onOutputImageGrid' | 'gridSliceGap'>
    & { providerId?: string; model?: string; groupCutoutBusy?: boolean }
  onReplace: (path: string) => void
  onPreviewRotation: (preview?: RotationPreview) => void
  style: CSSProperties
  tallImage: boolean
  gridImages?: string[]
  gridFold?: { folded: boolean; toggle: () => void }
  downloadPaths?: string[]
  svgPath?: string
}) {
  const toolbar = useRef<HTMLDivElement>(null)
  const imageEditor = useRef<CanvasImageEditorHandle>(null)
  const settings = useRef<HTMLDivElement>(null)
  const settingsTrigger = useRef<HTMLButtonElement>(null)
  const settingsId = useId()
  const [settingsHost, setSettingsHost] = useState<Element | null>(null)
  const [compressionOpen, setCompressionOpen] = useState(false)
  const [vectorOpen, setVectorOpen] = useState(false)
  const [direction, setDirection] = useState<ImageDirectionTool>()
  const [rotation, setRotation] = useState<CanvasImageRotation>()
  const rotating = !!rotation
  const showLongSlices = tallImage && !!data.onOpenLongSlices
  const action = useNodeAction()
  const pushToast = useWorkbench(state => state.pushToast)

  useEffect(() => {
    const bar = toolbar.current
    if (!bar || 'focusGroup' in HTMLElement.prototype) return
    const buttons = Array.from(bar.querySelectorAll<HTMLButtonElement>(':scope > button'))
    function focusButton(active: HTMLButtonElement) {
      for (const button of buttons) button.tabIndex = button === active ? 0 : -1
    }
    function handleFocus(event: FocusEvent) {
      if (event.target instanceof HTMLButtonElement && buttons.includes(event.target)) focusButton(event.target)
    }
    function handleKey(event: globalThis.KeyboardEvent) {
      const current = buttons.indexOf(event.target as HTMLButtonElement)
      if (current === -1) return
      const direction = bar && getComputedStyle(bar).direction === 'rtl' ? -1 : 1
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
        event.key === 'ArrowLeft' ? current - direction : event.key === 'ArrowRight' ? current + direction : undefined
      if (index === undefined) return
      event.preventDefault()
      event.stopPropagation()
      buttons[(index + buttons.length) % buttons.length].focus()
    }
    if (buttons[0]) focusButton(buttons[0])
    bar.addEventListener('focusin', handleFocus)
    bar.addEventListener('keydown', handleKey)
    return () => {
      bar.removeEventListener('focusin', handleFocus)
      bar.removeEventListener('keydown', handleKey)
    }
  }, [rotating, showLongSlices])

  useEffect(() => () => onPreviewRotation(undefined), [onPreviewRotation])

  useLayoutEffect(() => {
    const button = settingsTrigger.current
    const panel = settings.current
    if (!settingsHost || !button || !panel) return

    // React Flow 平移和缩放只改变 transform，不会触发 resize 或 scroll。
    let frame: number
    const position = () => {
      const rect = button.getBoundingClientRect()
      const { clientWidth, clientHeight } = document.documentElement
      const above = rect.top - 13
      const below = clientHeight - rect.bottom - 13
      const height = Math.min(panel.scrollHeight + panel.offsetHeight - panel.clientHeight, 520, clientHeight * 0.7)
      const flip = below < height && above > below
      const available = Math.max(0, flip ? above : below)
      const left = Math.max(8, Math.min(rect.right - panel.offsetWidth, clientWidth - panel.offsetWidth - 8))
      const top = flip ? rect.top - 5 - Math.min(height, available) : rect.bottom + 5
      panel.style.maxHeight = Math.min(height, available) + 'px'
      panel.style.left = left + 'px'
      panel.style.top = top + 'px'
      frame = requestAnimationFrame(position)
    }
    const dismiss = (event: Event) => {
      const path = event.composedPath()
      if (!path.includes(button) && !path.includes(panel)) setSettingsHost(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setSettingsHost(null)
      button.focus({ preventScroll: true })
    }
    position()
    panel.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss, true)
    window.addEventListener('keydown', escape, true)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss, true)
      window.removeEventListener('keydown', escape, true)
    }
  }, [settingsHost])

  function startTool(run: () => void) {
    setDirection(undefined)
    setSettingsHost(null)
    settingsTrigger.current?.focus({ preventScroll: true })
    run()
  }

  function openEditor(mode: CanvasImageEditorMode) {
    startTool(() => imageEditor.current?.open(mode))
  }

  function editRotation(next?: CanvasImageRotation) {
    setRotation(next)
    onPreviewRotation(next ? { path, rotation: next } : undefined)
  }

  const rotationButtons = rotation && [
    { label: '上下镜像', icon: 'flipVertical', next: { ...rotation, flipVertical: !rotation.flipVertical } },
    { label: '左右镜像', icon: 'flipHorizontal', next: { ...rotation, flipHorizontal: !rotation.flipHorizontal } },
    { label: '向左 90°', icon: 'rotateLeft', next: { quarterTurns: (rotation.quarterTurns + 3) % 4, flipHorizontal: rotation.flipVertical, flipVertical: rotation.flipHorizontal } },
    { label: '向右 90°', icon: 'rotateRight', next: { quarterTurns: (rotation.quarterTurns + 1) % 4, flipHorizontal: rotation.flipVertical, flipVertical: rotation.flipHorizontal } },
  ] as const

  return <div className="paint-result-actions nodrag nopan nowheel" style={style}>
    <div className={`paint-result-toolbar${gridFold ? ' is-grid-slice-toolbar' : ''}${rotating ? ' canvas-rotation-toolbar' : ''}`}
      ref={toolbar} role="toolbar" aria-label={rotating ? '旋转图片' : '图片操作'} {...{ focusgroup: 'toolbar wrap' }}
      onKeyDown={event => {
        if (rotating && event.key === 'Escape') {
          event.stopPropagation()
          if (!action.busy) editRotation()
          return
        }
        if (event.target instanceof HTMLButtonElement && event.target.parentElement === event.currentTarget &&
          ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key)) event.stopPropagation()
      }}>
      {rotation && rotationButtons ? <>
        <button type="button" aria-label="关闭旋转" title="关闭旋转" autoFocus disabled={action.busy} onClick={() => editRotation()}><IconX size={15} /></button>
        {rotationButtons.map(({ label, icon, next }) => <button type="button" key={label} aria-label={label} title={label}
          disabled={action.busy} onClick={() => editRotation(next)}><IconImageTool tool={icon} /></button>)}
        <button type="button" className="canvas-rotation-save" disabled={action.busy} onClick={() => void action.run(async () => {
          const result = await api.editCanvasImage({ operation: 'rotate', source: path, ...rotation })
          editRotation()
          onReplace(result)
          pushToast({ title: '已保存旋转结果', body: '', tone: 'success' })
        })}><IconImageTool tool="save" />{action.busy ? '保存中…' : '保存'}</button>
      </> : <>
      {data.assetKind === 'multi_angle_grid' && data.onOutputImageGrid && <button type="button"
        disabled={action.busy} onClick={() => void action.run(async () => {
          const cuts = [1 / 3, 2 / 3]
          const paths = await api.splitCanvasGrid(path, cuts, cuts, 0)
          if (paths.length !== 9) throw new Error('未能切出九张图片，请检查原图后重试')
          data.onOutputImageGrid?.(id, paths, undefined, 3)
        })}><IconImageTool tool="grid" />拆分为九张</button>}
      {gridFold && <button type="button" aria-expanded={!gridFold.folded} onClick={gridFold.toggle}>
        <IconLayers size={14} />{gridFold.folded ? '展开' : '折叠'}</button>}
      <button type="button" aria-disabled={action.busy} onClick={() => void action.run(async () => {
        const [replacement] = await api.pickImageFiles(false)
        if (replacement) onReplace(replacement)
      })}><IconImageTool tool="replace" />替换</button>
      <CanvasNodeImageEditor id={id} data={data} path={path} originalPath={originalPath} editorRef={imageEditor}
        gridImages={gridImages} gridGap={data.gridSliceGap}
        preferred={{ providerId: data.providerId, model: data.model }} />
      {showLongSlices && <button type="button" aria-haspopup="dialog" onClick={() => data.onOpenLongSlices?.(id, path)}>
        <IconImageTool tool="crop" />长图切片</button>}
      <button type="button" disabled={!data.onDetailRepair || action.busy} onClick={() => data.onDetailRepair?.(id, path)}>
        <IconImageTool tool="repair" />局部修复</button>
      <button type="button" aria-haspopup="dialog" disabled={!data.onOpenSmartEdit || action.busy}
        onClick={() => data.onOpenSmartEdit?.(id, path)}><IconImageTool tool="edit" />智能改图</button>
      <button ref={settingsTrigger} type="button" aria-controls={settingsHost ? settingsId : undefined} aria-expanded={!!settingsHost} aria-haspopup="dialog"
        onClick={event => setSettingsHost(settingsHost ? null : event.currentTarget.closest('.shell') ?? document.body)}>
        <IconImageTool tool="settings" />设置</button>
      <button type="button" aria-disabled={action.busy} onClick={() => void action.run(async () => {
        await api.saveCanvasFiles(downloadPaths ?? [path])
      })}><IconImageTool tool="download" />下载</button>
      {svgPath && <button type="button" aria-disabled={action.busy} title="下载分层 SVG"
        aria-label="下载分层 SVG" onClick={() => void action.run(async () => {
          await api.saveCanvasFiles([svgPath])
        })}><IconImageTool tool="download" />SVG</button>}
      </>}
    </div>
    {settingsHost && createPortal(<div ref={settings} id={settingsId} role="dialog" aria-label="图片设置" className="canvas-image-settings nodrag nopan nowheel"
      onKeyDown={event => event.stopPropagation()}>
      <button type="button" disabled={action.busy || !data.onOutputImageGrid}
        onClick={() => startTool(() => setDirection('深度提取'))}><IconImageTool tool="grid" />深度提取</button>
      <button type="button" disabled={!data.onRemoveImageBackground || action.busy || data.groupCutoutBusy}
        onClick={() => startTool(() => void action.run(async () => { await data.onRemoveImageBackground?.(id, path) }))}>
        <IconImageTool tool="eraser" />去背景</button>
      <button type="button" onClick={() => startTool(() => setCompressionOpen(true))} aria-haspopup="dialog">
        <IconImageTool tool="compress" />压缩体积</button>
      <button type="button" onClick={() => startTool(() => data.onOpenLongSlices?.(id, path))} disabled={!data.onOpenLongSlices} aria-haspopup="dialog">
        <IconImageTool tool="crop" />长图切片</button>
      <button type="button" onClick={() => startTool(() => editRotation(emptyRotation))}><IconImageTool tool="rotateRight" />旋转</button>
      <button type="button" onClick={() => openEditor('expand')} disabled={!data.onExpandImage}><IconImageTool tool="expand" />智能扩图</button>
      <button type="button" onClick={() => startTool(() => data.onOpenLayers?.(id, path))} disabled={!data.onOpenLayers}><IconLayers size={15} />AI 分层</button>
      <button type="button" onClick={() => openEditor('erase')} disabled={!data.onEraseRegion}><IconImageTool tool="eraser" />橡皮擦（抹除）</button>
      <button type="button" onClick={() => openEditor('mask')} disabled={!data.onCreateMask}><IconImageTool tool="repair" />蒙版</button>
      <button type="button" onClick={() => startTool(() => data.onOpenOcr?.(id, path))}
        disabled={!data.onOpenOcr}><IconImageTool tool="text" />OCR 改字</button>
      <button type="button" onClick={() => openEditor('brush')} disabled={!data.onSaveBrush}><IconImageTool tool="brush" />画笔</button>
      <button type="button" onClick={() => openEditor('grid')} disabled={!data.onOutputImageGrid}><IconImageTool tool="grid" />宫格切分</button>
      <button type="button" onClick={() => startTool(() => setVectorOpen(true))} aria-haspopup="dialog"><IconImageTool tool="vector" />矢量</button>
    </div>, settingsHost)}
    {direction && <ImageDirection key={direction + path} mode={direction} id={id} path={path} close={() => setDirection(undefined)}
      addCamera={camera => { setDirection(undefined); data.onAddCamera?.(id, path, camera) }}
      extract={() => {
        setDirection(undefined)
        void action.run(async () => {
          const output = await api.canvasImageDepth(path)
          data.onOutputImageGrid?.(id, [output])
        })
      }} />}
    {action.busy && <span role="status">正在处理图片…</span>}
    {compressionOpen && <CanvasImageCompression path={path} onClose={() => setCompressionOpen(false)} onSave={onReplace} />}
    {vectorOpen && <CanvasImageVector path={path} onClose={() => setVectorOpen(false)} />}
    <NodeError error={action.error} />
  </div>
}
