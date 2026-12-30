export const openCanvasWriters = new Set<() => Promise<void>>()
export async function flushCanvasEditors() {
  await Promise.all([...pendingCanvasSaves.values(), ...Array.from(openCanvasWriters, write => write())])
}
export const pendingCanvasSaves = new Map<string, Promise<void>>()
