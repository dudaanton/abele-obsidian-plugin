import { compileExpression, type Scalar } from '@/editor/physicsExpression'
import { circularLoopField, traceField, translated, unit, type Field, type Point3 } from './fields'

import { sceneCoordinates, type PointSpec, type VectorSpec } from './points'

const coordinates = ['x', 'y', 'z'] as const
const TAU = 2 * Math.PI
type Domain = { min?: Scalar; max?: Scalar; samples?: number; variable?: string; title?: string }
type Expressions = Record<(typeof coordinates)[number], Scalar>
type Style = 'mesh' | 'solid' | 'wireframe'
type ObjectSpec = { color?: string } & ObjectGeometrySpec
type ObjectGeometrySpec =
  | { type: 'surface'; z: Scalar; samples?: [number, number]; style?: Style }
  | ({ type: 'parametric-surface'; u: Domain; v: Domain; style?: Style } & Expressions)
  | ({ type: 'curve'; t: Domain } & Expressions)
  | { type: 'wire'; points: PointSpec[] }
  | { type: 'arrow'; from: PointSpec; to: PointSpec; label?: string }
  | { type: 'plane'; center: PointSpec; normal: VectorSpec; size: [Scalar, Scalar]; style?: Style }
  | { type: 'sphere'; center: PointSpec; radius: Scalar; style?: Style }
  | {
      type: 'coil'
      id?: string
      axis?: 'x' | 'y' | 'z'
      center: PointSpec
      radius: Scalar
      length: Scalar
      turns: Scalar
      current: Scalar
    }
  | { type: 'vectors'; field: Expressions; grid?: Point3; normalize?: boolean }
  | {
      type: 'field-lines'
      field: Expressions | { model: 'circular-loops'; source: string }
      seeds: { from: PointSpec; to: PointSpec; count: number; rotations?: number }
      steps?: number
      arrows?: boolean
    }

interface Axis {
  min: number
  max: number
  variable: string
  title: string
}
export interface SceneSpec {
  look?: undefined
  points?: Record<string, VectorSpec>
  title?: string
  params?: Record<string, Scalar>
  view?: { azimuth?: number; elevation?: number; zoom?: number }
  axes?: Partial<Record<(typeof coordinates)[number], Domain>>
  aspect?: 'equal'
  objects: ObjectSpec[]
}

export interface SceneObjectRange {
  lineStart: number
  lineEnd: number
  triangleStart: number
  triangleEnd: number
  color?: string
  surface: boolean
}

export interface SceneGeometry {
  objects: SceneObjectRange[]
  frame?: boolean
  lines: Float32Array
  triangles: Float32Array
  axes: Axis[]
  title?: string
  labels: { position: Point3; text: string }[]
  view: { azimuth: number; elevation: number; zoom: number }
  equal: boolean
}

