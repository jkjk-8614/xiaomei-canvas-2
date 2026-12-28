import { create } from 'zustand'
import { api } from '../../../api'

export const useVideoTools = create<{
  installing: boolean
  percent: number
  revision: number
  error: string
  install: () => Promise<void>
}>((set, get) => ({
  installing: false,
  percent: 0,
  revision: 0,
  error: '',
  async install() {
    if (get().installing) return
    set({ installing: true, error: '', percent: 0 })
    try {
      await api.installVideoTools(percent => set({ percent }))
      set({ installing: false, revision: get().revision + 1 })
    } catch (error) {
      set({ installing: false, error: error instanceof Error ? error.message : String(error) })
    }
  },
}))
