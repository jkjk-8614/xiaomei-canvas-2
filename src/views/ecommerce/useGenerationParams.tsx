import { ProviderSelectOptions } from '../../components/ProviderSelectOptions'
import { ASPECT_RATIOS, QUALITIES, RESOLUTIONS, type ImageResolution } from './ecommerceModel'
import type { useEcommerceWorkbenchViewState } from './useEcommerceWorkbenchViewState'
import type { useMainImageInputs } from './useMainImageInputs'
import type { useDetailInputs } from './useDetailInputs'
import type { useEcommerceModels } from './useEcommerceModels'
import type { useSendToCanvas } from './useSendToCanvas'

interface Inputs {
  ecommerceWorkbenchViewState: ReturnType<typeof useEcommerceWorkbenchViewState>
  mainImageInputs: ReturnType<typeof useMainImageInputs>
  detailInputs: ReturnType<typeof useDetailInputs>
  ecommerceModels: ReturnType<typeof useEcommerceModels>
  sendToCanvas: ReturnType<typeof useSendToCanvas>
}

export function useGenerationParams({ ecommerceWorkbenchViewState, mainImageInputs, detailInputs, ecommerceModels, sendToCanvas }: Inputs) {
  const {
    aspectRatio, resolution, setImageProviderId, setImageModel, imageProviders, setAspectRatio,
    setResolution, quality, setQuality, workflow, batchPerItem, setBatchPerItem, setChatProviderId,
    setChatModel, chatProviders,
  } = ecommerceWorkbenchViewState
  const { mainPromptCount, setMainPromptCount } = mainImageInputs
  const { detailSegmentCount, setDetailSegmentCount } = detailInputs
  const {
    activeImageProvider, activeImageModel, imageModels, activeChatProvider, activeChatModel, chatModels,
  } = ecommerceModels
  const { isPlanWorkflow } = sendToCanvas

  function renderGenerationParams(stepNumber: string, extraCountLabel?: string) {
    return (
      <details className="ec-step" open>
        <summary>
          <span className="ec-step-title">
            <span className="ec-step-num">{stepNumber}</span>
            <span className="ec-step-text">
              <strong>生成参数</strong>
              <small>模型均来自已配置的 API 平台列表</small>
            </span>
          </span>
          <span className="ec-step-meta">
            {aspectRatio} · {resolution}
          </span>
        </summary>
        <div className="ec-step-body">
          <div className="ec-param-grid">
            <label className="field">
              <span>API 平台</span>
              <select
                value={activeImageProvider?.id ?? ''}
                onChange={(e) => {
                  setImageProviderId(e.target.value)
                  setImageModel('')
                }}
              >
                {imageProviders.length === 0 && <option value="">请配置生图平台</option>}
                <ProviderSelectOptions providers={imageProviders} />
              </select>
            </label>
            <label className="field">
              <span>图片模型</span>
              <select value={activeImageModel} onChange={(e) => setImageModel(e.target.value)}>
                {imageModels.length === 0 && <option value="">暂无可用模型</option>}
                {imageModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>画面比例</span>
              <select value={aspectRatio} onChange={(e) => setAspectRatio(e.target.value)}>
                {ASPECT_RATIOS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>清晰度</span>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value as ImageResolution)}
              >
                {RESOLUTIONS.map((res) => (
                  <option key={res} value={res}>
                    {res}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>生成质量</span>
              <select
                value={quality}
                onChange={(e) => setQuality(e.target.value as typeof quality)}
              >
                {QUALITIES.map((q) => (
                  <option key={q.value} value={q.value}>
                    {q.label}
                  </option>
                ))}
              </select>
            </label>
            {extraCountLabel && (
              <label className="field">
                <span>{extraCountLabel}</span>
                <input
                  type="number"
                  min={1}
                  max={workflow === 'detail_page' ? 20 : workflow === 'main_image' ? 10 : 4}
                  value={
                    workflow === 'main_image'
                      ? mainPromptCount
                      : workflow === 'detail_page'
                        ? detailSegmentCount
                        : batchPerItem
                  }
                  onChange={(e) => {
                    const num = Math.max(1, Number(e.target.value) || 1)
                    if (workflow === 'main_image') setMainPromptCount(Math.min(10, num))
                    else if (workflow === 'detail_page') setDetailSegmentCount(Math.min(20, Math.floor(num)))
                    else setBatchPerItem(Math.min(4, num))
                  }}
                />
              </label>
            )}
          </div>
          {isPlanWorkflow && (
            <div className="ec-param-grid">
              <label className="field">
                <span>分析策划 API</span>
                <select
                  value={activeChatProvider?.id ?? ''}
                  onChange={(e) => {
                    setChatProviderId(e.target.value)
                    setChatModel('')
                  }}
                >
                  {chatProviders.length === 0 && <option value="">请配置对话平台</option>}
                  <ProviderSelectOptions providers={chatProviders} />
                </select>
              </label>
              <label className="field">
                <span>策划对话模型</span>
                <select value={activeChatModel} onChange={(e) => setChatModel(e.target.value)}>
                  {chatModels.length === 0 && <option value="">暂无对话模型</option>}
                  {chatModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
      </details>
    )
  }

  return { renderGenerationParams }
}
