import { groupProvidersByChannel, providerDisplayName } from '../providerCapabilities'
import type { Provider } from '../types'

export function ProviderSelectOptions({
  providers,
  renderLabel,
}: {
  providers: readonly Provider[]
  renderLabel?: (provider: Provider) => string
}) {
  const groups = groupProvidersByChannel(providers)
  const labelOf = renderLabel ?? providerDisplayName
  if (groups.length <= 1) {
    const list = groups[0]?.providers ?? providers
    return (
      <>
        {list.map((provider) => (
          <option key={provider.id} value={provider.id}>
            {labelOf(provider)}
          </option>
        ))}
      </>
    )
  }
  return (
    <>
      {groups.map((group) => (
        <optgroup key={group.channel} label={group.label}>
          {group.providers.map((provider) => (
            <option key={provider.id} value={provider.id}>
              {labelOf(provider)}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  )
}
