import * as react from 'react'
import * as dom from 'react-dom/client'
import { ReactFlowProvider } from '@xyflow/react'
import { api } from '../src/api.ts'
import { useWorkbench } from '../src/store.ts'
import { CanvasVideoNode } from '../src/views/canvas/video/CanvasVideoNode.tsx'
import { planVideoFrameInputs } from '../src/views/canvas/graph/canvasGraph.ts'
import '../src/theme.css'
import '../src/App.css'
import '../src/index.css'
import '../src/views/canvas/CanvasEditor.css'

window.fixture = { api, react, dom, useWorkbench, ReactFlowProvider, CanvasVideoNode, planVideoFrameInputs }
