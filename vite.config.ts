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
            { name: 'canvas-panels', test: /views[\\/](?:[\w-]+[\\/])+(?:Canvas(Chat|Codex|Bot|Extra|Toolbar|Workflow|Asset)|useCanvas(?:Bot|Codex)|useBotActions|botProfiles|codexSession)/ },
            { name: 'canvas-specialists', test: /views[\\/](?:[\w-]+[\\/])+(?:Canvas(Advanced|Batch|Clone|Guard|Expert|Storyboard|Reverse|Fusion)|useBatch(?:Tool|Generation|Items)|use(?:Canvas)?Storyboard|storyboard[\\/]|BatchFontPicker|FontDialog|FontPickerIcons|BatchTool|BatchLoopTool|BatchFields|ImageOperation|ColorTool|TimelineTool|ExpertTool|RetouchPresetEditor|AdvancedFields)/ },
            { name: 'canvas-editors', test: /views[\\/](?:[\w-]+[\\/])+(Canvas(Image|Long|Sketch|Comparison|Video|Comfy|Upload|Layer)|useLayer|useCanvasVideoNode|useVideo(?:Media|Prompt|Submission)|videoBreakdownModel|Layer|layer)/ },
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
