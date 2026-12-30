import { useRef, useState } from 'react'
import type { RoleBindings } from '../shared/referenceRoles'
import type { EcommerceWorkflowId } from './ecommerceModel'
import type { CanvasMaskStroke, CanvasRegion } from '../../api'
import { useDialogLightDismiss } from '../../components/dialogLightDismiss'
import type { CanvasProject, EcommercePreset } from '../../types'
import type { LocalInpaintResult } from './EcommerceResults'

export function useWorkflowInputs() {
  const [rolesByWorkflow, setRolesByWorkflow] = useState<Partial<Record<EcommerceWorkflowId, RoleBindings>>>({})

  // 3. 自定分批
  const [customRefs, setCustomRefs] = useState<string[]>([])
  const [customLines, setCustomLines] = useState(
    '产品白底主图，柔和自然阴影\n居家生活场景构图，突出核心卖点\n材质细节微距特写，专业商业棚拍光影',
  )

  // 4. 批量复制
  const [copyRefs, setCopyRefs] = useState<string[]>([])
  const [copyProducts, setCopyProducts] = useState<string[]>([])
  const [copyMode, setCopyMode] = useState<'copy' | 'resize'>('copy')
  const [resizePrompt, setResizePrompt] = useState('')
  const [copyInstruction, setCopyInstruction] = useState(
    '参考构图与视觉排版，将场景中的主体替换为指定商品，保持商品外形、色彩和材质稳定一致。',
  )

  const [copyPrompt, setCopyPrompt] = copyMode === 'resize'
    ? [resizePrompt, setResizePrompt] as const : [copyInstruction, setCopyInstruction] as const

  // 5. 批量 SKU
  const [skuProducts, setSkuProducts] = useState<string[]>([])
  const [skuTemplate, setSkuTemplate] = useState<string[]>([])
  const [skuRule, setSkuRule] = useState(
    '沿用模板的陈列方式、视角与文字版位，将主体替换为对应款式的商品，并同步标注规格信息。',
  )
  const [skuAttributes, setSkuAttributes] = useState('')

  // 6. 局部裁切
  const [cropScene, setCropScene] = useState<string[]>([])
  const [cropProducts, setCropProducts] = useState<string[]>([])
  const [cropRegion, setCropRegion] = useState<CanvasRegion>({
    x: 0.18,
    y: 0.18,
    width: 0.64,
    height: 0.64,
  })
  const [cropPrompt, setCropPrompt] = useState(
    '在选定区域内自然融入商品图中的产品，使场景光线、透视角度、投影和比例协调一致。',
  )

  // 7. 局部重绘
  const [inpaintTarget, setInpaintTarget] = useState<string[]>([])
  const [inpaintStrokes, setInpaintStrokes] = useState<CanvasMaskStroke[]>([])
  const [inpaintPrompt, setInpaintPrompt] = useState(
    '仅重绘遮罩覆盖区域的内容，严格保留未涂抹区域的原有像素与构图。',
  )
  const [inpaintResults, setInpaintResults] = useState<LocalInpaintResult[]>([])

  // 任务追踪与弹窗状态
  const [trackedTaskIds, setTrackedTaskIds] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [presets, setPresets] = useState<EcommercePreset[]>([])
  const [showPresetModal, setShowPresetModal] = useState<'save' | 'load' | null>(null)
  const [presetName, setPresetName] = useState('')
  const [pickerState, setPickerState] = useState<{
    max?: number
    current: string[]
    onApply: (paths: string[]) => void
  } | null>(null)
  const [previewPath, setPreviewPath] = useState<string | null>(null)
  const [canvasTargets, setCanvasTargets] = useState<CanvasProject[] | null>(null)
  const [targetCanvasId, setTargetCanvasId] = useState('')
  const [pendingCanvasPayload, setPendingCanvasPayload] = useState<{
    report: string
    images: string[]
  } | null>(null)

  const markdownInputRef = useRef<HTMLInputElement>(null)
  const skillDialogRef = useRef<HTMLDialogElement>(null)
  const presetDialogRef = useRef<HTMLDialogElement>(null)
  const canvasDialogRef = useRef<HTMLDialogElement>(null)
  const lightDismiss = useDialogLightDismiss()

  return {
    rolesByWorkflow, setRolesByWorkflow,
    skillDialogRef, presetDialogRef, showPresetModal, canvasDialogRef, canvasTargets, trackedTaskIds,
    inpaintResults, previewPath, setError, setPresets, setPresetName, setShowPresetModal, presetName,
    setBusy, setTrackedTaskIds, customLines, skuAttributes, customRefs, copyRefs, copyMode, copyPrompt,
    copyProducts, skuProducts, skuRule, skuTemplate, cropScene, cropPrompt, cropRegion, cropProducts,
    inpaintTarget, inpaintStrokes, inpaintPrompt, setInpaintResults, setPendingCanvasPayload,
    setCanvasTargets, setTargetCanvasId, pendingCanvasPayload, targetCanvasId, busy, markdownInputRef,
    setPickerState, setCustomRefs, setCustomLines, setCopyRefs, setCopyProducts, setCopyMode,
    setCopyPrompt, setSkuProducts, setSkuTemplate, setSkuRule, setSkuAttributes, setCropScene,
    setCropProducts, setCropRegion, setCropPrompt, setInpaintTarget, setInpaintStrokes,
    setInpaintPrompt, error, setPreviewPath, pickerState, lightDismiss, presets,
  }
}
