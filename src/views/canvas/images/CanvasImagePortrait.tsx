import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { api } from '../../../api'
import { IconX } from '../../../components/NavIcons'
import { useWorkbench } from '../../../store'
import { fileName } from '../graph/canvasNodePorts'
import { detectPortraitFaces, detectPortraitPose } from './portrait/portraitDetector'
import {
  clampZoom,
  computePortraitView,
  evaluatePortraitStatus,
  type PortraitFaceAnalysis,
  type PortraitPoseAnalysis,
  type PortraitViewTransform,
} from './portrait/portraitGeometry'
import {
  applyMakeupPreset,
  BLUSH_STYLES,
  BLUSH_SWATCHES,
  BODY_SLIDERS,
  clampSliderValue,
  commitPortraitHistory,
  createDefaultPortraitParams,
  createPortraitHistory,
  EYESHADOW_SWATCHES,
  FACE_SLIDERS,
  FACE_SUB_TABS,
  isPortraitModified,
  isScopeModified,
  LIP_SWATCHES,
  MAKEUP_PRESETS,
  MAKEUP_SLIDERS,
  MAKEUP_SUB_TABS,
  PORTRAIT_CATEGORIES,
  redoPortraitHistory,
  resetPortraitScope,
  resetScopeLabel,
  samePortraitParams,
  undoPortraitHistory,
  type FaceSubTab,
  type MakeupSubTab,
  type PortraitCategory,
  type PortraitNumericKey,
  type PortraitParams,
  type PortraitResetScope,
  type PortraitSliderMeta,
  type PortraitSwatch,
} from './portrait/portraitParams'
import { PortraitWebGLRenderer, renderFullResolutionPortrait } from './portrait/portraitRenderer'
import './CanvasImagePortrait.css'

function IconUndo() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </svg>
  )
}

function IconRedo() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m15 14 5-5-5-5" />
      <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
    </svg>
  )
}

function PortraitSliderRow({
  meta,
  value,
  disabled,
  onInput,
  onCommit,
  onReset,
}: {
  meta: PortraitSliderMeta
  value: number
  disabled: boolean
  onInput: (key: PortraitNumericKey, value: number) => void
  onCommit: () => void
  onReset: (key: PortraitNumericKey) => void
}) {
  const inputId = useId()
  const isBipolar = meta.min < 0
  const span = Math.max(1, meta.max - meta.min)
  const pct = ((value - meta.min) / span) * 100
  const zeroPct = ((0 - meta.min) / span) * 100
  const fillStart = isBipolar ? Math.min(zeroPct, pct) : 0
  const fillEnd = isBipolar ? Math.max(zeroPct, pct) : pct
  const modified = value !== meta.defaultValue

  const sliderStyle = {
    '--attr-min': meta.min,
    '--attr-max': meta.max,
    '--control-value': value,
    '--slider-fill-start': `${fillStart}%`,
    '--slider-fill-end': `${fillEnd}%`,
  } as CSSProperties

  return (
    <div
      className={`portrait-slider-row${modified ? ' is-modified' : ''}${disabled ? ' is-disabled' : ''}`}
      onDoubleClick={() => {
        if (!disabled && modified) onReset(meta.key)
      }}
    >
      <div className="portrait-slider-head">
        <label htmlFor={inputId}>{meta.label}</label>
        <output htmlFor={inputId}>{value > 0 && isBipolar ? `+${value}` : value}</output>
      </div>
      <input
        id={inputId}
        type="range"
        className={`portrait-range${isBipolar ? ' is-bipolar' : ''}`}
        min={meta.min}
        max={meta.max}
        step={1}
        value={value}
        disabled={disabled}
        aria-valuetext={`${value}`}
        style={sliderStyle}
        onChange={event => onInput(meta.key, clampSliderValue(meta.key, event.target.valueAsNumber))}
        onPointerUp={onCommit}
        onKeyUp={event => {
          if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) {
            onCommit()
          }
        }}
        onBlur={onCommit}
        onDoubleClick={event => {
          event.stopPropagation()
          if (!disabled && modified) onReset(meta.key)
        }}
      />
    </div>
  )
}

