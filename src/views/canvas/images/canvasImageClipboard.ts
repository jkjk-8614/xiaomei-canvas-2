import { isCanvasPreviewProtocolUrl } from '../../../canvasPreviewLoader'

async function pngBlob(url: string) {
  const source = new Image()
  if (isCanvasPreviewProtocolUrl(url)) source.crossOrigin = 'anonymous'
  source.src = url
  await source.decode()
  const canvas = document.createElement('canvas')
  canvas.width = source.naturalWidth
  canvas.height = source.naturalHeight
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法复制图片')
  context.drawImage(source, 0, 0)
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法复制图片')), 'image/png')
  })
}

export function copyCanvasImage(url: string | Promise<string>) {
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': Promise.resolve(url).then(pngBlob) })])
}
