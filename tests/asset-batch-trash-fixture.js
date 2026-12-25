import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { AssetsView } from '../src/views/assets/AssetsView.tsx'
import { useWorkbench } from '../src/store.ts'

useWorkbench.setState({
  assets: ['a', 'b', 'c', 'd'].map(id => ({
    id, name: id + '.png', path: id + '.png', folder: '', size: 10,
    width: 10, height: 10, importedAt: 1, updatedAt: 1, deletedAt: null,
  })),
  scanAssets: async () => {},
  trashAsset: async id => useWorkbench.setState(state => ({
    assets: state.assets.map(asset => asset.id === id ? { ...asset, deletedAt: 2 } : asset),
  })),
})
createRoot(document.getElementById('root')).render(createElement(AssetsView))
