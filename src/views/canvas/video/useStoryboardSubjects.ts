import { api } from '../../../api'
import type { useCanvasStoryboardState } from './useCanvasStoryboardState'
import type { CanvasStoryboard } from './CanvasStoryboard'
import * as M from './canvasStoryboardModel'

type SourceProps = Parameters<typeof CanvasStoryboard>[0]

interface Inputs {
  canvasStoryboardState: ReturnType<typeof useCanvasStoryboardState>
  data: SourceProps['data']
}

export function useStoryboardSubjects({ canvasStoryboardState, data }: Inputs) {
  const { update, d, product, s, mode, save, modes, c, selectedIds } = canvasStoryboardState

  const setSettings = (values: Partial<M.StoryboardModeSettings>) => update({ settings: { ...d.settings, ...values } })

  function addSubject(paths: string[]) {
    const sub = M.createStoryboardSubject((product ? '商品' : '主角') + (s.subjects.length + 1), mode, paths)
    save({
      subjects: [...s.subjects, sub],
      modes: Object.fromEntries(M.STORYBOARD_MODES.map(({ id: key }) => [key, {
        ...modes[key],
        items: modes[key].items.map(i => ({ ...i, subjectIds: [...i.subjectIds, sub.id] })),
      }])) as M.StoryboardState['modes'],
    })
  }

  function removeSubjectImage(path: string) {
    const nextSubjects = s.subjects
      .map(sub => ({ ...sub, imagePaths: sub.imagePaths.filter(p => p !== path) }))
      .filter(sub => sub.imagePaths.length > 0 || Boolean(sub.description?.trim()))
    save({ subjects: nextSubjects })
  }

  async function pickLocalFiles(onPicked: (files: string[]) => void) {
    try {
      const files = await api.pickImageFiles(true)
      if (files.length) onPicked(files)
    } catch (e) {
      c.setError(String(e))
    }
  }

  function addSubjectFromLocal() {
    void pickLocalFiles(files => {
      if (s.subjects.length === 0) {
        addSubject(files)
      } else {
        const first = s.subjects[0]
        const nextPaths = [...new Set([...first.imagePaths, ...files])]
        save({ subjects: s.subjects.map((sub, idx) => idx === 0 ? { ...sub, imagePaths: nextPaths } : sub) })
      }
    })
  }

  function addSubjectFromCanvas() {
    const current = s.subjects[0]?.imagePaths ?? []
    data.pickCanvasImages?.(current, 20, result => {
      if (!result.length && s.subjects.length === 0) return
      if (s.subjects.length === 0) {
        addSubject(result)
      } else {
        const nextSubjects = s.subjects
          .map((sub, idx) => idx === 0 ? { ...sub, imagePaths: result } : sub)
          .filter(sub => sub.imagePaths.length > 0 || Boolean(sub.description?.trim()))
        save({ subjects: nextSubjects })
      }
    })
  }

  function clearSelection() {
    if (!selectedIds.length) return
    update({ items: d.items.map(i => i.selected ? { ...i, selected: false } : i) }, false)
  }

  return {
    setSettings, addSubjectFromLocal, addSubjectFromCanvas, removeSubjectImage, pickLocalFiles,
    addSubject, clearSelection,
  }
}
