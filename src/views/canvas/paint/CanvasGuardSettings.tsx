import { useId, type ReactNode } from 'react'
import { GUARD_MODES, GUARD_SHAPE_RULES, type GuardSettings } from '../graph/canvasNodeData'
import { NodeImage, type NodePatch, type PickCanvasImages } from '../graph/CanvasNodeTools'

const CHANGE_SCOPES = ['只更换背景', '背景与商品光照', '局部材质质感', '商品拍摄角度']
const PRODUCT_CATEGORIES = [
  '不指定／请选择类目',
  '地毯／布艺／家纺',
  '服装／鞋帽',
  '箱包／皮具',
  '家具／家居摆件',
  '相框／装饰画',
  '包装盒',
  '瓶罐／杯具',
  '美妆／个护',
  '珠宝／饰品',
  '电子数码',
  '家用电器',
  '食品／饮料',
  '玩具／文具',
  '其他商品（手动填写）',
]
const SHAPES = ['不指定形状', '平整表面（如画框／地毯）', '圆形平面', '椭圆形平面', '多边形平面', '立体方盒',
  '圆柱体（如瓶罐）', '上窄下宽／收口形', '球体', '弧面／曲面', '软质／可折叠', '不规则异形', '手动描述形状']
const DETAIL_MODES = ['只用商品原图', '增加表面纹理参考图', '增加局部细节图', '纹理图＋局部细节图']

function GuardPanel({ title, children, expanded }: { title: string; children: ReactNode; expanded?: boolean }) {
  return <details className="canvas-guard-panel" open={expanded}>
    <summary>{title}</summary>
    <div className="canvas-node-tools">{children}</div>
  </details>
}

function GuardField({ label, value, values, disabled, onChange }: {
  label: string; value?: string; values: string[]; disabled?: boolean; onChange: (value: string) => void
}) {
  const id = useId()
  return <div className="canvas-guard-adv-field">
    <label htmlFor={id}>{label}</label>
    <select id={id} value={value ?? values[0]} disabled={disabled} onChange={event => onChange(event.target.value)}>
      {values.map(option => <option key={option}>{option}</option>)}
    </select>
  </div>
}

function GuardToggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  const id = useId()
  return <label className="canvas-guard-switch-row is-compact" htmlFor={id}>
    <strong>{label}</strong>
    <input id={id} type="checkbox" role="switch" {...({ switch: '' } as Record<string, string>)}
      checked={checked} onChange={event => onChange(event.target.checked)} />
  </label>
}

