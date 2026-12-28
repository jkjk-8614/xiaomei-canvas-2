import { useEffect, useId, useImperativeHandle, useRef, useState, type FormEvent, type Ref } from 'react'
import { api } from '../../api'
import { IconTrash } from '../../components/NavIcons'
import { useWorkbench } from '../../store'
import { modelDisplayName, rememberDreaminaCatalog } from '../../providerCapabilities'
import { yanzuChannel } from '../../yanzu'
import { type DiscoveredModel, type Provider, type ProviderInput } from '../../types'
import { normalizedAddress, type ProviderFormHandle, type ModelRow, type ModelKind } from './providerFormTypes'
import { type PresetItem } from './providerPresets'
import { modelGroups } from './modelGroups'
import { DiscoveredModelCatalog, type PickerFilter } from './DiscoveredModelCatalog'
import { SettingsIcon } from './SettingsIcon'

export function ProviderForm({
  ref,
  provider,
  keySaveFailed = false,
  preset,
  onPersonalVideo,
  embedded = false,
  onSave,
  onCancel,
}: {
  ref: Ref<ProviderFormHandle>
  provider?: Provider
  keySaveFailed?: boolean
  preset?: PresetItem
  onPersonalVideo?: () => void
  embedded?: boolean
  onSave: (input: ProviderInput, initialKey?: string) => Promise<Provider | null>
  onCancel: () => void
}) {
  const {
    deleteProvider,
    addProviderKey,
    activateProviderKey,
    deleteProviderKey,
  } = useWorkbench()
  const [name, setName] = useState(provider?.name ?? preset?.name ?? '')
  const [address, setAddress] = useState(
    provider?.baseUrl ?? preset?.address ?? '',
  )
  const [modelRows, setModelRows] = useState<ModelRow[]>(() => {
    const raw = (provider?.models ?? []).map((id, key) => ({ key, id, kind: provider?.modelKinds?.[id] ?? 'other' }))
    return raw.some((row) => row.id.trim() !== '' && row.id.trim() !== '默认模型')
      ? raw.filter((row) => row.id.trim() !== '默认模型')
      : raw
  })
  const [modelKind, setModelKind] = useState<ModelKind>(() =>
    modelGroups.find(([kind]) => modelRows.some((row) => row.kind === kind))?.[0] ?? 'image',
  )
  const [editingModelKey, setEditingModelKey] = useState<number | null>(null)
  const nextModelKey = useRef(modelRows.length)
  const focusModelKey = useRef<number | null>(null)
  const formId = useId()
  const [secret, setSecret] = useState('')
  const [keyLabel, setKeyLabel] = useState('')
  const [editingKey, setEditingKey] = useState(keySaveFailed)
  const [keyMenuOpen, setKeyMenuOpen] = useState(false)
  const keyMenuRef = useRef<HTMLDivElement>(null)
  const [keyFeedback, setKeyFeedback] = useState(keySaveFailed ? '平台已创建，Key 保存失败。请重新粘贴并保存 Key。' : '')
  const [busy, setBusy] = useState(false)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'error'>('idle')
  const [feedback, setFeedback] = useState('')
  const [discovering, setDiscovering] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [modelError, setModelError] = useState('')
  const [candidates, setCandidates] = useState<DiscoveredModel[]>([])
  const [candidateKindOverrides, setCandidateKindOverrides] = useState<Record<string, ModelKind>>({})
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerFilter, setPickerFilter] = useState<PickerFilter>('all')
  const [pickerQuery, setPickerQuery] = useState('')
  const [catalogNotice, setCatalogNotice] = useState('')
  const isHttp = !provider || provider.transport === 'http'
  const addressChanged = provider && address.trim() !== provider.baseUrl
  const modelsChanged = modelRows.length !== (provider?.models.length ?? 0) || modelRows.some(({ id, kind }, index) =>
    id !== provider?.models[index] || kind !== (provider?.modelKinds?.[id] ?? 'other'))
  const pendingKey = editingKey && secret.trim() !== ''
  const dirty = name !== (provider?.name ?? preset?.name ?? '') ||
    address !== (provider?.baseUrl ?? preset?.address ?? '') || modelsChanged || secret.trim() !== ''
  const hasUnsavedChanges = dirty || (editingKey && keyLabel.trim() !== '')
  const discoveryDisabled = busy || Boolean(addressChanged) || pendingKey || (isHttp && !provider?.hasKey)
  useImperativeHandle(ref, () => ({ hasUnsavedChanges }), [hasUnsavedChanges])
  useEffect(() => {
    if (!keyMenuOpen) return
    const closeOnOutside = (event: MouseEvent) => {
      if (!keyMenuRef.current?.contains(event.target as Node)) setKeyMenuOpen(false)
    }
    document.addEventListener('mousedown', closeOnOutside)
    return () => document.removeEventListener('mousedown', closeOnOutside)
  }, [keyMenuOpen])
  const saveMessage = saveStatus === 'saving' ? '保存中…'
    : saveStatus === 'error' ? '保存失败，请重试'
    : hasUnsavedChanges ? '有未保存更改'
    : editingKey ? ''
    : provider ? '已保存' : ''
  const visibleModels = modelRows.filter(({ kind }) => kind === modelKind)
  const modelLabel = modelGroups.find(([kind]) => kind === modelKind)![1]
  const activeKey = provider?.keys.find((key) => key.active) ?? provider?.keys[0]
  const channel = isHttp && yanzuChannel(address)
  const is6789 = isHttp && /^https?:\/\/(?:www\.)?6789api\.top$/.test(normalizedAddress(address))
  const envKey = channel === 'personal' ? 'YANZU_VIDEO_KEY' : 'YANZU_API_KEY'

  async function perform(operation: () => Promise<void>) {
    setBusy(true)
    setFeedback('')
    try {
      await operation()
    } finally {
      setBusy(false)
    }
  }

  function prunePlaceholderRows(rows: ModelRow[]): ModelRow[] {
    const hasReal = rows.some((row) => {
      const trimmed = row.id.trim()
      return trimmed !== '' && trimmed !== '默认模型'
    })
    return hasReal ? rows.filter((row) => row.id.trim() !== '默认模型') : rows
  }

  function submitSave(closePickerAfter = false) {
    if (busy) return
    const cleanedRows = prunePlaceholderRows(modelRows)
    const modelIds = [...new Set(cleanedRows.map(({ id }) => id.trim()).filter(Boolean))]
    const modelKinds = Object.fromEntries(cleanedRows.filter(({ id }) => id.trim()).map(({ id, kind }) => [id.trim(), kind]))
    setSaveStatus('saving')
    void perform(async () => {
      const saved = await onSave({
        name,
        baseUrl: address,
        models: modelIds,
        modelKinds,
      }, provider ? undefined : secret.trim())
      if (saved && pendingKey) await saveKey()
      setSaveStatus(saved ? 'idle' : 'error')
      if (saved) {
        if (addressChanged) {
          resetDiscovery()
          if (!pendingKey) setKeyFeedback('')
        }
        setName(saved.name)
        setAddress(saved.baseUrl)
        const nextRows = saved.models.map((id, key) => ({ key, id, kind: saved.modelKinds[id] ?? 'other' }))
        setModelRows(nextRows)
        nextModelKey.current = saved.models.length
        if (!nextRows.some((row) => row.kind === modelKind)) {
          const firstPopulated = modelGroups.find(([kind]) => nextRows.some((row) => row.kind === kind))?.[0]
          if (firstPopulated) setModelKind(firstPopulated)
        }
        if (closePickerAfter && !pendingKey) {
          setPickerOpen(false)
          setFeedback(`已保存 ${saved.models.length} 个模型配置。`)
        }
      }
    })
  }

  function save(event: FormEvent) {
    event.preventDefault()
    submitSave(false)
  }

  function resetDiscovery() {
    setCandidates([])
    setCandidateKindOverrides({})
    setPickerOpen(false)
    setPickerFilter('all')
    setPickerQuery('')
    setCatalogNotice('')
    setModelError('')
  }

  async function discover(id: string, verify = false) {
    if (verify) setKeyFeedback('')
    else {
      setModelError('')
      setFeedback('')
      setCatalogNotice('')
    }
    setDiscovering(!verify)
    setVerifying(verify)
    try {
      await perform(async () => {
        const result = await api.discoverProviderModels(id)
        if (verify) {
          setKeyFeedback('请求地址和 API Key 验证通过。')
          return
        }
        const hadCandidates = candidates.length > 0
        if (provider?.transport === 'dreamina_canvas' && result.length) rememberDreaminaCatalog(result)
        setCandidates(result)
        setCandidateKindOverrides({})
        if (!result.length) {
          setPickerOpen(false)
          setFeedback(isHttp ? '平台未返回可用模型。' : 'CLI 未返回可用模型。')
        } else {
          setPickerOpen(true)
          if (hadCandidates) setCatalogNotice(`已刷新 ${result.length} 个平台模型`)
        }
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (verify) setKeyFeedback(message)
      else setModelError(message)
    } finally {
      setDiscovering(false)
      setVerifying(false)
    }
  }

  async function saveKey() {
    if (!provider || !(await addProviderKey(provider.id, secret.trim(), keyLabel))) {
      setKeyFeedback('Key 保存失败，请检查后重试。')
      return
    }
    setSecret('')
    setKeyLabel('')
    setEditingKey(false)
    resetDiscovery()
    setKeyFeedback('Key 已保存')
  }

  function activateKey(keyId: string, label: string) {
    if (!provider) return
    setKeyMenuOpen(false)
    void perform(async () => {
      if (await activateProviderKey(provider.id, keyId)) {
        resetDiscovery()
        setKeyFeedback(`已切换到 ${label}`)
      }
    })
  }

  function removeKey(keyId: string, label: string) {
    if (!provider) return
    if (!window.confirm(`删除 Key「${label}」？`)) return
    setKeyMenuOpen(false)
    void perform(async () => {
      if (await deleteProviderKey(provider.id, keyId)) {
        resetDiscovery()
        setKeyFeedback('Key 已删除')
      }
    })
  }

  function addRows(entries: DiscoveredModel[]) {
    const rows = entries.map((entry) => ({ ...entry, key: nextModelKey.current++ }))
    setModelRows((current) => prunePlaceholderRows([...current, ...rows]))
  }

  function editRow(key: number, changes: Partial<DiscoveredModel>) {
    setModelRows((current) => prunePlaceholderRows(current.map((row) => row.key === key ? { ...row, ...changes } : row)))
  }

  const effectiveCandidates = candidates.map((entry) => {
    const existingRow = modelRows.find((row) => row.id.trim() === entry.id)
    const kind = existingRow?.kind ?? candidateKindOverrides[entry.id] ?? entry.kind
    return { ...entry, kind }
  })

  function toggleDiscoveredModel(entry: DiscoveredModel, enabled: boolean) {
    setModelRows((current) => {
      if (enabled) {
        if (current.some((row) => row.id.trim() === entry.id)) return prunePlaceholderRows(current)
        return prunePlaceholderRows([...current, { ...entry, key: nextModelKey.current++ }])
      }
      return current.filter((row) => row.id.trim() !== entry.id)
    })
  }

  function batchToggleDiscovered(entries: DiscoveredModel[], enabled: boolean) {
    if (!entries.length) return
    const idSet = new Set(entries.map((entry) => entry.id))
    setModelRows((current) => {
      if (enabled) {
        const existingIds = new Set(current.map((row) => row.id.trim()))
        const additions = entries
          .filter((entry) => !existingIds.has(entry.id))
          .map((entry) => ({ ...entry, key: nextModelKey.current++ }))
        return additions.length ? prunePlaceholderRows([...current, ...additions]) : prunePlaceholderRows(current)
      }
      return current.filter((row) => !idSet.has(row.id.trim()))
    })
  }

  function changeDiscoveredKind(id: string, kind: ModelKind) {
    setCandidateKindOverrides((current) => ({ ...current, [id]: kind }))
    setModelRows((current) =>
      current.map((row) => (row.id.trim() === id ? { ...row, kind } : row)),
    )
    const kindText = modelGroups.find(([value]) => value === kind)?.[1].replace('模型', '') ?? kind
    setCatalogNotice(`已将 ${id} 归类为「${kindText}」`)
  }

  function openCatalogWithFilter(nextFilter: PickerFilter = 'all') {
    setPickerFilter(nextFilter)
    setPickerOpen(true)
  }

  const enabledModelIds = new Set(modelRows.map(({ id }) => id.trim()).filter(Boolean))
  const savedModelIds = new Set(provider?.models ?? [])
  const addedModelCount = [...enabledModelIds].filter((id) => !savedModelIds.has(id)).length
  const removedModelCount = [...savedModelIds].filter((id) => !enabledModelIds.has(id)).length
  const candidateIdSet = new Set(candidates.map((entry) => entry.id))
  const manualOnlyCount = [...enabledModelIds].filter((id) => !candidateIdSet.has(id)).length
  const hasCatalog = candidates.length > 0 && !addressChanged
  const showCatalog = pickerOpen && hasCatalog
  const catalogCountForCurrentKind = effectiveCandidates.filter((entry) => entry.kind === modelKind).length

  return (
    <form
      onSubmit={save}
      className={`api-provider-form${isHttp || embedded ? ' api-provider-form-http' : ''}${embedded ? ' is-embedded' : ''}`}
    >
      <header className={`api-panel-heading${embedded ? ' api-embedded-form-heading' : ''}`}>
        <div className="api-provider-title">
          {embedded ? (
            <h3>平台与模型配置</h3>
          ) : (
            <>
              <h2>{provider?.name ?? (preset ? '添加推荐 API' : '新增平台')}</h2>
              {isHttp && <small>{provider ? 'OpenAI 兼容' : 'OpenAI 兼容平台'}</small>}
            </>
          )}
        </div>
        <div className="api-save-actions row">
          <small className="api-save-status" data-state={saveStatus} role="status">
            {saveMessage}
          </small>
          {provider ? (
            <button
              type="button"
              className="api-button"
              disabled={busy}
              onClick={() => {
                if (
                  !window.confirm(
                    '删除此平台？关联任务仍在历史中时无法删除。',
                  )
                )
                  return
                void perform(async () => {
                  if (await deleteProvider(provider.id)) onCancel()
                })
              }}
            >
              删除平台
            </button>
          ) : (
            <button
              type="button"
              className="api-button"
              disabled={busy}
              onClick={onCancel}
            >
              取消
            </button>
          )}
          <button
            type="submit"
            className="api-button api-button-primary"
            disabled={busy}
          >
            保存
          </button>
        </div>
      </header>

      <div className="api-form-body">
        <section className="api-basic-card">
          <header className="api-basic-heading">
            <h3>基本信息</h3>
            {provider && isHttp && <p className="api-provider-id">平台 ID <code>{provider.id}</code></p>}
          </header>
          <div className="api-provider-fields">
            <label htmlFor={`${formId}-name`}>
              平台名称
              <input
                id={`${formId}-name`}
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={busy}
                required
              />
            </label>
            {isHttp && (
              <label htmlFor={`${formId}-address`}>
                请求地址
                <input
                  id={`${formId}-address`}
                  type="url"
                  value={address}
                  onChange={(event) => {
                    setAddress(event.target.value)
                    setKeyFeedback('')
                  }}
                  disabled={busy}
                  required
                  placeholder="https://api.example.com/v1"
                />
              </label>
            )}
          </div>
          {is6789 && (
            <div className="row between">
              <small>通过邀请链接注册 6789API，已有账号可直接粘贴 Key。</small>
              <button type="button" className="api-button" disabled={busy}
                onClick={() => void api.openExternalUrl('https://www.6789api.top/sign-up?aff=T8qq')}>获取 Key</button>
            </div>
          )}
          {channel && (
            <div className="row between">
              <small>{channel === 'personal' ? '仅限专用视频 Key' : '使用常规 API Key'}，也可在启动前设置 {envKey}。</small>
              {channel === 'standard' && (
                <div className="row">
                  <button type="button" className="api-button" disabled={busy}
                    onClick={() => void api.openExternalUrl('https://api.yanzuai.xyz/sign-up?aff=sn0G')}>获取 Key</button>
                  <button type="button" className="api-button" disabled={busy} onClick={onPersonalVideo}>配置专用视频</button>
                </div>
              )}
            </div>
          )}
          {!provider && (
            <label className="api-credentials">
              API Key（可选）
              <input type="password" aria-label="API Key" autoComplete="off" value={secret}
                onChange={(event) => setSecret(event.target.value)} disabled={busy}
                placeholder="粘贴 API Key，保存后可拉取模型" />
            </label>
          )}
          {provider && isHttp && (
            <div className="api-credentials">
              <div className="api-key-row row between">
                <div className="api-key-summary row">
                  <h4>API Key</h4>
                  <span className="api-key-state" data-configured={provider.hasKey}>
                    {provider.keys.length ? `已配置 ${provider.keys.length} 个` : provider.hasKey ? '使用环境变量' : '未配置'}
                  </span>
                </div>
                <div className="row">
                  <button type="button" className="api-button"
                    disabled={discoveryDisabled}
                    onClick={() => void discover(provider.id, true)}>
                    {verifying ? '验证中…' : '验证连接'}
                  </button>
                  <button type="button" className="api-button" aria-expanded={editingKey}
                    disabled={busy} onClick={() => {
                      setSecret('')
                      setKeyLabel('')
                      setKeyFeedback('')
                      setKeyMenuOpen(false)
                      setEditingKey(!editingKey)
                    }}>
                    {editingKey ? '取消' : '添加 Key'}
                  </button>
                </div>
              </div>
              {provider.keys.length > 0 && (
                <div className="api-key-picker" ref={keyMenuRef}>
                  <button type="button" className="api-key-trigger"
                    aria-haspopup="menu" aria-expanded={keyMenuOpen}
                    title="切换 API Key" disabled={busy}
                    onClick={() => setKeyMenuOpen((open) => !open)}
                    onKeyDown={(event) => { if (event.key === 'Escape') setKeyMenuOpen(false) }}>
                    <span className="api-key-dot" aria-hidden="true" />
                    <span className="api-key-name">{activeKey?.label || '未命名 Key'}</span>
                    <code>{activeKey?.hint}</code>
                    <span className="api-key-caret" aria-hidden="true">▾</span>
                  </button>
                  {keyMenuOpen && (
                    <div className="api-key-menu" role="menu" aria-label="切换 API Key">
                      {provider.keys.map((key) => {
                        const label = key.label || '未命名 Key'
                        return (
                          <div key={key.id} role="none" className="api-key-menu-item" data-active={key.active}>
                            <button type="button" role="menuitemradio" aria-checked={key.active}
                              className="api-key-menu-select" disabled={busy || key.active}
                              onClick={() => activateKey(key.id, label)}>
                              <span className="api-key-check" aria-hidden="true">{key.active ? '✓' : ''}</span>
                              <span className="api-key-name">{label}</span>
                              <code>{key.hint}</code>
                            </button>
                            <button type="button" className="api-button api-key-delete"
                              disabled={busy} aria-label={`删除 ${label}`}
                              onClick={() => removeKey(key.id, label)}>
                              <IconTrash />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              )}
              {editingKey && (
                <div className="api-key-editor">
                  <input className="api-key-label" value={keyLabel} maxLength={40}
                    aria-label="Key 名称" placeholder="名称（可选）" autoComplete="off"
                    onChange={(event) => setKeyLabel(event.target.value)} disabled={busy}
                    onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
                  <input type="password" aria-label="API Key" autoComplete="off" autoFocus value={secret}
                    onChange={(event) => setSecret(event.target.value)} disabled={busy} placeholder="粘贴 API Key"
                    onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault() }} />
                  <button type="button" className="api-button" disabled={busy || !secret.trim() || Boolean(addressChanged)}
                    onClick={() => void perform(saveKey)}>
                    保存 Key
                  </button>
                </div>
              )}
              {addressChanged && <small>请先保存新地址。</small>}
              {!addressChanged && pendingKey && <small>保存新 Key 后可验证连接和拉取模型。</small>}
              {!addressChanged && !editingKey && !provider.keys.length && !provider.hasKey && <small>添加 Key 后可验证连接和拉取模型，可保存多个 Key 随时切换。</small>}
              {keyFeedback && <small className="api-key-feedback" role="status">{keyFeedback}</small>}
            </div>
          )}
        </section>

        <section className="api-models-card">
          <header className="api-model-header">
            <div className="api-model-heading-group">
              <h3>模型列表</h3>
              {hasCatalog ? (
                <div className="api-model-mode-switch" role="group" aria-label="模型管理视图">
                  <button
                    type="button"
                    aria-pressed={!showCatalog}
                    disabled={busy}
                    onClick={() => setPickerOpen(false)}
                  >
                    已启用 <span>{enabledModelIds.size}</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={showCatalog}
                    disabled={busy}
                    onClick={() => setPickerOpen(true)}
                  >
                    平台目录 <span>{candidates.length}</span>
                  </button>
                </div>
              ) : (
                <span className="api-model-total-pill">已启用 {enabledModelIds.size} 个</span>
              )}
            </div>
            {provider && (
              <div className="api-model-header-actions">
                <button
                  type="button"
                  className={`api-button${!hasCatalog ? ' api-button-accent' : ''}`}
                  disabled={discoveryDisabled}
                  onClick={() => void discover(provider.id)}
                >
                  <SettingsIcon name={hasCatalog ? 'refresh' : 'download'} />
                  {discovering ? '拉取中…' : hasCatalog ? '刷新目录' : '拉取模型'}
                </button>
              </div>
            )}
          </header>
          {(provider?.transport === 'codex' || provider?.transport === 'antigravity') && (
            <small>保存后，勾选的聊天模型也可在画布生图节点调用 CLI 内置生图工具。可用性取决于账号和模型，暂不支持视频生成。</small>
          )}
          {modelError && <small className="api-model-error" role="alert">{modelError}</small>}
          {feedback && <small className="api-model-feedback" role="status">{feedback}</small>}

          {showCatalog ? (
            <DiscoveredModelCatalog
              transport={provider?.transport}
              candidates={effectiveCandidates}
              enabledIds={enabledModelIds}
              query={pickerQuery}
              kindFilter={pickerFilter}
              addedCount={addedModelCount}
              removedCount={removedModelCount}
              manualOnlyCount={manualOnlyCount}
              notice={catalogNotice}
              dirty={dirty}
              busy={busy}
              discovering={discovering}
              onQueryChange={(next) => {
                setPickerQuery(next)
                if (catalogNotice) setCatalogNotice('')
              }}
              onKindFilterChange={(next) => {
                setPickerFilter(next)
                if (catalogNotice) setCatalogNotice('')
              }}
              onToggle={(entry, enabled) => {
                if (catalogNotice) setCatalogNotice('')
                toggleDiscoveredModel(entry, enabled)
              }}
              onBatchToggle={(entries, enabled) => {
                if (catalogNotice) setCatalogNotice('')
                batchToggleDiscovered(entries, enabled)
              }}
              onChangeKind={changeDiscoveredKind}
              onSaveAndDone={() => submitSave(true)}
              onViewEnabled={() => setPickerOpen(false)}
            />
          ) : (
            <>
              <div className="api-model-controls row between">
                <div className="api-model-kinds" role="group" aria-label="按模型类型查看">
                  {modelGroups.map(([kind, label]) => (
                    <button key={kind} type="button" aria-pressed={modelKind === kind}
                      onClick={() => setModelKind(kind)}>
                      {label.replace('模型', '')} <span>{modelRows.filter((row) => row.kind === kind && row.id.trim()).length}</span>
                    </button>
                  ))}
                </div>
                <button type="button" className="api-button api-mini-btn" disabled={busy} onClick={() => {
                  focusModelKey.current = nextModelKey.current
                  addRows([{ id: '', kind: modelKind }])
                }}>
                  <SettingsIcon name="plus" /> 添加模型
                </button>
              </div>
              <div className="api-model-list" role="group" aria-label={modelLabel}>
                {visibleModels.length === 0 && (
                  <div className="api-model-empty-box">
                    <p className="api-model-empty">
                      暂无{modelLabel}
                      {hasCatalog && catalogCountForCurrentKind > 0
                        ? `，平台目录中有 ${catalogCountForCurrentKind} 个可选`
                        : ''}
                    </p>
                    {provider && !addressChanged && (
                      <div className="api-model-empty-actions">
                        {hasCatalog ? (
                          <button type="button" className="api-button api-button-accent" disabled={busy}
                            onClick={() => openCatalogWithFilter(catalogCountForCurrentKind > 0 ? modelKind : 'all')}>
                            <SettingsIcon name="list" />
                            {catalogCountForCurrentKind > 0
                              ? `挑选${modelLabel} (${catalogCountForCurrentKind})`
                              : `浏览平台目录 (${candidates.length})`}
                          </button>
                        ) : (
                          <button type="button" className="api-button api-button-accent" disabled={discoveryDisabled}
                            onClick={() => void discover(provider.id)}>
                            <SettingsIcon name="download" /> 拉取平台模型
                          </button>
                        )}
                        <button type="button" className="api-button" disabled={busy} onClick={() => {
                          focusModelKey.current = nextModelKey.current
                          addRows([{ id: '', kind: modelKind }])
                        }}>
                          <SettingsIcon name="plus" /> 手动输入 ID
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {visibleModels.map((row, index) => (
                  <div className="api-model-row" key={row.key}>
                    <input
                      aria-label={`${modelLabel} ${index + 1} 的模型 ID`}
                      placeholder="输入模型 ID"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      value={editingModelKey === row.key ? row.id : modelDisplayName(provider?.transport, row.id)}
                      title={row.id}
                      onFocus={() => setEditingModelKey(row.key)}
                      onBlur={() => setEditingModelKey(null)}
                      ref={(input) => {
                        if (input && focusModelKey.current === row.key) {
                          focusModelKey.current = null
                          input.focus()
                        }
                      }}
                      disabled={busy}
                      onChange={(event) => editRow(row.key, { id: event.target.value })}
                    />
                    <select className="api-inline-kind-select" aria-label={`${row.id || modelLabel}的模型类型`} value={row.kind} disabled={busy}
                      onChange={(event) => {
                        const kind = event.target.value as ModelKind
                        focusModelKey.current = row.key
                        editRow(row.key, { kind })
                        setModelKind(kind)
                      }}>
                      {modelGroups.map(([value, text]) => <option key={value} value={value}>{text.replace('模型', '')}</option>)}
                    </select>
                    <button type="button" className="api-button api-icon-button" aria-label={`删除 ${row.id || modelLabel}`} disabled={busy}
                      onClick={() => setModelRows((current) => current.filter(({ key }) => key !== row.key))}>
                      <IconTrash />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </form>
  )
}
