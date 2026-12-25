import { api } from '../../api'
import { categories } from './detailPlanner'
import type { EcommercePreset } from '../../types'
import type { useEcommerceWorkbenchViewState } from './useEcommerceWorkbenchViewState'
import type { useMainImageInputs } from './useMainImageInputs'
import type { useDetailInputs } from './useDetailInputs'
import type { useWorkflowInputs } from './useWorkflowInputs'
import type { useEcommerceModels } from './useEcommerceModels'

interface Inputs {
  ecommerceWorkbenchViewState: ReturnType<typeof useEcommerceWorkbenchViewState>
  mainImageInputs: ReturnType<typeof useMainImageInputs>
  detailInputs: ReturnType<typeof useDetailInputs>
  workflowInputs: ReturnType<typeof useWorkflowInputs>
  ecommerceModels: ReturnType<typeof useEcommerceModels>
}

export function useEcommercePresets({
    ecommerceWorkbenchViewState, mainImageInputs, detailInputs, workflowInputs, ecommerceModels,
  }: Inputs) {
  const {
    setSharedSkillId, setShowSkillModal, workflow, aspectRatio, resolution, quality, setAspectRatio,
    setResolution, setQuality, pushToast,
  } = ecommerceWorkbenchViewState
  const {
    mainPlatform, mainLang, mainPromptCount, mainAutoExtract, mainName, mainRequirement,
    mainSellingPoints, setMainPlatform, setMainLang, setMainPromptCount, setMainAutoExtract,
    setMainName, setMainRequirement, setMainSellingPoints,
  } = mainImageInputs
  const {
    detailCategory, detailLang, detailCopyMode, detailRichness, detailFontStyle, detailModelMode,
    detailModelPose, detailModelCount, detailReversalCount, detailExtra, detailSegmentCount, detailName,
    detailSellingPoints, setDetailCategory, setDetailLang, setDetailCopyMode, setDetailRichness,
    setDetailFontStyle, setDetailModelMode, setDetailModelPose, setDetailModelCount,
    setDetailReversalCount, setDetailExtra, setDetailSegmentCount, setDetailName,
    setDetailSellingPoints,
  } = detailInputs
  const { setError, setPresets, setPresetName, setShowPresetModal, presetName } = workflowInputs
  const { currentMeta } = ecommerceModels

  async function selectSharedSkill(id: string) {
    setSharedSkillId(id)
    setShowSkillModal(false)
    await api.saveAppPreferences({ activeSkillId: id }).catch(() => {})
  }

  async function openPresets(mode: 'save' | 'load') {
    setError('')
    try {
      const list = await api.listEcommercePresets(workflow)
      setPresets(list)
    } catch {
      setPresets([])
    }
    if (mode === 'save') {
      setPresetName(`${currentMeta.title}预设 ${new Date().toLocaleDateString('zh-CN')}`)
    }
    setShowPresetModal(mode)
  }

  function snapshotPresetPayload(): string {
    if (workflow === 'main_image') {
      return JSON.stringify({
        mainPlatform,
        mainLang,
        mainPromptCount,
        mainAutoExtract,
        mainName,
        mainRequirement,
        mainSellingPoints,
        aspectRatio,
        resolution,
        quality,
      })
    }
    return JSON.stringify({
      detailCategory,
      detailLang,
      detailCopyMode,
      detailRichness,
      detailFontStyle,
      detailModelMode,
      detailModelPose,
      detailModelCount,
      detailReversalCount,
      detailExtra,
      detailSegmentCount,
      detailName,
      detailSellingPoints,
      aspectRatio,
      resolution,
      quality,
    })
  }

  function applyPreset(preset: EcommercePreset) {
    try {
      const data = JSON.parse(preset.payloadJson) as Record<string, unknown>
      if (typeof data.aspectRatio === 'string') setAspectRatio(data.aspectRatio)
      if (data.resolution === '1K' || data.resolution === '2K' || data.resolution === '4K') {
        setResolution(data.resolution)
      }
      if (
        data.quality === 'auto' ||
        data.quality === 'low' ||
        data.quality === 'medium' ||
        data.quality === 'high'
      ) {
        setQuality(data.quality)
      }
      if (workflow === 'main_image') {
        if (typeof data.mainPlatform === 'string') setMainPlatform(data.mainPlatform)
        if (typeof data.mainLang === 'string') setMainLang(data.mainLang)
        if (typeof data.mainPromptCount === 'number') setMainPromptCount(data.mainPromptCount)
        if (typeof data.mainAutoExtract === 'boolean') setMainAutoExtract(data.mainAutoExtract)
        if (typeof data.mainName === 'string') setMainName(data.mainName)
        if (typeof data.mainRequirement === 'string') setMainRequirement(data.mainRequirement)
        if (typeof data.mainSellingPoints === 'string') setMainSellingPoints(data.mainSellingPoints)
      } else if (workflow === 'detail_page') {
        setDetailCategory(typeof data.detailCategory === 'string' && Object.hasOwn(categories, data.detailCategory) ? data.detailCategory : '自动识别')
        if (typeof data.detailLang === 'string') setDetailLang(data.detailLang)
        if (typeof data.detailCopyMode === 'string') setDetailCopyMode(data.detailCopyMode)
        if (typeof data.detailRichness === 'string') setDetailRichness(data.detailRichness)
        if (typeof data.detailFontStyle === 'string') setDetailFontStyle(data.detailFontStyle)
        if (data.detailModelMode === '无模特' || data.detailModelMode === '允许使用模特') {
          setDetailModelMode(data.detailModelMode)
        }
        if (typeof data.detailModelPose === 'string') setDetailModelPose(data.detailModelPose)
        if (typeof data.detailModelCount === 'number') setDetailModelCount(data.detailModelCount)
        if (typeof data.detailReversalCount === 'number') {
          setDetailReversalCount(data.detailReversalCount)
        }
        if (typeof data.detailExtra === 'string') setDetailExtra(data.detailExtra)
        if (typeof data.detailSegmentCount === 'number') {
          setDetailSegmentCount(Math.max(1, Math.min(20, Math.trunc(data.detailSegmentCount))))
        }
        if (typeof data.detailName === 'string') setDetailName(data.detailName)
        if (typeof data.detailSellingPoints === 'string') {
          setDetailSellingPoints(data.detailSellingPoints)
        }
      }
      setShowPresetModal(null)
      pushToast({ title: '已加载预设', body: preset.name, tone: 'success' })
    } catch {
      setError('预设数据解析失败')
    }
  }

  async function saveCurrentPreset() {
    if (!presetName.trim()) {
      setError('请输入预设名称')
      return
    }
    try {
      const saved = await api.saveEcommercePreset({
        workflow,
        name: presetName.trim(),
        payloadJson: snapshotPresetPayload(),
      })
      setPresets((curr) => [saved, ...curr.filter((item) => item.id !== saved.id)])
      setShowPresetModal(null)
      pushToast({ title: '已保存预设', body: saved.name, tone: 'success' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  async function handleMarkdownImport(file: File) {
    try {
      const text = await file.text()
      const firstHeading = text.match(/^#\s+(.+)$/m)?.[1]?.trim()
      if (workflow === 'main_image') {
        if (firstHeading && !mainName.trim()) setMainName(firstHeading)
        setMainSellingPoints((curr) => (curr.trim() ? `${curr.trim()}\n\n${text.trim()}` : text.trim()))
      } else {
        if (firstHeading && !detailName.trim()) setDetailName(firstHeading)
        setDetailSellingPoints((curr) => (curr.trim() ? `${curr.trim()}\n\n${text.trim()}` : text.trim()))
      }
      pushToast({ title: '已导入 Markdown 资料', body: file.name, tone: 'success' })
    } catch (err) {
      setError(`读取 Markdown 失败：${String(err)}`)
    }
  }

  return { handleMarkdownImport, openPresets, selectSharedSkill, saveCurrentPreset, applyPreset }
}
