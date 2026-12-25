import { useRef, useState } from 'react'
import { type Node, type XYPosition } from '@xyflow/react'
import { type EdgePolyline } from '../canvasNavHelpers'
import { type CanvasUploadItem } from '../graph/canvasNodePorts'
import { type GalleryLayoutMode, type GalleryReorderPlan } from '../media/canvasUploadReorder'

export function usePointerState() {

  const eraser = useRef<{
    x: number
    y: number
    bounds: DOMRect
    points: XYPosition[]
    polylines: EdgePolyline[]
    ids: Set<string>
  } | null>(null)
  const [eraserTrail, setEraserTrail] = useState<{ points: XYPosition[]; hitIds: string[] } | null>(null)
  const boxSelection = useRef<{ start: XYPosition; subtract: boolean; replace: boolean } | null>(null)
  const [selectionBox, setSelectionBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const [dropHoverGroupId, setDropHoverGroupId] = useState<string | null>(null)
  const altDrag = useRef<{
    nodes: Node[]
    start: XYPosition
    includeInputs: boolean
    copyOrigins?: Map<string, XYPosition>
  } | null>(null)
  const [draggedNodeIds, setDraggedNodeIds] = useState<Set<string> | null>(null)
  const [altDraggedIds, setAltDraggedIds] = useState<Set<string> | null>(null)
  const suppressAltClick = useRef(false)
  const suppressCopyContextMenu = useRef(false)
  const galleryExtractDrag = useRef<{
    sourceNodeId: string
    items: CanvasUploadItem[]
    hitPath: string
    pointerId: number
    start: XYPosition
    lastClient: XYPosition
    relX: number
    relY: number
    sourceRect: DOMRect
    gridElement: HTMLElement | null
    layout: GalleryLayoutMode
    canReorder: boolean
    active: boolean
    outsideSource: boolean
    reorderPlan: GalleryReorderPlan | null
    tileElements: HTMLElement[]
    autoScrollRaf: number | null
    lastScrollTime: number
  } | null>(null)
  const galleryGhostRef = useRef<HTMLDivElement>(null)
  const galleryDropMarkerRef = useRef<HTMLDivElement>(null)
  const [galleryAnnouncement, setGalleryAnnouncement] = useState('')
  const [galleryDragGhost, setGalleryDragGhost] = useState<{
    leadPath: string
    leadLabel: string
    count: number
    canReorder: boolean
    outsideSource: boolean
    reorderTarget: number | null
    x: number
    y: number
  } | null>(null)
  const imageDrag = useRef<{
    assetId?: string
    dropScope?: string
    path: string
    label: string
    previewUrl?: string
    source: 'canvas' | 'library'
    sourceNodeId?: string
    originPos?: XYPosition
    start: XYPosition
    active: boolean
    capturesPointer: boolean
    dropRect: DOMRect | null
    panelRect: DOMRect | null
    flowRect: DOMRect | null
    overLibrary: boolean
    overFlow: boolean
  } | null>(null)
  const dragPreviewRef = useRef<HTMLDivElement>(null)
  const [libraryDragGhost, setLibraryDragGhost] = useState<{
    dropScope?: string
    dropLabel?: string
    source: 'canvas' | 'library'
    previewUrl?: string
    label: string
    ready: boolean
    x: number
    y: number
  } | null>(null)
  const [dragOverLibrary, setDragOverLibrary] = useState(false)

  return {
    galleryExtractDrag, dropHoverGroupId, altDraggedIds, draggedNodeIds, eraserTrail,
    setDraggedNodeIds, setDropHoverGroupId, eraser, setEraserTrail, suppressCopyContextMenu,
    setGalleryAnnouncement, galleryDropMarkerRef, galleryGhostRef, setGalleryDragGhost,
    suppressAltClick, imageDrag, boxSelection, altDrag, setDragOverLibrary, setLibraryDragGhost,
    dragPreviewRef, setSelectionBox, setAltDraggedIds, galleryDragGhost, dragOverLibrary,
    libraryDragGhost, selectionBox, galleryAnnouncement,
  }
}
