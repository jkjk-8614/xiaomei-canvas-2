import { useEffect, useState, type ReactNode } from 'react'
import { discover } from './mediaModels'
import { IconRefresh } from '../../../components/NavIcons'
import { mediaServiceOptions, providerChannel, type MediaModel, type MediaOperation } from '../../../providerCapabilities'
import { useWorkbench } from '../../../store'
import type { Provider } from '../../../types'
import type { Service } from './dub'

export function MediaService({ operation, value, change, children }: {
  operation: MediaOperation; value?: Service; change: (service: Service, model?: MediaModel) => void
  children?: (model?: MediaModel) => ReactNode
}) {
  const all = useWorkbench(s => s.providers)
  const [refresh, setRefresh] = useState(0)
  const [result, setResult] = useState<{ operation: MediaOperation; all: Provider[]; catalogs: Map<string,MediaModel[]>; failed: string[]; pending: number }>()
  useEffect(() => {
    let active = true
    const sources = all.filter(p => providerChannel(p.transport) === 'api' && p.hasKey)
    const catalogs = new Map<string, MediaModel[]>()
    const failed: string[] = []
    const publish = () => {
      if (active) setResult({ operation, all, catalogs: new Map(catalogs), failed: [...failed], pending: sources.length - catalogs.size - failed.length })
    }
    publish()
    for (const p of sources) {
      discover(p, operation, refresh > 0).then(models => catalogs.set(p.id, models), () => failed.push(p.name)).finally(publish)
    }
    return () => { active = false }
  }, [all, operation, refresh])
  const state = result?.operation === operation && result.all === all ? result : undefined
  const providers = mediaServiceOptions(all, operation, state?.catalogs ?? new Map())
  const current = providers.find(p => p.id === value?.providerId)
  const selected = current?.options.find(m => m.id === value?.model)
  const loading = !state || state.pending > 0
  const empty = operation === 'depthApi' ? '没有兼容的整片深度接口，请选择本地自动生成。'
    : operation === 'dubbing' ? '没有兼容的整片配音接口，请切换至台词合成。' : '没有找到兼容模型，请检查平台密钥或刷新。'
  const modelLabel = operation === 'speech' ? '配音模型' : operation === 'transcribe' ? '转写模型' : operation === 'depthApi' ? '深度模型' : '整片配音模型'
  return <>
    <div className="vc-grid">
      <label>API 平台<select value={current?.id ?? ''} disabled={!providers.length}
        onChange={e => change({ providerId: e.target.value, model: '' })}>
        <option value="">{loading && !providers.length ? '查询中…' : '选择平台'}</option>
        {providers.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select></label>
      <label>{modelLabel}
        <select aria-label={modelLabel} value={selected?.id ?? ''} title={selected?.id} disabled={!current} onChange={e => {
          const model = current?.options.find(m => m.id === e.target.value)
          change({ providerId: current?.id, model: model?.id }, model)
        }}>
          <option value="">选择模型</option>
          {current?.options.map(m => <option key={m.id} value={m.id}>{m.id}{m.chinese ? ' · 中文' : ''}</option>)}
        </select>
      </label>
    </div>
    <div className="vc-meta-bar">
      <small>{loading ? '正在查询可用模型…' : value?.model && !selected ? '原模型不可用，请重新选择。' : !providers.length ? empty :
        state.failed.length ? state.failed.join('、') + ' 查询失败，请刷新后再试' : '已匹配 ' + providers.length + ' 个平台'}</small>
      <button type="button" className="vc-ghost-btn" disabled={loading} onClick={() => setRefresh(n => n+1)}>
        <IconRefresh size={12} />刷新
      </button>
    </div>
    {children?.(selected)}
  </>
}