function SwatchPicker({
  label,
  swatches,
  value,
  disabled,
  onSelect,
}: {
  label: string
  swatches: ReadonlyArray<PortraitSwatch>
  value: string
  disabled: boolean
  onSelect: (color: string) => void
}) {
  return (
    <div className="portrait-swatch-section">
      <div className="portrait-section-title">{label}</div>
      <div className="portrait-swatches" role="group" aria-label={label}>
        {swatches.map(swatch => {
          const active = swatch.color.toLowerCase() === value.toLowerCase()
          return (
            <button
              key={swatch.id}
              type="button"
              className="portrait-swatch-btn"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onSelect(swatch.color)}
              title={swatch.label}
            >
              <span className="portrait-swatch-dot" style={{ backgroundColor: swatch.color }} aria-hidden="true" />
              <span>{swatch.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}

export function CanvasImagePortrait({
  path,
  sourceUrl,
  onClose,
  onOutput,
}: {
  path: string
  sourceUrl?: string
  onClose: () => void
  onOutput: (savedPath: string) => void
}) {
  const modal = useRef<HTMLDialogElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<PortraitWebGLRenderer | null>(null)
  const rafRef = useRef<number | null>(null)
  const panDragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originOffsetX: number
    originOffsetY: number
  } | null>(null)

  const headingId = useId()
  const cachedUrl = useWorkbench(state => state.imageCache[path] ?? state.canvasPreviewCache[path]?.url)
  const pushToast = useWorkbench(state => state.pushToast)

  const [sourceImage, setSourceImage] = useState<HTMLImageElement | null>(null)
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null)
  const [loadError, setLoadError] = useState('')
  const [webglFallback, setWebglFallback] = useState(false)

  const [faces, setFaces] = useState<PortraitFaceAnalysis[]>([])
  const [selectedFaceIndex, setSelectedFaceIndex] = useState(0)
  const [detectingFace, setDetectingFace] = useState(true)
  const [detectError, setDetectError] = useState('')
  const [detectRevision, setDetectRevision] = useState(0)

  const [pose, setPose] = useState<PortraitPoseAnalysis | null>(null)
  const [detectingPose, setDetectingPose] = useState(false)
  const [poseLoaded, setPoseLoaded] = useState(false)
  const [poseError, setPoseError] = useState('')

  const [category, setCategory] = useState<PortraitCategory>('face')
  const [faceSubTab, setFaceSubTab] = useState<FaceSubTab>('skin')
  const [makeupSubTab, setMakeupSubTab] = useState<MakeupSubTab>('presets')

  const [history, setHistory] = useState(() => createPortraitHistory())
  const [liveParams, setLiveParams] = useState<PortraitParams>(() => createDefaultPortraitParams())
  const liveParamsRef = useRef(liveParams)
  const lastSliderCommitRef = useRef<{ key: PortraitNumericKey; at: number; before: PortraitParams } | null>(null)
  const activeSliderKeyRef = useRef<PortraitNumericKey | null>(null)
  useLayoutEffect(() => {
    liveParamsRef.current = liveParams
  }, [liveParams])

  const [stageSize, setStageSize] = useState({ width: 820, height: 680 })
  const [viewMode, setViewMode] = useState<'auto' | 'full' | 'face'>('auto')
  const [manualView, setManualView] = useState<PortraitViewTransform | undefined>(undefined)
  const [panning, setPanning] = useState(false)
  const [comparing, setComparing] = useState(false)
  const [panelsHidden, setPanelsHidden] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')

  const activeFace = faces[selectedFaceIndex] ?? faces[0] ?? null
  const hasFace = Boolean(activeFace)
  const effectiveViewMode: 'full' | 'face' = viewMode === 'auto'
    ? (activeFace && category !== 'body' ? 'face' : 'full')
    : (viewMode === 'face' && activeFace ? 'face' : 'full')
  const fittedView = useMemo(
    () => imageSize
      ? computePortraitView(effectiveViewMode, imageSize.width, imageSize.height, stageSize.width, stageSize.height, activeFace)
      : { zoom: 1, offsetX: 0, offsetY: 0 },
    [effectiveViewMode, imageSize, stageSize.width, stageSize.height, activeFace],
  )
  const view = manualView ?? fittedView
  const viewRef = useRef(view)
  useLayoutEffect(() => {
    viewRef.current = view
  }, [view])
  const modified = useMemo(() => isPortraitModified(liveParams), [liveParams])
  const currentScope: PortraitResetScope = useMemo(() => {
    if (category === 'face') return { category: 'face', subTab: faceSubTab }
    if (category === 'makeup') return { category: 'makeup', subTab: makeupSubTab }
    return { category: 'body' }
  }, [category, faceSubTab, makeupSubTab])
  const scopeDirty = useMemo(() => isScopeModified(liveParams, currentScope), [liveParams, currentScope])
  const scopeTitle = useMemo(() => resetScopeLabel(currentScope), [currentScope])
  const portraitStatus = useMemo(
    () => evaluatePortraitStatus(faces.length, detectingFace, detectError || undefined),
    [faces.length, detectingFace, detectError],
  )

  const canUndo = history.past.length > 0
  const canRedo = history.future.length > 0

  // 打开原生模态 dialog
  useEffect(() => {
    const dialog = modal.current
    if (dialog && !dialog.open) dialog.showModal()
  }, [])

  // 监听中央预览舞台尺寸变化
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const update = () => {
      const rect = stage.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height })
      }
    }
    update()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(update)
    observer.observe(stage)
    return () => observer.disconnect()
  }, [panelsHidden])

  // 加载无损原图
  useEffect(() => {
    let active = true
    const load = async () => {
      let url = sourceUrl
      if (!url) {
        if (isTauri()) {
          try {
            url = await api.readImageDataUrl(path)
          } catch {
            url = cachedUrl
          }
        } else {
          url = cachedUrl
        }
      }
      if (!url) {
        if (active) setLoadError('无法读取原图文件')
        return
      }
      const img = new Image()
      if (!url.startsWith('data:') && !url.startsWith('blob:')) {
        img.crossOrigin = 'anonymous'
      }
      img.onload = () => {
        if (!active) return
        setLoadError('')
        setSourceImage(img)
        setImageSize({ width: img.naturalWidth || img.width, height: img.naturalHeight || img.height })
      }
      img.onerror = () => {
        if (active) setLoadError('原图解码失败，请确认图片格式有效')
      }
      img.src = url
    }
    void load()
    return () => { active = false }
  }, [path, sourceUrl, cachedUrl])

  // 初始化 WebGL2 渲染器并上传原图
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !sourceImage) return
    try {
      const renderer = new PortraitWebGLRenderer(canvas)
      renderer.setSource(sourceImage, 2048)
      rendererRef.current = renderer
      return () => {
        renderer.dispose()
        if (rendererRef.current === renderer) rendererRef.current = null
      }
    } catch {
      queueMicrotask(() => setWebglFallback(true))
      const natW = sourceImage.naturalWidth || sourceImage.width
      const natH = sourceImage.naturalHeight || sourceImage.height
      canvas.width = natW
      canvas.height = natH
      const ctx = canvas.getContext('2d')
      ctx?.drawImage(sourceImage, 0, 0, natW, natH)
    }
  }, [sourceImage])

  // 检测人脸关键点
  useEffect(() => {
    if (!sourceImage) return
    let active = true
    void detectPortraitFaces(sourceImage)
      .then(detected => {
        if (!active) return
        setFaces(detected)
        setSelectedFaceIndex(0)
        setDetectError('')
        setDetectingFace(false)
      })
      .catch(error => {
        if (!active) return
        setFaces([])
        setDetectingFace(false)
        setDetectError(error instanceof Error ? error.message : String(error))
      })
    return () => { active = false }
  }, [sourceImage, detectRevision])

  // 进入「身材塑形」时按需加载姿态关键点模型
  const triggerPoseDetection = useCallback((img: HTMLImageElement | null) => {
    if (!img || poseLoaded || detectingPose) return
    setDetectingPose(true)
    setPoseError('')
    void detectPortraitPose(img)
      .then(result => {
        setPose(result)
        setPoseLoaded(true)
        setDetectingPose(false)
      })
      .catch(error => {
        setPose(null)
        setPoseLoaded(true)
        setDetectingPose(false)
        setPoseError(error instanceof Error ? error.message : String(error))
      })
  }, [detectingPose, poseLoaded])

  const applyViewMode = useCallback((mode: 'full' | 'face') => {
    setViewMode(mode)
    setManualView(undefined)
  }, [])

  // WebGL2 合帧实时渲染
  useEffect(() => {
    const renderer = rendererRef.current
    if (!renderer || !sourceImage) return
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      renderer.render(activeFace, pose, liveParams, comparing)
    })
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = null
      }
    }
  }, [sourceImage, activeFace, pose, liveParams, comparing])

  // 底部工具栏 roving tabindex 回退（按 modern-web-guidance toolbar 指南）
  useEffect(() => {
    const bar = toolbarRef.current
    if (!bar || 'focusGroup' in HTMLElement.prototype) return
    const items = Array.from(bar.querySelectorAll<HTMLButtonElement>('button'))
    const setActive = (target: HTMLButtonElement) => {
      for (const item of items) item.tabIndex = item === target ? 0 : -1
    }
    if (items[0]) setActive(items[0])
    const onFocusIn = (event: FocusEvent) => {
      if (event.target instanceof HTMLButtonElement && items.includes(event.target)) setActive(event.target)
    }
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const idx = items.indexOf(event.target as HTMLButtonElement)
      if (idx === -1) return
      const rtl = getComputedStyle(bar).direction === 'rtl'
      const step = event.key === 'ArrowRight' ? (rtl ? -1 : 1)
        : event.key === 'ArrowLeft' ? (rtl ? 1 : -1)
          : event.key === 'Home' ? -idx
            : event.key === 'End' ? items.length - 1 - idx
              : 0
      if (!step && event.key !== 'Home' && event.key !== 'End') return
      event.preventDefault()
      const next = (idx + step + items.length) % items.length
      items[next]?.focus()
    }
    bar.addEventListener('focusin', onFocusIn)
    bar.addEventListener('keydown', onKeyDown)
    return () => {
      bar.removeEventListener('focusin', onFocusIn)
      bar.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  // 鼠标滚轮以指针为锚点缩放
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const onWheel = (event: WheelEvent) => {
      if (!event.deltaY) return
      event.preventDefault()
      const rect = stage.getBoundingClientRect()
      const pointerX = event.clientX - (rect.left + rect.width * 0.5)
      const pointerY = event.clientY - (rect.top + rect.height * 0.5)
      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12
      setManualView(current => {
        const base = current ?? viewRef.current
        const nextZoom = clampZoom(base.zoom * factor)
        const scale = nextZoom / base.zoom
        return {
          zoom: nextZoom,
          offsetX: pointerX - (pointerX - base.offsetX) * scale,
          offsetY: pointerY - (pointerY - base.offsetY) * scale,
        }
      })
    }
    stage.addEventListener('wheel', onWheel, { passive: false })
    return () => stage.removeEventListener('wheel', onWheel)
  }, [])

  // 窗口失焦或全局松开鼠标时结束对比原图，防止状态粘滞
  useEffect(() => {
    const stopCompare = () => setComparing(false)
    window.addEventListener('pointerup', stopCompare)
    window.addEventListener('pointercancel', stopCompare)
    window.addEventListener('blur', stopCompare)
    return () => {
      window.removeEventListener('pointerup', stopCompare)
      window.removeEventListener('pointercancel', stopCompare)
      window.removeEventListener('blur', stopCompare)
    }
  }, [])

  // 参数修改与撤销历史
  const applyImmediateCommit = useCallback((next: PortraitParams) => {
    setLiveParams(next)
    setHistory(current => commitPortraitHistory(current, next))
  }, [])

  const handleSliderInput = useCallback((key: PortraitNumericKey, value: number) => {
    activeSliderKeyRef.current = key
    setLiveParams(current => {
      if (current[key] === value) return current
      const next = { ...current, [key]: value }
      if (
        key === 'lipStrength' || key === 'lipGloss' || key === 'blushStrength' ||
        key === 'eyeShadowStrength' || key === 'eyelinerStrength' ||
        key === 'contourShadow' || key === 'contourHighlight'
      ) {
        next.makeupPreset = ''
      }
      return next
    })
  }, [])

  const handleSliderCommit = useCallback(() => {
    const key = activeSliderKeyRef.current
    setHistory(current => {
      const latest = liveParamsRef.current
      if (samePortraitParams(current.present, latest)) return current
      if (key) {
        lastSliderCommitRef.current = { key, at: Date.now(), before: current.present }
      }
      return commitPortraitHistory(current, latest)
    })
  }, [])

  const handleSliderReset = useCallback((key: PortraitNumericKey) => {
    const defaults = createDefaultPortraitParams()
    const recent = lastSliderCommitRef.current
    const fromDoubleClick = recent && recent.key === key && Date.now() - recent.at < 450
    setHistory(current => {
      // 双击滑杆轨道时浏览器会先触发一次点击移位，跳过该中间误触态，确保 Ctrl+Z 精准回到双击前的值
      const baseHistory = fromDoubleClick && current.past.length > 0 && samePortraitParams(current.past[current.past.length - 1], recent.before)
        ? { past: current.past.slice(0, -1), present: recent.before, future: [] }
        : current
      const next = { ...baseHistory.present, [key]: defaults[key] }
      setLiveParams(next)
      lastSliderCommitRef.current = null
      return commitPortraitHistory(baseHistory, next)
    })
  }, [])

  const handleUndo = useCallback(() => {
    setHistory(current => {
      const next = undoPortraitHistory(current)
      setLiveParams(next.present)
      return next
    })
  }, [])

  const handleRedo = useCallback(() => {
    setHistory(current => {
      const next = redoPortraitHistory(current)
      setLiveParams(next.present)
      return next
    })
  }, [])

  const handleResetScope = useCallback(() => {
    const next = resetPortraitScope(liveParamsRef.current, currentScope)
    applyImmediateCommit(next)
  }, [applyImmediateCommit, currentScope])

  const handleResetAll = useCallback(() => {
    applyImmediateCommit(createDefaultPortraitParams())
  }, [applyImmediateCommit])

  const handleCategoryChange = useCallback((nextCategory: PortraitCategory) => {
    setCategory(nextCategory)
    if (nextCategory === 'body') {
      applyViewMode('full')
      triggerPoseDetection(sourceImage)
    } else if (activeFace) {
      applyViewMode('face')
    }
  }, [activeFace, applyViewMode, sourceImage, triggerPoseDetection])

  const handleFaceSelect = useCallback((index: number) => {
    setSelectedFaceIndex(index)
    applyViewMode('face')
  }, [applyViewMode])

  // 键盘快捷键：Space 对比原图、Tab 隐藏/显示面板、Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y 撤销重做
  // 使用 window 监听保证侧栏隐藏或焦点落在舞台/空白处时快捷键依然稳定生效
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!modal.current?.open) return
      const target = event.target as HTMLElement | null
      const isTextInput =
        (target instanceof HTMLInputElement && target.type !== 'range') ||
        target instanceof HTMLTextAreaElement

      if ((event.ctrlKey || event.metaKey) && !event.altKey) {
        const lower = event.key.toLowerCase()
        if (lower === 'z' && !event.shiftKey) {
          event.preventDefault()
          event.stopPropagation()
          if (canUndo) handleUndo()
          return
        }
        if ((lower === 'z' && event.shiftKey) || lower === 'y') {
          event.preventDefault()
          event.stopPropagation()
          if (canRedo) handleRedo()
          return
        }
      }

      if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        event.stopPropagation()
        setPanelsHidden(hidden => !hidden)
        return
      }

      if (event.code === 'Space' && !isTextInput) {
        event.preventDefault()
        event.stopPropagation()
        setComparing(true)
      }
    }
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (!modal.current?.open) return
      if (event.code === 'Space') {
        event.stopPropagation()
        setComparing(false)
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
    }
  }, [canRedo, canUndo, handleRedo, handleUndo])

  const handleDialogKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDialogElement>) => {
    event.stopPropagation()
  }, [])

  const handleDialogKeyUp = useCallback((event: ReactKeyboardEvent<HTMLDialogElement>) => {
    event.stopPropagation()
  }, [])

  // 画布左键平移
  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !event.isPrimary) return
    if ((event.target as Element).closest('button')) return
    event.currentTarget.setPointerCapture(event.pointerId)
    panDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originOffsetX: view.offsetX,
      originOffsetY: view.offsetY,
    }
    setPanning(true)
  }

  const movePan = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = panDragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    setManualView(current => ({
      zoom: (current ?? viewRef.current).zoom,
      offsetX: drag.originOffsetX + (event.clientX - drag.startX),
      offsetY: drag.originOffsetY + (event.clientY - drag.startY),
    }))
  }

  const endPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (panDragRef.current?.pointerId === event.pointerId) {
      panDragRef.current = null
      setPanning(false)
    }
  }

  // 生成到画布（原图全分辨率离屏渲染导出无损 PNG 并落盘）
  const handleGenerateToCanvas = async () => {
    if (!sourceImage || !modified || exporting) return
    setExporting(true)
    setStatusMessage('正在按原图全分辨率渲染精修结果…')
    try {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const dataUrl = renderFullResolutionPortrait(sourceImage, activeFace, pose, liveParamsRef.current)
      let savedPath = dataUrl
      if (isTauri()) {
        savedPath = await api.saveCanvasPortraitImage(dataUrl, fileName(path))
      }
      if (!modal.current?.open) return
      modal.current.returnValue = 'saved'
      modal.current.close()
      onOutput(savedPath)
      pushToast({ title: '已生成精修图片到画布', body: '', tone: 'success' })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      setStatusMessage(`生成失败：${reason}`)
    } finally {
      setExporting(false)
    }
  }

  const handleClose = () => {
    if (modal.current) modal.current.returnValue = ''
    onClose()
  }

  const handleSubTabKeyDown = <T extends string>(
    event: ReactKeyboardEvent<HTMLDivElement>,
    tabs: ReadonlyArray<{ id: T }>,
    current: T,
    select: (id: T) => void,
  ) => {
    const idx = tabs.findIndex(item => item.id === current)
    if (idx === -1) return
    const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!delta && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const nextIdx = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (idx + delta + tabs.length) % tabs.length
    const nextTab = tabs[nextIdx]
    if (!nextTab) return
    select(nextTab.id)
    const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')
    buttons[nextIdx]?.focus()
  }

  const zoomPercent = Math.round(view.zoom * 100)
  const canvasStyle: CSSProperties | undefined = imageSize
    ? {
        width: `${imageSize.width * view.zoom}px`,
        height: `${imageSize.height * view.zoom}px`,
        transform: `translate3d(${view.offsetX}px, ${view.offsetY}px, 0)`,
      }
    : undefined

  return (
    <dialog
      ref={modal}
      className={`canvas-portrait-dialog nodrag nopan nowheel${panelsHidden ? ' is-panels-hidden' : ''}`}
      aria-labelledby={headingId}
      onClose={handleClose}
      onCancel={event => {
        if (exporting) event.preventDefault()
      }}
      onKeyDown={handleDialogKeyDown}
      onKeyUp={handleDialogKeyUp}
    >
      <div className="portrait-shell">
        {/* 左栏：模式导航与检测状态 */}
        <aside className="portrait-sidebar" hidden={panelsHidden} aria-label="精修模式">
          <div className="portrait-sidebar-head">
            <h1 id={headingId}>人像精修</h1>
            <p className="portrait-detect-status" data-suitable={portraitStatus.suitable || undefined}>
              {portraitStatus.suitable ? (
                <>
                  <strong>适合精修</strong>
                  <span>检测到 {faces.length} 张脸</span>
                </>
              ) : (
                <span>{portraitStatus.headline}</span>
              )}
            </p>
            {detectError && (
              <div className="portrait-detect-retry">
                <small>{detectError}</small>
                <button type="button" onClick={() => {
                  setDetectingFace(true)
                  setDetectError('')
                  setDetectRevision(v => v + 1)
                }}>重试检测</button>
              </div>
            )}
          </div>

          <nav className="portrait-mode-group" aria-label="精修类别">
            {PORTRAIT_CATEGORIES.map(item => (
              <button
                key={item.id}
                type="button"
                className="portrait-mode-btn"
                aria-pressed={category === item.id}
                onClick={() => handleCategoryChange(item.id)}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {faces.length > 1 && (
            <div className="portrait-face-picker">
              <div className="portrait-section-title">选择精修人脸</div>
              <div className="portrait-face-chips" role="group" aria-label="检测到的人脸">
                {faces.map(face => (
                  <button
                    key={face.index}
                    type="button"
                    aria-pressed={face.index === selectedFaceIndex}
                    onClick={() => handleFaceSelect(face.index)}
                  >
                    脸部 {face.index + 1}
                  </button>
                ))}
              </div>
            </div>
          )}

          {webglFallback && (
            <p className="portrait-notice">当前环境未启用 WebGL2，已降级为静态预览。</p>
          )}
        </aside>

        {/* 中央画布区与底部悬浮胶囊工具栏 */}
        <section className="portrait-center" aria-label="人像实时预览">
          <div
            ref={stageRef}
            className="portrait-stage"
            data-panning={panning || undefined}
            onPointerDown={startPan}
            onPointerMove={movePan}
            onPointerUp={endPan}
            onPointerCancel={endPan}
            onLostPointerCapture={endPan}
          >
            <button
              type="button"
              className="portrait-close-btn"
              aria-label="关闭人像精修"
              title="关闭人像精修 (Esc)"
              disabled={exporting}
              onClick={() => modal.current?.close()}
            >
              <IconX size={16} />
            </button>

            {comparing && <span className="portrait-compare-badge" aria-hidden="true">原图</span>}

            {loadError ? (
              <div className="portrait-stage-empty" role="alert">{loadError}</div>
            ) : (
              <canvas
                ref={canvasRef}
                className="portrait-canvas"
                style={canvasStyle}
                aria-label="人像精修预览画布"
              />
            )}
          </div>

          <div className="portrait-bottom-bar-wrap">
            <div
              ref={toolbarRef}
              className="portrait-bottom-bar"
              role="toolbar"
              aria-label="视图与历史操作"
              {...{ focusgroup: 'toolbar wrap' }}
            >
              <div className="portrait-bar-group" role="group" aria-label="撤销与重做">
                <button
                  type="button"
                  className="portrait-icon-btn"
                  aria-label="撤销"
                  title="撤销 (Ctrl+Z)"
                  aria-disabled={!canUndo}
                  onClick={() => { if (canUndo) handleUndo() }}
                >
                  <IconUndo />
                </button>
                <button
                  type="button"
                  className="portrait-icon-btn"
                  aria-label="重做"
                  title="重做 (Ctrl+Shift+Z)"
                  aria-disabled={!canRedo}
                  onClick={() => { if (canRedo) handleRedo() }}
                >
                  <IconRedo />
                </button>
              </div>

              <span className="portrait-bar-sep" role="separator" aria-orientation="vertical" />

              <button
                type="button"
                className="portrait-bar-btn"
                aria-pressed={comparing}
                onPointerDown={event => {
                  if (event.button === 0) setComparing(true)
                }}
                onPointerUp={() => setComparing(false)}
                onPointerLeave={() => setComparing(false)}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    setComparing(true)
                  }
                }}
                onKeyUp={event => {
                  if (event.key === 'Enter' || event.key === ' ') setComparing(false)
                }}
              >
                按住对比原图
              </button>

              <button
                type="button"
                className="portrait-bar-zoom"
                title="点击复位当前视角缩放"
                onClick={() => applyViewMode(effectiveViewMode)}
              >
                {zoomPercent}%
              </button>

              <div className="portrait-bar-group" role="group" aria-label="画面视角">
                <button
                  type="button"
                  className="portrait-view-btn"
                  aria-pressed={effectiveViewMode === 'full'}
                  onClick={() => applyViewMode('full')}
                >
                  全图
                </button>
                <button
                  type="button"
                  className="portrait-view-btn"
                  aria-pressed={effectiveViewMode === 'face'}
                  aria-disabled={!hasFace}
                  title={hasFace ? '自动聚焦到脸部特写' : '检测到人脸后可聚焦脸部'}
                  onClick={() => { if (hasFace) applyViewMode('face') }}
                >
                  脸部
                </button>
              </div>

              <button
                type="button"
                className="portrait-bar-btn"
                aria-pressed={panelsHidden}
                title="隐藏或显示左右面板 (Tab)"
                onClick={() => setPanelsHidden(hidden => !hidden)}
              >
                {panelsHidden ? '显示面板' : '隐藏面板'}
              </button>
            </div>
          </div>
        </section>

        {/* 右栏：参数滑杆与输出控制 */}
        <aside className="portrait-inspector" hidden={panelsHidden} aria-label="精修参数">
          {category === 'face' && (
            <div
              className="portrait-subtabs"
              role="tablist"
              aria-label="脸部精修分组"
              onKeyDown={event => handleSubTabKeyDown(event, FACE_SUB_TABS, faceSubTab, setFaceSubTab)}
            >
              {FACE_SUB_TABS.map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  className="portrait-subtab"
                  aria-selected={faceSubTab === tab.id}
                  tabIndex={faceSubTab === tab.id ? 0 : -1}
                  onClick={() => setFaceSubTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {category === 'makeup' && (
            <div
              className="portrait-subtabs"
              role="tablist"
              aria-label="妆容分组"
              onKeyDown={event => handleSubTabKeyDown(event, MAKEUP_SUB_TABS, makeupSubTab, setMakeupSubTab)}
            >
              {MAKEUP_SUB_TABS.map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  className="portrait-subtab"
                  aria-selected={makeupSubTab === tab.id}
                  tabIndex={makeupSubTab === tab.id ? 0 : -1}
                  onClick={() => setMakeupSubTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}

          {category === 'body' && (
            <div className="portrait-body-header">
              <strong>身材与体态塑形</strong>
              <span>
                {detectingPose
                  ? '正在分析人体骨骼…'
                  : pose?.hasTorso
                    ? pose.hasLegs
                      ? '已识别全身关键点'
                      : '已识别上半身关键点'
                    : poseError
                      ? '姿态模型加载失败，已使用比例估算'
                      : '使用画面比例柔和塑形'}
              </span>
            </div>
          )}

          <div className="portrait-controls-scroll" role="tabpanel">
            {category === 'face' && (
              <>
                {!hasFace && !detectingFace && faceSubTab !== 'skin' && (
                  <p className="portrait-panel-hint">未检测到人脸关键点，当前五官精修暂不可用。</p>
                )}
                <div className="portrait-sliders">
                  {FACE_SLIDERS[faceSubTab].map(meta => (
                    <PortraitSliderRow
                      key={meta.key}
                      meta={meta}
                      value={liveParams[meta.key]}
                      disabled={Boolean(meta.requiresFace && !hasFace)}
                      onInput={handleSliderInput}
                      onCommit={handleSliderCommit}
                      onReset={handleSliderReset}
                    />
                  ))}
                </div>
              </>
            )}

            {category === 'makeup' && (
              <>
                {!hasFace && !detectingFace && (
                  <p className="portrait-panel-hint">检测到人脸后可精准贴合五官上妆。</p>
                )}
                {makeupSubTab === 'presets' && (
                  <div className="portrait-preset-grid" role="group" aria-label="一键妆容预设">
                    {MAKEUP_PRESETS.map(preset => (
                      <button
                        key={preset.id}
                        type="button"
                        className="portrait-preset-card"
                        aria-pressed={liveParams.makeupPreset === preset.id}
                        disabled={!hasFace}
                        onClick={() => applyImmediateCommit(applyMakeupPreset(liveParamsRef.current, preset.id))}
                      >
                        <span className="portrait-preset-dot" style={{ backgroundColor: preset.accent }} aria-hidden="true" />
                        <span>{preset.label}</span>
                      </button>
                    ))}
                  </div>
                )}

                {makeupSubTab === 'lip' && (
                  <div className="portrait-makeup-stack">
                    <SwatchPicker
                      label="口红色号"
                      swatches={LIP_SWATCHES}
                      value={liveParams.lipColor}
                      disabled={!hasFace}
                      onSelect={color => {
                        const next = {
                          ...liveParamsRef.current,
                          lipColor: color,
                          lipStrength: liveParamsRef.current.lipStrength || 40,
                          makeupPreset: '',
                        }
                        applyImmediateCommit(next)
                      }}
                    />
                    <div className="portrait-sliders">
                      {MAKEUP_SLIDERS.lip.map(meta => (
                        <PortraitSliderRow
                          key={meta.key}
                          meta={meta}
                          value={liveParams[meta.key]}
                          disabled={!hasFace}
                          onInput={handleSliderInput}
                          onCommit={handleSliderCommit}
                          onReset={handleSliderReset}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {makeupSubTab === 'blush' && (
                  <div className="portrait-makeup-stack">
                    <SwatchPicker
                      label="腮红色号"
                      swatches={BLUSH_SWATCHES}
                      value={liveParams.blushColor}
                      disabled={!hasFace}
                      onSelect={color => {
                        const next = {
                          ...liveParamsRef.current,
                          blushColor: color,
                          blushStrength: liveParamsRef.current.blushStrength || 32,
                          makeupPreset: '',
                        }
                        applyImmediateCommit(next)
                      }}
                    />
                    <div className="portrait-swatch-section">
                      <div className="portrait-section-title">腮红位置</div>
                      <div className="portrait-style-pills" role="group" aria-label="腮红位置">
                        {BLUSH_STYLES.map(style => (
                          <button
                            key={style.id}
                            type="button"
                            aria-pressed={liveParams.blushStyle === style.id}
                            disabled={!hasFace}
                            onClick={() => applyImmediateCommit({
                              ...liveParamsRef.current,
                              blushStyle: style.id,
                              makeupPreset: '',
                            })}
                          >
                            {style.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="portrait-sliders">
                      {MAKEUP_SLIDERS.blush.map(meta => (
                        <PortraitSliderRow
                          key={meta.key}
                          meta={meta}
                          value={liveParams[meta.key]}
                          disabled={!hasFace}
                          onInput={handleSliderInput}
                          onCommit={handleSliderCommit}
                          onReset={handleSliderReset}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {makeupSubTab === 'eye' && (
                  <div className="portrait-makeup-stack">
                    <SwatchPicker
                      label="眼影色系"
                      swatches={EYESHADOW_SWATCHES}
                      value={liveParams.eyeShadowColor}
                      disabled={!hasFace}
                      onSelect={color => {
                        const next = {
                          ...liveParamsRef.current,
                          eyeShadowColor: color,
                          eyeShadowStrength: liveParamsRef.current.eyeShadowStrength || 30,
                          makeupPreset: '',
                        }
                        applyImmediateCommit(next)
                      }}
                    />
                    <div className="portrait-sliders">
                      {MAKEUP_SLIDERS.eye.map(meta => (
                        <PortraitSliderRow
                          key={meta.key}
                          meta={meta}
                          value={liveParams[meta.key]}
                          disabled={!hasFace}
                          onInput={handleSliderInput}
                          onCommit={handleSliderCommit}
                          onReset={handleSliderReset}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {makeupSubTab === 'contour' && (
                  <div className="portrait-sliders">
                    {MAKEUP_SLIDERS.contour.map(meta => (
                      <PortraitSliderRow
                        key={meta.key}
                        meta={meta}
                        value={liveParams[meta.key]}
                        disabled={!hasFace}
                        onInput={handleSliderInput}
                        onCommit={handleSliderCommit}
                        onReset={handleSliderReset}
                      />
                    ))}
                  </div>
                )}
              </>
            )}

            {category === 'body' && (
              <div className="portrait-sliders">
                {BODY_SLIDERS.map(meta => (
                  <PortraitSliderRow
                    key={meta.key}
                    meta={meta}
                    value={liveParams[meta.key]}
                    disabled={false}
                    onInput={handleSliderInput}
                    onCommit={handleSliderCommit}
                    onReset={handleSliderReset}
                  />
                ))}
              </div>
            )}
          </div>

          <footer className="portrait-inspector-footer">
            {statusMessage && <p className="portrait-export-status" role="status">{statusMessage}</p>}
            <p className="portrait-shortcut-hint">双击滑杆恢复默认 · 按住空格对比原图 · Tab 隐藏面板</p>
            <div className="portrait-reset-row">
              <button
                type="button"
                className="portrait-reset-scope"
                disabled={!scopeDirty || exporting}
                onClick={handleResetScope}
              >
                重置「{scopeTitle}」
              </button>
              <button
                type="button"
                className="portrait-reset-all"
                disabled={!modified || exporting}
                onClick={handleResetAll}
              >
                全部重置
              </button>
            </div>
            <button
              type="button"
              className="portrait-submit-btn"
              disabled={!modified || exporting || !sourceImage || webglFallback}
              onClick={() => void handleGenerateToCanvas()}
            >
              {exporting ? '正在生成…' : '生成到画布'}
            </button>
          </footer>
        </aside>
      </div>
    </dialog>
  )
}
