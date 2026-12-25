import { useEffect } from 'react'
import { useWorkbench } from '../../store'

export function useAssetRefreshOnFocus() {
  const refreshAssets = useWorkbench((state) => state.refreshAssets)
  useEffect(() => {
    const refresh = () => void refreshAssets()
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refreshAssets])
}
