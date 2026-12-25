import { fileName } from '../graph/canvasNodePorts'
import { type ConnectedInputs } from '../graph/CanvasNodeTools'
import { type Screen } from '../graph/advancedTypes'

export function batchSources(connected: ConnectedInputs, local?: ConnectedInputs, skuTemplatePath?: string) {
  const paths = (port: string) => connected[port]?.length ? connected[port] : local?.[port] ?? []
  return {
    products: paths('image'),
    references: paths('image:reference'),
    gifts: paths('image:gift'),
    activeSkuTemplate: skuTemplatePath ?? connected['image:style']?.[0] ?? '',
  }
}

export function addNewSkuProducts(items: Screen[], products: string[], excluded: string[] | undefined, productName: string | undefined): Screen[] {
  const used = new Set([...items.map(item => item.skuImagePath), ...(excluded ?? [])])
  const additions = [...new Set(products)].filter(path => !used.has(path)).map((path, index) => {
    const name = fileName(path).replace(/\.[^.]+$/, '') || `SKU ${items.length + index + 1}`
    return {
      headline: name,
      prompt: `${productName ? `${productName} - ` : ''}${name} 规格主展示图，清晰呈现商品主体与卖点标签，整体构图干净统一。`,
      skuImagePath: path,
    }
  })
  return additions.length ? [...items, ...additions] : items
}
