import { api } from '../../api'
import { useRef } from 'react'
import { ReferenceRoles } from '../shared/ReferenceRolePicker'
import {
  IconCanvas, IconCheck, IconCube, IconDoc, IconFolder, IconImageTool, IconLayers, IconSparkle, IconX,
} from '../../components/NavIcons'
import { AssetPickerModal, CropRegionEditor, EcommerceImageSlot, MaskPaintEditor } from './ecommerceHelpers'
import { ECOMMERCE_WORKFLOWS, type EcommerceWorkflowId } from './ecommerceModel'
import { EcommerceResults } from './EcommerceResults'
import { DetailOptions } from './DetailOptions'
import { MainImageForm } from './MainImageForm'
import { useEcommerceWorkbenchViewState } from './useEcommerceWorkbenchViewState'
import { useMainImageInputs } from './useMainImageInputs'
import { useDetailInputs } from './useDetailInputs'
import { useWorkflowInputs } from './useWorkflowInputs'
import { useEcommerceModels } from './useEcommerceModels'
import { useEcommercePresets } from './useEcommercePresets'
import { useEcommerceGeneration } from './useEcommerceGeneration'
import { useSendToCanvas } from './useSendToCanvas'
import { useGenerationParams } from './useGenerationParams'
import './EcommerceWorkbenchView.css'

function workflowIcon(id: EcommerceWorkflowId) {
  switch (id) {
    case 'main_image':
      return <IconCanvas size={16} />
    case 'detail_page':
      return <IconDoc size={16} />
    case 'custom_batch':
      return <IconLayers size={16} />
    case 'batch_copy':
      return <IconImageTool tool="copy" size={16} />
    case 'batch_sku':
      return <IconCube size={16} />
    case 'local_crop':
      return <IconImageTool tool="crop" size={16} />
    case 'local_inpaint':
      return <IconImageTool tool="brush" size={16} />
  }
}

