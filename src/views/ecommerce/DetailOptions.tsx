import { categories } from './detailPlanner'
import { DETAIL_FONT_STYLES } from './ecommerceModel'
import { type Dispatch, type SetStateAction } from 'react'

interface Props {
  roleInput: React.RefObject<HTMLTextAreaElement | null>
  detailLang: string
  detailCopyMode: string
  setDetailLang: Dispatch<SetStateAction<string>>
  setDetailCopyMode: Dispatch<SetStateAction<string>>
  detailRichness: string
  setDetailRichness: Dispatch<SetStateAction<string>>
  detailFontStyle: string
  setDetailFontStyle: Dispatch<SetStateAction<string>>
  detailModelMode: "无模特" | "允许使用模特"
  setDetailModelMode: Dispatch<SetStateAction<"无模特" | "允许使用模特">>
  detailRefs: string[]
  detailReversalCount: number
  setDetailReversalCount: Dispatch<SetStateAction<number>>
  detailCategory: string
  setDetailCategory: Dispatch<SetStateAction<string>>
  detailModelCount: number
  setDetailModelCount: Dispatch<SetStateAction<number>>
  detailModelPose: string
  setDetailModelPose: Dispatch<SetStateAction<string>>
  detailExtra: string
  setDetailExtra: Dispatch<SetStateAction<string>>
}

export function DetailOptions({
  roleInput,
  detailLang,
  detailCopyMode,
  setDetailLang,
  setDetailCopyMode,
  detailRichness,
  setDetailRichness,
  detailFontStyle,
  setDetailFontStyle,
  detailModelMode,
  setDetailModelMode,
  detailRefs,
  detailReversalCount,
  setDetailReversalCount,
  detailCategory,
  setDetailCategory,
  detailModelCount,
  setDetailModelCount,
  detailModelPose,
  setDetailModelPose,
  detailExtra,
  setDetailExtra,
}: Props) {
  return (
    <details className="ec-step" open>
      <summary>
        <span className="ec-step-title">
          <span className="ec-step-num">02</span>
          <span className="ec-step-text">
            <strong>设计方向</strong>
            <small>控制文案、丰富度、字体和模特使用方式</small>
          </span>
        </span>
        <span className="ec-step-meta">
          {detailLang} · {detailCopyMode}
        </span>
      </summary>
      <div className="ec-step-body">
        <div className="ec-param-grid">
          <label className="field">
            <span>输出语言</span>
            <input
              value={detailLang}
              onChange={(e) => setDetailLang(e.target.value)}
            />
          </label>
          <label className="field">
            <span>文案设置</span>
            <select
              value={detailCopyMode}
              onChange={(e) => setDetailCopyMode(e.target.value)}
            >
              <option value="需要文案">需要文案</option>
              <option value="预留文案区域">预留文案区域</option>
              <option value="无文案纯海报">无文案纯海报</option>
            </select>
          </label>
          <label className="field">
            <span>画面丰富度</span>
            <select
              value={detailRichness}
              onChange={(e) => setDetailRichness(e.target.value)}
            >
              <option value="精简">精简</option>
              <option value="中等">中等</option>
              <option value="丰富">丰富</option>
            </select>
          </label>
          <label className="field">
            <span>字体风格</span>
            <select
              value={detailFontStyle}
              onChange={(e) => setDetailFontStyle(e.target.value)}
            >
              {DETAIL_FONT_STYLES.map((style) => (
                <option key={style} value={style}>
                  {style}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>模特设置</span>
            <select
              value={detailModelMode}
              onChange={(e) =>
                setDetailModelMode(e.target.value as '无模特' | '允许使用模特')
              }
            >
              <option value="无模特">无模特</option>
              <option value="允许使用模特">允许使用模特</option>
            </select>
          </label>
          <label className="field">
            <span>{detailRefs.length ? '明暗跟随参考图' : '深色转折屏'}</span>
            <select disabled={!!detailRefs.length} value={detailRefs.length ? -1 : detailReversalCount} onChange={e => setDetailReversalCount(Number(e.target.value))}>
              <option value={-1}>自动安排</option>
              {[0, 1, 2, 3, 4].map(n => <option key={n} value={n}>{n} 屏</option>)}
            </select>
          </label>
          <label className="field">
            <span>商品品类</span>
            <select value={detailCategory} onChange={e => setDetailCategory(e.target.value)}>
              {['自动识别', ...Object.keys(categories)].map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
        </div>
        {detailModelMode === '允许使用模特' && (
          <div className="ec-param-grid">
            <label className="field">
              <span>模特使用屏数 (1-6)</span>
              <input
                type="number"
                min={1}
                max={6}
                value={detailModelCount}
                onChange={(e) =>
                  setDetailModelCount(
                    Math.max(1, Math.min(6, Number(e.target.value) || 1)),
                  )
                }
              />
            </label>
            <label className="field">
              <span>模特姿态要求</span>
              <input
                value={detailModelPose}
                onChange={(e) => setDetailModelPose(e.target.value)}
                placeholder="自然手持展示"
              />
            </label>
          </div>
        )}
        <label className="field">
          <span>补充要求</span>
          <textarea
            rows={2}
            ref={roleInput} value={detailExtra}
            onChange={(e) => setDetailExtra(e.target.value)}
            placeholder="色系偏好、构图留白、重点放大部件等"
          />
        </label>
      </div>
    </details>
  )
}
