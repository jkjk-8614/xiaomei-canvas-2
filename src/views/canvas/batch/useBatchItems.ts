import { api } from '../../../api'
import { detailPaths } from '../../ecommerce/detailReferences'
import { customRows } from '../../ecommerce/customDetailPlan'
import type { Screen } from '../graph/advancedTypes'
import type { useBatchToolState } from './useBatchToolState'
import type { BatchTool } from './BatchTool'

type SourceProps = Parameters<typeof BatchTool>[0]

interface Inputs {
  batchToolState: ReturnType<typeof useBatchToolState>
  patch: SourceProps['patch']
  data: SourceProps['data']
  id: SourceProps['id']
  action: SourceProps['action']
}

export function useBatchItems({ batchToolState, patch, data, id, action }: Inputs) {
  const {
    isSku, skuItems, missingSkuProducts, products, screens, customPlan, detailOptions, references,
    composeScreens, activeItems, localFont, localArtworkJob, artworkPrompt, gifts, activeSkuTemplate, screenSize,
    qualityValue, locked,
  } = batchToolState

  function addItem() {
    if (isSku) {
      const nextIndex = skuItems.length + 1
      const skuImagePath = missingSkuProducts[0] ?? products[0]
      patch({
        skuItems: [
          ...skuItems,
          {
            headline: `SKU ${nextIndex}`,
            prompt: `${data.productName ? `${data.productName} ` : ''}第 ${nextIndex} 款规格展示图，商品清晰居中，风格与模板统一。`,
            skuImagePath,
          },
        ],
        skuExcludedPaths: data.skuExcludedPaths?.filter(path => path !== skuImagePath),
        batchOverviewOpen: true,
      })
      return
    }
    const nextIndex = screens.length + 1
    if (customPlan) {
      const settings = detailOptions(products.length, references.length)
      const next = customRows({ ...settings, count: nextIndex }, '', '', references)[nextIndex - 1]
      patch({ screens: composeScreens([...screens, next], settings), screenCount: nextIndex, batchOverviewOpen: true })
      return
    }
    const template = screens.find(row => row.detail?.reference !== undefined)?.detail
    const detail = template && {
      category: template.category, art: template.art, studio: template.studio, reference: null,
      layout: '情境' as const, visible: true, subject: '', tags: '', specs: '', subtitle: '',
    }
    patch({
      screens: [...screens, { detail, headline: `第 ${nextIndex} 屏`, prompt: '' }],
      batchOverviewOpen: true,
    })
  }

  function updateItem(index: number, change: Partial<Screen>) {
    if (isSku) {
      patch({ skuItems: skuItems.map((item, i) => i === index ? { ...item, ...change } : item) })
    } else {
      const rows = screens.map((item, i) => {
        if (i !== index) return item
        if (item.detail && change.prompt !== undefined) {
          return { ...item, ...change, detail: { ...item.detail, manual: true } }
        }
        return { ...item, ...change }
      })
      patch({ screens: composeScreens(rows, detailOptions(products.length, references.length)) })
    }
  }

  function removeItem(index: number) {
    if (isSku) {
      const next = skuItems.filter((_, i) => i !== index)
      const removed = skuItems[index]?.skuImagePath
      const exclude = removed && !next.some(item => item.skuImagePath === removed)
      patch({
        skuItems: next,
        skuExcludedPaths: exclude ? [...new Set([...(data.skuExcludedPaths ?? []), removed])] : data.skuExcludedPaths,
        batchOverviewOpen: next.length > 0,
      })
    } else {
      const next = screens.filter((_, i) => i !== index)
      patch({ screens: next, ...(customPlan && next.length ? { screenCount: next.length } : {}), batchOverviewOpen: next.length > 0 })
    }
  }

  function clearAllItems() {
    if (isSku) {
      const removed = skuItems.flatMap(item => item.skuImagePath ? [item.skuImagePath] : [])
      patch({
        skuItems: [],
        skuExcludedPaths: [...new Set([...(data.skuExcludedPaths ?? []), ...products, ...removed])],
        batchOverviewOpen: false,
      })
    } else patch({ screens: [], batchOverviewOpen: false })
  }

  function handleSpawnPaint(index: number, resultPath?: string) {
    const item = activeItems[index]
    if (!item || !data.onSpawnBatchPaint) return
    const local = localFont && localArtworkJob(item,
      isSku ? item.skuImagePath ? [item.skuImagePath] : products.slice(0, 1) : products, isSku ? gifts : [])
    const refs = isSku
      ? [...new Set([...(item.skuImagePath ? [item.skuImagePath] : products.slice(0, 1)), ...gifts, ...(activeSkuTemplate ? [activeSkuTemplate] : [])])]
      : [...new Set(detailPaths(item.detail, products, references))]
    data.onSpawnBatchPaint(id, {
      title: item.headline || (isSku ? `SKU ${index + 1}` : `第 ${index + 1} 屏`),
      prompt: local?.prompt ?? artworkPrompt(item, products.length),
      localTypography: local?.localTypography,
      referencePaths: local?.paths ?? (resultPath ? [...new Set(item.detail?.reference !== undefined
        ? [...refs, resultPath] : [resultPath, ...refs])] : refs),
      resultPath,
      size: screenSize(item),
      quality: qualityValue,
      model: data.imageModel,
    })
  }

  function handleUploadSkuTemplate() {
    if (locked) return
    if (data.pickCanvasImages) {
      data.pickCanvasImages(activeSkuTemplate ? [activeSkuTemplate] : [], 1, picked => {
        if (picked[0]) patch({ skuTemplatePath: picked[0] })
      })
      return
    }
    void action.run(async () => {
      const picked = await api.pickImageFiles(false)
      if (picked[0]) patch({ skuTemplatePath: picked[0] })
    })
  }

  const sourceCount = isSku
    ? new Set([...products, ...gifts, ...(activeSkuTemplate ? [activeSkuTemplate] : [])]).size
    : new Set([...products, ...references]).size
  const missingInputs = isSku ? !products.length && !activeSkuTemplate : !products.length && !references.length
  const pendingUpstream = Boolean(data.pendingUpstreamNames?.length)

  return {
    missingInputs, pendingUpstream, handleUploadSkuTemplate, addItem, sourceCount, updateItem,
    removeItem, clearAllItems, handleSpawnPaint,
  }
}
