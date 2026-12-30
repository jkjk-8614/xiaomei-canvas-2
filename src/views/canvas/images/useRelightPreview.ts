import { useEffect, useState } from 'react'
import { vector, type Lighting } from './relighting'

export function tint(color: string, temperature: number) {
  const warmth = (5600 - temperature) / 4400
  return [1 + warmth * .32, 1 - Math.abs(warmth) * .08, 1 - warmth * .46]
    .map((factor, i) => factor * parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) / 255)
}

// Approximate surface orientation from low-frequency luminance and a rounded base.
function prepare(image: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  canvas.className = 'xm-relight-overlay'
  const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight))
  const w = canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
  const h = canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(image, 0, 0, w, h)
  const src = ctx.getImageData(0, 0, w, h).data
  ctx.filter = 'blur(4px)'
  ctx.drawImage(image, 0, 0, w, h)
  const blurred = ctx.getImageData(0, 0, w, h).data
  const normals = new Float32Array(w * h * 3)
  for (let i = 0; i < w * h; i++) {
    const x = i % w, y = Math.floor(i / w)
    const dx = x && x < w - 1 ? blurred[i * 4 - 3] - blurred[i * 4 + 5] : 0
    const dy = y && y < h - 1 ? blurred[(i + w) * 4 + 1] - blurred[(i - w) * 4 + 1] : 0
    const nx = (x / w - .5) * 2.6 + dx / 32
    const ny = (.5 - y / h) * 2.6 + dy / 32
    const length = Math.hypot(nx, ny, 1)
    normals.set([nx / length, ny / length, 1 / length], i * 3)
  }
  const output = ctx.createImageData(w, h)
  return { canvas, image, url: image.currentSrc || image.src, draw(scene: Lighting) {
    const lights = scene.lamps.map(l => ({ ...l, rgb: tint(l.color, scene.temperature), dir: vector(l.yaw, l.pitch) }))
    const exposure = scene.brightness / 50
    for (let i = 0, j = 0; i < src.length; i += 4, j += 3) {
      let r = .52, g = .52, b = .52
      for (const { rgb, dir, soft, power } of lights) {
        const dot = normals[j] * dir[0] + normals[j + 1] * dir[1] + normals[j + 2] * dir[2]
        const diffuse = soft ? Math.max(0, (dot + .5) / 1.5) : Math.max(0, dot) ** 2
        const edge = Math.max(0, -dir[2]) * (1 - normals[j + 2]) ** 2 * (1 + dot) * 6
        const amount = (diffuse + edge) * power / 100
        r += amount * rgb[0]
        g += amount * rgb[1]
        b += amount * rgb[2]
      }
      output.data[i] = src[i] * r * exposure
      output.data[i+1] = src[i+1] * g * exposure
      output.data[i+2] = src[i+2] * b * exposure
      output.data[i+3] = src[i+3]
    }
    ctx.putImageData(output, 0, 0)
  } }
}

export function useRelightPreview(id: string, path: string, scene: Lighting, original: boolean) {
  const [preview, setPreview] = useState<ReturnType<typeof prepare>>()
  useEffect(() => {
    const node = document.querySelector('.react-flow__node[data-id="' + CSS.escape(id) + '"]')
    const key = '"' + CSS.escape(path) + '"'
    const image = node?.querySelector<HTMLImageElement>('img[data-original-image=' + key + '], [data-paint-result=' + key + '] img, [data-upload-tile-path=' + key + '] img')
    if (!image) return
    const update = () => {
      try { setPreview(prepare(image)) } catch { setPreview(undefined) }
    }
    if (image.naturalWidth) update()
    image.addEventListener('load', update)
    return () => image.removeEventListener('load', update)
  }, [id, path])
  useEffect(() => {
    if (!preview || original) return
    const { image, canvas } = preview
    Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%',
      objectFit: getComputedStyle(image).objectFit, borderRadius: getComputedStyle(image).borderRadius, pointerEvents: 'none' })

    image.after(canvas)
    return () => canvas.remove()
  }, [preview, original])
  useEffect(() => {
    if (!preview || original) return
    const frame = requestAnimationFrame(() => preview.draw(scene))
    return () => cancelAnimationFrame(frame)
  }, [preview, scene, original])
  return preview?.url
}
