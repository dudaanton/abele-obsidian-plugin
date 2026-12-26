import { placeDiagram } from './renderMermaid'

// A slice fits the portrait print area at intrinsic width, leaving room for page margins.
const SLICE_HEIGHT = 800
const SHORTEST_PAGE_HEIGHT = 620

export function diagramBreaks(
  top: number,
  height: number,
  nodes: readonly [number, number][]
): number[] {
  const end = top + height
  const cuts = [top]
  const boundaries = nodes
    .map(([, bottom]) => bottom + 4)
    .filter((y) => nodes.every(([a, b]) => y <= a || y >= b))
    .sort((a, b) => b - a)
  let start = top
  while (end - start > SLICE_HEIGHT) {
    const limit = start + SLICE_HEIGHT
    let cut = boundaries.find((y) => y <= limit && y > start) ?? limit
    for (const [a, b] of [...nodes].sort(([a], [b]) => a - b)) {
      if (a < cut && cut < b) cut = b
    }
    if (cut >= end) break
    cuts.push(cut)
    start = cut
  }
  cuts.push(end)
  return cuts
}

export function printDiagram(host: HTMLElement, diagram: Parameters<typeof placeDiagram>[1]): void {
  const svg = placeDiagram(host, diagram)
  svg.style.removeProperty('text-transform')
  svg.style.setProperty('--abele-diagram-ratio', String(diagram.width / diagram.height))
  svg.style.width = `${diagram.width}px`
  if (diagram.height * 0.6 <= SHORTEST_PAGE_HEIGHT) return
  const box = svg.viewBox.baseVal
  const matrix = svg.getCTM()
  if (!box.height || !matrix) return
  const inverse = matrix.inverse()
  const groups = svg.querySelectorAll<SVGGraphicsElement>('.pele-node, g[data-id]:not(.pele-edge)')
  const nodes = [...Array.from(groups), ...Array.from(svg.querySelectorAll('text'))].flatMap(
    (node): [number, number][] => {
      const transform = node.getCTM()
      if (!transform) return []
      const rect = node.getBBox()
      const local = inverse.multiply(transform)
      const ys = [rect.x, rect.x + rect.width].flatMap((x) =>
        [rect.y, rect.y + rect.height].map((y) => local.b * x + local.d * y + local.f)
      )
      return [[Math.min(...ys), Math.max(...ys)]]
    }
  )
  const scale = diagram.height / box.height
  const cuts = diagramBreaks(
    box.y * scale,
    diagram.height,
    nodes.map(([a, b]) => [a * scale, b * scale])
  )
  const x = box.x
  const width = box.width
  const labelPositions = Array.from(svg.querySelectorAll('text')).map((label) => {
    const transform = label.getCTM()
    if (!transform) return undefined
    const rect = label.getBBox()
    const local = inverse.multiply(transform)
    return (
      (local.b * (rect.x + rect.width / 2) + local.d * (rect.y + rect.height / 2) + local.f) * scale
    )
  })
  host.classList.add('abele-print-diagram-paged')
  cuts.slice(1).forEach((bottom, index) => {
    const part = index ? placeDiagram(host, diagram) : svg
    const top = cuts[index]
    part.setAttribute('viewBox', `${x} ${top / scale} ${width} ${(bottom - top) / scale}`)
    part.setAttribute('height', String(bottom - top))
    part.style.setProperty('--abele-diagram-ratio', String(diagram.width / (bottom - top)))
    part.style.width = `${diagram.width}px`
    part.style.removeProperty('text-transform')
    Array.from(part.querySelectorAll('text')).forEach((label, labelIndex) => {
      const position = labelPositions[labelIndex]
      if (position !== undefined && (position < top || position >= bottom)) label.remove()
    })
  })
}