export function EcommerceWorkbenchView() {
  const ecommerceWorkbenchViewState = useEcommerceWorkbenchViewState()
  const mainImageInputs = useMainImageInputs({ ecommerceWorkbenchViewState })
  const detailInputs = useDetailInputs({ ecommerceWorkbenchViewState })
  const workflowInputs = useWorkflowInputs()
  const ecommerceModels = useEcommerceModels({ ecommerceWorkbenchViewState, detailInputs, workflowInputs })
  const ecommercePresets = useEcommercePresets({
    ecommerceWorkbenchViewState, mainImageInputs, detailInputs, workflowInputs, ecommerceModels,
  })
  const ecommerceGeneration = useEcommerceGeneration({
    ecommerceWorkbenchViewState, mainImageInputs, detailInputs, workflowInputs, ecommerceModels,
  })
  const sendToCanvas = useSendToCanvas({
    ecommerceWorkbenchViewState, mainImageInputs, detailInputs, workflowInputs, ecommerceModels,
    ecommerceGeneration,
  })
  const generationParams = useGenerationParams({ ecommerceWorkbenchViewState, mainImageInputs, detailInputs, ecommerceModels, sendToCanvas })

  const {
    setShowSkillModal, setTab, workflow, setWorkflow, tasks, canvasPreviewCache, imageCache, cancelTask,
    retryTask, sharedSkillId, skills,
  } = ecommerceWorkbenchViewState
  const {
    mainProducts, mainRefs, setMainProducts, setMainRefs, mainPlatform, mainLang, setMainPlatform,
    setMainLang, mainAutoExtract, setMainAutoExtract, mainName, setMainName, mainRequirement,
    setMainRequirement, mainSellingPoints, setMainSellingPoints, setMainPlan,
  } = mainImageInputs
  const {
    detailProducts, detailRefs, setDetailProducts, setDetailRefs, reanalyzeRefsId, setForceAnalysisKey,
    detailLang, detailCopyMode, setDetailLang, setDetailCopyMode, detailRichness, setDetailRichness,
    detailFontStyle, setDetailFontStyle, detailModelMode, setDetailModelMode, detailReversalCount,
    setDetailReversalCount, detailCategory, setDetailCategory, detailModelCount, setDetailModelCount,
    detailModelPose, setDetailModelPose, detailExtra, setDetailExtra, detailName, setDetailName,
    detailSellingPoints, setDetailSellingPoints, detailRows, setDetailPlan, studies, editScreen,
  } = detailInputs
  const {
    setError, markdownInputRef, setPickerState, busy, customRefs, setCustomRefs, customLines,
    setCustomLines, copyRefs, copyProducts, setCopyRefs, setCopyProducts, copyMode, setCopyMode,
    copyPrompt, setCopyPrompt, skuProducts, skuTemplate, setSkuProducts, setSkuTemplate, skuRule,
    setSkuRule, skuAttributes, setSkuAttributes, cropScene, cropProducts, setCropScene, setCropProducts,
    cropRegion, setCropRegion, cropPrompt, setCropPrompt, inpaintTarget, setInpaintTarget,
    setInpaintStrokes, inpaintStrokes, inpaintPrompt, setInpaintPrompt, error, inpaintResults,
    setTrackedTaskIds, setInpaintResults, setPreviewPath, pickerState, skillDialogRef, lightDismiss,
    presetDialogRef, setShowPresetModal, showPresetModal, presetName, setPresetName, presets,
    setPresets, canvasDialogRef, setCanvasTargets, targetCanvasId, setTargetCanvasId, canvasTargets,
    previewPath,
  } = workflowInputs
  const {
    activeSkill, imageModels, activeImageProvider, currentMeta, detailRefPlan, activeChatModelKey,
    trackedTasks,
  } = ecommerceModels
  const { handleMarkdownImport, openPresets, selectSharedSkill, saveCurrentPreset, applyPreset } = ecommercePresets
  const {
    validCustomLines, skuAttrLines, runPlanGeneration, submitBatchOrLocalWorkflow, runAllPlannedItems,
    runPlannedItem,
  } = ecommerceGeneration
  const { submitButtonLabel, activePlan, requestSendToCanvas, confirmSendToCanvas } = sendToCanvas
  const { renderGenerationParams } = generationParams
  const roleInput = useRef<HTMLTextAreaElement>(null)
  const [rolePaths, roleText, setRoleText] = ({
    main_image: [[...mainProducts, ...mainRefs], mainRequirement, setMainRequirement],
    detail_page: [[...detailProducts, ...detailRefs], detailExtra, setDetailExtra],
    custom_batch: [customRefs, customLines, setCustomLines],
    batch_copy: [[...copyRefs, ...copyProducts], copyPrompt, setCopyPrompt],
    batch_sku: [[...skuTemplate, ...skuProducts], skuRule, setSkuRule],
    local_crop: [[...cropScene, ...cropProducts], cropPrompt, setCropPrompt],
    local_inpaint: [inpaintTarget, inpaintPrompt, setInpaintPrompt],
  } as const)[workflow]
  const rolePanel = <ReferenceRoles key={workflow} paths={[...rolePaths]} bindings={workflowInputs.rolesByWorkflow[workflow]}
    onChange={bindings => workflowInputs.setRolesByWorkflow(prev => ({ ...prev, [workflow]: bindings }))}
    prompt={roleText} setPrompt={setRoleText} editor={() => roleInput.current} />

  const skillBar = (
    <div className="ec-skill-bar">
      <span>共享 Skill：{activeSkill?.name ?? '通用助手'}</span>
      <div className="row">
        <button
          type="button"
          className="btn small"
          onClick={() => setShowSkillModal(true)}
        >
          选择 Skill
        </button>
        <button
          type="button"
          className="btn small"
          onClick={() => markdownInputRef.current?.click()}
        >
          导入 Markdown
        </button>
      </div>
    </div>
  )
  const presetActions = (
    <div className="ec-preset-row">
      <button
        type="button"
        className="btn small"
        onClick={() => void openPresets('save')}
      >
        <IconImageTool tool="save" size={14} /> 保存预设
      </button>
      <button
        type="button"
        className="btn small"
        onClick={() => void openPresets('load')}
      >
        <IconFolder size={14} /> 加载预设
      </button>
    </div>
  )

  return (
    <div className="ec-workbench">
      <header className="ec-topbar">
        <div className="ec-topbar-title">
          <h1>电商工作台</h1>
          <p className="muted">
            先规划分段提示词，再进行套图、SKU 与局部编辑；模型均来自已配置的 API。
          </p>
        </div>
        <div className="ec-topbar-badges">
          <button
            type="button"
            className="ec-pill-btn"
            onClick={() => setShowSkillModal(true)}
          >
            <IconSparkle size={14} />
            <span>共享 Skill</span>
            <span className="ec-skill-tag">{activeSkill ? activeSkill.name : '通用助手'}</span>
          </button>
          <button
            type="button"
            className="ec-pill-btn"
            onClick={() => setTab('settings')}
            title="前往 API 设置管理平台与模型"
          >
            <span className={`ec-status-dot ${imageModels.length > 0 ? '' : 'warn'}`} />
            <span>
              {activeImageProvider
                ? `${activeImageProvider.name} · ${imageModels.length} 个图片模型`
                : '未配置图片模型 · 点击设置'}
            </span>
          </button>
        </div>
      </header>

      <div className="ec-body">
        <nav className="ec-nav-col" aria-label="电商工作流">
          {(['主流程', '批量生产', '局部处理'] as const).map((group) => (
            <div key={group}>
              <div className="ec-nav-group-label">{group}</div>
              {ECOMMERCE_WORKFLOWS.filter((w) => w.group === group).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`ec-nav-btn ${workflow === item.id ? 'active' : ''}`}
                  aria-current={workflow === item.id ? 'page' : undefined}
                  onClick={() => {
                    setWorkflow(item.id)
                    setError('')
                  }}
                >
                  {workflowIcon(item.id)}
                  <span>{item.title}</span>
                </button>
              ))}
            </div>
          ))}
        </nav>

        <section className="ec-form-col" aria-label={`${currentMeta.title}参数设置`}>
          <div className="ec-wf-banner">
            <span className="ec-wf-icon">{workflowIcon(currentMeta.id)}</span>
            <div>
              <h2>{currentMeta.title}</h2>
              <p className="muted">{currentMeta.subtitle}</p>
            </div>
          </div>

          <input
            ref={markdownInputRef}
            type="file"
            hidden
            accept=".md,.markdown,.txt"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ''
              if (file) void handleMarkdownImport(file)
            }}
          />

          <div className="ec-form-scroll">
            {workflow === 'main_image' && (
              <MainImageForm
                rolePanel={rolePanel}
                roleInput={roleInput}
                mainProducts={mainProducts}
                mainRefs={mainRefs}
                skillBar={skillBar}
                setMainProducts={setMainProducts}
                setPickerState={setPickerState}
                setMainRefs={setMainRefs}
                presetActions={presetActions}
                mainPlatform={mainPlatform}
                mainLang={mainLang}
                setMainPlatform={setMainPlatform}
                setMainLang={setMainLang}
                renderGenerationParams={renderGenerationParams}
                mainAutoExtract={mainAutoExtract}
                setMainAutoExtract={setMainAutoExtract}
                mainName={mainName}
                setMainName={setMainName}
                mainRequirement={mainRequirement}
                setMainRequirement={setMainRequirement}
                mainSellingPoints={mainSellingPoints}
                setMainSellingPoints={setMainSellingPoints}
              />
            )}

            {workflow === 'detail_page' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>素材与参考</strong>
                        <small>先加入产品图，再用参考图定调视觉风格</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      产品图 {detailProducts.length} · 参考图 {detailRefs.length}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    {skillBar}
                    <EcommerceImageSlot
                      label="产品图"
                      hint="产品主体与原有模特来源"
                      paths={detailProducts}
                      onChange={setDetailProducts}
                      onPickLibrary={() =>
                        setPickerState({ current: detailProducts, onApply: setDetailProducts })
                      }
                    />
                    <EcommerceImageSlot
                      label="参考图"
                      hint={detailRefPlan.totalRefs ? detailRefPlan.headline : '设计风格、配色与版式参考'}
                      paths={detailRefs}
                      onChange={setDetailRefs}
                      onPickLibrary={() =>
                        setPickerState({ current: detailRefs, onApply: setDetailRefs })
                      }
                    />
                    {detailRefPlan.totalRefs > 0 && (
                      <div
                        className={`ec-ref-plan${detailRefPlan.hasCache ? ' is-cached' : ''}${detailRefPlan.effectiveForce ? ' is-force' : ''}`}
                        title={detailRefPlan.detail}
                      >
                        {detailRefPlan.hasCache ? (
                          <div className="ec-ref-plan-row">
                            <label htmlFor={reanalyzeRefsId} className="ec-ref-toggle">
                              <input
                                id={reanalyzeRefsId}
                                type="checkbox"
                                disabled={busy}
                                checked={detailRefPlan.effectiveForce}
                                onChange={e => setForceAnalysisKey(e.target.checked ? activeChatModelKey : null)}
                              />
                              <span>重新分析全部参考图</span>
                            </label>
                            {detailRefPlan.reanalyzeNote && <small className="ec-ref-meta">{detailRefPlan.reanalyzeNote}</small>}
                          </div>
                        ) : (
                          <small className="ec-ref-note">{detailRefPlan.detail}</small>
                        )}
                      </div>
                    )}
                    {rolePanel}
                    {presetActions}
                  </div>
                </details>

                <DetailOptions
                  roleInput={roleInput}
                  detailLang={detailLang}
                  detailCopyMode={detailCopyMode}
                  setDetailLang={setDetailLang}
                  setDetailCopyMode={setDetailCopyMode}
                  detailRichness={detailRichness}
                  setDetailRichness={setDetailRichness}
                  detailFontStyle={detailFontStyle}
                  setDetailFontStyle={setDetailFontStyle}
                  detailModelMode={detailModelMode}
                  setDetailModelMode={setDetailModelMode}
                  detailRefs={detailRefs}
                  detailReversalCount={detailReversalCount}
                  setDetailReversalCount={setDetailReversalCount}
                  detailCategory={detailCategory}
                  setDetailCategory={setDetailCategory}
                  detailModelCount={detailModelCount}
                  setDetailModelCount={setDetailModelCount}
                  detailModelPose={detailModelPose}
                  setDetailModelPose={setDetailModelPose}
                  detailExtra={detailExtra}
                  setDetailExtra={setDetailExtra}
                />

                {renderGenerationParams('03', '分段数量')}

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">04</span>
                      <span className="ec-step-text">
                        <strong>商品资料</strong>
                        <small>用于拆分详情页卖点逻辑</small>
                      </span>
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <label className="field">
                      <span>产品名称</span>
                      <input
                        value={detailName}
                        onChange={(e) => setDetailName(e.target.value)}
                        placeholder="商品名称与核心型号"
                      />
                    </label>
                    <label className="field">
                      <span>核心卖点与规格</span>
                      <textarea
                        rows={3}
                        value={detailSellingPoints}
                        onChange={(e) => setDetailSellingPoints(e.target.value)}
                        placeholder="尺寸、材质、使用场景、痛点解决方案、包装配件"
                      />
                    </label>
                  </div>
                </details>
              </>
            )}

            {workflow === 'custom_batch' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>统一参考图</strong>
                        <small>所有提示词共同使用，可选</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">{customRefs.length} 张</span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="统一参考图"
                      hint="最多 4 张，供全部批量任务共用"
                      paths={customRefs}
                      max={4}
                      onChange={setCustomRefs}
                      onPickLibrary={() =>
                        setPickerState({ max: 4, current: customRefs, onApply: setCustomRefs })
                      }
                    />
                    {rolePanel}
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>提示词列表</strong>
                        <small>每行建立一个独立生图任务</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">{validCustomLines.length} 条</span>
                  </summary>
                  <div className="ec-step-body">
                    <label className="field">
                      <span>每行一个提示词</span>
                      <textarea
                        rows={6}
                        ref={roleInput} value={customLines}
                        onChange={(e) => setCustomLines(e.target.value)}
                      />
                    </label>
                    <small className="muted">空行会自动忽略；建议先用 1–2 行测试模型兼容性。</small>
                  </div>
                </details>

                {renderGenerationParams('03', '每条生成数量')}
              </>
            )}

            {workflow === 'batch_copy' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>素材输入</strong>
                        <small>参考图建立任务，产品图作为统一替换源</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {copyRefs.length} 参考 · {copyProducts.length} 产品
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="参考图"
                      hint="每张参考图对应一个独立任务"
                      paths={copyRefs}
                      max={20}
                      onChange={setCopyRefs}
                      onPickLibrary={() =>
                        setPickerState({ max: 20, current: copyRefs, onApply: setCopyRefs })
                      }
                    />
                    <EcommerceImageSlot
                      label="产品图"
                      hint="所有任务共同使用，可选"
                      paths={copyProducts}
                      max={4}
                      onChange={setCopyProducts}
                      onPickLibrary={() =>
                        setPickerState({ max: 4, current: copyProducts, onApply: setCopyProducts })
                      }
                    />
                    {rolePanel}
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>处理方式</strong>
                        <small>选择批量复制或统一改尺寸</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {copyMode === 'copy' ? '批量复制' : '批量改尺寸'}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <div className="segmented">
                      <button
                        type="button"
                        className={copyMode === 'copy' ? 'active' : ''}
                        onClick={() => setCopyMode('copy')}
                      >
                        批量复制
                      </button>
                      <button
                        type="button"
                        className={copyMode === 'resize' ? 'active' : ''}
                        onClick={() => setCopyMode('resize')}
                      >
                        批量改尺寸
                      </button>
                    </div>
                    <label className="field">
                      <span>{copyMode === 'copy' ? '复制要求' : '改尺寸说明'}</span>
                      <textarea
                        rows={4}
                        ref={roleInput} value={copyPrompt}
                        onChange={(e) => setCopyPrompt(e.target.value)}
                      />
                    </label>
                  </div>
                </details>

                {renderGenerationParams('03', '每张生成数量')}
              </>
            )}

            {workflow === 'batch_sku' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>SKU 素材</strong>
                        <small>每张产品图按序生成一个 SKU 图</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {skuProducts.length} 产品 · {skuTemplate.length} 模板
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="产品图"
                      hint="按顺序与下方 SKU 属性行一一对应"
                      paths={skuProducts}
                      max={20}
                      onChange={setSkuProducts}
                      onPickLibrary={() =>
                        setPickerState({ max: 20, current: skuProducts, onApply: setSkuProducts })
                      }
                    />
                    <EcommerceImageSlot
                      label="SKU 模板"
                      hint="统一背景、构图与规格角标模板"
                      paths={skuTemplate}
                      max={1}
                      onChange={setSkuTemplate}
                      onPickLibrary={() =>
                        setPickerState({ max: 1, current: skuTemplate, onApply: setSkuTemplate })
                      }
                    />
                    {rolePanel}
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>替换规则</strong>
                        <small>设置 SKU 替换要求与逐行规格属性</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">{skuAttrLines.length} 行属性</span>
                  </summary>
                  <div className="ec-step-body">
                    <label className="field">
                      <span>SKU 替换规则</span>
                      <textarea
                        rows={3}
                        ref={roleInput} value={skuRule}
                        onChange={(e) => setSkuRule(e.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>SKU 属性（每行对应一张产品图）</span>
                      <textarea
                        rows={4}
                        value={skuAttributes}
                        onChange={(e) => setSkuAttributes(e.target.value)}
                        placeholder={'例如：\n象牙白 · 6寸摆台\n胡桃木 · 7寸摆台\n浅原木 · 8寸摆台'}
                      />
                    </label>
                  </div>
                </details>

                {renderGenerationParams('03', '每个 SKU 生成数量')}
              </>
            )}

            {workflow === 'local_crop' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>素材输入</strong>
                        <small>先选择场景图，再加入需要融入的产品</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {cropScene.length} 场景 · {cropProducts.length} 产品
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="场景图"
                      hint="选择需要局部替换或重构图的原图"
                      paths={cropScene}
                      max={1}
                      onChange={setCropScene}
                      onPickLibrary={() =>
                        setPickerState({ max: 1, current: cropScene, onApply: setCropScene })
                      }
                    />
                    <EcommerceImageSlot
                      label="产品图"
                      hint="用于替换或融入场景的产品素材，可选"
                      paths={cropProducts}
                      max={4}
                      onChange={setCropProducts}
                      onPickLibrary={() =>
                        setPickerState({ max: 4, current: cropProducts, onApply: setCropProducts })
                      }
                    />
                    {rolePanel}
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>裁切区域</strong>
                        <small>在图中拖动框选目标区域</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {cropScene.length ? `${Math.round(cropRegion.width * 100)}% × ${Math.round(cropRegion.height * 100)}%` : '待选择场景'}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <CropRegionEditor
                      imagePath={cropScene[0]}
                      region={cropRegion}
                      onChange={setCropRegion}
                    />
                    <label className="field">
                      <span>局部构图要求</span>
                      <textarea
                        rows={3}
                        ref={roleInput} value={cropPrompt}
                        onChange={(e) => setCropPrompt(e.target.value)}
                      />
                    </label>
                  </div>
                </details>

                {renderGenerationParams('03', '生成数量')}
              </>
            )}

            {workflow === 'local_inpaint' && (
              <>
                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">01</span>
                      <span className="ec-step-text">
                        <strong>待编辑图片</strong>
                        <small>上传需要局部重绘的原图</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">{inpaintTarget.length}/1 张</span>
                  </summary>
                  <div className="ec-step-body">
                    <EcommerceImageSlot
                      label="待编辑图片"
                      hint="涂抹需要重绘的区域"
                      paths={inpaintTarget}
                      max={1}
                      onChange={(next) => {
                        setInpaintTarget(next)
                        setInpaintStrokes([])
                      }}
                      onPickLibrary={() =>
                        setPickerState({
                          max: 1,
                          current: inpaintTarget,
                          onApply: (next) => {
                            setInpaintTarget(next)
                            setInpaintStrokes([])
                          },
                        })
                      }
                    />
                    {rolePanel}
                  </div>
                </details>

                <details className="ec-step" open>
                  <summary>
                    <span className="ec-step-title">
                      <span className="ec-step-num">02</span>
                      <span className="ec-step-text">
                        <strong>局部编辑</strong>
                        <small>涂抹遮罩并填写重绘要求</small>
                      </span>
                    </span>
                    <span className="ec-step-meta">
                      {inpaintStrokes.length > 0 ? `已绘 ${inpaintStrokes.length} 笔` : '未绘制遮罩'}
                    </span>
                  </summary>
                  <div className="ec-step-body">
                    <MaskPaintEditor
                      imagePath={inpaintTarget[0]}
                      strokes={inpaintStrokes}
                      onChange={setInpaintStrokes}
                    />
                    <label className="field">
                      <span>重绘要求</span>
                      <textarea
                        rows={3}
                        ref={roleInput} value={inpaintPrompt}
                        onChange={(e) => setInpaintPrompt(e.target.value)}
                      />
                    </label>
                  </div>
                </details>

                {renderGenerationParams('03')}
              </>
            )}
          </div>

          <div className="ec-form-footer">
            {error && (
              <p className="error-line" role="alert" style={{ margin: 0 }}>
                {error}
              </p>
            )}
            <button
              type="button"
              className="btn dark-run ec-submit-btn"
              disabled={busy}
              onClick={() => {
                if (workflow === 'main_image' || workflow === 'detail_page') {
                  void runPlanGeneration(workflow)
                } else {
                  void submitBatchOrLocalWorkflow()
                }
              }}
            >
              <IconSparkle size={15} />
              <span>{submitButtonLabel}</span>
            </button>
          </div>
        </section>

        <EcommerceResults
          workflow={workflow}
          activePlan={activePlan}
          trackedTasks={trackedTasks}
          inpaintResults={inpaintResults}
          busy={busy}
          setMainPlan={setMainPlan}
          detailRows={detailRows}
          setDetailPlan={setDetailPlan}
          runAllPlannedItems={runAllPlannedItems}
          tasks={tasks}
          requestSendToCanvas={requestSendToCanvas}
          setTrackedTaskIds={setTrackedTaskIds}
          setInpaintResults={setInpaintResults}
          runPlannedItem={runPlannedItem}
          studies={studies}
          detailRefs={detailRefs}
          editScreen={editScreen}
          canvasPreviewCache={canvasPreviewCache}
          imageCache={imageCache}
          setPreviewPath={setPreviewPath}
          cancelTask={cancelTask}
          retryTask={retryTask}
        />
      </div>

      {/* 素材库选择弹窗 */}
      {pickerState && (
        <AssetPickerModal
          key={pickerState.current.join('|')}
          open
          max={pickerState.max}
          initialSelected={pickerState.current}
          onConfirm={(paths) => pickerState.onApply(paths)}
          onClose={() => setPickerState(null)}
        />
      )}

      {/* 共享 Skill 选择弹窗 */}
      <dialog
        ref={skillDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="ec-skill-modal-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setShowSkillModal(false)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="ec-skill-modal-title">选择共享 Skill</h2>
          <button type="button" className="btn small" onClick={() => setShowSkillModal(false)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          <button
            type="button"
            className={`ec-nav-btn ${!sharedSkillId ? 'active' : ''}`}
            onClick={() => void selectSharedSkill('')}
          >
            <IconCheck size={14} /> 通用助手（默认）
          </button>
          {skills.map((skill) => (
            <button
              key={skill.id}
              type="button"
              className={`ec-nav-btn ${sharedSkillId === skill.id ? 'active' : ''}`}
              onClick={() => void selectSharedSkill(skill.id)}
            >
              <IconSparkle size={14} />
              <span>{skill.name}</span>
            </button>
          ))}
        </div>
      </dialog>

      {/* 保存 / 加载预设弹窗 */}
      <dialog
        ref={presetDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="ec-preset-modal-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setShowPresetModal(null)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="ec-preset-modal-title">
            {showPresetModal === 'save' ? '保存当前参数为预设' : '加载已保存预设'}
          </h2>
          <button type="button" className="btn small" onClick={() => setShowPresetModal(null)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          {showPresetModal === 'save' ? (
            <>
              <label className="field">
                <span>预设名称</span>
                <input
                  value={presetName}
                  onChange={(e) => setPresetName(e.target.value)}
                  placeholder="例如：水晶相框淘宝主图策略"
                />
              </label>
              <div className="row" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn" onClick={() => setShowPresetModal(null)}>
                  取消
                </button>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void saveCurrentPreset()}
                >
                  保存预设
                </button>
              </div>
            </>
          ) : presets.length === 0 ? (
            <p className="muted">当前工作流还没有保存过预设。</p>
          ) : (
            <ul className="nx-task-list">
              {presets.map((preset) => (
                <li key={preset.id} className="task-item row between">
                  <div>
                    <strong>{preset.name}</strong>
                    <div className="muted">
                      {new Date(preset.updatedAt * 1000).toLocaleString('zh-CN')}
                    </div>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn small primary"
                      onClick={() => applyPreset(preset)}
                    >
                      加载
                    </button>
                    <button
                      type="button"
                      className="btn small danger"
                      onClick={async () => {
                        await api.deleteEcommercePreset(preset.id).catch(() => {})
                        setPresets((curr) => curr.filter((x) => x.id !== preset.id))
                      }}
                    >
                      删除
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </dialog>

      {/* 选择目标画布弹窗 */}
      <dialog
        ref={canvasDialogRef}
        className="ec-modal-dialog"
        aria-labelledby="ec-canvas-target-title"
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={() => setCanvasTargets(null)}
        onPointerDown={lightDismiss.onPointerDown}
        onPointerUp={lightDismiss.onPointerUp}
      >
        <header className="ec-picker-head">
          <h2 id="ec-canvas-target-title">发送到小美画布</h2>
          <button type="button" className="btn small" onClick={() => setCanvasTargets(null)}>
            <IconX size={15} />
          </button>
        </header>
        <div className="ec-modal-body">
          <label className="field">
            <span>选择目标画布</span>
            <select value={targetCanvasId} onChange={(e) => setTargetCanvasId(e.target.value)}>
              <option value="">新建画布</option>
              {(canvasTargets ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn" onClick={() => setCanvasTargets(null)}>
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void confirmSendToCanvas()}
            >
              发送并打开画布
            </button>
          </div>
        </div>
      </dialog>

      {/* 大图预览灯箱 */}
      {previewPath && (
        <div
          className="lightbox"
          onClick={() => setPreviewPath(null)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setPreviewPath(null)
          }}
        >
          <div className="lightbox-inner" onClick={(e) => e.stopPropagation()}>
            <img
              src={imageCache[previewPath] ?? canvasPreviewCache[previewPath]?.url ?? ''}
              alt="大图预览"
            />
            <div className="row between">
              <span className="mono muted">{previewPath}</span>
              <button type="button" className="btn small" onClick={() => setPreviewPath(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
