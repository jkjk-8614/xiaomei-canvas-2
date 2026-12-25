import * as react from 'react'
import * as dom from 'react-dom/client'
import {CanvasImageCrop} from '../src/views/canvas/images/CanvasImageCrop.tsx'
import {CanvasLogs} from '../src/views/canvas/CanvasToolbarPanels.tsx'
import {useWorkbench} from '../src/store.ts'
import {api} from '../src/api.ts'
import {ReactFlowProvider} from '@xyflow/react'
import {CanvasZoomImage} from '../src/views/canvas/images/CanvasZoomImage.tsx'
import '../src/theme.css'
import '../src/App.css'
import '../src/index.css'
import '../src/views/canvas/CanvasEditor.css'

window.fixture={api,react,dom,useWorkbench,CanvasImageCrop,CanvasLogs,ReactFlowProvider,CanvasZoomImage}
