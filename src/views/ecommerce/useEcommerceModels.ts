import { useEffect, useMemo } from 'react'
import { api } from '../../api'
import { summarizeReferencePlan } from './detailReferences'
import { pickDefaultImageModel } from '../canvas/paint/canvasPaintParams'
import { canvasChatOptions, imageModelsForProvider } from '../../providerCapabilities'
import type { Task } from '../../types'
import { ECOMMERCE_WORKFLOWS } from './ecommerceModel'
import type { useEcommerceWorkbenchViewState } from './useEcommerceWorkbenchViewState'
import type { useDetailInputs } from './useDetailInputs'
import type { useWorkflowInputs } from './useWorkflowInputs'

interface Inputs {
  ecommerceWorkbenchViewState: ReturnType<typeof useEcommerceWorkbenchViewState>
  detailInputs: ReturnType<typeof useDetailInputs>
  workflowInputs: ReturnType<typeof useWorkflowInputs>
}

export function useEcommerceModels({ ecommerceWorkbenchViewState, detailInputs, workflowInputs }: Inputs) {
  const {
    imageProviders, imageProviderId, imageModel, chatProviders, chatProviderId, providers, chatModel,
    skills, sharedSkillId, workflow, setSharedSkillId, showSkillModal, tasks, ensureCanvasPreview,
    ensureImageUrl,
  } = ecommerceWorkbenchViewState
  const { forceAnalysisKey, detailRefs, studyCache } = detailInputs
  const {
    skillDialogRef, presetDialogRef, showPresetModal, canvasDialogRef, canvasTargets, trackedTaskIds,
    inpaintResults, previewPath,
  } = workflowInputs

  const activeImageProvider = useMemo(() => {
    const picked = imageProviders.find((p) => p.id === imageProviderId)
    return picked ?? imageProviders.find((p) => p.hasKey || p.transport !== 'http') ?? imageProviders[0]
  }, [imageProviders, imageProviderId])

  const imageModels = useMemo(() => activeImageProvider ? imageModelsForProvider(activeImageProvider) : [], [activeImageProvider])

  const activeImageModel = pickDefaultImageModel(activeImageProvider, imageModel)

  const activeChatProvider = useMemo(() => {
    const picked = chatProviders.find((p) => p.id === chatProviderId)
    return picked ?? chatProviders.find((p) => p.hasKey || p.transport !== 'http') ?? chatProviders[0]
  }, [chatProviders, chatProviderId])

  const chatModels = useMemo(() => activeChatProvider?.models ?? [], [activeChatProvider])

  const activeChatModel = canvasChatOptions(providers, { providerId: activeChatProvider?.id, model: chatModel }).selection.model
  const activeChatModelKey = activeChatProvider?.id && activeChatModel ? `${activeChatProvider.id}\0${activeChatModel}` : ''
  const forceAnalysis = Boolean(activeChatModelKey && forceAnalysisKey === activeChatModelKey)
  const detailRefPlan = summarizeReferencePlan({
    references: detailRefs,
    cache: studyCache,
    model: { providerId: activeChatProvider?.id, model: activeChatModel },
    forceAnalysis,
  })

  const activeSkill = useMemo(
    () => skills.find((s) => s.id === sharedSkillId) ?? null,
    [skills, sharedSkillId],
  )

  const currentMeta = useMemo(
    () => ECOMMERCE_WORKFLOWS.find((w) => w.id === workflow) ?? ECOMMERCE_WORKFLOWS[0],
    [workflow],
  )

  useEffect(() => {
    void api
      .getAppPreferences()
      .then((prefs) => {
        if (prefs.activeSkillId) setSharedSkillId(prefs.activeSkillId)
      })
      .catch(() => {})
  }, [setSharedSkillId])

  useEffect(() => {
    const el = skillDialogRef.current
    if (!el) return
    if (showSkillModal && !el.open) el.showModal()
    if (!showSkillModal && el.open) el.close()
  }, [skillDialogRef, showSkillModal])

  useEffect(() => {
    const el = presetDialogRef.current
    if (!el) return
    if (showPresetModal && !el.open) el.showModal()
    if (!showPresetModal && el.open) el.close()
  }, [presetDialogRef, showPresetModal])

  useEffect(() => {
    const el = canvasDialogRef.current
    if (!el) return
    if (canvasTargets && !el.open) el.showModal()
    if (!canvasTargets && el.open) el.close()
  }, [canvasDialogRef, canvasTargets])

  const trackedTasks = useMemo(() => {
    const map = new Map(tasks.map((t) => [t.id, t]))
    return trackedTaskIds.map((id) => map.get(id)).filter((t): t is Task => Boolean(t))
  }, [tasks, trackedTaskIds])

  useEffect(() => {
    for (const task of trackedTasks) {
      for (const p of task.resultPaths) void ensureCanvasPreview(p)
    }
    for (const item of inpaintResults) {
      void ensureCanvasPreview(item.path)
    }
  }, [trackedTasks, inpaintResults, ensureCanvasPreview])

  useEffect(() => {
    if (previewPath) void ensureImageUrl(previewPath)
  }, [previewPath, ensureImageUrl])

  return {
    currentMeta, activeChatProvider, activeChatModel, activeSkill, forceAnalysis, activeImageProvider,
    activeImageModel, imageModels, chatModels, detailRefPlan, activeChatModelKey, trackedTasks,
  }
}
