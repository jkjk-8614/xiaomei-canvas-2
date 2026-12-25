import { useMemo } from 'react'
import { api } from '../../api'
import { useWorkbench } from '../../store'
import type { useEcommerceWorkbenchViewState } from './useEcommerceWorkbenchViewState'
import type { useMainImageInputs } from './useMainImageInputs'
import type { useDetailInputs } from './useDetailInputs'
import type { useWorkflowInputs } from './useWorkflowInputs'
import type { useEcommerceModels } from './useEcommerceModels'
import type { useEcommerceGeneration } from './useEcommerceGeneration'

interface Inputs {
  ecommerceWorkbenchViewState: ReturnType<typeof useEcommerceWorkbenchViewState>
  mainImageInputs: ReturnType<typeof useMainImageInputs>
  detailInputs: ReturnType<typeof useDetailInputs>
  workflowInputs: ReturnType<typeof useWorkflowInputs>
  ecommerceModels: ReturnType<typeof useEcommerceModels>
  ecommerceGeneration: ReturnType<typeof useEcommerceGeneration>
}

export function useSendToCanvas({
    ecommerceWorkbenchViewState, mainImageInputs, detailInputs, workflowInputs, ecommerceModels,
    ecommerceGeneration,
  }: Inputs) {
  const { workflow } = ecommerceWorkbenchViewState
  const { mainPlan } = mainImageInputs
  const { detailPlan, planStage } = detailInputs
  const {
    setError, setPendingCanvasPayload, setCanvasTargets, setTargetCanvasId, pendingCanvasPayload,
    setBusy, targetCanvasId, busy, copyRefs, skuProducts,
  } = workflowInputs
  const { currentMeta } = ecommerceModels
  const { validCustomLines } = ecommerceGeneration

  async function requestSendToCanvas(report: string, images: string[]) {
    setError('')
    try {
      const workspace = await api.getCanvasWorkspace()
      const activeFolderIds = new Set(
        workspace.folders.filter((f) => f.deletedAt === null).map((f) => f.id),
      )
      const list = workspace.canvases.filter(
        (c) => c.deletedAt === null && activeFolderIds.has(c.folderId),
      )
      setPendingCanvasPayload({ report, images })
      setCanvasTargets(list)
      setTargetCanvasId(list[0]?.id ?? '')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function confirmSendToCanvas() {
    if (!pendingCanvasPayload) return
    setBusy(true)
    try {
      let canvasId = targetCanvasId
      if (!canvasId) {
        const created = await api.createCanvas({ title: `${currentMeta.title}方案` })
        canvasId = created.id
      }
      const updated = await api.sendCommerceToCanvas(
        canvasId,
        pendingCanvasPayload.report,
        pendingCanvasPayload.images,
      )
      setCanvasTargets(null)
      setPendingCanvasPayload(null)
      useWorkbench.setState({ requestedCanvas: updated, tab: 'canvas' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const isPlanWorkflow = workflow === 'main_image' || workflow === 'detail_page'
  const activePlan = workflow === 'main_image' ? mainPlan : detailPlan

  const submitButtonLabel = useMemo(() => {
    switch (workflow) {
      case 'main_image':
        return busy ? '正在策划主图提示词…' : '生成主图提示词'
      case 'detail_page':
        return busy ? planStage || '正在策划分段提示词…' : '生成分段提示词'
      case 'custom_batch':
        return busy ? '提交中…' : `开始 ${validCustomLines.length} 个任务`
      case 'batch_copy':
        return busy ? '提交中…' : `开始 ${copyRefs.length} 个任务`
      case 'batch_sku':
        return busy ? '提交中…' : `开始 ${skuProducts.length} 个任务`
      case 'local_crop':
        return busy ? '提交中…' : '裁切并生成'
      case 'local_inpaint':
        return busy ? '局部重绘中…' : '开始局部重绘'
    }
  }, [workflow, busy, planStage, validCustomLines.length, copyRefs.length, skuProducts.length])

  return { isPlanWorkflow, submitButtonLabel, activePlan, requestSendToCanvas, confirmSendToCanvas }
}
