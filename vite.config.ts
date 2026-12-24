import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'canvas-panels', test: /views[\\/]Canvas(Chat|Codex|Bot|Extra|Toolbar|Workflow|Asset)/ },
            { name: 'canvas-specialists', test: /views[\\/]Canvas(Advanced|Batch|Clone|Guard|Expert|Storyboard|Reverse|Fusion)/ },
            { name: 'canvas-editors', test: /views[\\/](Canvas(Image|Long|Sketch|Comparison|Video|Comfy|Upload|Layer)|Layer|layer)/ },
          ],
        },
      },
    },
  },
  clearScreen: false,
  optimizeDeps: {
    entries: ['index.html'],
  },
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ['**/ComfyUI/**', '**/src-tauri/**'],
    },
  },
})
