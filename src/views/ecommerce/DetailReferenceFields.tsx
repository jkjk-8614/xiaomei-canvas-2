import type { DetailScreen } from './detailPlanner'
import type { ReferenceStudy } from './detailReferences'

export function DetailReferenceFields({ screen, studies, paths, change, disabled }: {
  screen: DetailScreen
  studies: ReferenceStudy[]
  paths: string[]
  change: (patch: Partial<DetailScreen>) => void
  disabled: boolean
}) {
  if (screen.reference === undefined) return null
  const current = studies.find(x => x.path === screen.reference)
  const missing = screen.reference && !paths.includes(screen.reference)
  return (
    <div style={{ gridColumn: '1 / -1', display: 'grid', gap: '0.4rem', minWidth: 0 }}>
      <label className="field">
        <span>本屏参考图</span>
        <select disabled={disabled} value={screen.reference ?? ''}
          onChange={e => change({ reference: e.target.value || null, arrangement: '',
            textPosition: studies.find(x => x.path === e.target.value)?.textPosition ?? screen.textPosition })}>
          <option value="">仅用全组风格</option>
          {missing && <option value={screen.reference!} disabled>参考图已断开，请换绑</option>}
          {paths.map((path, i) => {
            const ready = studies.some(x => x.path === path)
            return <option key={i} value={path} disabled={!ready}>
              {i + 1} · {path.split(/[\\/]/).pop()?.split('?')[0]}{ready ? '' : '（需重新策划）'}
            </option>
          })}
        </select>
      </label>
      <label className="field">
        <span>本屏构图（优先于参考布局）</span>
        <input disabled={disabled} value={screen.arrangement ?? ''}
          placeholder={current?.composition || '使用所选版式'}
          onChange={e => change({ arrangement: e.target.value })} />
      </label>
      <details>
        <summary>查看全组风格与本屏分析</summary>
        <small>{screen.art} {screen.studio}</small>
        {current && <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {[current.composition, current.lighting, current.palette, current.typography].join('\n')}
        </div>}
      </details>
    </div>
  )
}
