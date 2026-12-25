import type { Edge, Node } from '@xyflow/react'

// Only a newly added link can restore images previously removed from the composer.
export function restoreLinkedReferences(
  nodes: Node[], added: Edge[], imagesFor: (edge: Edge, target: Node) => string[],
): Node[] {
  let changed = false
  const next = nodes.map(node => {
    const excluded = node.data.excludedLinkedPaths
    if (!Array.isArray(excluded) || !excluded.length) return node
    const restored = new Set(added.filter(edge => edge.target === node.id)
      .flatMap(edge => imagesFor(edge, node)).map(path => path.trim()))
    const remaining = excluded.filter(path => !restored.has(path))
    if (remaining.length === excluded.length) return node
    changed = true
    return { ...node, data: { ...node.data, excludedLinkedPaths: remaining } }
  })
  return changed ? next : nodes
}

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