function count(value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Use an integer sample count between ${min} and ${max}.`)
  }
  return value
}

const mix = (min: number, max: number, fraction: number) => min * (1 - fraction) + max * fraction
const cross = (a: Point3, b: Point3): Point3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

export function buildScene(spec: SceneSpec): SceneGeometry {
  if (!Array.isArray(spec?.objects) || !spec.objects.length || spec.objects.length > 32) {
    throw new Error('Use an objects list with one to 32 scene objects.')
  }
  const { params, names, scalar, vector, point } = sceneCoordinates(spec)
  const domain = (
    input: Domain | undefined,
    variable: string,
    defaultMin = -1,
    defaultMax = 1
  ): Axis => {
    const min = scalar(input?.min ?? defaultMin)
    const max = scalar(input?.max ?? defaultMax)
    if (max <= min || !Number.isFinite(max - min))
      throw new Error('Use increasing finite axis bounds.')
    return { min, max, variable: input?.variable ?? variable, title: input?.title ?? variable }
  }
  const axes = coordinates.map((key) => domain(spec.axes?.[key], key))
  const span = axes.map(({ min, max }) => max - min)
  const step = Math.min(...span) / 95
  const lines: number[] = []
  const triangles: number[] = []
  const objects: SceneObjectRange[] = []
  const labels: SceneGeometry['labels'] = []
  let work = 60000000
  const coils = new Map<string, { field: Field; cost: number; quarterTurns: boolean }>()
  const inside = (point: Point3) =>
    axes.every(({ min, max }, i) => point[i] >= min && point[i] <= max)
  const spend = (cost: number) => {
    work -= cost
    if (work < 0) throw new Error('Reduce the scene sample counts, field steps or coil turns.')
  }
  function emit(output: number[], ...points: Point3[]) {
    if ((lines.length + triangles.length) / 3 + points.length > 100000) {
      throw new Error('Reduce the scene sample counts to fit 100,000 vertices.')
    }
    output.push(...points.flat())
  }
  function segment(a: Point3, b: Point3) {
    if (!a.every(Number.isFinite) || !b.every(Number.isFinite)) return
    let first = 0
    let last = 1
    for (const [i, { min, max }] of axes.entries()) {
      if (a[i] === b[i]) {
        if (a[i] < min || a[i] > max) return
      } else {
        const u = (min - a[i]) / (b[i] - a[i])
        const v = (max - a[i]) / (b[i] - a[i])
        first = Math.max(first, Math.min(u, v))
        last = Math.min(last, Math.max(u, v))
      }
    }
    if (first > last) return
    const at = (fraction: number) => a.map((v, i) => mix(v, b[i], fraction)) as Point3
    emit(lines, at(first), at(last))
  }
  function path(points: Point3[]) {
    for (let i = 1; i < points.length; i++) segment(points[i - 1], points[i])
  }
  function arrow(from: Point3, to: Point3, headLength?: number) {
    segment(from, to)
    const delta = to.map((value, i) => value - from[i]) as Point3
    const direction = unit(delta)
    if (!direction) return
    const length = headLength ?? Math.min(Math.hypot(...delta) * 0.3, step * 6)
    const base = translated(to, direction, -length)
    const perpendicular = unit(
      cross(direction, Math.abs(direction[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])
    )
    if (perpendicular) {
      const width = headLength === undefined ? Math.hypot(...delta) * 0.12 : length * 0.48
      segment(to, translated(base, perpendicular, width))
      segment(to, translated(base, perpendicular, -width))
    }
  }
  function expressions(sources: Scalar[], variables: string[]) {
    if (
      new Set(variables).size !== variables.length ||
      variables.some(
        (name) => !/^[A-Za-z_][A-Za-z_0-9]*$/.test(name) || [...names, 'pi', 'e'].includes(name)
      )
    ) {
      throw new Error('Use distinct variable names that differ from parameters and constants.')
    }
    const compiled = sources.map((source) => compileExpression(source, [...names, ...variables]))
    const cost = sources.reduce<number>((sum, source) => sum + String(source).length, 0)
    const values = { ...params }
    return (...args: number[]) => {
      spend(cost)
      variables.forEach((name, i) => {
        values[name] = args[i]
      })
      return compiled.map((formula) => formula.evaluate(values)) as Point3
    }
  }
  function mesh(
    u: Axis,
    v: Axis,
    rows: number,
    columns: number,
    sample: (u: number, v: number) => Point3,
    style: Style = 'mesh',
    discontinuities = true
  ) {
    const grid = Array.from({ length: count(rows, 2, 129) }, (_, row) =>
      Array.from({ length: count(columns, 2, 129) }, (_, col) =>
        sample(mix(u.min, u.max, row / (rows - 1)), mix(v.min, v.max, col / (columns - 1)))
      )
    )
    const connects = (a: Point3, b: Point3) =>
      !discontinuities || a.every((coordinate, i) => Math.abs(coordinate - b[i]) <= span[i] * 0.6)
    const face = (a: Point3, b: Point3, c: Point3) => {
      if (
        ![a, b, c].every((point) => point.every(Number.isFinite)) ||
        !connects(a, b) ||
        !connects(b, c) ||
        !connects(c, a)
      )
        return
      let polygon = [a, b, c]
      if (!polygon.every(inside)) {
        for (const [i, { min, max }] of axes.entries()) {
          for (const [bound, sign] of [
            [min, 1],
            [max, -1],
          ]) {
            const clipped: Point3[] = []
            for (const [j, end] of polygon.entries()) {
              const start = polygon[(j + polygon.length - 1) % polygon.length]
              const endInside = (end[i] - bound) * sign >= 0
              const startInside = (start[i] - bound) * sign >= 0
              if (endInside !== startInside) {
                const fraction = (bound - start[i]) / (end[i] - start[i])
                const intersection = start.map((value, k) => mix(value, end[k], fraction)) as Point3
                intersection[i] = bound
                clipped.push(intersection)
              }
              if (endInside) clipped.push(end)
            }
            polygon = clipped
          }
        }
      }
      for (let j = 2; j < polygon.length; j++)
        emit(triangles, polygon[0], polygon[j - 1], polygon[j])
    }
    const gridLines = (length: number) => {
      const divisions = Math.min(20, length - 1)
      return new Set(
        Array.from({ length: divisions + 1 }, (_, index) =>
          Math.round((index * (length - 1)) / divisions)
        )
      )
    }
    const meshRows = gridLines(rows)
    const meshColumns = gridLines(columns)
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const a = grid[row][column]
        const b = grid[row + 1]?.[column]
        const c = grid[row][column + 1]
        const d = grid[row + 1]?.[column + 1]
        if (style !== 'solid') {
          if (b && meshColumns.has(column) && connects(a, b)) segment(a, b)
          if (c && meshRows.has(row) && connects(a, c)) segment(a, c)
        }
        if (style !== 'wireframe' && b && c && d) {
          face(a, b, c)
          face(c, b, d)
        }
      }
    }
  }
  for (const object of spec.objects) {
    const lineStart = lines.length
    const triangleStart = triangles.length
    if (
      object.color !== undefined &&
      (typeof object.color !== 'string' || !/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(object.color))
    ) {
      throw new Error('Use a hex color for an object, such as "#336699".')
    }
    switch (object.type) {
      case 'surface': {
        const [u, v] = axes
        const height = expressions([object.z], [u.variable, v.variable])
        mesh(u, v, ...(object.samples ?? [49, 49]), (x, y) => [x, y, height(x, y)[0]], object.style)
        break
      }
      case 'parametric-surface':
        mesh(
          domain(object.u, 'u', 0, TAU),
          domain(object.v, 'v', 0, TAU),
          object.u?.samples ?? 49,
          object.v?.samples ?? 33,
          expressions(
            coordinates.map((key) => object[key]),
            ['u', 'v']
          ),
          object.style
        )
        break
      case 'curve': {
        const { min, max } = domain(object.t, 't', 0, TAU)
        const samples = count(object.t?.samples ?? 401, 2, 4000)
        const sample = expressions(
          coordinates.map((key) => object[key]),
          ['t']
        )
        path(Array.from({ length: samples }, (_, i) => sample(mix(min, max, i / (samples - 1)))))
        break
      }
      case 'wire':
        count(object.points?.length, 2, 4000)
        path(object.points.map(point))
        break
      case 'arrow': {
        const to = point(object.to)
        arrow(point(object.from), to)
        if (object.label && inside(to)) labels.push({ position: to, text: object.label })
        break
      }
      case 'plane': {
        const center = point(object.center)
        const normal = unit(vector(object.normal))
        if (!normal) throw new Error('Use a nonzero plane normal.')
        const u = unit(cross(normal, Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]))
        if (!u) throw new Error('Use a finite plane normal.')
        const v = cross(normal, u)
        const [width, height] = object.size.map(scalar)
        mesh(
          domain(undefined, 'u', -width / 2, width / 2),
          domain(undefined, 'v', -height / 2, height / 2),
          9,
          9,
          (x, y) => translated(translated(center, u, x), v, y),
          object.style,
          false
        )
        break
      }
      case 'sphere': {
        const center = point(object.center)
        const radius = scalar(object.radius)
        if (radius <= 0) throw new Error('Use a positive sphere radius.')
        mesh(
          domain(undefined, 'u', 0, TAU),
          domain(undefined, 'v', 0, Math.PI),
          33,
          17,
          (u, v) =>
            translated(
              center,
              [Math.cos(u) * Math.sin(v), Math.sin(u) * Math.sin(v), Math.cos(v)],
              radius
            ),
          object.style,
          false
        )
        break
      }
      case 'coil': {
        const center = point(object.center)
        const radius = scalar(object.radius)
        const length = scalar(object.length)
        const turns = count(scalar(object.turns), 1, 48)
        const current = scalar(object.current)
        const axis = coordinates.indexOf(object.axis ?? 'z')
        if (radius <= 0 || length < 0 || axis < 0)
          throw new Error('Use a positive coil radius, nonnegative length and axis x, y or z.')
        const toWorld = ([x, y, z]: Point3): Point3 => {
          const point: Point3 = [0, 0, 0]
          point[(axis + 1) % 3] = x
          point[(axis + 2) % 3] = y
          point[axis] = z
          return point
        }
        path(
          Array.from({ length: turns * 48 + 1 }, (_, index) => {
            const angle = (TAU * index) / 48
            const axial = length * (index / (turns * 48) - 0.5)
            return translated(
              center,
              toWorld([radius * Math.cos(angle), radius * Math.sin(angle), axial]),
              1
            )
          })
        )
        if (object.id) {
          if (coils.has(object.id)) throw new Error('Use a unique id for each coil.')
          coils.set(object.id, {
            cost: turns * 64,
            quarterTurns:
              axis === 2 &&
              center[0] === 0 &&
              center[1] === 0 &&
              axes[0].min === axes[1].min &&
              axes[0].max === axes[1].max &&
              axes[0].min === -axes[0].max,
            field(point) {
              const x = point[(axis + 1) % 3] - center[(axis + 1) % 3]
              const y = point[(axis + 2) % 3] - center[(axis + 2) % 3]
              const z = point[axis] - center[axis]
              let result: Point3 = [0, 0, 0]
              for (let index = 0; index < turns; index++) {
                const axial = length * ((index + 0.5) / turns - 0.5)
                const loop = circularLoopField(radius, current, [x, y, z - axial])
                if (!loop) return
                result = translated(result, loop, 1)
              }
              return toWorld(result)
            },
          })
        }
        break
      }
      case 'vectors': {
        const grid = (object.grid ?? [7, 7, 3]).map((value) => count(value, 1, 20))
        const size = grid.reduce((product, value) => product * value, 1)
        count(size, 1, 1000)
        const sample = expressions(
          coordinates.map((key) => object.field[key]),
          [...coordinates]
        )
        for (let index = 0; index < size; index++) {
          const indices = [
            index % grid[0],
            Math.floor(index / grid[0]) % grid[1],
            Math.floor(index / (grid[0] * grid[1])),
          ]
          const point = axes.map(({ min, max }, i) =>
            mix(min, max, (indices[i] + 0.5) / grid[i])
          ) as Point3
          const field = sample(...point)
          const direction = object.normalize ? unit(field) : field
          if (direction) arrow(point, translated(point, direction, step * 10))
        }
        break
      }
      case 'field-lines': {
        const from = point(object.seeds.from)
        const to = point(object.seeds.to)
        const seeds = count(object.seeds.count, 1, 24)
        const rotations = count(object.seeds.rotations ?? 1, 1, 12)
        const steps = count(object.steps ?? 200, 1, 600)
        count(seeds * rotations * steps * 2, 1, 20000)
        let field: Field
        let reuseRotations = false
        if ('model' in object.field) {
          const coil = coils.get(object.field.source)
          if (!coil || object.field.model !== 'circular-loops')
            throw new Error('Set field.source to the id of a preceding coil.')
          reuseRotations = coil.quarterTurns && (rotations === 2 || rotations === 4)
          // Count loop elements before each field evaluation.
          field = (point) => {
            spend(coil.cost)
            return coil.field(point)
          }
        } else {
          const expressionsByAxis = object.field
          const sample = expressions(
            coordinates.map((key) => expressionsByAxis[key]),
            [...coordinates]
          )
          field = (point) => sample(...point)
        }
        for (let i = 0; i < seeds; i++) {
          const seed = from.map((value, axis) =>
            mix(value, to[axis], seeds === 1 ? 0 : i / (seeds - 1))
          ) as Point3
          const trace = (start: Point3) => {
            const forwards = traceField(field, start, step, steps, inside)
            const closed = forwards.length > 1 && forwards.at(-1) === start
            return {
              backwards: closed ? [] : traceField(field, start, -step, steps, inside),
              forwards,
              closed,
            }
          }
          // Centered circular loops and a square symmetric box have the same trajectories
          // after a quarter turn, including where the integration reaches the box boundary.
          const original = reuseRotations ? trace(seed) : undefined
          for (let angle = 0; angle < rotations; angle++) {
            const theta = (angle * TAU) / rotations
            const cos = Math.cos(theta)
            const sin = Math.sin(theta)
            const rotate = ([x, y, z]: Point3): Point3 => [x * cos - y * sin, x * sin + y * cos, z]
            const { backwards, forwards, closed } = original
              ? {
                  backwards: original.backwards.map(rotate),
                  forwards: original.forwards.map(rotate),
                  closed: original.closed,
                }
              : trace(rotate(seed))
            if (!forwards.length || (!closed && !backwards.length)) continue
            path(backwards)
            path(forwards)
            if (object.arrows !== false) {
              const tip = Math.floor(forwards.length * 0.72)
              if (tip > 1) arrow(forwards[tip - 2], forwards[tip], step * 2.8)
              const reverseTip = Math.floor(backwards.length * 0.72)
              if (reverseTip > 1)
                arrow(backwards[reverseTip], backwards[reverseTip - 2], step * 2.8)
            }
          }
        }
        break
      }
      default:
        throw new Error(
          'Use surface, parametric-surface, curve, wire, arrow, plane, sphere, coil, vectors or field-lines.'
        )
    }
    objects.push({
      lineStart,
      lineEnd: lines.length,
      triangleStart,
      triangleEnd: triangles.length,
      color: object.color,
      surface: object.type === 'surface' || object.type === 'parametric-surface',
    })
  }
  if (!lines.length && !triangles.length)
    throw new Error('No geometry is visible. Check formulas and axis bounds.')
  const azimuth = scalar(spec.view?.azimuth ?? 38)
  const elevation = scalar(spec.view?.elevation ?? 25)
  const zoom = scalar(spec.view?.zoom ?? 1)
  if (Math.abs(elevation) >= 90 || zoom < 0.25 || zoom > 3) {
    throw new Error('Use elevation between -90° and 90° and zoom between 0.25 and 3.')
  }
  return {
    objects,
    frame: spec.objects.some(({ type }) => type === 'field-lines'),
    lines: Float32Array.from(lines),
    triangles: Float32Array.from(triangles),
    axes,
    title: spec.title,
    labels,
    view: { azimuth, elevation, zoom },
    equal: spec.aspect === 'equal',
  }
}
