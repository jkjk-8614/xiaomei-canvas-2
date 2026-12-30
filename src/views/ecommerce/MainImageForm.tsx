import { EcommerceImageSlot } from './ecommerceHelpers'
import { PLATFORM_SCENES } from './ecommerceModel'
import { type Dispatch, type SetStateAction, type JSX } from 'react'

interface Props {
  mainProducts: string[]
  mainRefs: string[]
  skillBar: JSX.Element
  setMainProducts: Dispatch<SetStateAction<string[]>>
  setPickerState: Dispatch<SetStateAction<{ max?: number; current: string[]; onApply: (paths: string[]) => void; } | null>>
  setMainRefs: Dispatch<SetStateAction<string[]>>
  presetActions: JSX.Element
  mainPlatform: string
  mainLang: string
  setMainPlatform: Dispatch<SetStateAction<string>>
  setMainLang: Dispatch<SetStateAction<string>>
  renderGenerationParams: (stepNumber: string, extraCountLabel?: string) => JSX.Element
  mainAutoExtract: boolean
  setMainAutoExtract: Dispatch<SetStateAction<boolean>>
  mainName: string
  setMainName: Dispatch<SetStateAction<string>>
  mainRequirement: string
  roleInput: React.RefObject<HTMLTextAreaElement | null>
  rolePanel: JSX.Element
  setMainRequirement: Dispatch<SetStateAction<string>>
  mainSellingPoints: string
  setMainSellingPoints: Dispatch<SetStateAction<string>>
}

export function MainImageForm({
  roleInput,
  rolePanel,
  mainProducts,
  mainRefs,
  skillBar,
  setMainProducts,
  setPickerState,
  setMainRefs,
  presetActions,
  mainPlatform,
  mainLang,
  setMainPlatform,
  setMainLang,
  renderGenerationParams,
  mainAutoExtract,
  setMainAutoExtract,
  mainName,
  setMainName,
  mainRequirement,
  setMainRequirement,
  mainSellingPoints,
  setMainSellingPoints,
}: Props) {
  return (
    <>
      <details className="ec-step" open>
        <summary>
          <span className="ec-step-title">
            <span className="ec-step-num">01</span>
            <span className="ec-step-text">
              <strong>素材与参考</strong>
              <small>产品图锁定外观，参考图控制视觉方向</small>
            </span>
          </span>
          <span className="ec-step-meta">
            产品图 {mainProducts.length} · 参考图 {mainRefs.length}
          </span>
        </summary>
        <div className="ec-step-body">
          {skillBar}
          <EcommerceImageSlot
            label="产品图"
            hint="用于锁定产品外观与结构"
            paths={mainProducts}
            onChange={setMainProducts}
            onPickLibrary={() =>
              setPickerState({ current: mainProducts, onApply: setMainProducts })
            }
          />
          <EcommerceImageSlot
            label="参考图"
            hint="用于参考风格、配色与版式"
            paths={mainRefs}
            onChange={setMainRefs}
            onPickLibrary={() =>
              setPickerState({ current: mainRefs, onApply: setMainRefs })
            }
          />
          {rolePanel}
          {presetActions}
        </div>
      </details>

      <details className="ec-step" open>
        <summary>
          <span className="ec-step-title">
            <span className="ec-step-num">02</span>
            <span className="ec-step-text">
              <strong>主图策略</strong>
              <small>确定平台、语言和策划方向</small>
            </span>
          </span>
          <span className="ec-step-meta">
            {mainPlatform} · {mainLang}
          </span>
        </summary>
        <div className="ec-step-body">
          <div className="ec-param-grid">
            <label className="field">
              <span>工作流场景</span>
              <select
                value={mainPlatform}
                onChange={(e) => setMainPlatform(e.target.value)}
              >
                {PLATFORM_SCENES.map((scene) => (
                  <option key={scene} value={scene}>
                    {scene}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>输出语言</span>
              <input
                value={mainLang}
                onChange={(e) => setMainLang(e.target.value)}
                placeholder="中文"
              />
            </label>
          </div>
        </div>
      </details>

      {renderGenerationParams('03', '提示词数量')}

      <details className="ec-step" open>
        <summary>
          <span className="ec-step-title">
            <span className="ec-step-num">04</span>
            <span className="ec-step-text">
              <strong>内容输入</strong>
              <small>填写商品名称、核心卖点与要求</small>
            </span>
          </span>
        </summary>
        <div className="ec-step-body">
          <label className="row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={mainAutoExtract}
              onChange={(e) => setMainAutoExtract(e.target.checked)}
            />
            <span>结合商品图自动提取材质、结构与视觉卖点</span>
          </label>
          <label className="field">
            <span>产品名称</span>
            <input
              value={mainName}
              onChange={(e) => setMainName(e.target.value)}
              placeholder="例如：高透水晶摆台相框"
            />
          </label>
          <label className="field">
            <span>用户要求</span>
            <textarea
              rows={2}
              ref={roleInput} value={mainRequirement}
              onChange={(e) => setMainRequirement(e.target.value)}
              placeholder="例如：突出礼盒送礼氛围，第 1 张做高点击率首图"
            />
          </label>
          <label className="field">
            <span>产品卖点</span>
            <textarea
              rows={3}
              value={mainSellingPoints}
              onChange={(e) => setMainSellingPoints(e.target.value)}
              placeholder="每行一条核心卖点、参数或适用人群"
            />
          </label>
        </div>
      </details>
    </>
  )
}
