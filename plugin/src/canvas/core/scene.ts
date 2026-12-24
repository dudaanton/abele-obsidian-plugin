/** One geometry/text plan shared by the painter and deterministic lint. */
import {
  cloneCanvas,
  labelOf,
  type CanvasEdge,
  type CanvasGraph,
  type CanvasNode,
  type Rect,
  type Side,
} from './model'
import { pointSchema } from './authoring'
import { obstacleRoute } from './obstacleRoute'
import { MARKDOWN_LINK, MARKDOWN_PICTURE } from './references'
export interface Point {
  x: number
  y: number
}
export interface TextLine {
  text: string
  bold?: boolean
  size: number
  width: number
}
export interface TextMetricsPort {
  size: number
  lineHeight: number
  measure(text: string, size: number, bold?: boolean): number
}
export const defaultMetrics: TextMetricsPort = {
  size: 16,
  lineHeight: 1.4,
  measure: (text, size) => Array.from(text).length * size * 0.58,
}
/** Painted caption background in world coordinates, including its horizontal padding. */
export function labelBox(text: string, middle: Point, metrics: TextMetricsPort): Rect {
  const width = metrics.measure(text, metrics.size)
  return {
    x: middle.x - width / 2 - 4,
    y: middle.y - metrics.size,
    width: width + 8,
    height: metrics.size * 1.4,
  }
}
/**
 * Where a card's words go. A rectangle keeps a card's padding; a rounded or pointed shape gives
 * them the largest upright box inside its outline instead, whose curves and slopes already keep
 * the words off the line — the padding on top of that left an ordinary diamond or pill no room
 * for a second line, or for the first.
 */
