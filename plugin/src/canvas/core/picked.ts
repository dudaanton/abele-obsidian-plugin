/** What is picked on a canvas, as the bar of actions over it needs to know it. */
import { allInkEntries, inkBounds } from './ink'
import { bounds, type CanvasGraph, type Rect } from './model'
import { lineBounds, linesOf } from './primitives'
import { labelPoint, paintedRoute, routeSamples } from './scene'

/** What is picked, for a bar of actions standing over it. */
export interface CanvasPicked {
  ids: string[]
  kinds: ('text' | 'shape' | 'file' | 'link' | 'group' | 'connection' | 'line' | 'stroke')[]
  /** Around all of it, in the canvas's own units. */
  rect: Rect | null
  /**
   * Where the bar of actions stands over it: around all of it, or for one connection or line,
   * at its label in the middle of the line, so the bar opens at the line that was pressed.
   */
  anchor: Rect | null
}
export function pickedOn(graph: CanvasGraph, selected: ReadonlySet<string>): CanvasPicked {
  const kinds: CanvasPicked['kinds'] = [],
    rects: Rect[] = []
  for (const id of selected) {
    const node = graph.nodes.find((n) => n.id === id)
    if (node) {
      kinds.push(node.type === 'text' && node.styleAttributes?.shape ? 'shape' : node.type)
      rects.push(node)
      continue
    }
    const edge = graph.edges.find((e) => e.id === id)
    if (edge) {
      kinds.push('connection')
      // Where the line runs, not the cards it joins, so the bar over it stands by it.
      const points = routeSamples(paintedRoute(edge, graph)),
        xs = points.map((p) => p.x),
        ys = points.map((p) => p.y)
      if (points.length) {
        const x = Math.min(...xs),
          y = Math.min(...ys)
        rects.push({ x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y })
      }
      continue
    }
    const line = linesOf(graph).find((l) => l.id === id)
    if (line) {
      kinds.push('line')
      rects.push(lineBounds(line))
      continue
    }
    const ink = allInkEntries(graph).find((e) => e.stroke.id === id)
    if (ink) {
      kinds.push('stroke')
      rects.push(inkBounds(ink))
    }
  }
  const rect = rects.length ? bounds(rects) : null
  let anchor = rect
  if (selected.size === 1) {
    // One connection or line: the bar stands at its label, in the middle of the line.
    const id = [...selected][0],
      edge = graph.edges.find((e) => e.id === id),
      line = edge ? undefined : linesOf(graph).find((l) => l.id === id)
    const mid = edge
      ? labelPoint(paintedRoute(edge, graph), edge.abele?.labelPosition)
      : line
        ? { x: (line.from.x + line.to.x) / 2, y: (line.from.y + line.to.y) / 2 }
        : null
    if (mid) anchor = { x: mid.x, y: mid.y - 14, width: 0, height: 22 }
  }
  return { ids: [...selected], kinds, rect, anchor }
}
