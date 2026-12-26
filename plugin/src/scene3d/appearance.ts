import type { Point3 } from './fields'
import type { SceneGeometry } from './geometry'

export function roundSceneTicks(min: number, max: number): number[] {
  const ideal = (max - min) / 5
  const power = 10 ** Math.floor(Math.log10(ideal))
  if (!(power > 0) || !Number.isFinite(power)) return []
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * power >= ideal) ?? 10) * power
  const first = Math.ceil(min / step - 1e-9)
  const last = Math.floor(max / step + 1e-9)
  if (last - first > 10 || !Number.isSafeInteger(first) || !Number.isSafeInteger(last)) return []
  const ticks = Array.from({ length: Math.max(0, last - first + 1) }, (_, index) =>
    Number(((first + index) * step).toPrecision(12))
  )
  const round = (value: number) => Math.abs(value / power - Math.round(value / power)) < 1e-8
  if (round(min) && !ticks.some((value) => Math.abs(value - min) < step * 1e-8)) ticks.unshift(min)
  if (round(max) && !ticks.some((value) => Math.abs(value - max) < step * 1e-8)) ticks.push(max)
  return ticks
}

export function sceneAxes(data: SceneGeometry, direction: Point3, horizontal: Point3) {
  const [x, y, z] = data.axes
  const left: Point3 = [
    horizontal[0] >= 0 ? x.min : x.max,
    horizontal[1] >= 0 ? y.min : y.max,
    z.min,
  ]
  const starts: Point3[] = [
    [x.min, direction[1] >= 0 ? y.max : y.min, z.min],
    [direction[0] >= 0 ? x.max : x.min, y.min, z.min],
    left,
  ]
  return data.axes.map((axis, i) => {
    const start = starts[i]
    const end: Point3 = [...start]
    end[i] = axis.max
    return { start, end, axis, index: i }
  })
}

type Point2 = [number, number]
export interface SceneText {
  at: Point2
  text: string
  kind: 'tick' | 'axis' | 'object'
}
export interface SceneLine {
  start: Point2
  end: Point2
  frame?: boolean
}

export function sceneFrame(data: SceneGeometry): [Point3, Point3][] {
  if (!data.frame) return []
  const [x, y, z] = data.axes
  const edges: [Point3, Point3][] = []
  for (const a of [x.min, x.max]) {
    for (const b of [y.min, y.max])
      edges.push([
        [a, b, z.min],
        [a, b, z.max],
      ])
    for (const c of [z.min, z.max])
      edges.push([
        [a, y.min, c],
        [a, y.max, c],
      ])
  }
  for (const b of [y.min, y.max]) {
    for (const c of [z.min, z.max])
      edges.push([
        [x.min, b, c],
        [x.max, b, c],
      ])
  }
  return edges
}

export function layoutSceneAxes(
  data: SceneGeometry,
  axes: ReturnType<typeof sceneAxes>,
  project: (point: Point3) => Point2,
  width: number,
  height: number
) {
  const text: SceneText[] = []
  const occupied: { at: Point2; half: number }[] = []
  const lines: SceneLine[] = sceneFrame(data).map(([a, b]) => ({
    start: project(a),
    end: project(b),
    frame: true,
  }))
  function place(
    anchor: Point2,
    value: string,
    outward: Point2,
    distance: number,
    kind: SceneText['kind']
  ) {
    const half = Math.min(width / 2, Math.max(8, value.length * 3.8))
    for (const shift of [0, 9, -9, 18, -18, 30, -30]) {
      for (const extra of [0, 9, 18, 28, 40]) {
        const d = distance + extra
        const at: Point2 = [
          Math.max(half, Math.min(width - half, anchor[0] + outward[0] * d - outward[1] * shift)),
          Math.max(12, Math.min(height - 6, anchor[1] + outward[1] * d + outward[0] * shift)),
        ]
        if (
          occupied.some(
            (other) =>
              Math.abs(other.at[1] - at[1]) < 13 &&
              Math.abs(other.at[0] - at[0]) < other.half + half + 2
          )
        )
          continue
        occupied.push({ at, half })
        text.push({ at, text: value, kind })
        return
      }
    }
  }

  const projected = axes.map(({ start, end, axis, index }) => {
    const from = project(start)
    const to = project(end)
    lines.push({ start: from, end: to })
    const dx = to[0] - from[0]
    const dy = to[1] - from[1]
    const length = Math.hypot(dx, dy) || 1
    const normal: Point2 = [-dy / length, dx / length]
    const mid: Point2 = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]
    const sign = (mid[0] - width / 2) * normal[0] + (mid[1] - height / 2) * normal[1] >= 0 ? 1 : -1
    const outward: Point2 = [normal[0] * sign, normal[1] * sign]
    return { start, end, from, to, axis, index, outward }
  })
  // Give numeric endpoints their places before nearby titles.
  const ticks = projected.flatMap(({ start, axis, index, outward }) =>
    roundSceneTicks(axis.min, axis.max).map((value) => {
      const point: Point3 = [...start]
      point[index] = value
      return {
        value,
        at: project(point),
        outward,
        endpoint:
          Math.min(Math.abs(value - axis.min), Math.abs(value - axis.max)) <
          (axis.max - axis.min) * 1e-8,
      }
    })
  )
  ticks.sort((a, b) => Number(b.endpoint) - Number(a.endpoint))
  for (const { value, at, outward } of ticks) {
    lines.push({ start: at, end: [at[0] + 4 * outward[0], at[1] + 4 * outward[1]] })
    place(at, String(value), outward, 13, 'tick')
  }
  for (const { from, to, index, axis, outward } of projected) {
    const anchor =
      index === 2 || Math.abs(to[0] - width / 2) > Math.abs(from[0] - width / 2) ? to : from
    place(anchor, axis.title, outward, 30, 'axis')
  }
  for (const item of data.labels) place(project(item.position), item.text, [0, -1], 10, 'object')
  return { text, lines }
}
