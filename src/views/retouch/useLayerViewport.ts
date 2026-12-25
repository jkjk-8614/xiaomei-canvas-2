import { layerMedia as media, type LayerColorAdjustments, type LayerPlane } from '../../api'
import { measure } from './layerBounds'
import { countActiveAdjustments, hasColorAdjustments, normalizeAdjustments } from './layerRenderUtils'
import type { useLayerWorkspaceState } from './useLayerWorkspaceState'

interface Inputs {
  layerWorkspaceState: ReturnType<typeof useLayerWorkspaceState>
}

export function useLayerViewport({ layerWorkspaceState }: Inputs) {
  const {
    images, size, current, modify, run, persist, layers, pushToast, patch, setRenaming, menu, setMenu,
    busy, groupSelection, movable, undo, removeTargets,
  } = layerWorkspaceState

  function transformScale(p: LayerPlane, value: number): Partial<LayerPlane> {
    const image = images.get(media(p))
    if (!image || p.textData) return { scale: value }
    const [x, y, w, h] = measure(image)
    const dx = ((x + w / 2) / image.naturalWidth - 0.5) * size[0] * (p.scale - value)
    const dy = ((y + h / 2) / image.naturalHeight - 0.5) * size[1] * (p.scale - value)
    const angle = (p.rotation * Math.PI) / 180
    return {
      scale: value,
      x: Math.round(p.x + dx * Math.cos(angle) - dy * Math.sin(angle)),
      y: Math.round(p.y + dx * Math.sin(angle) + dy * Math.cos(angle)),
    }
  }

  function origin(axis: 'x' | 'y') {
    if (!current) return 0
    const img = images.get(media(current))
    if (!img) return 0
    const [x, y, w, h] = measure(img)
    const a = (current.rotation * Math.PI) / 180
    const sx = size[0] / img.naturalWidth
    const sy = size[1] / img.naturalHeight
    const dx = ((x + w / 2) * sx - size[0] / 2) * current.scale
    const dy = ((y + h / 2) * sy - size[1] / 2) * current.scale
    const cos = Math.cos(a)
    const sin = Math.sin(a)
    return Math.round(
      axis === 'x'
        ? size[0] / 2 + dx * cos - dy * sin - (current.scale * (Math.abs(cos) * w * sx + Math.abs(sin) * h * sy)) / 2
        : size[1] / 2 + dx * sin + dy * cos - (current.scale * (Math.abs(sin) * w * sx + Math.abs(cos) * h * sy)) / 2,
    )
  }

  function center(axis: 'x' | 'y') {
    modify(item => {
      const img = images.get(media(item))
      if (!img) return { [axis]: 0 }
      const [x, y, w, h] = measure(img)
      const dx = ((x + w / 2) / img.naturalWidth - 0.5) * size[0] * item.scale
      const dy = ((y + h / 2) / img.naturalHeight - 0.5) * size[1] * item.scale
      const a = (item.rotation * Math.PI) / 180
      return {
        [axis]: Math.round(axis === 'x' ? dy * Math.sin(a) - dx * Math.cos(a) : -dx * Math.sin(a) - dy * Math.cos(a)),
      }
    })
  }

  function syncCanvas() {
    void run('正在同步画布…', async () => {
      await persist(layers, true)
      pushToast({ title: '已更新节点合成图', body: '', tone: 'success' })
    })
  }

  function renameLayer(name: string) {
    if (current && name.trim() && name.trim() !== current.name) {
      patch(current.uid, { name: name.trim() })
    }
    setRenaming('')
  }

  const updateAdjustment = (field: keyof LayerColorAdjustments, value: number, committed: boolean) => {
    modify(
      p => {
        const next = { ...normalizeAdjustments(p.adjustments), [field]: value }
        return { adjustments: hasColorAdjustments(next) ? next : undefined }
      },
      committed,
    )
  }

  const index = current ? layers.indexOf(current) : -1
  const currentAdj = normalizeAdjustments(current?.adjustments)
  const activeAdjCount = countActiveAdjustments(current?.adjustments)
  const toggleMenu = (next: typeof menu) => setMenu(menu === next ? undefined : next)

  const handleKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation()
    if (
      busy ||
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    ) {
      return
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'g') {
      e.preventDefault()
      groupSelection(e.shiftKey)
    }
    if (e.key.startsWith('Arrow') && movable.length && !menu) {
      e.preventDefault()
      const step = e.shiftKey ? 10 : 1
      modify(p => ({
        x: p.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0),
        y: p.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0),
      }))
    }
    if (e.ctrlKey && ['z', 'y'].includes(e.key.toLowerCase())) {
      e.preventDefault()
      undo(e.shiftKey || e.key === 'y')
    }
    if (e.ctrlKey && e.key.toLowerCase() === 's') {
      e.preventDefault()
      syncCanvas()
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      removeTargets()
    }
  }

  return {
    handleKeyDown, toggleMenu, syncCanvas, renameLayer, index, center, origin, transformScale,
    activeAdjCount, currentAdj, updateAdjustment,
  }
}
