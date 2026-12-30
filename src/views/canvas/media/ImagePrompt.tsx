export function ImagePrompt({ prompt }: { prompt?: string }) {
  if (!prompt) return null
  return <details className="canvas-image-prompt paint-upstream nodrag nopan nowheel">
    <summary>查看生成提示词</summary>
    <pre>{prompt}</pre>
  </details>
}
