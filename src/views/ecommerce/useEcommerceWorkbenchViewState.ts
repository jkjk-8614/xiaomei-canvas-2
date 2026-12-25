import { useMemo, useState } from 'react'
import { canvasChatOptions, canvasImageOptions } from '../../providerCapabilities'
import { useWorkbench } from '../../store'
import type { EcommerceWorkflowId, ImageResolution } from './ecommerceModel'

export function useEcommerceWorkbenchViewState() {

  const {
    providers,
    skills,
    tasks,
    canvasPreviewCache,
    imageCache,
    ensureCanvasPreview,
    ensureImageUrl,
    refreshTasks,
    cancelTask,
    retryTask,
    runMultimodalChat,
    pushToast,
    setTab,
  } = useWorkbench()

  const imageProviders = useMemo(() => canvasImageOptions(providers).providers, [providers])
  const chatProviders = useMemo(() => canvasChatOptions(providers).providers, [providers])

  const [workflow, setWorkflow] = useState<EcommerceWorkflowId>('main_image')
  const [sharedSkillId, setSharedSkillId] = useState<string>('')
  const [showSkillModal, setShowSkillModal] = useState(false)

  // 共用生图与策划模型参数
  const [imageProviderId, setImageProviderId] = useState('')
  const [imageModel, setImageModel] = useState('')
  const [chatProviderId, setChatProviderId] = useState('')
  const [chatModel, setChatModel] = useState('')
  const [commonRatio, setCommonRatio] = useState<string>('1:1')
  const [detailRatio, setDetailRatio] = useState('9:16')
  const [aspectRatio, setAspectRatio] = workflow === 'detail_page'
    ? [detailRatio, setDetailRatio] as const : [commonRatio, setCommonRatio] as const
  const [resolution, setResolution] = useState<ImageResolution>('2K')
  const [quality, setQuality] = useState<'auto' | 'low' | 'medium' | 'high'>('auto')
  const [batchPerItem, setBatchPerItem] = useState<number>(1)

  const [commerceHandoff] = useState<{ productName?: string; sellingPoints?: string; report?: string } | null>(() => {
    try {
      const raw = sessionStorage.getItem('xm_commerce_handoff')
      if (!raw) return null
      sessionStorage.removeItem('xm_commerce_handoff')
      return JSON.parse(raw) as { productName?: string; sellingPoints?: string; report?: string }
    } catch {
      return null
    }
  })

  return {
    commerceHandoff, aspectRatio, imageProviders, imageProviderId, imageModel, chatProviders,
    chatProviderId, providers, chatModel, skills, sharedSkillId, workflow, setSharedSkillId,
    showSkillModal, tasks, ensureCanvasPreview, ensureImageUrl, setShowSkillModal, resolution, quality,
    setAspectRatio, setResolution, setQuality, pushToast, runMultimodalChat, batchPerItem, refreshTasks,
    setImageProviderId, setImageModel, setBatchPerItem, setChatProviderId, setChatModel, setTab,
    setWorkflow, canvasPreviewCache, imageCache, cancelTask, retryTask,
  }
}
