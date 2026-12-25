import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { CanvasPromptQuickPanel } from '../src/views/canvas/CanvasExtraPanels.tsx'
import { CanvasChatPromptLibrary } from '../src/views/canvas/chat/CanvasChatPromptLibrary.tsx'

const root = createRoot(document.getElementById('root'))
root.render(createElement(CanvasPromptQuickPanel, { onClose() {}, onInsertPromptNode() {} }))
window.showChat = () => root.render(createElement(CanvasChatPromptLibrary, { current: '', onApply() {} }))
