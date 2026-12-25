import { useId, useState } from 'react'
import type { ReferenceStudy, StudyCache } from './detailReferences'
import { renderDetails, type DetailSettings, type DetailScreen } from './detailPlanner'
import { DETAIL_FONT_STYLES, type PlannedPromptItem } from './ecommerceModel'
import type { useEcommerceWorkbenchViewState } from './useEcommerceWorkbenchViewState'

interface Inputs {
  ecommerceWorkbenchViewState: ReturnType<typeof useEcommerceWorkbenchViewState>
}

export function useDetailInputs({ ecommerceWorkbenchViewState }: Inputs) {
  const { aspectRatio } = ecommerceWorkbenchViewState

  // 2. 一键详情页状态
  const [detailProducts, setDetailProducts] = useState<string[]>([])
  const [detailRefs, setDetailRefs] = useState<string[]>([])
  const [detailLang, setDetailLang] = useState('中文')
  const [detailCopyMode, setDetailCopyMode] = useState('需要文案')
  const [detailRichness, setDetailRichness] = useState('中等')
  const [detailFontStyle, setDetailFontStyle] = useState<string>(DETAIL_FONT_STYLES[0])
  const [detailModelMode, setDetailModelMode] = useState<'无模特' | '允许使用模特'>('无模特')
  const [detailModelPose, setDetailModelPose] = useState('')
  const [detailModelCount, setDetailModelCount] = useState(2)
  const [detailCategory, setDetailCategory] = useState('自动识别')
  const [detailReversalCount, setDetailReversalCount] = useState(-1)
  const [detailExtra, setDetailExtra] = useState('')
  const [detailSegmentCount, setDetailSegmentCount] = useState(11)
  const [detailName, setDetailName] = useState('')
  const [detailSellingPoints, setDetailSellingPoints] = useState('')
  const [studyCache, setStudyCache] = useState<StudyCache>(() => new Map())
  const [forceAnalysisKey, setForceAnalysisKey] = useState<string | null>(null)
  const reanalyzeRefsId = useId()
  const [studies, setStudies] = useState<ReferenceStudy[]>([])
  const [planStage, setPlanStage] = useState('')
  const [detailRows, setDetailPlan] = useState<PlannedPromptItem[]>([])
  const detailSettings: DetailSettings = {
    studies, category: detailCategory, name: detailName, count: detailSegmentCount, language: detailLang.trim() || '中文',
    copy: detailCopyMode, font: detailFontStyle, richness: detailRichness,
    models: detailModelMode === '无模特' ? 0 : detailModelCount, pose: detailModelPose,
    contrast: detailReversalCount, ratio: aspectRatio, extra: detailExtra,
    products: detailProducts.length, refs: detailRefs.length,
  }
  const detailPlan = renderDetails(detailRows, detailSettings)
  function editScreen(id: string, patch: Partial<DetailScreen>) {
    setDetailPlan(rows => rows.map(row => row.id === id && row.detail
      ? { ...row, detail: { ...row.detail, ...patch } } : row))
  }

  return {
    forceAnalysisKey, detailRefs, studyCache, detailCategory, detailLang, detailCopyMode,
    detailRichness, detailFontStyle, detailModelMode, detailModelPose, detailModelCount,
    detailReversalCount, detailExtra, detailSegmentCount, detailName, detailSellingPoints,
    setDetailCategory, setDetailLang, setDetailCopyMode, setDetailRichness, setDetailFontStyle,
    setDetailModelMode, setDetailModelPose, setDetailModelCount, setDetailReversalCount, setDetailExtra,
    setDetailSegmentCount, setDetailName, setDetailSellingPoints, detailProducts, detailSettings,
    setForceAnalysisKey, setPlanStage, setStudies, setDetailPlan, setStudyCache, detailPlan, planStage,
    setDetailProducts, setDetailRefs, reanalyzeRefsId, detailRows, studies, editScreen,
  }
}
