export function createMoye(options: {
  initial?: unknown
  save: (state: unknown) => void | boolean | Promise<void | boolean>
}): {
  mount(host: HTMLElement): () => void
}
