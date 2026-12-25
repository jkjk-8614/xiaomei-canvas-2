import { type AdvancedData } from './advancedTypes'

export function retouchSourcePaths(data: AdvancedData) {
  const connected = data.connected?.image
  return data.retouchInputs ?? (connected?.length ? connected : data.slotPaths?.image ?? [])
}
