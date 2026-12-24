import * as react from 'react'
import * as dom from 'react-dom/client'
import {CanvasImageCrop} from '../src/views/CanvasImageCrop.tsx'
import {CanvasLogs} from '../src/views/CanvasToolbarPanels.tsx'
import {useWorkbench} from '../src/store.ts'
import {api} from '../src/api.ts'
import {ReactFlowProvider} from '@xyflow/react'
import {CanvasZoomImage} from '../src/views/CanvasZoomImage.tsx'
import '../src/theme.css'
import '../src/App.css'
import '../src/index.css'
import '../src/views/CanvasEditor.css'

window.fixture={api,react,dom,useWorkbench,CanvasImageCrop,CanvasLogs,ReactFlowProvider,CanvasZoomImage}
