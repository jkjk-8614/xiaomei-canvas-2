import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { Node } from '@xyflow/react'
import type { Task } from '../../../types'
import { api } from '../../../api'
import { useWorkbench } from '../../../store'
import { imageOwners, imageSources, protectNodes, uniqueImageMatches, type Protection } from '../graph/imageProtection'
import { protectImports } from '../media/protectImports'

export function useImageProtection(nodes: Node[], tasks: Map<string, Task>, setNodes: Dispatch<SetStateAction<Node[]>>, recordEdit: () => void) {
  const [copies, setCopies] = useState(() => new Map<string, Protection>())
  const [busy, setBusy] = useState(false)
  const owners = useMemo(() => imageOwners(tasks), [tasks])
  const sources = useMemo(() => imageSources(nodes, tasks, owners), [nodes, tasks, owners])

  const pending = useRef(new Set<string>())
  const pushToast = useWorkbench(state => state.pushToast)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return

    const items = [...sources.values()].filter(({ path, taskId }) => {
      const known = copies.get(path)
      return !pending.current.has(path) && (!known || (known.copy.error && known.source.taskId !== taskId))
    })
    // Save the submitted text even when the disk is full or a file is already missing.
    if (protectNodes(nodes, tasks, copies) !== nodes) {
      setNodes(current => protectNodes(current, tasks, copies))
    }
    if (!items.length) return
    for (const item of items) pending.current.add(item.path)
    void api.protectCanvasImages(items).then(results => {
      if (!mounted.current) return
      for (const item of items) pending.current.delete(item.path)
      setCopies(previous => {
        const next = new Map(previous)
        items.forEach((source, i) => next.set(source.path, { source, copy: results[i] }))
        return next
      })
    }).catch(error => {
      if (!mounted.current) return
      for (const item of items) pending.current.delete(item.path)
      setCopies(previous => {
        const next = new Map(previous)
        for (const source of items) next.set(source.path, { source, copy: { error: String(error) } })
        return next
      })
    })
  }, [nodes, tasks, setNodes, sources, copies])

  const failed = [...sources.keys()].filter(path => copies.get(path)?.copy.error)
  const missing = failed.filter(path => copies.get(path)?.copy.missing)
  function retry() {
    const next = new Map(copies)
    for (const path of failed) next.delete(path)
    setCopies(next)
  }
  async function relink() {
    setBusy(true)
    try {
      const selected = await api.pickImageFiles(true)
      if (!selected.length || !mounted.current) return
      const matches = uniqueImageMatches(missing, selected)
      if (!matches.size) throw new Error('请选择与缺失图片同名的文件，重名文件需单独更换。')
      const paths = await protectImports([...matches.values()])
      if (!mounted.current) return
      const linked = new Map([...matches.keys()].map((path, i) => [path, { source: { path }, copy: { path: paths[i] } }]))
      recordEdit()
      setNodes(current => protectNodes(current, tasks, linked))
    } catch (error) {
      pushToast({ title: '未能重新关联图片', body: String(error), tone: 'error' })
    } finally {
      setBusy(false)
    }
  }
  return { failed, missing, busy, retry, relink, reason: copies.get(failed[0])?.copy.error }
}
