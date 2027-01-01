import {
  BATCH_MARKETS, BATCH_COPY_MODES, BATCH_LANGUAGES, BATCH_TYPOGRAPHIES, BATCH_MODEL_STYLES,
  BATCH_COLOR_RHYTHMS, BATCH_RATIOS, BATCH_RESOLUTIONS,
} from '../canvasCommerceOptions'
import { Handle, Position } from '@xyflow/react'
import { IconArrowRight, IconCheck, IconImageTool, IconPlus } from '../../../components/NavIcons'
import { canvasImageOptions } from '../../../providerCapabilities'
import type { TaskParams } from '../../../types'
import { fileName } from '../graph/canvasNodePorts'
import { ModelFields, NodeChoices, NodeDialog, NodeError, NodeImage, type NodePatch } from '../graph/CanvasNodeTools'
import { useNodeAction } from '../graph/canvasNodeData'
import { ArchivedConnectionPorts } from '../media/CanvasImportedMedia'
import { CanvasGuardMask } from '../paint/CanvasGuardMask'
import { categories } from '../../ecommerce/detailPlanner'
import { CanvasBatchOverview } from './CanvasBatchOverview'
import { CustomDetailEditor } from '../../ecommerce/CustomDetailEditor'
import { BatchFontPicker } from './BatchFontPicker'
import type { AdvancedData } from '../graph/advancedTypes'
import { addNewSkuProducts } from './batchSources'
import { BatchPlanElapsed, BatchCompactNumber, BatchImageSlotRow } from './BatchFields'
import { options, IMAGE_QUALITY } from '../graph/advancedOptions'
import { useBatchToolState } from './useBatchToolState'
import { useBatchResults } from './useBatchResults'
import { useBatchItems } from './useBatchItems'