export function CanvasGuardSettings({ settings = {}, mode, keepMarks, angle, includeSize, physicalSize, patch, pickImages }: {
  settings?: GuardSettings
  mode?: string
  keepMarks?: boolean
  angle?: string
  includeSize: boolean
  physicalSize?: string
  patch: NodePatch
  pickImages?: PickCanvasImages
}) {
  const set = (change: Partial<GuardSettings>) => patch({ guardSettings: { ...settings, ...change } })
  const shapes = settings.shapeRules ?? GUARD_SHAPE_RULES.slice(0, 2)
  const currentScope = settings.changeScope ?? CHANGE_SCOPES[mode === '仅换背景' ? 0 : mode === '换拍摄角度' ? 3 : 1]
  const images = (label: string, key: 'detailPaths' | 'anglePaths') => <div className="canvas-tool-row">
    {settings[key]?.map(path => <NodeImage key={path} path={path} label={label} />)}
    <button type="button" disabled={!pickImages} onClick={() => pickImages?.(settings[key] ?? [], 3, paths => set({ [key]: paths }))}>{label}</button>
  </div>
  return <div className="canvas-guard-advanced nowheel">
    <GuardPanel title="出图方式与改动范围" expanded>
      <GuardField label="商品保护方式" values={GUARD_MODES} value={mode ?? '光影融合'}
        onChange={guardMode => patch({ guardMode, guardSettings: { ...settings, changeScope: undefined } })} />
      <GuardToggle label="允许 AI 调整画面" checked={settings.allowChanges ?? true} onChange={allowChanges => set({ allowChanges })} />
      <GuardField label="可调整范围" values={CHANGE_SCOPES} value={currentScope} disabled={settings.allowChanges === false}
        onChange={changeScope => set({ changeScope })} />
    </GuardPanel>
    <GuardPanel title="商品类目与外形">
      <GuardToggle label="启用商品信息" checked={settings.productEnabled ?? true} onChange={productEnabled => set({ productEnabled })} />
      <GuardField label="商品类目" values={PRODUCT_CATEGORIES}
        value={settings.category && PRODUCT_CATEGORIES.includes(settings.category) ? settings.category : PRODUCT_CATEGORIES[0]}
        disabled={settings.productEnabled === false}
        onChange={category => set({ category })} />
      {settings.category === '其他商品（手动填写）' && (
        <label>自定义类目<input value={settings.customCategory ?? ''} disabled={settings.productEnabled === false}
          placeholder="填写具体商品类目" onChange={event => set({ customCategory: event.target.value })} /></label>
      )}
      <GuardField label="商品外形" values={SHAPES} value={settings.shape} disabled={settings.productEnabled === false}
        onChange={shape => set({ shape })} />
    </GuardPanel>
    <GuardPanel title="形状保护规则">
      <GuardToggle label="启用形状保护" checked={settings.shapeEnabled ?? true} onChange={shapeEnabled => set({ shapeEnabled })} />
      <div className="canvas-guard-check-list">
        {GUARD_SHAPE_RULES.map(rule => <label className="canvas-tool-check" key={rule}>
          <input type="checkbox" checked={shapes.includes(rule)} disabled={settings.shapeEnabled === false}
            onChange={event => set({ shapeRules: event.target.checked ? [...shapes, rule] : shapes.filter(item => item !== rule) })} />{rule}
        </label>)}
      </div>
    </GuardPanel>
    <GuardPanel title="Logo、文字与纹理">
      <GuardToggle label="启用细节参考" checked={keepMarks ?? true} onChange={keepMarks => patch({ keepMarks })} />
      <GuardField label="细节参考方式" values={DETAIL_MODES} value={settings.detailMode} disabled={keepMarks === false}
        onChange={detailMode => set({ detailMode })} />
      <label className="canvas-tool-check">
        <input type="checkbox" checked={settings.detailRestoreOriginal ?? false} disabled={keepMarks === false}
          onChange={event => set({ detailRestoreOriginal: event.target.checked })} />
        出图后对重点细节恢复原图纹理
      </label>
      {keepMarks !== false && settings.detailMode && settings.detailMode !== DETAIL_MODES[0] && images('添加细节参考图', 'detailPaths')}
    </GuardPanel>
    <GuardPanel title="拍摄角度">
      <GuardToggle label="指定拍摄角度" checked={settings.angleEnabled ?? mode === '换拍摄角度'}
        onChange={angleEnabled => set({ angleEnabled })} />
      <label>目标拍摄角度<input value={angle ?? ''} placeholder="自由发挥（未指定角度）"
        onChange={event => patch({ guardAngle: event.target.value })} /></label>
      {images('添加多角度实拍图', 'anglePaths')}
    </GuardPanel>
    <GuardPanel title="商品实物尺寸">
      <GuardToggle label="填写实物尺寸" checked={includeSize} onChange={guardIncludeSize => patch({ guardIncludeSize })} />
      {includeSize && <label>长宽高参考<input value={physicalSize ?? ''} placeholder="例如 12 × 8 × 4 cm"
        onChange={event => patch({ physicalSize: event.target.value })} /></label>}
    </GuardPanel>
    <GuardPanel title="出图后检查">
      <GuardToggle label="启用结果检查" checked={settings.resultCheckEnabled ?? true}
        onChange={resultCheckEnabled => set({ resultCheckEnabled })} />
      <label className="canvas-tool-check">
        <input type="checkbox" checked={settings.ratioDriftAlert ?? true} disabled={settings.resultCheckEnabled === false}
          onChange={event => set({ ratioDriftAlert: event.target.checked })} />
        比例偏差提醒
      </label>
    </GuardPanel>
    <GuardPanel title="微调参数">
      <GuardToggle label="本地处理微调" checked={settings.localTuningEnabled ?? false}
        onChange={localTuningEnabled => set({ localTuningEnabled })} />
      <div className="canvas-tool-fields">
        <label>纹理提取粗细 (px)<input type="number" min={0.5} max={8} step={0.5}
          disabled={!settings.localTuningEnabled}
          value={settings.textureThickness ?? 2}
          onChange={event => set({ textureThickness: event.currentTarget.valueAsNumber || 2 })} /></label>
        <label>纹理图清晰度<input type="number" min={0.5} max={4} step={0.25}
          disabled={!settings.localTuningEnabled}
          value={settings.textureClarity ?? 2}
          onChange={event => set({ textureClarity: event.currentTarget.valueAsNumber || 2 })} /></label>
        <label>边缘过渡 (px)<input type="number" min={0} max={8} step={0.5}
          disabled={!settings.localTuningEnabled}
          value={settings.edgeTransition ?? 0}
          onChange={event => set({ edgeTransition: Number.isFinite(event.currentTarget.valueAsNumber) ? event.currentTarget.valueAsNumber : 0 })} /></label>
        <label>纹理匹配门槛<input type="number" min={0.7} max={1} step={0.05}
          disabled={!settings.localTuningEnabled}
          value={settings.textureMatchThreshold ?? 0.85}
          onChange={event => set({ textureMatchThreshold: event.currentTarget.valueAsNumber || 0.85 })} /></label>
      </div>
    </GuardPanel>
  </div>
}