export function contentBox(node: CanvasNode): Rect {
  const { x, y, width: w, height: h } = node
  const shape = node.styleAttributes?.shape
  const room = (dx: number, dy: number, pad: number): Rect => ({
    x: x + dx + pad,
    y: y + dy + pad,
    width: Math.max(1, w - 2 * (dx + pad)),
    height: Math.max(1, h - 2 * (dy + pad)),
  })
  if (shape === 'diamond') return room(w / 4, h / 4, SHAPE_PADDING.diamond)
  if (shape === 'circle') return room(w * CIRCLE_INSET, h * CIRCLE_INSET, SHAPE_PADDING.circle)
  if (shape === 'pill') {
    // Short of its round ends by a share of its thickness, the box's corners touch the ends.
    const r = Math.min(w, h) / 2,
      across = Math.min(w, h) * PILL_SHARE,
      along = r - Math.sqrt(r * r - (r - across) ** 2)
    return w >= h
      ? room(along, across, SHAPE_PADDING.pill)
      : room(across, along, SHAPE_PADDING.pill)
  }
  const inset = shape === 'parallelogram' ? 0.16 : 0
  return {
    x: x + 16 + w * inset,
    y: y + 16 + (shape === 'database' ? 20 : 0),
    width: Math.max(1, w * (1 - 2 * inset) - 32),
    height: Math.max(1, h - 32 - (shape === 'database' || shape === 'document' ? 20 : 0)),
  }
}
/** An ellipse's largest upright box leaves (1 − 1/√2) / 2 of each side outside it. */
const CIRCLE_INSET = (1 - Math.SQRT1_2) / 2
/** What a pill's words leave free above and below them, as a share of its thickness. */
const PILL_SHARE = 0.15
const SHAPE_PADDING = { diamond: 2, circle: 4, pill: 2 }
/** The share of a shape's height its words get, and the padding taken from that. */
function heightShare(shape: unknown): { ratio: number; padding: number } {
  if (shape === 'diamond') return { ratio: 0.5, padding: 2 * SHAPE_PADDING.diamond }
  if (shape === 'circle') return { ratio: 1 - 2 * CIRCLE_INSET, padding: 2 * SHAPE_PADDING.circle }
  if (shape === 'pill') return { ratio: 1 - 2 * PILL_SHARE, padding: 2 * SHAPE_PADDING.pill }
  return { ratio: 1, padding: shape === 'database' || shape === 'document' ? 52 : 32 }
}
/** Whether a shape's words stand in its middle, as a drawn shape's label does. */
export function centredLabel(node: CanvasNode): boolean {
  const shape = node.styleAttributes?.shape
  return shape === 'diamond' || shape === 'circle' || shape === 'pill'
}
export function plainMarkdown(text: string): string {
  return text
    .replace(MARKDOWN_PICTURE, '[image: $1]')
    .replace(/!\[\[([^\]]+)\]\]/g, '[image: $1]')
    .replace(
      /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g,
      (_m, path: string, alias: string) => alias || path
    )
    .replace(MARKDOWN_LINK, '$1')
    .replace(/[*_`]/g, '')
}
export function textLines(
  text: string,
  width: number,
  metrics: TextMetricsPort = defaultMetrics
): TextLine[] {
  const out: TextLine[] = []
  for (const raw of text.split('\n')) {
    const heading = /^(#{1,6})\s+/.exec(raw),
      bold = !!heading || /\*\*|__/.test(raw)
    const size = heading ? metrics.size * (heading[1].length === 1 ? 1.5 : 1.2) : metrics.size
    const line = plainMarkdown(raw.replace(/^#{1,6}\s+/, '').replace(/^\s*[-*+]\s+/, '• '))
    let current = ''
    for (const word of line.split(/(\s+)/)) {
      if (current && metrics.measure(current + word, size, bold) > width) {
        out.push({
          text: current.trimEnd(),
          size,
          bold,
          width: metrics.measure(current.trimEnd(), size, bold),
        })
        current = ''
      }
      // Break long words as graphemes, not surrogate halves. They must not disappear past the clip.
      for (const character of Array.from(word)) {
        if (current && metrics.measure(current + character, size, bold) > width) {
          out.push({ text: current, size, bold, width: metrics.measure(current, size, bold) })
          current = ''
        }
        if (current || !/^\s$/.test(character)) current += character
      }
    }
    out.push({
      text: current.trimEnd(),
      size,
      bold,
      width: metrics.measure(current.trimEnd(), size, bold),
    })
  }
  return out
}
export const textHeight = (lines: TextLine[], metrics: TextMetricsPort = defaultMetrics): number =>
  lines.reduce((sum, l) => sum + l.size * metrics.lineHeight, 0)
export function endpoint(node: CanvasNode, side: Side): Point {
  const centres = {
    top: { x: node.x + node.width / 2, y: node.y },
    right: { x: node.x + node.width, y: node.y + node.height / 2 },
    bottom: { x: node.x + node.width / 2, y: node.y + node.height },
    left: { x: node.x, y: node.y + node.height / 2 },
  }
  const p = centres[side]
  if (node.styleAttributes?.shape === 'parallelogram') {
    if (side === 'left') p.x += node.width * 0.075
    if (side === 'right') p.x -= node.width * 0.075
  }
  if (node.styleAttributes?.shape === 'document' && side === 'bottom') p.y -= 12
  return p
}
export function routeEdge(edge: CanvasEdge, graph: CanvasGraph): Point[] {
  const from = graph.nodes.find((n) => n.id === edge.fromNode),
    to = graph.nodes.find((n) => n.id === edge.toNode)
  if (!from || !to) return []
  const manual = pointSchema.array().safeParse(edge.abele?.waypoints)
  if (manual.success && manual.data.length) {
    const dx = to.x + to.width / 2 - from.x - from.width / 2,
      dy = to.y + to.height / 2 - from.y - from.height / 2
    const aSide =
      edge.fromSide ??
      (from.id === to.id
        ? 'right'
        : Math.abs(dx) >= Math.abs(dy)
          ? dx >= 0
            ? 'right'
            : 'left'
          : dy >= 0
            ? 'bottom'
            : 'top')
    const bSide =
      edge.toSide ??
      (from.id === to.id
        ? 'top'
        : ({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const)[aSide])
    return [endpoint(from, aSide), ...manual.data, endpoint(to, bSide)]
  }
  if (from.id === to.id) {
    const aSide = edge.fromSide ?? 'right',
      bSide = edge.toSide ?? 'top',
      a = endpoint(from, aSide),
      b = endpoint(from, bSide),
      outside = (p: Point, side: Side): Point => ({
        x: p.x + (side === 'right' ? 40 : side === 'left' ? -40 : 0),
        y: p.y + (side === 'bottom' ? 40 : side === 'top' ? -40 : 0),
      }),
      aa = outside(a, aSide),
      bb = outside(b, bSide),
      horizontalA = aSide === 'right' || aSide === 'left',
      horizontalB = bSide === 'right' || bSide === 'left'
    if (aSide === bSide) {
      const tangent = horizontalA ? { x: aa.x, y: aa.y - 40 } : { x: aa.x + 40, y: aa.y }
      return [a, aa, tangent, bb, b]
    }
    if (horizontalA === horizontalB) {
      return horizontalA
        ? [a, aa, { x: aa.x, y: from.y - 40 }, { x: bb.x, y: from.y - 40 }, bb, b]
        : [
            a,
            aa,
            { x: from.x + from.width + 40, y: aa.y },
            { x: from.x + from.width + 40, y: bb.y },
            bb,
            b,
          ]
    }
    return [a, aa, horizontalA ? { x: aa.x, y: bb.y } : { x: bb.x, y: aa.y }, bb, b]
  }
  const dx = to.x + to.width / 2 - from.x - from.width / 2,
    dy = to.y + to.height / 2 - from.y - from.height / 2
  const aSide =
    edge.fromSide ??
    (Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top')
  const bSide =
    edge.toSide ?? ({ top: 'bottom', bottom: 'top', left: 'right', right: 'left' } as const)[aSide]
  const a = endpoint(from, aSide),
    b = endpoint(to, bSide)
  if (edge.abele?.avoidCards === true) {
    const outside = (point: Point, side: Side): Point => ({
      x: point.x + (side === 'right' ? 12 : side === 'left' ? -12 : 0),
      y: point.y + (side === 'bottom' ? 12 : side === 'top' ? -12 : 0),
    })
    return [
      a,
      ...obstacleRoute(
        outside(a, aSide),
        outside(b, bSide),
        graph.nodes.filter((n) => n.type !== 'group')
      ),
      b,
    ]
  }
  if (edge.pathfindingMethod === 'direct') return [a, b]
  const horizontal = aSide === 'right' || aSide === 'left'
  // These are either cubic control points or square-route corners; consumers use paintedRoute.
  return horizontal
    ? [a, { x: (a.x + b.x) / 2, y: a.y }, { x: (a.x + b.x) / 2, y: b.y }, b]
    : [a, { x: a.x, y: (a.y + b.y) / 2 }, { x: b.x, y: (a.y + b.y) / 2 }, b]
}
export function sideAt(node: CanvasNode, point: Point): Side {
  const dx = (point.x - node.x - node.width / 2) / node.width,
    dy = (point.y - node.y - node.height / 2) / node.height
  return Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : dy >= 0 ? 'bottom' : 'top'
}
export function routeSamples(route: PaintedRoute): Point[] {
  if (route.kind !== 'cubic') return route.points
  const xs = route.points.map((p) => p.x),
    ys = route.points.map((p) => p.y)
  return Array.from({ length: 49 }, (_, i) => ({ x: cubicAt(xs, i / 48), y: cubicAt(ys, i / 48) }))
}
export interface PaintedRoute {
  kind: 'cubic' | 'polyline'
  points: Point[]
}
export function paintedRoute(edge: CanvasEdge, graph: CanvasGraph): PaintedRoute {
  const points = routeEdge(edge, graph)
  return {
    kind:
      !(Array.isArray(edge.abele?.waypoints) && edge.abele.waypoints.length) &&
      points.length === 4 &&
      (!edge.pathfindingMethod || edge.pathfindingMethod === 'bezier')
        ? 'cubic'
        : 'polyline',
    points,
  }
}
/**
 * Where a connection's label stands: the middle of the curve itself, not of the chord between
 * its ends, so a curved connection's label sits on its line.
 */
export function labelPoint(route: PaintedRoute, position?: unknown): Point {
  const explicit = pointSchema.safeParse(position)
  if (explicit.success) return explicit.data
  const p = route.points
  if (!p.length) return { x: 0, y: 0 }
  if (route.kind === 'cubic')
    return {
      x: cubicAt(
        p.map((q) => q.x),
        0.5
      ),
      y: cubicAt(
        p.map((q) => q.y),
        0.5
      ),
    }
  const lengths = p.slice(1).map((point, i) => Math.hypot(point.x - p[i].x, point.y - p[i].y))
  let remaining = lengths.reduce((sum, length) => sum + length, 0) / 2
  for (let i = 0; i < lengths.length; i++) {
    if (remaining <= lengths[i] && lengths[i] > 0) {
      const t = remaining / lengths[i]
      return { x: p[i].x + (p[i + 1].x - p[i].x) * t, y: p[i].y + (p[i + 1].y - p[i].y) * t }
    }
    remaining -= lengths[i]
  }
  return p[0]
}
const cubicAt = (v: number[], t: number) =>
  (1 - t) ** 3 * v[0] + 3 * (1 - t) ** 2 * t * v[1] + 3 * (1 - t) * t ** 2 * v[2] + t ** 3 * v[3]
function cubicCuts(values: number[], boundary: number): number[] {
  const [a, b, c, d] = values
  const aa = -a + 3 * b - 3 * c + d,
    bb = 2 * (a - 2 * b + c),
    cc = b - a
  const critical: number[] = [0, 1]
  if (Math.abs(aa) < 1e-12) {
    if (Math.abs(bb) > 1e-12) critical.push(-cc / bb)
  } else {
    const disc = bb * bb - 4 * aa * cc
    if (disc >= 0)
      critical.push((-bb - Math.sqrt(disc)) / (2 * aa), (-bb + Math.sqrt(disc)) / (2 * aa))
  }
  const intervals = critical.filter((t) => t >= 0 && t <= 1).sort((x, y) => x - y),
    roots: number[] = []
  for (let i = 1; i < intervals.length; i++) {
    let lo = intervals[i - 1],
      hi = intervals[i],
      left = cubicAt(values, lo) - boundary,
      right = cubicAt(values, hi) - boundary
    if (Math.abs(left) < 1e-9) roots.push(lo)
    if (Math.abs(right) < 1e-9) roots.push(hi)
    if (left * right >= 0) continue
    for (let step = 0; step < 52; step++) {
      const mid = (lo + hi) / 2,
        value = cubicAt(values, mid) - boundary
      if (left * value <= 0) {
        hi = mid
        right = value
      } else {
        lo = mid
        left = value
      }
    }
    roots.push((lo + hi) / 2)
  }
  return roots
}
/** Exact parameter-interval test for a cubic centreline against a rectangle's interior. */
export function paintedRouteHits(route: PaintedRoute, rect: Rect): boolean {
  const points = route.points
  if (route.kind !== 'cubic')
    return points.slice(1).some((point, i) => segmentHits(points[i], point, rect))
  const xs = points.map((point) => point.x),
    ys = points.map((point) => point.y)
  if (
    Math.max(...xs) <= rect.x ||
    Math.min(...xs) >= rect.x + rect.width ||
    Math.max(...ys) <= rect.y ||
    Math.min(...ys) >= rect.y + rect.height
  )
    return false
  const cuts = [
    0,
    1,
    ...cubicCuts(xs, rect.x + 0.01),
    ...cubicCuts(xs, rect.x + rect.width - 0.01),
    ...cubicCuts(ys, rect.y + 0.01),
    ...cubicCuts(ys, rect.y + rect.height - 0.01),
  ].sort((a, b) => a - b)
  return cuts.slice(1).some((end, i) => {
    const t = (cuts[i] + end) / 2,
      x = cubicAt(xs, t),
      y = cubicAt(ys, t)
    return (
      x > rect.x + 0.01 &&
      x < rect.x + rect.width - 0.01 &&
      y > rect.y + 0.01 &&
      y < rect.y + rect.height - 0.01
    )
  })
}
export function segmentHits(a: Point, b: Point, r: Rect): boolean {
  // Liang-Barsky clipping, excluding contact at the border.
  let low = 0,
    high = 1
  const dx = b.x - a.x,
    dy = b.y - a.y,
    inset = 0.01
  const checks = [
    [-dx, a.x - r.x - inset],
    [dx, r.x + r.width - inset - a.x],
    [-dy, a.y - r.y - inset],
    [dy, r.y + r.height - inset - a.y],
  ]
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false
      continue
    }
    const t = q / p
    if (p < 0) low = Math.max(low, t)
    else high = Math.min(high, t)
    if (low > high) return false
  }
  return true
}
export function fitText(
  input: CanvasGraph,
  metrics: TextMetricsPort = defaultMetrics,
  selected: (node: CanvasNode) => boolean = () => true
): CanvasGraph {
  const graph = cloneCanvas(input)
  for (const node of graph.nodes) {
    if (node.type !== 'text' || !selected(node)) continue
    const box = contentBox(node),
      lines = textLines(labelOf(node), box.width, metrics)
    const { ratio, padding } = heightShare(node.styleAttributes?.shape)
    const needed = (textHeight(lines, metrics) + padding) / ratio
    node.height = Math.max(node.height, needed)
  }
  return graph
}
