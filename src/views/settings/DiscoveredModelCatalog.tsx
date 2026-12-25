import { modelDisplayName } from '../../providerCapabilities'
import { type DiscoveredModel, type Provider } from '../../types'
import { type ModelKind } from './providerFormTypes'
import { SettingsIcon } from './SettingsIcon'
import { modelGroups } from './modelGroups'

export type PickerFilter = 'all' | 'enabled' | ModelKind

function HighlightedModelId({ id, keyword }: { id: string; keyword: string }) {
  if (!keyword) return <>{id}</>
  const lower = id.toLowerCase()
  const index = lower.indexOf(keyword)
  if (index === -1) return <>{id}</>
  return (
    <>
      {id.slice(0, index)}
      <mark className="api-catalog-match">{id.slice(index, index + keyword.length)}</mark>
      {id.slice(index + keyword.length)}
    </>
  )
}

export function DiscoveredModelCatalog({
  transport,
  candidates,
  enabledIds,
  query,
  kindFilter,
  addedCount,
  removedCount,
  manualOnlyCount,
  notice,
  dirty,
  busy,
  discovering,
  onQueryChange,
  onKindFilterChange,
  onToggle,
  onBatchToggle,
  onChangeKind,
  onSaveAndDone,
  onViewEnabled,
}: {
  transport: Provider['transport'] | undefined
  candidates: DiscoveredModel[]
  enabledIds: Set<string>
  query: string
  kindFilter: PickerFilter
  addedCount: number
  removedCount: number
  manualOnlyCount: number
  notice: string
  dirty: boolean
  busy: boolean
  discovering: boolean
  onQueryChange: (value: string) => void
  onKindFilterChange: (value: PickerFilter) => void
  onToggle: (model: DiscoveredModel, enabled: boolean) => void
  onBatchToggle: (models: DiscoveredModel[], enabled: boolean) => void
  onChangeKind: (id: string, kind: ModelKind) => void
  onSaveAndDone: () => void
  onViewEnabled: () => void
}) {
  const keyword = query.trim().toLowerCase()

  const searchMatched = keyword
    ? candidates.filter(({ id }) => id.toLowerCase().includes(keyword)
      || modelDisplayName(transport, id).toLowerCase().includes(keyword))
    : candidates

  const filtered = searchMatched.filter((model) => {
    if (kindFilter === 'all') return true
    if (kindFilter === 'enabled') return enabledIds.has(model.id)
    return model.kind === kindFilter
  })

  const enabledInCandidates = candidates.filter((model) => enabledIds.has(model.id)).length
  const visibleEnabledCount = filtered.filter((model) => enabledIds.has(model.id)).length
  const allVisibleEnabled = filtered.length > 0 && visibleEnabledCount === filtered.length

  const kindTabs: { id: PickerFilter; label: string; count: number }[] = [
    { id: 'all', label: '全部', count: searchMatched.length },
    ...modelGroups.map(([kind, label]) => ({
      id: kind as PickerFilter,
      label: label.replace('模型', ''),
      count: searchMatched.filter((model) => model.kind === kind).length,
    })),
  ]
  const enabledTabCount = searchMatched.filter((model) => enabledIds.has(model.id)).length

  const populatedGroups = modelGroups
    .map(([kind, label]) => ({
      kind,
      label,
      items: filtered.filter((model) => model.kind === kind),
    }))
    .filter((group) => group.items.length > 0)

  const showGroupHeaders = kindFilter === 'all' || kindFilter === 'enabled'

  return (
    <div
      className={`api-catalog-workspace${discovering ? ' is-refreshing' : ''}`}
      role="region"
      aria-label="平台已拉取模型目录"
      aria-busy={discovering}
    >
      <div className="api-catalog-toolbar">
        <div className="api-catalog-search-row">
          <search className="api-discovered-search">
            <SettingsIcon name="search" />
            <input
              autoFocus
              type="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-label="筛选平台模型"
              placeholder="筛选模型名称，如 gemini、gpt-image、claude…"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
                if (event.key === 'Escape') {
                  event.preventDefault()
                  if (query) onQueryChange('')
                  else onViewEnabled()
                }
              }}
            />
            {query && (
              <button type="button" className="api-search-clear" aria-label="清空搜索" onClick={() => onQueryChange('')}>
                <SettingsIcon name="close" />
              </button>
            )}
          </search>
          <button
            type="button"
            className="api-button api-mini-btn api-catalog-batch-btn"
            disabled={busy || filtered.length === 0}
            onClick={() => onBatchToggle(filtered, !allVisibleEnabled)}
          >
            {allVisibleEnabled ? `取消全选 (${filtered.length})` : `全选当前 (${filtered.length})`}
          </button>
        </div>

        <div className="api-catalog-tabs-row">
          <div className="api-discovered-tabs" role="group" aria-label="按模型类型筛选">
            {kindTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={tab.count === 0 && kindFilter !== tab.id ? 'is-zero' : undefined}
                aria-pressed={kindFilter === tab.id}
                onClick={() => onKindFilterChange(tab.id)}
              >
                {tab.label} <span>{tab.count}</span>
              </button>
            ))}
            <span className="api-tabs-divider" aria-hidden="true" />
            <button
              type="button"
              className={`api-tab-enabled${enabledTabCount === 0 && kindFilter !== 'enabled' ? ' is-zero' : ''}`}
              aria-pressed={kindFilter === 'enabled'}
              onClick={() => onKindFilterChange('enabled')}
            >
              已勾选 <span>{enabledTabCount}</span>
            </button>
          </div>
        </div>
      </div>

      <div className="api-catalog-scroll-frame">
        <div className="api-catalog-scroller">
          {filtered.length === 0 ? (
            <div className="api-discovered-empty">
              <p>
                {keyword
                  ? `未找到包含「${query.trim()}」的模型。`
                  : kindFilter === 'enabled'
                    ? '当前筛选下还没有勾选任何模型。'
                    : '该分类下暂无拉取到的模型。'}
              </p>
              {(keyword || kindFilter !== 'all') && (
                <button
                  type="button"
                  className="api-button api-mini-btn"
                  onClick={() => {
                    onQueryChange('')
                    onKindFilterChange('all')
                  }}
                >
                  显示全部 {candidates.length} 个模型
                </button>
              )}
            </div>
          ) : (
            <div className="api-catalog-groups">
              {populatedGroups.map(({ kind, label, items }) => {
                const groupEnabled = items.filter((model) => enabledIds.has(model.id)).length
                const allGroupEnabled = groupEnabled === items.length
                return (
                  <div key={kind} className="api-catalog-group">
                    {showGroupHeaders && (
                      <div className="api-catalog-group-head">
                        <span className="api-catalog-group-name">
                          <strong>{label}</strong>
                          <small>{groupEnabled} / {items.length}</small>
                        </span>
                        <button
                          type="button"
                          className="api-group-toggle-btn"
                          disabled={busy}
                          onClick={() => onBatchToggle(items, !allGroupEnabled)}
                        >
                          {allGroupEnabled ? '取消本组' : '全选本组'}
                        </button>
                      </div>
                    )}
                    <div className="api-catalog-grid">
                      {items.map((model) => {
                        const checked = enabledIds.has(model.id)
                        return (
                          <div key={model.id} className={`api-catalog-row${checked ? ' is-checked' : ''}`}>
                            <label className="api-catalog-check">
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={busy}
                                onChange={(event) => onToggle(model, event.target.checked)}
                              />
                              <span className="api-catalog-id" title={model.id}>
                                <HighlightedModelId id={modelDisplayName(transport, model.id)} keyword={keyword} />
                              </span>
                            </label>
                            <select
                              className="api-inline-kind-select api-catalog-kind-select"
                              aria-label={`调整 ${model.id} 的模型分类`}
                              title="调整模型分类"
                              value={model.kind}
                              disabled={busy}
                              onChange={(event) => onChangeKind(model.id, event.target.value as ModelKind)}
                            >
                              {modelGroups.map(([value, text]) => (
                                <option key={value} value={value}>{text.replace('模型', '')}</option>
                              ))}
                            </select>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      <footer className="api-catalog-footer">
        <div className="api-catalog-summary" aria-live="polite">
          <span>
            已选 <strong>{enabledInCandidates}</strong> / {candidates.length}
          </span>
          {addedCount > 0 && <span className="api-diff-badge is-add">+{addedCount}</span>}
          {removedCount > 0 && <span className="api-diff-badge is-remove">-{removedCount}</span>}
          {manualOnlyCount > 0 && <small>另含 {manualOnlyCount} 个手动添加</small>}
          {notice && <small className="api-catalog-notice">{notice}</small>}
        </div>
        <div className="api-catalog-footer-actions">
          <button type="button" className="api-button api-mini-btn" disabled={busy} onClick={onViewEnabled}>
            查看已启用
          </button>
          {dirty && (
            <button
              type="button"
              className="api-button api-button-primary api-mini-btn"
              disabled={busy}
              onClick={onSaveAndDone}
            >
              保存并完成
            </button>
          )}
        </div>
      </footer>
    </div>
  )
}
