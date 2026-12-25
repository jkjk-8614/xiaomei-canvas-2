import { useState } from 'react'
import { type RetouchPreset } from './advancedTypes'

export function RetouchPresetEditor({ preset, onCancel, onApply }: {
  preset: RetouchPreset
  onCancel: () => void
  onApply: (preset: RetouchPreset, save: boolean) => void
}) {
  const [draft, setDraft] = useState(preset)
  const name = draft.name.trim()
  const apply = (save: boolean) => { if (name) onApply({ ...draft, name }, save) }
  return <div className="canvas-node-tools canvas-retouch-editor">
    <div className="canvas-retouch-editor-head">
      <strong>自定义精修方案</strong>
      <button type="button" className="canvas-retouch-ghost-btn" onClick={onCancel}>← 返回</button>
    </div>
    <div className="canvas-retouch-editor-grid">
      <label>
        <span>方案名称</span>
        <input autoFocus value={draft.name} required placeholder="例如：木质相框 · 柔光提质"
          onChange={event => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <label>
        <span>产品与材质</span>
        <input value={draft.material} placeholder="例如：胡桃木框、玻璃面、哑光纸芯"
          onChange={event => setDraft({ ...draft, material: event.target.value })} />
      </label>
    </div>
    <label>
      <span>想改善什么</span>
      <textarea rows={4} aria-label="想改善什么" value={draft.request}
        placeholder="描述期望优化的光影、质感、去反光、平整度或清晰度细节"
        onChange={event => setDraft({ ...draft, request: event.target.value })} />
    </label>
    <label>
      <span>必须保留什么</span>
      <textarea rows={2} aria-label="必须保留什么" value={draft.preserve}
        placeholder="例如：Logo、刻度文字、木纹走向、原有结构比例"
        onChange={event => setDraft({ ...draft, preserve: event.target.value })} />
    </label>
    <div className="canvas-tool-row canvas-retouch-editor-actions">
      <button type="button" className="canvas-retouch-ghost-btn" onClick={onCancel}>取消</button>
      <button type="button" disabled={!name} onClick={() => apply(false)}>修改方案</button>
      <button type="button" className="primary" disabled={!name} onClick={() => apply(true)}>保存方案</button>
    </div>
  </div>
}
