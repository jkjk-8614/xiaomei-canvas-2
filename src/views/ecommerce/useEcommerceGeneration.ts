import { useMemo } from 'react'
import { resolveRolePrompt } from '../shared/referenceRoles'
import { api } from '../../api'
import { detailPaths, planWithReferences } from './detailReferences'
import { parseDetailPlan, planningBrief } from './detailPlanner'
import { parsePlannedPrompts, resolveImageSize, type PlannedPromptItem } from './ecommerceModel'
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

export function useEcommerceGeneration({
    ecommerceWorkbenchViewState, mainImageInputs, detailInputs, workflowInputs, ecommerceModels,
  }: Inputs) {
  const {
    runMultimodalChat, pushToast, batchPerItem, aspectRatio, resolution, quality, refreshTasks,
    workflow,
  } = ecommerceWorkbenchViewState
  const {
    mainProducts, mainRefs, mainPromptCount, mainName, mainSellingPoints, mainLang, mainPlatform,
    mainRequirement, mainAutoExtract, setMainPlan, mainPlan,
  } = mainImageInputs
  const {
    detailProducts, detailRefs, detailSegmentCount, detailName, detailSellingPoints, detailSettings,
    detailCopyMode, detailRichness, detailFontStyle, detailModelMode, detailModelCount, detailModelPose,
    detailExtra, studyCache, setForceAnalysisKey, setPlanStage, setStudies, setDetailPlan,
    setStudyCache, detailPlan,
  } = detailInputs
  const {
    setError, setBusy, setTrackedTaskIds, customLines, skuAttributes, customRefs, copyRefs, copyMode,
    copyPrompt, copyProducts, skuProducts, skuRule, skuTemplate, cropScene, cropPrompt, cropRegion,
    cropProducts, inpaintTarget, inpaintStrokes, inpaintPrompt, setInpaintResults,
  } = workflowInputs
  const {
    activeChatProvider, activeChatModel, activeSkill, forceAnalysis, activeImageProvider,
    activeImageModel,
  } = ecommerceModels

  const roles = workflowInputs.rolesByWorkflow[workflow]
  const resolve = (prompt: string, paths: string[]) => resolveRolePrompt(prompt, paths, roles)

  async function runPlanGeneration(mode: 'main_image' | 'detail_page') {
    setError('')
    if (!activeChatProvider || !activeChatModel) {
      setError('请先在「API 设置」中配置可用的对话模型平台')
      return
    }
    const products = mode === 'main_image' ? mainProducts : detailProducts
    const refs = mode === 'main_image' ? mainRefs : detailRefs
    const count = mode === 'main_image' ? mainPromptCount : detailSegmentCount
    if (products.length === 0 && !(mode === 'main_image' ? mainName.trim() || mainSellingPoints.trim() : detailName.trim() || detailSellingPoints.trim())) {
      setError('请至少上传产品图或填写产品名称 / 卖点资料')
      return
    }

    setBusy(true)
    try {
      const skillPrefix = activeSkill ? `【共享 Skill 指令】\n${activeSkill.systemPrompt}\n\n` : ''
      const systemPrompt =
        mode === 'main_image'
          ? `${skillPrefix}你是资深电商视觉策划师。请围绕商品外观和核心卖点，输出 ${count} 组可直接用于商业 AI 生图的主图提示词方案。请严格输出 JSON 数组，每个元素包含 title（屏标题）、focus（核心卖点/构图重点）、prompt（完整可直接生图的精细视觉提示词，语言使用${mainLang}）。`
          : skillPrefix + planningBrief({
              ...detailSettings, products: Math.min(6, detailProducts.length),
              refs: Math.min(detailRefs.length, Math.max(0, 6 - detailProducts.length)),
            })

      const userPrompt =
        mode === 'main_image'
          ? [
              `目标平台场景：${mainPlatform}`,
              `输出语言：${mainLang}`,
              `产品名称：${mainName || '请结合商品参考图识别'}`,
              `产品卖点：${mainSellingPoints || '请根据商品特征提炼核心卖点'}`,
              mainRequirement.trim() && `用户补充要求：${mainRequirement.trim()}`,
              mainAutoExtract ? '允许根据商品图自动补充材质、工艺与适用场景细节。' : '',
            ]
              .filter(Boolean)
              .join('\n')
          : [
              `产品名称：${detailName || '请结合商品图识别'}`,
              `核心卖点与规格：${detailSellingPoints || '只描述图中可见特征与有依据的用途'}`,
              `文案设置：${detailCopyMode}`,
              `画面丰富度：${detailRichness}`,
              `字体风格：${detailFontStyle}`,
              `模特策略：${detailModelMode}${detailModelMode === '允许使用模特' ? `（使用约 ${detailModelCount} 屏${detailModelPose ? `，姿态要求：${detailModelPose}` : ''}）` : ''}`,
              detailExtra.trim() && `补充要求：${detailExtra.trim()}`,
            ]
              .filter(Boolean)
              .join('\n')

      if (mode === 'detail_page' && refs.length) {
        const shouldForce = forceAnalysis
        const workingCache = new Map(studyCache)
        setForceAnalysisKey(null)
        try {
          const result = await planWithReferences({
            forceAnalysis: shouldForce, previewLimit: 6,
            products, references: refs, settings: detailSettings, userPrompt, prefix: skillPrefix,
            model: { providerId: activeChatProvider.id, model: activeChatModel },
            chat: runMultimodalChat, roles, cache: workingCache, progress: setPlanStage,
          })
          setStudies(result.studies)
          setDetailPlan(result.items)
          pushToast({ title: '参考图策划完成', body: `已分析 ${refs.length} 张参考图，生成 ${result.items.length} 屏，可逐屏换绑`, tone: 'success' })
          return
        } finally {
          setStudyCache(workingCache)
        }
      }
      const imagePaths = [...products, ...refs].slice(0, 6)
      const res = await runMultimodalChat({
        providerId: activeChatProvider.id,
        model: activeChatModel,
        systemPrompt,
        userPrompt: resolveRolePrompt(userPrompt, imagePaths, roles, true),
        imagePaths,
      }, { batchPlanning: true })
      if (!res || !res.reply.trim()) {
        setError('模型未返回有效策划方案，请检查平台配置后重试')
        return
      }
      const parsed = mode === 'main_image'
        ? parsePlannedPrompts(res.reply, '主图')
        : parseDetailPlan(res.reply, { ...detailSettings, studies: [] })
      if (mode === 'main_image') setMainPlan(parsed)
      else { setStudies([]); setDetailPlan(parsed) }
      pushToast({
        title: mode === 'main_image' ? '主图提示词已生成' : '详情页分段提示词已生成',
        body: `共规划 ${parsed.length} 组，可逐条微调后提交生图`,
        tone: 'success',
      })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPlanStage('')
      setBusy(false)
    }
  }

  async function enqueueImageTask(prompt: string, refs: string[], count = batchPerItem, extraParams?: Record<string, unknown>) {
    if (!activeImageProvider || !activeImageModel) {
      throw new Error('请先在「API 设置」中配置可用的图片模型平台')
    }
    const size = resolveImageSize(aspectRatio, resolution)
    const created = await api.createTask({
      kind: refs.length > 0 ? 'image2image' : 'text2image',
      providerId: activeImageProvider.id,
      model: activeImageModel,
      prompt: resolve(prompt, refs),
      params: {
        size,
        n: count,
        quality,
        ...(extraParams ?? {}),
      },
      referencePaths: refs,
    })
    setTrackedTaskIds((curr) => [created.id, ...curr.filter((id) => id !== created.id)])
    return created
  }

  async function runPlannedItem(mode: 'main_image' | 'detail_page', item: PlannedPromptItem) {
    setError('')
    setBusy(true)
    try {
      const refs = mode === 'main_image' ? [...mainProducts, ...mainRefs] : detailPaths(item.detail, detailProducts, detailRefs)
      const task = await enqueueImageTask(item.prompt, refs, 1)
      const updater = (list: PlannedPromptItem[]) =>
        list.map((entry) => (entry.id === item.id ? { ...entry, taskId: task.id } : entry))
      if (mode === 'main_image') setMainPlan(updater)
      else setDetailPlan(updater)
      await refreshTasks()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  async function runAllPlannedItems(mode: 'main_image' | 'detail_page') {
    const list = mode === 'main_image' ? mainPlan : detailPlan
    if (list.length === 0) return
    setError('')
    setBusy(true)
    try {
      const paths = list.map(item => mode === 'main_image'
        ? [...mainProducts, ...mainRefs] : detailPaths(item.detail, detailProducts, detailRefs))
      const next: PlannedPromptItem[] = []
      list.forEach((item, index) => resolve(item.prompt, paths[index]))
      for (const [index, item] of list.entries()) {
        if (!item.prompt.trim()) {
          next.push(item)
          continue
        }
        const task = await enqueueImageTask(item.prompt, paths[index], 1)
        next.push({ ...item, taskId: task.id })
      }
      if (mode === 'main_image') setMainPlan(next)
      else setDetailPlan(next)
      await refreshTasks()
      pushToast({ title: '已提交批量生图', body: `共排队 ${list.length} 个任务`, tone: 'success' })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const validCustomLines = useMemo(
    () => customLines.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    [customLines],
  )

  const skuAttrLines = useMemo(
    () => skuAttributes.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
    [skuAttributes],
  )

  async function submitBatchOrLocalWorkflow() {
    setError('')
    if (!activeImageProvider || !activeImageModel) {
      setError('请先在「API 设置」中配置可用的图片模型平台')
      return
    }
    setBusy(true)
    try {
      if (workflow === 'custom_batch') {
        if (validCustomLines.length === 0) {
          setError('请至少输入一行有效提示词')
          return
        }
        validCustomLines.forEach(line => resolve(line, customRefs))
        for (const line of validCustomLines) {
          await enqueueImageTask(line, customRefs, batchPerItem)
        }
        await refreshTasks()
        pushToast({ title: '自定分批已排队', body: `已提交 ${validCustomLines.length} 个生图任务`, tone: 'success' })
        return
      }

      if (workflow === 'batch_copy') {
        if (copyRefs.length === 0) {
          setError('请先添加至少 1 张参考图')
          return
        }
        const modeInstruction =
          copyMode === 'resize'
            ? `保持原参考图的核心构图、产品特征与文字清晰度，适配新的目标比例 ${aspectRatio}。` +
              copyPrompt.trim()
            : copyPrompt.trim() || '复刻参考图版式与光影，自然替换商品主体。'
        copyRefs.forEach(path => resolve(modeInstruction, [path, ...copyProducts]))
        for (const refPath of copyRefs) {
          await enqueueImageTask(modeInstruction, [refPath, ...copyProducts], batchPerItem)
        }
        await refreshTasks()
        pushToast({ title: '批量复制任务已提交', body: `共提交 ${copyRefs.length} 个任务`, tone: 'success' })
        return
      }

      if (workflow === 'batch_sku') {
        if (skuProducts.length === 0) {
          setError('请先添加至少 1 张 SKU 产品图')
          return
        }
        const jobs = skuProducts.map((prod, idx) => {
          const attr = skuAttrLines[idx] ?? `SKU 规格 ${idx + 1}`
          const prompt = `${skuRule.trim() || '保持模板版式并替换产品主体。'}\n当前 SKU 属性：${attr}`
          const refs = skuTemplate.length > 0 ? [skuTemplate[0], prod] : [prod]
          resolve(prompt, refs)
          return { prompt, refs }
        })
        for (const { prompt, refs } of jobs) await enqueueImageTask(prompt, refs, batchPerItem)
        await refreshTasks()
        pushToast({ title: '批量 SKU 任务已提交', body: `共提交 ${skuProducts.length} 个 SKU 任务`, tone: 'success' })
        return
      }

      if (workflow === 'local_crop') {
        if (cropScene.length === 0) {
          setError('请先选择 1 张场景图')
          return
        }
        const prompt = `${cropPrompt.trim() || '在框选区域自然融合产品。'}\n目标区域坐标：左 ${Math.round(cropRegion.x * 100)}%、上 ${Math.round(cropRegion.y * 100)}%、宽 ${Math.round(cropRegion.width * 100)}%、高 ${Math.round(cropRegion.height * 100)}%。`
        await enqueueImageTask(prompt, [cropScene[0], ...cropProducts], batchPerItem, {
          canvasSmartEdit: { regions: [cropRegion] },
        })
        await refreshTasks()
        pushToast({ title: '局部裁切任务已排队', body: '完成后将显示在右侧生成结果区', tone: 'success' })
        return
      }

      if (workflow === 'local_inpaint') {
        if (inpaintTarget.length === 0) {
          setError('请先选择 1 张待编辑图片')
          return
        }
        if (inpaintStrokes.length === 0) {
          setError('请先在预览图上涂抹需要重绘的区域')
          return
        }
        const outputPath = await api.eraseCanvasRegion({
          source: inpaintTarget[0],
          strokes: inpaintStrokes,
          providerId: activeImageProvider.id,
          model: activeImageModel,
          prompt: resolve(inpaintPrompt.trim(), [inpaintTarget[0]]),
        })
        setInpaintResults((curr) => [
          {
            id: `${Date.now()}`,
            path: outputPath,
            prompt: inpaintPrompt.trim() || '局部重绘',
            model: activeImageModel,
            createdAt: Math.floor(Date.now() / 1000),
          },
          ...curr,
        ])
        pushToast({ title: '局部重绘已完成', body: '结果已生成并保留未涂抹区域像素', tone: 'success' })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return {
    validCustomLines, skuAttrLines, runPlanGeneration, submitBatchOrLocalWorkflow, runAllPlannedItems,
    runPlannedItem,
  }
}
