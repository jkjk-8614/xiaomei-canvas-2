import { useCanvasThumbnail } from './useCanvasThumbnail'

export function PaintResultThumbnail({ path, number }: { path: string; number: number }) {
  const url = useCanvasThumbnail(path)
  return <>
    {url && <img src={url} alt="" draggable={false} decoding="async" />}
    <span>{number}</span>
  </>
}
