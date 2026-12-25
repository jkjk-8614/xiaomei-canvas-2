import { useWorkbench } from '../../../store'
import { formatAssetSize } from '../../assets/assetWorkspaceIndex'

export function CanvasImageInfo({ path, width, height }: { path: string; width?: number; height?: number }) {
  const preview = useWorkbench(state => state.canvasPreviewCache[path])
  const imageWidth = preview?.width ?? width
  const imageHeight = preview?.height ?? height
  if (!imageWidth || !imageHeight) return null

  return <small className="canvas-image-info">
    <bdi>{imageWidth} × {imageHeight} px</bdi>{' '}
    {preview?.fileSizeBytes !== undefined && <bdi className="canvas-image-info-file-size">
      {formatAssetSize(preview.fileSizeBytes, 2)}
    </bdi>}
  </small>
}
