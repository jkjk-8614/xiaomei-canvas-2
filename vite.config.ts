import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        strictExecutionOrder: true,
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { entriesAware: true, name: 'canvas-flow', test: /node_modules[\\/](@xyflow|d3-[\w-]+)[\\/]/ },
            { entriesAware: true, name: 'canvas-stage', test: /views[\\/]canvas[\\/]stage[\\/](?!editorSaves)/ },
            { entriesAware: true, name: 'canvas-video', test: /views[\\/]canvas[\\/]video[\\/](?!storyboard[\\/]|canvasStoryboardModel)/ },
            { entriesAware: true, name: 'canvas-panels', test: /views[\\/](?:[\w-]+[\\/])+(?:Canvas(Chat|Codex|Bot|Extra|Toolbar|Workflow|Asset)|useCanvas(?:Bot|Codex)|useBotActions|botProfiles|codexSession)/ },
            { entriesAware: true, name: 'canvas-specialists', test: /views[\\/](?:[\w-]+[\\/])+(?:Canvas(Advanced|Batch|Clone|Guard|Expert|Storyboard|Reverse|Fusion)|useBatch(?:Tool|Generation|Items)|use(?:Canvas)?Storyboard|BatchFontPicker|FontDialog|FontPickerIcons|BatchTool|BatchLoopTool|BatchFields|ImageOperation|ColorTool|TimelineTool|ExpertTool|RetouchPresetEditor|AdvancedFields)/ },
            { entriesAware: true, name: 'canvas-editors', test: /views[\\/](?:[\w-]+[\\/])+(Canvas(Image|Long|Sketch|Comparison|Video|Comfy|Upload|Layer)|useLayer|useCanvasVideoNode|useVideo(?:Media|Prompt|Submission)|videoBreakdownModel|portrait[\\/]|Layer|layer)/ },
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
