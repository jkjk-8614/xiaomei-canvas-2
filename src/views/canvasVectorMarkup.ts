const svgNamespace = 'http://www.w3.org/2000/svg'
const shapes = 'path rect circle ellipse line polygon polyline text'.split(' ')
const elements = new Set(['svg', 'g', 'defs', 'title', 'desc', 'tspan', 'clipPath', 'mask', 'linearGradient', 'radialGradient', 'stop', ...shapes])
const attributes = new Set((
  'id width height viewBox preserveAspectRatio x y x1 y1 x2 y2 cx cy r rx ry dx dy fx fy fr d points transform '
  + 'opacity fill-opacity fill-rule stroke-opacity stroke-width stroke-linecap stroke-linejoin stroke-miterlimit '
  + 'stroke-dasharray stroke-dashoffset vector-effect paint-order clip-rule clipPathUnits maskUnits maskContentUnits '
  + 'gradientUnits gradientTransform spreadMethod offset stop-opacity font-size font-weight text-anchor dominant-baseline'
).split(' '))
const paintAttributes = new Set(['fill', 'stroke', 'stop-color', 'color'])
const referenceAttributes = new Set(['clip-path', 'mask'])
const paint = /^(?:#[0-9a-f]{3,8}|[a-z]+|(?:rgba?|hsla?)\([\d.%,\s+/-]+\))$/i
const internalReference = /^url\(#[\w.-]+\)$/
const sourceError = '模型未返回可预览的 SVG，请重试或更换 SVG 模型'

export function staticSvgFromReply(reply: string) {
  if (reply.length > 2_000_000) throw new Error(sourceError)
  const markup = reply.match(/<svg\b[\s\S]*?<\/svg\s*>/i)?.[0]
  if (!markup) throw new Error(sourceError)
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml')
  if (parsed.documentElement.localName !== 'svg' || parsed.querySelector('parsererror')) throw new Error(sourceError)
  const output = document.implementation.createDocument(svgNamespace, 'svg')
  const root = output.documentElement
  let total = 0
  let shapeCount = 0

  function copy(source: Element, target: Element, depth: number) {
    if (++total > 8000 || depth > 40) throw new Error(sourceError)
    for (const { name, value } of Array.from(source.attributes)) {
      const valueText = value.trim()
      if (attributes.has(name)
        || (paintAttributes.has(name) && (paint.test(valueText) || internalReference.test(valueText)))
        || (referenceAttributes.has(name) && internalReference.test(valueText))) target.setAttribute(name, valueText)
    }
    for (const child of Array.from(source.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE && ['text', 'tspan', 'title', 'desc'].includes(source.localName)) {
        target.append(output.createTextNode(child.textContent ?? ''))
      } else if (child instanceof Element && elements.has(child.localName)) {
        const geometry = output.createElementNS(svgNamespace, child.localName)
        copy(child, geometry, depth + 1)
        target.append(geometry)
        if (shapes.includes(child.localName)) shapeCount++
      }
    }
  }

  copy(parsed.documentElement, root, 0)
  if (!shapeCount) throw new Error(sourceError)
  return new XMLSerializer().serializeToString(root)
}
