import { useState } from 'react'
import { type Node } from '@xyflow/react'

export function useStableNodes(nodes: Node[], same: (a: Node, b: Node) => boolean): Node[] {
  const [stable, setStable] = useState(nodes)
  const unchanged = stable === nodes
    || (stable.length === nodes.length && stable.every((item, index) => item === nodes[index] || same(item, nodes[index])))
  if (!unchanged) {
    setStable(nodes)
    return nodes
  }
  return stable
}

export function sameContentNode(a: Node, b: Node): boolean {
  return a.id === b.id && a.type === b.type && a.data === b.data && a.parentId === b.parentId && a.hidden === b.hidden
}

export function sameStructuralNode(a: Node, b: Node): boolean {
  return sameContentNode(a, b)
    && a.width === b.width
    && a.height === b.height
    && a.style === b.style
    && a.className === b.className
}
