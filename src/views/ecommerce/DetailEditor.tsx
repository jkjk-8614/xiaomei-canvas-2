import { referenceLabel, type ReferenceStudy } from './detailReferences'
import { DetailReferenceFields } from './DetailReferenceFields'
import { layouts, type DetailScreen } from './detailPlanner'
import { type PlannedPromptItem } from './ecommerceModel'

export function DetailEditor({ item, screen, busy, change, changeFocus, studies, paths }: {
  studies: ReferenceStudy[]
  paths: string[]
  item: PlannedPromptItem
  screen: DetailScreen
  busy: boolean
  change: (patch: Partial<DetailScreen>) => void
  changeFocus: (focus: string) => void
}) {
  return (
    <details className="ec-detail-editor">
      <summary>
        {screen.category} · {screen.layout} · {screen.visible ? '商品入镜' : '环境画面'}
        {screen.reference !== undefined && ' · ' + referenceLabel(screen, paths)}
        {screen.manual ? ' · 手动提示词' : ' · 编辑文案与镜头'}
      </summary>
      {screen.reference === undefined && <p className="muted">{screen.art}</p>}
      {screen.manual ? (
        <button className="btn small" type="button" disabled={busy} onClick={() => change({ manual: false })}>
          放弃手动提示词，恢复自动组合
        </button>
      ) : (
        <fieldset disabled={busy} className="ec-param-grid">
          <DetailReferenceFields screen={screen} studies={studies} paths={paths} change={change} disabled={busy} />
          <label className="field">
            <span>{screen.reference || screen.arrangement ? '备用版式' : '版式'}</span>
            <select disabled={!!screen.reference || !!screen.arrangement} value={screen.layout}
              onChange={e => change({ layout: e.target.value as DetailScreen['layout'] })}>
              {(screen.visible ? Object.keys(layouts) : ['情境', '对页', '分区']).map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label className="field">
            <span>商品出镜</span>
            <select value={screen.visible ? 'show' : 'hide'}
              onChange={e => change(e.target.value === 'show'
                ? { visible: true, arrangement: '', subject: '' } : { visible: false, arrangement: '', layout: '情境', subject: '使用环境的空镜' })}>
              <option value="show">展示商品</option>
              <option value="hide">只拍环境（重置镜头）</option>
            </select>
          </label>
          <label className="field">
            <span>副标题</span>
            <input value={screen.subtitle} onChange={e => change({ subtitle: e.target.value })} />
          </label>
          <label className="field">
            <span>卖点（顿号分隔）</span>
            <input value={screen.tags} onChange={e => change({ tags: e.target.value })} />
          </label>
          <label className="field">
            <span>主体与视角</span>
            <input value={screen.subject} onChange={e => change({ subject: e.target.value })} />
          </label>
          <label className="field">
            <span>策划重点（不上图）</span>
            <input value={item.focus} onChange={e => changeFocus(e.target.value)} />
          </label>
        </fieldset>
      )}
      <small className="muted">标题用 | 换行。直接修改完整提示词会暂停本屏自动组合。请核实规格、成分和功效。</small>
    </details>
  )
}
