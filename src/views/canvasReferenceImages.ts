export function resolveOrderedReferenceImages(
  linkedImagePaths?: string[] | null,
  referencePaths?: string[] | null,
  imageOrder?: string[] | null,
  excludedLinkedPaths?: string[] | null,
  defaultOrder: 'linked-first' | 'selected-first' = 'linked-first',
): string[] {
  const excluded = new Set(excludedLinkedPaths)
  const selected = new Set((referencePaths ?? []).map(path => path.trim()).filter(Boolean))
  const linked = (linkedImagePaths ?? []).map(path => path.trim()).filter(path => path && (!excluded.has(path) || selected.has(path)))
  const active = new Set(defaultOrder === 'selected-first' ? [...selected, ...linked] : [...linked, ...selected])
  const ordered = (imageOrder ?? []).map(path => path.trim()).filter(path => active.delete(path))
  return [...ordered, ...active]
}

export function moveReferenceImage(images: string[], fromIndex: number, toIndex: number): string[] {
  const next = [...images]
  const [moved] = next.splice(fromIndex, 1)
  next.splice(toIndex, 0, moved)
  return next
}
