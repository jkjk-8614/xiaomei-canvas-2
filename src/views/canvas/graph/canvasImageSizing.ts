export const CANVAS_IMAGE_RESOLUTIONS = ['1K', '2K', '4K']

export function sizedRatio(ratio: number, resolution: string) {
  const max = 1024 * (2 ** Math.max(0, CANVAS_IMAGE_RESOLUTIONS.indexOf(resolution)))
  const align = (size: number) => Math.max(64, Math.round(size / 64) * 64)
  return ratio >= 1 ? `${max}x${align(max / ratio)}` : `${align(max * ratio)}x${max}`
}
