import type { Point } from './symbols'
import type { Wire } from './geometry'

const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const length = ({ a, b }: Wire) => distance(a, b)

const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

interface State {
  point: Point
  route: Wire[]
  cost: number
  estimate: number
}

/** Explore alternate rows and columns when the short channel routes are blocked. */
export function searchChannels(
  origin: Point,
  target: Point,
  tracks: { x: number[]; y: number[] },
  net: number,
  accepts: (route: Wire[]) => boolean,
  spend: () => boolean
): Wire[] | undefined {
  const x = [...new Set([target.x, ...tracks.x])].sort((a, b) => a - b)
  const y = [...new Set([target.y, ...tracks.y])].sort((a, b) => a - b)
  const queue: State[] = [{ point: origin, route: [], cost: 0, estimate: distance(origin, target) }]
  const best = new Map<string, number>()
  for (let expanded = 0; queue.length && expanded < 2000 && spend(); expanded++) {
    queue.sort(
      (a, b) =>
        b.estimate - a.estimate || b.cost - a.cost || b.point.x - a.point.x || b.point.y - a.point.y
    )
    const { point, route, cost } = queue.pop()!
    if (point.x === target.x && point.y === target.y) return route
    const previous = route.at(-1)
    const horizontal = previous && previous.a.y === previous.b.y
    const neighbors: Point[] = []
    if (horizontal !== true) {
      for (const column of x) if (column !== point.x) neighbors.push({ x: column, y: point.y })
    }
    if (horizontal !== false) {
      for (const row of y) if (row !== point.y) neighbors.push({ x: point.x, y: row })
    }
    neighbors.sort((a, b) => distance(a, target) - distance(b, target) || a.x - b.x || a.y - b.y)
    for (const next of neighbors.slice(0, 20)) {
      const nextCost = cost + distance(point, next) + (previous ? 32 : 0)
      const key = next.x + ',' + next.y + ',' + (next.y === point.y)
      if ((best.get(key) ?? Infinity) <= nextCost) continue
      const nextRoute = [...route, { a: point, b: next, net }]
      if (!accepts(nextRoute)) continue
      best.set(key, nextCost)
      queue.push({
        point: next,
        route: nextRoute,
        cost: nextCost,
        estimate: nextCost + distance(next, target),
      })
    }
  }
}

function path(points: Point[], net: number): Wire[] {
  const shape: Point[] = []
  for (const point of points) {
    const last = shape.at(-1)
    if (last && equal(last, point)) continue
    const before = shape.at(-2)
    if (
      last &&
      before &&
      ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))
    )
      shape.pop()
    if (!equal(shape.at(-1) ?? { x: Infinity, y: Infinity }, point)) shape.push(point)
  }
  return shape.slice(1).map((b, i) => ({ a: shape[i], b, net }))
}

export function dedicatedLane(
  a: Point,
  b: Point,
  net: number,
  x: number,
  y: number,
  start: Point,
  end: Point
): Wire[] {
  const offset = 24 + 12 * net
  if (start.x && end.x) {
    const ax = a.x + start.x * offset
    const bx = b.x + end.x * offset
    const row = y - offset
    return path(
      [a, { x: ax, y: a.y }, { x: ax, y: row }, { x: bx, y: row }, { x: bx, y: b.y }, b],
      net
    )
  }
  if (start.y && end.y) {
    const ay = a.y + start.y * offset
    const by = b.y + end.y * offset
    const column = x - offset
    return path(
      [a, { x: a.x, y: ay }, { x: column, y: ay }, { x: column, y: by }, { x: b.x, y: by }, b],
      net
    )
  }
  return []
}

export function* candidates(
  a: Point,
  b: Point,
  tracks: { x: number[]; y: number[] },
  net: number,
  outer?: { x: number; y: number; start: Point; end: Point }
): Generator<Wire[]> {
  yield path([a, { x: a.x, y: b.y }, b], net)
  yield path([a, { x: b.x, y: a.y }, b], net)
  const routes: Wire[][] = []
  for (const x of tracks.x) routes.push(path([a, { x, y: a.y }, { x, y: b.y }, b], net))
  for (const y of tracks.y) routes.push(path([a, { x: a.x, y }, { x: b.x, y }, b], net))
  yield* routes.sort(
    (a, b) =>
      a.length - b.length ||
      a.reduce((sum, wire) => sum + length(wire), 0) -
        b.reduce((sum, wire) => sum + length(wire), 0)
  )
  if (outer) {
    for (const delta of [0, 12, 24, 36, 48, 60]) {
      const alongA = a.x + outer.start.x * delta
      const alongB = b.x + outer.end.x * delta
      const row = outer.y - delta
      yield path(
        [
          a,
          { x: alongA, y: a.y },
          { x: alongA, y: row },
          { x: alongB, y: row },
          { x: alongB, y: b.y },
          b,
        ],
        net
      )
      const crossA = a.y + outer.start.y * delta
      const crossB = b.y + outer.end.y * delta
      const column = outer.x - delta
      yield path(
        [
          a,
          { x: a.x, y: crossA },
          { x: column, y: crossA },
          { x: column, y: crossB },
          { x: b.x, y: crossB },
          b,
        ],
        net
      )
    }
  }
  for (const x of tracks.x.slice(0, 20)) {
    for (const y of tracks.y.slice(0, 20)) {
      yield path([a, { x, y: a.y }, { x, y }, { x: b.x, y }, b], net)
      yield path([a, { x: a.x, y }, { x, y }, { x, y: b.y }, b], net)
    }
  }
}