export function BatchTool({ id, data, patch, action }: { id: string; data: AdvancedData; patch: NodePatch; action: ReturnType<typeof useNodeAction> }) {
  const batchToolState = useBatchToolState({ data, patch, action })
  const batchItems = useBatchItems({ batchToolState, patch, data, id, action })

  const {
    activeItems, isSku, planning, locked, skuItems, setPlanning, planSkuCopy, planScreens, providers,
    localFont, sequential, batchRatioValue, batchResolutionValue, qualityValue, customBatchRatio,
    customBatchRes, linkedProducts, localProducts, updateSlotLocal, linkedGifts, localGifts,
    templateCandidate, activeSkuTemplate, setTemplateCandidate, skuTemplateChoices, productNameId,
    giftNoteId, missingSkuProducts, products, chat, product, hasProtection, setMaskOpen, maskOpen,
    eraseMask, setEraseMask, strokes, linkedReferences, localReferences, promptId, visualId,
    generationType, market, screenCountId, copyMode, analyzeReferences, references, refPlan,
    setForceAnalysisKey, isDetail, isAmazonAPlus, reanalyzeRefsId, activeTextModelKey, startCustom, screens,
    replacePlan, setReplacePlan, ratioDisplay, resDisplay, generateSkus, generateScreens, runningBatch,
    working, stop, customIndex, outputSize, setCustomIndex, composeScreens, detailOptions, tasks,
  } = batchToolState
  const {
    missingInputs, pendingUpstream, handleUploadSkuTemplate, addItem, sourceCount, updateItem,
    removeItem, clearAllItems, handleSpawnPaint,
  } = batchItems

  const canGenerate = (!missingInputs || pendingUpstream) && (activeItems.length > 0 || (isSku && pendingUpstream))
  const showOverview = data.batchOverviewOpen ?? (activeItems.length > 0)
  const results = useBatchResults({
    items: activeItems, tasks, isSku, locked,
    onStitched: data.onBatchStitched ? (path, placement) =>
      data.onBatchStitched?.(id, path, `${data.productName?.trim() || '一键套图'}-${isAmazonAPlus ? 'A+' : '详情'}长图.png`, placement) : undefined,
  })
  const planButton = (
    <>
      <button
        type="button"
        className="canvas-batch-plan-btn"
        aria-busy={Boolean(planning)}
        disabled={locked || (isSku && !skuItems.length && !pendingUpstream)}
        onClick={() => void action.run(async () => {
          setPlanning({ startedAt: performance.now(), label: isSku ? '正在生成 SKU 文案' : '正在生成分屏提示词' })
          try {
            if (isSku) await planSkuCopy()
            else await planScreens()
          } finally {
            setPlanning(undefined)
          }
        })}
      >
        <IconImageTool tool="generate" size={14} />
        <span>{planning ? data.upstreamWaitingLabel || <>{planning.label} · <BatchPlanElapsed startedAt={planning.startedAt} /></>
          : isSku ? 'AI 分析并生成 SKU 文案' : '生成分屏提示词'}</span>
      </button>
      <span className="canvas-batch-plan-announcement" role="status">{planning && (data.upstreamWaitingLabel || planning.label)}</span>
    </>
  )

  const batchImage = canvasImageOptions(providers, data.imageModel)
  const modelStyleValue = data.modelStyle ?? '自动判断'
  const stylingValue = data.styling ?? '中等'
  const colorRhythmValue = data.colorRhythm ?? '错落'
  const fontField = (
    <BatchFontPicker
      value={localFont}
      disabled={locked}
      sample={activeItems[0]?.headline || data.productName || ''}
      language={isSku ? '中文' : (data.textLanguage ?? '中文')}
      onChange={localFont => patch({ localFont })}
    >
      {!isSku && options(
        '字体风格',
        data.typography && !BATCH_TYPOGRAPHIES.includes(data.typography) ? [...BATCH_TYPOGRAPHIES, data.typography] : BATCH_TYPOGRAPHIES,
        data.typography ?? '自动判断（跟首屏）',
        typography => patch({ typography }),
      )}
    </BatchFontPicker>
  )

  const outputGroup = (
    <section className="canvas-batch-group is-output" aria-label="输出">
      <div className="canvas-batch-group-head">
        <strong>输出</strong>
        <div className="canvas-batch-head-actions">
          {isAmazonAPlus && (
            <button
              type="button"
              className="canvas-batch-ghost-btn"
              title={results.stitchHint}
              disabled={!results.canStitch}
              onClick={() => {
                if (!showOverview) patch({ batchOverviewOpen: true })
                void results.handleStitch()
              }}
            >
              {results.busyAction === 'stitch' ? '拼接中…' : '拼接长图'}
            </button>
          )}
          <button
            type="button"
            className="canvas-batch-ghost-btn"
            aria-label={`生成顺序：${sequential ? '按顺序生成' : '同时生成'}，点击切换`}
            title={sequential ? '当前：一张结束后再生成下一张（点击切为并发）' : '当前：多张并发生成（点击切为按顺序）'}
            disabled={locked}
            onClick={() => patch({ batchOrder: sequential ? '同时生成' : '按顺序生成' })}
          >
            {sequential ? '按顺序' : '并发'}
          </button>

        </div>
      </div>
      <div className="canvas-batch-inline-row is-model">
        <span className="canvas-batch-inline-label">生图模型</span>
        <ModelFields
          label="生图"
          layout="compact"
          providers={batchImage.providers}
          value={batchImage.selection}
          onChange={imageModel => patch({ imageModel })}
        />
      </div>
      <div className="canvas-batch-grid-3 is-output-params">
        {options('画幅比例', BATCH_RATIOS, batchRatioValue, batchRatio => patch({ batchRatio }))}
        {options('清晰度', BATCH_RESOLUTIONS, batchResolutionValue, batchResolution => patch({ batchResolution }))}
        <label>
          生成质量
          <select
            value={qualityValue}
            disabled={locked}
            onChange={event => patch({ quality: event.target.value as TaskParams['quality'] })}
          >
            {Object.entries(IMAGE_QUALITY).map(([key, label]) => (
              <option key={key} value={key}>{label}</option>
            ))}
          </select>
        </label>
      </div>
      {customBatchRatio && (
        <div className="canvas-batch-pair-row">
          <span className="canvas-batch-inline-label">宽高比</span>
          <div className="canvas-batch-pair-inputs">
            <BatchCompactNumber label="比例宽" value={data.batchCustomRatioW ?? 1} min={1} max={99} disabled={locked} onChange={batchCustomRatioW => patch({ batchCustomRatioW })} />
            <span className="canvas-batch-pair-sep" aria-hidden="true">:</span>
            <BatchCompactNumber label="比例高" value={data.batchCustomRatioH ?? 1} min={1} max={99} disabled={locked} onChange={batchCustomRatioH => patch({ batchCustomRatioH })} />
          </div>
        </div>
      )}
      {customBatchRes && (
        <div className="canvas-batch-pair-row">
          <span className="canvas-batch-inline-label">尺寸 (px)</span>
          <div className="canvas-batch-pair-inputs">
            <BatchCompactNumber label="宽 (px)" value={data.batchCustomWidth ?? 1024} min={256} max={4096} step={64} disabled={locked} onChange={batchCustomWidth => patch({ batchCustomWidth })} />
            <span className="canvas-batch-pair-sep" aria-hidden="true">×</span>
            <BatchCompactNumber label="高 (px)" value={data.batchCustomHeight ?? 1024} min={256} max={4096} step={64} disabled={locked} onChange={batchCustomHeight => patch({ batchCustomHeight })} />
          </div>
        </div>
      )}
    </section>
  )

  return (
    <div className="canvas-batch-body">
      <div className="canvas-batch-columns">
        {isSku ? (
          <>
            <div className="canvas-batch-col canvas-batch-col-left" aria-label="输入素材与文案">
              <div className="canvas-batch-group-head">
                <strong>输入素材与文案</strong>
                <small>产品图自动建款</small>
              </div>
              <BatchImageSlotRow
                slotKey="image"
                label="产品图"
                linkedPaths={linkedProducts}
                localPaths={localProducts}
                locked={locked}
                canDragImage={data.canDragImage}
                onPickCanvasImages={data.pickCanvasImages}
                onChangeLocal={next => updateSlotLocal('image', next)}
              />
              <BatchImageSlotRow
                slotKey="image:gift"
                label="赠品图"
                linkedPaths={linkedGifts}
                localPaths={localGifts}
                locked={locked}
                canDragImage={data.canDragImage}
                onPickCanvasImages={data.pickCanvasImages}
                onChangeLocal={next => updateSlotLocal('image:gift', next)}
              />
              <div className="canvas-batch-style-slot">
                <Handle
                  id="image:style"
                  type="target"
                  position={Position.Left}
                  title="连接风格参考模板图"
                  className="xm-handle canvas-batch-inline-port is-section-port"
                />
                <div className="canvas-batch-field-head">
                  <span className="canvas-batch-field-label">风格参考图</span>
                  <small>提取背景与配色</small>
                </div>
                <div className="canvas-batch-sku-template-row">
                  <select
                    aria-label="从已连接图片选择模板"
                    value={templateCandidate || activeSkuTemplate}
                    disabled={locked}
                    onChange={event => setTemplateCandidate(event.target.value)}
                  >
                    <option value="">选择模板图</option>
                    {skuTemplateChoices.map(path => (
                      <option key={path} value={path}>{fileName(path)}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={locked || !(templateCandidate || skuTemplateChoices[0])}
                    onClick={() => {
                      const chosen = templateCandidate || skuTemplateChoices[0]
                      if (chosen) patch({ skuTemplatePath: chosen })
                    }}
                  >
                    应用
                  </button>
                  <button type="button" disabled={locked} onClick={handleUploadSkuTemplate}>
                    上传
                  </button>
                </div>
                {activeSkuTemplate && (
                  <div className="canvas-batch-sku-template-preview">
                    <NodeImage path={activeSkuTemplate} label="SKU 风格参考模板" />
                    <span title={activeSkuTemplate}>{fileName(activeSkuTemplate)}</span>
                    <button type="button" disabled={locked} onClick={() => patch({ skuTemplatePath: undefined })}>清除</button>
                  </div>
                )}
              </div>
              <div className="canvas-batch-inline-row is-divided">
                <label htmlFor={productNameId} className="canvas-batch-inline-label">产品名称</label>
                <input
                  id={productNameId}
                  value={data.productName ?? ''}
                  disabled={locked}
                  placeholder="例如：香薰礼盒"
                  onChange={event => patch({ productName: event.target.value })}
                />
              </div>
              <div className="canvas-batch-field-wrap is-grow">
                <div className="canvas-batch-field-head">
                  <label htmlFor={giftNoteId} className="canvas-batch-field-label">赠品说明</label>
                  <small>选填 · 各款共用</small>
                </div>
                <div className="canvas-batch-prompt-input">
                  <Handle
                    id="prompt"
                    type="target"
                    position={Position.Left}
                    title="连接提示词或商品资料"
                    className="xm-handle canvas-batch-inline-port is-prompt-port"
                  />
                  <textarea
                    id={giftNoteId}
                    rows={2}
                    value={data.giftNote ?? ''}
                    disabled={locked}
                    placeholder="填写各款共用的赠品资料，或连入上游文本"
                    onChange={event => patch({ giftNote: event.target.value })}
                  />
                </div>
              </div>
            </div>

            <div className="canvas-batch-col canvas-batch-col-right">
              <section className="canvas-batch-group" aria-label="AI 分析与文案">
                <div className="canvas-batch-group-head">
                  <strong>SKU 编排与文案</strong>
                  <small>需支持识图</small>
                </div>
                {fontField}
                <div className="canvas-batch-sku-actions">
                  <button
                    type="button"
                    className="canvas-batch-sku-add-btn"
                    disabled={locked || skuItems.length >= 20}
                    onClick={addItem}
                  >
                    <IconPlus size={12} />
                    <span>添加 SKU</span>
                  </button>
                  {missingSkuProducts.length > 0 && (
                    <button
                      type="button"
                      className="canvas-batch-sku-add-btn"
                      disabled={locked || skuItems.length >= 20}
                      onClick={() => {
                        const restored = missingSkuProducts.slice(0, 20 - skuItems.length)
                        patch({
                          skuItems: addNewSkuProducts(skuItems, restored, undefined, data.productName),
                          skuExcludedPaths: data.skuExcludedPaths?.filter(path => !restored.includes(path)),
                          batchOverviewOpen: true,
                        })
                      }}
                    >从产品图补齐</button>
                  )}
                  <small>{skuItems.length ? `已建立 ${skuItems.length} 款` : products.length ? '可从产品图恢复款式' : '添加产品图将自动建款'}</small>
                </div>
                <span className="canvas-batch-hint-note">
                  商品与赠品使用原图直出，透明底可融入背景；模板图用于提取背景、配色与光线，赠品图不单独建 SKU。
                </span>
                <div className="canvas-batch-plan-stack">
                  <div className="canvas-batch-inline-row is-model">
                    <span className="canvas-batch-inline-label">分析模型</span>
                    <ModelFields
                      label="分析"
                      layout="compact"
                      labels={['分析平台', '分析模型']}
                      providers={chat.providers}
                      value={chat.selection}
                      onChange={textModel => patch({ textModel })}
                    />
                  </div>
                  <div className="canvas-batch-plan-row">
                    {planButton}
                  </div>
                </div>
              </section>
              {outputGroup}
            </div>
          </>
        ) : (
          <>
            <div className="canvas-batch-col canvas-batch-col-left" aria-label="输入素材与文案">
              <div className="canvas-batch-group-head">
                <strong>输入素材与文案</strong>
                <small>左侧圆点可连线</small>
              </div>
              <BatchImageSlotRow
                slotKey="image"
                label="产品图"
                linkedPaths={linkedProducts}
                localPaths={localProducts}
                locked={locked}
                canDragImage={data.canDragImage}
                onPickCanvasImages={data.pickCanvasImages}
                onChangeLocal={next => updateSlotLocal('image', next)}
                trailing={
                  <span
                    className="canvas-batch-protect-wrap"
                    title={product ? '产品保护：标记商品区域，控制比例与轮廓' : '先添加产品图后可设置产品保护'}
                  >
                    <NodeDialog
                      title="标记商品区域"
                      button={hasProtection ? '已保护' : '保护'}
                      disabled={!product || locked}
                      triggerClassName={`canvas-batch-protect-btn${hasProtection ? ' has-mask' : ''}`}
                      icon={<IconImageTool tool="repair" size={12} />}
                      onOpenChange={setMaskOpen}
                    >
                      {maskOpen && product && (
                        <div className="canvas-node-tools">
                          <NodeChoices
                            label="标记方式"
                            values={['涂抹商品', '橡皮擦']}
                            value={eraseMask ? '橡皮擦' : '涂抹商品'}
                            onChange={value => setEraseMask(value === '橡皮擦')}
                          />
                          <CanvasGuardMask
                            key={product}
                            path={product}
                            strokes={strokes}
                            erase={eraseMask}
                            onChange={nextStrokes => patch({ guardMask: { source: product, strokes: nextStrokes } })}
                          />
                        </div>
                      )}
                    </NodeDialog>
                  </span>
                }
              />
              <BatchImageSlotRow
                slotKey="image:reference"
                label="参考图"
                linkedPaths={linkedReferences}
                localPaths={localReferences}
                locked={locked}
                canDragImage={data.canDragImage}
                onPickCanvasImages={data.pickCanvasImages}
                onChangeLocal={next => updateSlotLocal('image:reference', next)}
              />
              <div className="canvas-batch-inline-row is-divided">
                <label htmlFor={productNameId} className="canvas-batch-inline-label">产品名称</label>
                <input
                  id={productNameId}
                  value={data.productName ?? ''}
                  disabled={locked}
                  placeholder="例如：淋浴门"
                  onChange={event => patch({ productName: event.target.value })}
                />
              </div>
              <div className="canvas-batch-field-wrap is-grow">
                <label htmlFor={promptId} className="canvas-batch-field-label">提示词 / 产品卖点</label>
                <div className="canvas-batch-prompt-input">
                  <Handle
                    id="prompt"
                    type="target"
                    position={Position.Left}
                    title="连接提示词或文本节点"
                    className="xm-handle canvas-batch-inline-port is-prompt-port"
                  />
                  <textarea
                    id={promptId}
                    rows={3}
                    value={data.request ?? ''}
                    disabled={locked}
                    placeholder={isDetail ? '输入产品卖点，或粘贴整套提示词，每屏以【第1屏】【第2屏】等另起一行，再点自定义策划' : '输入产品卖点、画面要求，或连入已有分屏文案'}
                    onChange={event => patch({ request: event.target.value })}
                  />
                </div>
              </div>
              <div className="canvas-batch-field-wrap">
                <div className="canvas-batch-field-head">
                  <label htmlFor={visualId} className="canvas-batch-field-label">统一视觉要求</label>
                  <small>选填 · 全套生效</small>
                </div>
                <textarea
                  id={visualId}
                  rows={2}
                  className="is-visual-textarea"
                  value={data.visual ?? ''}
                  disabled={locked}
                  placeholder="色调、光线、材质或背景风格…"
                  onChange={event => patch({ visual: event.target.value })}
                />
              </div>
            </div>

            <div className="canvas-batch-col canvas-batch-col-right">
              <section className="canvas-batch-group" aria-label="画面设置与规划">
                <div className="canvas-batch-group-head">
                  <strong>画面设置</strong>
                  <small>{generationType === '主图' ? '突出商品与卖点' : '场景 · 卖点 · 细节'}</small>
                </div>
                <div className="canvas-batch-grid-market">
                  {options(
                    '电商平台',
                    data.market && !BATCH_MARKETS.includes(data.market) ? [...BATCH_MARKETS, data.market] : BATCH_MARKETS,
                    market,
                    market => patch({ market }),
                  )}
                  <div className="canvas-batch-stepper">
                    <label htmlFor={screenCountId}>屏数</label>
                    <div>
                      <button
                        type="button"
                        aria-label="减少一屏"
                        disabled={locked || (data.screenCount ?? 7) <= 1}
                        onClick={() => patch({ screenCount: Math.max(1, (data.screenCount ?? 7) - 1) })}
                      >
                        −
                      </button>
                      <input
                        id={screenCountId}
                        type="number"
                        min={1}
                        max={20}
                        disabled={locked}
                        value={data.screenCount ?? 7}
                        onChange={event => {
                          const v = event.currentTarget.valueAsNumber
                          if (Number.isFinite(v) && v >= 1 && v <= 20) patch({ screenCount: Math.round(v) })
                        }}
                      />
                      <button
                        type="button"
                        aria-label="增加一屏"
                        disabled={locked || (data.screenCount ?? 7) >= 20}
                        onClick={() => patch({ screenCount: Math.min(20, (data.screenCount ?? 7) + 1) })}
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
                {options(
                  '商品品类', ['自动识别', ...Object.keys(categories)], data.detailCategory ?? '自动识别',
                  detailCategory => patch({ detailCategory }),
                )}
                <div className="canvas-batch-grid-copy">
                  {options(
                    '图中文字',
                    data.copyMode && !BATCH_COPY_MODES.includes(data.copyMode) ? [...BATCH_COPY_MODES, data.copyMode] : BATCH_COPY_MODES,
                    copyMode,
                    copyMode => patch({ copyMode }),
                  )}
                  {options(
                    '语种',
                    data.textLanguage && !BATCH_LANGUAGES.includes(data.textLanguage) ? [...BATCH_LANGUAGES, data.textLanguage] : BATCH_LANGUAGES,
                    data.textLanguage ?? '中文',
                    textLanguage => patch({ textLanguage }),
                  )}
                </div>
                {fontField}
                <div className="canvas-batch-grid-3">
                  {options(
                    '模特设置',
                    data.modelStyle && !BATCH_MODEL_STYLES.includes(data.modelStyle) ? [...BATCH_MODEL_STYLES, data.modelStyle] : BATCH_MODEL_STYLES,
                    modelStyleValue,
                    modelStyle => patch({ modelStyle }),
                  )}
                  {options('丰富度', ['精简', '中等', '丰富'], stylingValue, styling => patch({ styling }))}
                  {analyzeReferences && references.length ? <label>色彩节奏<select disabled><option>跟随参考图</option></select></label> : options(
                    '色彩节奏',
                    data.colorRhythm && !BATCH_COLOR_RHYTHMS.includes(data.colorRhythm) ? [...BATCH_COLOR_RHYTHMS, data.colorRhythm] : BATCH_COLOR_RHYTHMS,
                    colorRhythmValue,
                    colorRhythm => patch({ colorRhythm }),
                  )}
                </div>
                <div className="canvas-batch-plan-stack">
                  <div className="canvas-batch-inline-row is-model">
                    <span className="canvas-batch-inline-label">文本模型</span>
                    <ModelFields
                      label="文本"
                      layout="compact"
                      labels={['文本平台', '文本模型']}
                      providers={chat.providers}
                      value={chat.selection}
                      onChange={textModel => patch({ textModel })}
                    />
                  </div>
                  {refPlan.totalRefs > 0 && (
                    <label className="canvas-batch-ref-toggle">
                      <input
                        type="checkbox"
                        checked={analyzeReferences}
                        disabled={locked}
                        onChange={e => {
                          setForceAnalysisKey(null)
                          patch({ analyzeReferences: e.target.checked })
                        }}
                      />
                      <span>分析参考图</span>
                      {!analyzeReferences && <small>AI 策划仅用商品图和文字要求</small>}
                    </label>
                  )}
                  {analyzeReferences && refPlan.totalRefs > 0 && (
                    <div
                      className={`canvas-batch-ref-plan${refPlan.hasCache ? ' is-cached' : ''}${refPlan.effectiveForce ? ' is-force' : ''}`}
                      title={refPlan.detail}
                    >
                      <div className="canvas-batch-ref-plan-head">
                        <IconImageTool tool="info" size={12} />
                        <span>{isDetail ? 'AI ' : ''}{refPlan.headline}</span>
                      </div>
                      {refPlan.hasCache ? (
                        <div className="canvas-batch-ref-plan-foot">
                          <label htmlFor={reanalyzeRefsId} className="canvas-batch-ref-toggle">
                            <input
                              id={reanalyzeRefsId}
                              type="checkbox"
                              disabled={locked}
                              checked={refPlan.effectiveForce}
                              onChange={e => setForceAnalysisKey(e.target.checked ? activeTextModelKey : null)}
                            />
                            <span>重新分析全部参考图</span>
                          </label>
                          {refPlan.reanalyzeNote && <small className="canvas-batch-ref-meta">{refPlan.reanalyzeNote}</small>}
                        </div>
                      ) : (
                        <small className="canvas-batch-ref-note">{refPlan.detail}</small>
                      )}
                    </div>
                  )}
                  <div className="canvas-batch-plan-row">
                    {planButton}
                    {isDetail && <button type="button" className="canvas-batch-plan-btn" disabled={locked}
                      aria-label="自定义策划" title="按【第1屏】【第2屏】等标记自动拆分，按顺序配参考图。无标记时按设置屏数创建，不调用模型。"
                      onClick={() => void action.run(async () => startCustom())}>自定义策划<small>本地</small></button>}
                    {!isDetail && screens.length > 0 && (
                      <span className="canvas-batch-ready-badge">
                        <IconCheck size={11} />
                        <span>已备 {screens.length} 屏</span>
                      </span>
                    )}
                  </div>
                  {isDetail && replacePlan && <div className="canvas-batch-ref-plan">
                    <small>将替换当前 {screens.length} 屏及编辑内容，历史图片仍保留。</small>
                    <div className="canvas-batch-plan-row">
                      <button type="button" className="canvas-batch-plan-btn" onClick={() => setReplacePlan(false)}>取消</button>
                      <button type="button" className="canvas-batch-plan-btn" disabled={locked} onClick={() => void action.run(async () => startCustom(true))}>替换为自定义策划</button>
                    </div>
                  </div>}
                </div>
              </section>
              {outputGroup}
            </div>
          </>
        )}
      </div>

      {action.error && (
        <div className="canvas-batch-error-bar">
          <NodeError error={action.error} />
        </div>
      )}

      <footer className="canvas-batch-footer-bar">
        <div className="canvas-batch-footer-left">
          {missingInputs && !pendingUpstream ? (
            <div className="canvas-batch-warn-bar" role="status">
              <IconImageTool tool="info" size={12} />
              <span>{isSku ? '请先添加或连入产品图' : '请先添加或连入产品图或参考图'}</span>
            </div>
          ) : (
            <span className="canvas-batch-summary-text">
              {isSku ? `${skuItems.length} 款` : `${screens.length} 屏`} · {ratioDisplay} · {resDisplay}
              {sourceCount > 0 && ` · ${sourceCount} 图`}
            </span>
          )}
        </div>
        <div className="canvas-batch-footer-right">
          <button
            type="button"
            className="canvas-batch-summary-overview-btn"
            aria-expanded={showOverview}
            onClick={() => {
              if (!showOverview && !isSku && !screens.length) addItem()
              else patch({ batchOverviewOpen: !showOverview }, false)
            }}
          >
            <span>{showOverview ? '收起总览' : '结果总览'}</span>
            {!showOverview && <IconArrowRight size={11} />}
          </button>
          <button
            type="button"
            className="canvas-batch-primary-run"
            disabled={locked || !canGenerate}
            onClick={() => void action.run(() =>
              isSku
                ? generateSkus()
                : generateScreens(screens.map((_, i) => i)),
            )}
          >
            <IconImageTool tool="play" size={12} />
            <span role="status">{(!planning && data.upstreamWaitingLabel) || (runningBatch ? '正在生成…' : isSku ? '生成全部 SKU' : '生成全部')}</span>
            <span className="canvas-batch-run-badge">{activeItems.length}</span>
          </button>
          {(runningBatch || !!working.length) && (
            <button type="button" className="canvas-batch-cancel-btn" onClick={stop}>取消剩余</button>
          )}
        </div>
      </footer>

      {customIndex !== null && screens[customIndex]?.detail?.scene && isDetail && (
        <CustomDetailEditor index={customIndex} initial={screens[customIndex]} references={references}
          ratios={BATCH_RATIOS.filter(x => x.includes(':'))}
          ratio={customBatchRes ? outputSize : ratioDisplay} local={!!localFont} locked={locked}
          close={() => setCustomIndex(null)}
          preview={row => composeScreens(screens.map((s, i) => i === customIndex ? row : s),
            detailOptions(products.length, references.length))[customIndex]}
          save={(row, run) => {
            const next = screens.map((s, i) => i === customIndex ? row : s)
            patch({ screens: next })
            setCustomIndex(null)
            if (run) void action.run(() => generateScreens([customIndex], next))
          }} />
      )}
      {!showOverview && <ArchivedConnectionPorts data={{ hasArchivedOutput: true }} />}
      {showOverview && (
        <CanvasBatchOverview
          key={generationType}
          nodeId={id}
          nodeData={data}
          mode={isSku ? 'sku' : 'screens'}
          localCopyMode={localFont ? isSku ? '每屏需要文案' : copyMode : undefined}
          results={results}
          studies={data.detailStudies}
          referencePaths={references}
          locked={locked}
          outputSize={outputSize}
          canDragImage={data.canDragImage}
          size={{ width: data.batchOverviewWidth, height: data.batchOverviewHeight }}
          offset={data.batchOverviewOffset}
          onMove={batchOverviewOffset => patch({ batchOverviewOffset })}
          onSizeChange={({ width, height }) => patch({ batchOverviewWidth: width, batchOverviewHeight: height })}
          onAddItem={addItem}
          onUpdateItem={updateItem}
          onEditCustom={isDetail ? setCustomIndex : undefined}
          onRemoveItem={removeItem}
          onClearAll={clearAllItems}
          onGenerateItem={index => void action.run(() => (isSku ? generateSkus([index]) : generateScreens([index])))}
          onDuplicateGroup={data.onDuplicateGroup ? () => data.onDuplicateGroup?.(id) : undefined}
          onSpawnPaint={data.onSpawnBatchPaint ? handleSpawnPaint : undefined}
          onSwitchToVerticalRatio={isDetail && !isAmazonAPlus && batchRatioValue !== '9:16'
            ? () => patch({ batchRatio: '9:16' }) : undefined}
        />
      )}
    </div>
  )
}
