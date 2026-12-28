import { canvasVideoOptions, resolveVideoResolution } from './canvasVideoOptions'
import { canvasFileKind } from '../graph/canvasNodePorts'
import type { StorageChoice } from './videoModel'
import type { useCanvasVideoNodeState } from './useCanvasVideoNodeState'
import type { CanvasVideoNode } from './CanvasVideoNode'

type SourceProps = Parameters<typeof CanvasVideoNode>[0]

interface Inputs {
  canvasVideoNodeState: ReturnType<typeof useCanvasVideoNodeState>
  data: SourceProps['data']
}

export function useVideoMedia({ canvasVideoNodeState, data }: Inputs) {
  const {
    savedKeyframes, patch, selectedMode, caps, saved, reference, active, model, duration, resolution,
    referencePicker,
  } = canvasVideoNodeState

  function setFrame(index: number, path: string) {
    const next = [savedKeyframes[0] || '', savedKeyframes[1] || '']
    next[data.videoFramesReversed ? 1 - index : index] = path
    patch({ videoKeyframes: next })
  }

  function pickMedia() {
    const multi = selectedMode !== 'image'
    const onlyImages = selectedMode === 'image' || (caps.maxVideos === 0 && caps.maxAudio === 0)
    const kind = onlyImages ? 'image' : 'media'
    const limit = multi ? (onlyImages ? caps.maxImages : caps.maxTotalReferences) : 1
    const current = multi
      ? (kind === 'image' ? saved.filter((path) => canvasFileKind(path) === 'image') : saved)
      : reference && saved.includes(reference) ? [reference] : []
    data.pickCanvasImages?.(current, limit, (paths) => {
      const next = multi
        ? (kind === 'image' ? [...saved.filter((path) => canvasFileKind(path) !== 'image'), ...paths] : paths)
        : [...saved.filter((path) => canvasFileKind(path) !== kind), ...paths]
      const nextMode = selectedMode === 'text' && paths.length > 0
        ? (caps.modes.includes('auto') ? 'auto' : caps.modes.includes('image') ? 'image' : selectedMode)
        : selectedMode
      const nextCaps = canvasVideoOptions(active, model, duration, nextMode).caps
      patch({
        videoMode: nextMode,
        videoResolution: resolveVideoResolution(nextCaps, resolution),
        videoReference: null,
        videoReferences: [...new Set(next)],
      })
    }, kind)
  }

  function removeReference(path: string, button: HTMLButtonElement) {
    const next = button.closest('li')?.nextElementSibling?.querySelector<HTMLButtonElement>('.canvas-video-reference-remove')
    const focus = next ?? referencePicker.current
    focus?.focus({ preventScroll: true })
    patch({ videoReference: null, videoReferences: saved.filter(item => item !== path),
      imageOrder: data.imageOrder?.filter(item => item !== path),
      ...(data.connected.image?.includes(path) && { excludedLinkedPaths: [...(data.excludedLinkedPaths ?? []), path] }),
    })
  }

  function applyStorageChoice(value: StorageChoice) {
    patch({
      videoUploadToMediaStorage: value === 'saved',
      videoReferenceSource: value === 'temp6789' || value === 'publicUrl' ? value : 'auto',
    })
  }

  return { setFrame, removeReference, pickMedia, applyStorageChoice }
}
