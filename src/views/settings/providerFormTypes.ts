import { type DiscoveredModel } from '../../types'

export function normalizedAddress(address: string) {
  return address.trim().toLowerCase().replace(/\/+$/, '').replace(/\/v1$/, '')
}

export type ModelKind = DiscoveredModel['kind']
export type ModelRow = DiscoveredModel & { key: number }
export type ProviderFormHandle = { hasUnsavedChanges: boolean }
