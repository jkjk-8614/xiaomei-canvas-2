import { useState } from 'react'
import { PLATFORM_SCENES, type PlannedPromptItem } from './ecommerceModel'
import type { useEcommerceWorkbenchViewState } from './useEcommerceWorkbenchViewState'

interface Inputs {
  ecommerceWorkbenchViewState: ReturnType<typeof useEcommerceWorkbenchViewState>
}

export function useMainImageInputs({ ecommerceWorkbenchViewState }: Inputs) {
  const { commerceHandoff } = ecommerceWorkbenchViewState

  // 1. 一键主图状态
  const [mainProducts, setMainProducts] = useState<string[]>([])
  const [mainRefs, setMainRefs] = useState<string[]>([])
  const [mainPlatform, setMainPlatform] = useState<string>(PLATFORM_SCENES[0])
  const [mainLang, setMainLang] = useState('中文')
  const [mainPromptCount, setMainPromptCount] = useState(5)
  const [mainAutoExtract, setMainAutoExtract] = useState(true)
  const [mainName, setMainName] = useState(() => commerceHandoff?.productName ?? '')
  const [mainRequirement, setMainRequirement] = useState(() => commerceHandoff?.report?.slice(0, 1200) ?? '')
  const [mainSellingPoints, setMainSellingPoints] = useState(() => commerceHandoff?.sellingPoints ?? '')
  const [mainPlan, setMainPlan] = useState<PlannedPromptItem[]>([])

  return {
    mainPlatform, mainLang, mainPromptCount, mainAutoExtract, mainName, mainRequirement,
    mainSellingPoints, setMainPlatform, setMainLang, setMainPromptCount, setMainAutoExtract,
    setMainName, setMainRequirement, setMainSellingPoints, mainProducts, mainRefs, setMainPlan,
    mainPlan, setMainProducts, setMainRefs,
  }
}
