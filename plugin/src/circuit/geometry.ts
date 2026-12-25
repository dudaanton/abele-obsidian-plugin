import type { Point } from './symbols'
import type { Rect } from './placement'

export interface Wire {
  a: Point
  b: Point
  net: number
}

export const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y
export const horizontal = (wire: Wire) => wire.a.y === wire.b.y
export const between = (value: number, a: number, b: number) =>
  value >= Math.min(a, b) && value <= Math.max(a, b)

export function intersection(a: Wire, b: Wire): Point | 'overlap' | undefined {
  const firstHorizontal = horizontal(a)
  if (firstHorizontal !== horizontal(b)) {
    const h = firstHorizontal ? a : b
    const v = firstHorizontal ? b : a
    const x = v.a.x
    const y = h.a.y
    if (between(x, h.a.x, h.b.x) && between(y, v.a.y, v.b.y)) return { x, y }
    return
  }
  const along = horizontal(a) ? 'x' : 'y'
  const across = horizontal(a) ? 'y' : 'x'
  if (a.a[across] !== b.a[across]) return
  const lo = Math.max(Math.min(a.a[along], a.b[along]), Math.min(b.a[along], b.b[along]))
  const hi = Math.min(Math.max(a.a[along], a.b[along]), Math.max(b.a[along], b.b[along]))
  if (lo < hi) return 'overlap'
  if (lo === hi) return horizontal(a) ? { x: lo, y: a.a.y } : { x: a.a.x, y: lo }
}

export function touches(wire: Wire, box: Rect): boolean {
  return (
    Math.min(wire.a.x, wire.b.x) <= box.x + box.width &&
    Math.max(wire.a.x, wire.b.x) >= box.x &&
    Math.min(wire.a.y, wire.b.y) <= box.y + box.height &&
    Math.max(wire.a.y, wire.b.y) >= box.y
  )
}

export function clearCrossing(a: Wire, b: Wire, point: Point): boolean {
  return (
    horizontal(a) !== horizontal(b) &&
    [a.a, a.b, b.a, b.b].every((end) => Math.abs(end.x - point.x) + Math.abs(end.y - point.y) >= 8)
  )
}
