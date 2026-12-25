import type { Provider } from '../../../types'
import { type Edge, type Node, type XYPosition, type ReactFlowInstance } from '@xyflow/react'
import { type CanvasLayerSource } from '../../../api'
import { type CanvasGraph } from '../graph/canvasGraph'
import { type RefObject, type Dispatch, type SetStateAction } from 'react'
import { type Toast } from '../../../store'

import type { PickerConnection } from '../graph/selectionGeometry'

export interface StagePicker {
  position: XYPosition
  anchored: boolean
  anchor?: XYPosition
  connection?: PickerConnection
  connections?: PickerConnection[]
}

export interface StageBindings {
  setPicker: Dispatch<SetStateAction<StagePicker | null>>
  graphRef: RefObject<CanvasGraph>
  setNodes: Dispatch<SetStateAction<Node[]>>
  setEdges: Dispatch<SetStateAction<Edge[]>>
  chatStreamBuffersRef: RefObject<Map<string, { nodeId: string; rawContent: string; explicitReasoning: string; rafId?: number; }>>
  patchNodeData: (id: string, patch: Record<string, unknown> | ((data: Node["data"]) => Node["data"]), undoable?: boolean) => void
  pushToast: (toast: Omit<Toast, "id">) => void
  imageProviders: Provider[]
  recordEdit: (key?: string) => void
  runningNodePromises: RefObject<Map<string, Promise<boolean>>>
  providers: Provider[]
  runningNodes: RefObject<Set<string>>
  activeCodexRun: RefObject<{ done: Set<string>; targets: Set<string>; signal: AbortSignal; } | null>
  refreshTasks: () => Promise<void>
  reactFlow: ReactFlowInstance<Node, Edge>
  stageRef: RefObject<HTMLDivElement | null>
  addCanvasFiles: (paths: string[], position: XYPosition, options?: {
    replaceId?: string
    groupId?: string
    labels?: string[]
    groupUploads?: boolean
    center?: boolean
    firstId?: string
    alignedSize?: { width: number; height: number }
  }) => void
  setLayerDialog: Dispatch<SetStateAction<{ source: CanvasLayerSource; jobId?: string; nodeId?: string; } | undefined>>
}

export interface CanvasStageProps {
  canvas: import('../../../types').CanvasProject
  initialGraph: CanvasGraph
  visible: boolean
  onBack: (pendingSave?: Promise<void>) => void
}
