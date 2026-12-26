import type { Scalar } from '@/editor/physicsExpression'
import { translated, unit, type Point3 } from './fields'
import { sceneCoordinates, type PointSpec, type VectorSpec } from './points'

type Side = 'above' | 'below' | 'left' | 'right'
type Line = 'solid' | 'dashed' | 'dotted'
type Label = { label?: string; side?: Side; offset?: number }
type Stroke = Label & { line?: Line }
type Flat = { center: PointSpec; normal: VectorSpec; fill?: boolean }
type DrawingObject = Stroke &
  (
    | { type: 'wire'; points: PointSpec[] }
    | { type: 'point'; at: PointSpec }
    | ({ type: 'plane' | 'element'; size: [Scalar, Scalar]; direction?: VectorSpec } & Flat)
    | ({ type: 'circle'; radius: Scalar } & Flat)
    | ({ type: 'ring'; radii: [Scalar, Scalar] } & Flat)
    | {
        type: 'arrow'
        from: PointSpec
        to?: PointSpec
        direction?: VectorSpec
        along?: [PointSpec, PointSpec]
        length?: Scalar
        projections?: VectorSpec[]
      }
    | { type: 'angle' | 'right-angle'; points: [PointSpec, PointSpec, PointSpec]; radius?: Scalar }
    | { type: 'axes'; from?: PointSpec; length?: Scalar; labels?: [string, string, string] }
  )

export interface DrawingNote {
  text: string
  corner?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  position?: [number, number]
}

export interface DrawingSpec {
  look: 'drawing'
  title?: string
  params?: Record<string, Scalar>
  points?: Record<string, VectorSpec>
  view?: Partial<DrawingView>
  notes?: (string | DrawingNote)[]
  objects: DrawingObject[]
}

export interface DrawingView {
  azimuth: number
  elevation: number
  zoom: number
}
type Path = { points: Point3[]; line?: Line; arrow?: boolean; closed?: boolean; fill?: boolean }
interface DrawingLabel extends Label {
  at: Point3
  label: string
  along?: [Point3, Point3]
  sector?: [Point3, Point3, Point3]
}
interface Drawing {
  paths: Path[]
  dots: Point3[]
  labels: DrawingLabel[]
  notes: DrawingNote[]
  view: DrawingView
}

const subtract = (a: Point3, b: Point3): Point3 => translated(a, b, -1)
const dot = (a: Point3, b: Point3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Point3, b: Point3): Point3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

function direction(value: Point3, description: string) {
  const result = unit(value)
  if (!result) throw new Error(`Use a nonzero ${description}, such as [1, 0, 0].`)
  return result
}

export function buildDrawing(spec: DrawingSpec): Drawing {
  if (!Array.isArray(spec.objects) || !spec.objects.length || spec.objects.length > 64) {
    throw new Error('Use an objects list with one to 64 drawing objects.')
  }
  if (spec.notes && (!Array.isArray(spec.notes) || spec.notes.length > 16)) {
    throw new Error('Use a list of up to 16 drawing notes.')
  }
  const { scalar, vector, point } = sceneCoordinates(spec)
  const drawing: Drawing = {
    paths: [],
    dots: [],
    labels: [],
    notes: (spec.notes ?? []).map((note) => {
      const entry = typeof note === 'string' ? { text: note } : note
      if (typeof entry?.text !== 'string')
        throw new Error('Write each note as text or as {text, corner}.')
      if (
        entry.corner &&
        !['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(entry.corner)
      ) {
        throw new Error('Use top-left, top-right, bottom-left or bottom-right for a note corner.')
      }
      if (
        entry.position &&
        (!Array.isArray(entry.position) ||
          entry.position.length !== 2 ||
          !entry.position.every((value) => Number.isFinite(value) && value >= 0 && value <= 1))
      ) {
        throw new Error('Write a note position as [x, y] with fractions between 0 and 1.')
      }
      return entry
    }),
    view: {
      azimuth: scalar(spec.view?.azimuth ?? 24),
      elevation: scalar(spec.view?.elevation ?? 35),
      zoom: scalar(spec.view?.zoom ?? 1),
    },
  }
  if (Math.abs(drawing.view.elevation) > 85 || drawing.view.zoom < 0.25 || drawing.view.zoom > 3) {
    throw new Error('Use an elevation from -85 to 85 and zoom from 0.25 to 3.')
  }
  const positive = (value: Scalar, name: string) => {
    const number = scalar(value)
    if (number <= 0) throw new Error(`Use a positive ${name}.`)
    return number
  }
  const label = (at: Point3, style: Label, geometry?: Pick<DrawingLabel, 'along' | 'sector'>) => {
    if (style.label === undefined) return
    if (typeof style.label !== 'string') throw new Error('Write labels as text.')
    if (style.side && !['above', 'below', 'left', 'right'].includes(style.side)) {
      throw new Error('Use above, below, left or right for the label side.')
    }
    if (
      style.offset !== undefined &&
      (!Number.isFinite(style.offset) || style.offset < 0 || style.offset > 80)
    ) {
      throw new Error('Use a label offset between 0 and 80 pixels.')
    }
    drawing.labels.push({
      at,
      label: style.label,
      side: style.side,
      offset: style.offset,
      ...geometry,
    })
  }
  const midway = (a: Point3, b: Point3) => translated(a, subtract(b, a), 0.5)
  let vertices = 0
  const stroke = (
    points: Point3[],
    style: Stroke,
    options?: { arrow?: boolean; closed?: boolean; fill?: boolean }
  ) => {
    vertices += points.length
    if (vertices > 4096) throw new Error('Use fewer points or split the drawing into two blocks.')
    if (!points.every((p) => p.every(Number.isFinite)))
      throw new Error('Use smaller drawing coordinates.')
    drawing.paths.push({ points, line: style.line, ...options })
  }
  for (const object of spec.objects) {
    if (!object || typeof object !== 'object')
      throw new Error('Write a type for each drawing object.')
    if (object.line && !['solid', 'dashed', 'dotted'].includes(object.line)) {
      throw new Error('Use solid, dashed or dotted for line.')
    }
    switch (object.type) {
      case 'wire': {
        if (
          !Array.isArray(object.points) ||
          object.points.length < 2 ||
          object.points.length > 128
        ) {
          throw new Error('Use two to 128 points for a wire.')
        }
        const points = object.points.map(point)
        stroke(points, object)
        const middle = Math.floor(points.length / 2)
        const segment: [Point3, Point3] = [points[middle - 1], points[middle]]
        label(midway(...segment), object, { along: segment })
        break
      }
      case 'point': {
        const at = point(object.at)
        drawing.dots.push(at)
        label(at, object)
        break
      }
      case 'plane':
      case 'element':
      case 'circle':
      case 'ring': {
        const center = point(object.center)
        const normal = direction(vector(object.normal), 'plane normal')
        const reference: Point3 = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0]
        const inPlane =
          'direction' in object && object.direction
            ? vector(object.direction)
            : cross(reference, normal)
        const u = direction(
          translated(inPlane, normal, -dot(inPlane, normal)),
          'in-plane direction'
        )
        const v = cross(normal, u)
        const at = (x: number, y: number) => translated(translated(center, u, x), v, y)
        if ('size' in object) {
          if (object.size?.length !== 2) throw new Error('Write size as [width, height].')
          const x = positive(object.size[0], 'patch width') / 2
          const y = positive(object.size[1], 'patch height') / 2
          stroke([at(-x, -y), at(x, -y), at(x, y), at(-x, y)], object, {
            closed: true,
            fill: object.fill ?? object.type === 'element',
          })
        } else {
          const radii = object.type === 'circle' ? [object.radius] : object.radii
          if (!Array.isArray(radii) || (object.type === 'ring' && radii.length !== 2)) {
            throw new Error('Write radii as [inner, outer].')
          }
          const resolved = radii.map((radius) => positive(radius, 'radius'))
          if (resolved.length === 2 && resolved[0] >= resolved[1]) {
            throw new Error('Write ring radii in increasing order: [inner, outer].')
          }
          for (const radius of resolved) {
            stroke(
              Array.from({ length: 64 }, (_, i) => {
                const angle = (i * Math.PI) / 32
                return at(radius * Math.cos(angle), radius * Math.sin(angle))
              }),
              object,
              { closed: true, fill: object.type === 'circle' && object.fill }
            )
          }
        }
        label(center, object)
        break
      }
      case 'arrow': {
        const from = point(object.from)
        let to: Point3
        if (object.to !== undefined) to = point(object.to)
        else {
          const along = object.along
          if (!along && !object.direction)
            throw new Error('Give the arrow a to point, direction or along pair.')
          const u = direction(
            along ? subtract(point(along[1]), point(along[0])) : vector(object.direction),
            'arrow direction'
          )
          to = translated(from, u, positive(object.length ?? 1, 'arrow length'))
        }
        const delta = subtract(to, from)
        direction(delta, 'arrow direction')
        stroke([from, to], object, { arrow: true })
        label(to, object, { along: [from, to] })
        if (
          object.projections &&
          (!Array.isArray(object.projections) || object.projections.length > 3)
        ) {
          throw new Error('Use up to three projection directions.')
        }
        for (const axis of object.projections ?? []) {
          const u = direction(vector(axis), 'projection direction')
          const magnitude = dot(delta, u)
          if (Math.abs(magnitude) < 1e-10) continue
          const tip = translated(from, u, magnitude)
          stroke([from, tip], { line: 'dashed' }, { arrow: true })
          if (Math.hypot(...subtract(tip, to)) > 1e-10) stroke([tip, to], { line: 'dashed' })
        }
        break
      }
      case 'angle':
      case 'right-angle': {
        if (object.points?.length !== 3)
          throw new Error('Write angle points as [first, vertex, last].')
        const [first, vertex, last] = object.points.map(point)
        const u = direction(subtract(first, vertex), 'first angle arm')
        const v = direction(subtract(last, vertex), 'second angle arm')
        const cosine = Math.max(-1, Math.min(1, dot(u, v)))
        const normal = unit(cross(u, v))
        if (!normal || Math.hypot(...cross(u, v)) < 1e-7) {
          throw new Error('The angle points lie on one line. Choose a third point off that line.')
        }
        const radius = positive(object.radius ?? 0.35, 'angle radius')
        if (object.type === 'right-angle') {
          if (Math.abs(cosine) > 1e-6)
            throw new Error('Use perpendicular arms for a right-angle mark.')
          const a = translated(vertex, u, radius)
          const b = translated(a, v, radius)
          stroke([a, b, translated(vertex, v, radius)], object)
          label(b, object, { sector: [first, vertex, last] })
        } else {
          const theta = Math.acos(cosine)
          const tangent = cross(normal, u)
          const at = (angle: number) =>
            translated(
              translated(vertex, u, radius * Math.cos(angle)),
              tangent,
              radius * Math.sin(angle)
            )
          stroke(
            Array.from({ length: 25 }, (_, i) => at((theta * i) / 24)),
            object
          )
          label(at(theta / 2), object, { sector: [first, vertex, last] })
        }
        break
      }
      case 'axes': {
        const from = point(object.from ?? [0, 0, 0])
        const length = positive(object.length ?? 1, 'axis length')
        const directions: Point3[] = [
          [1, 0, 0],
          [0, 1, 0],
          [0, 0, 1],
        ]
        directions.forEach((u, i) => {
          const to = translated(from, u, length)
          stroke([from, to], object, { arrow: true })
          label(to, { label: (object.labels ?? ['x', 'y', 'z'])[i] })
        })
        break
      }
      default:
        throw new Error(
          'Use wire, point, plane, element, circle, ring, arrow, angle, right-angle or axes in drawing mode.'
        )
    }
  }
  return drawing
}

type Point2 = [number, number]

export function projectDrawing(
  drawing: Drawing,
  width: number,
  height: number | undefined,
  view: DrawingView,
  maxHeight = 460
) {
  const yaw = (view.azimuth * Math.PI) / 180
  const tilt = (view.elevation * Math.PI) / 180
  // Oblique projection leaves the world z direction vertical.
  const raw = ([x, y, z]: Point3): Point2 => [
    x * Math.cos(yaw) - y * Math.sin(yaw),
    -z - (x * Math.sin(yaw) + y * Math.cos(yaw)) * Math.sin(tilt),
  ]
  const all = [...drawing.paths.flatMap(({ points }) => points), ...drawing.dots].map(raw)
  const xs = all.map(([x]) => x)
  const ys = all.map(([, y]) => y)
  const left = Math.min(...xs),
    right = Math.max(...xs)
  const top = Math.min(...ys),
    bottom = Math.max(...ys)
  const padding = width < 280 ? 38 : 56
  const heightToFit = (Math.max(1, width - padding) * (bottom - top)) / Math.max(0.01, right - left)
  const viewportHeight =
    height ?? Math.ceil(Math.min(maxHeight, Math.max(80, heightToFit * view.zoom + padding)))
  const fit = (padding: number) =>
    Math.min(
      Math.max(1, width - padding) / Math.max(0.01, right - left),
      Math.max(1, viewportHeight - padding) / Math.max(0.01, bottom - top)
    )
  const scale = Math.min(fit(padding) * view.zoom, fit(26))
  const project = (point: Point3): Point2 => {
    const [x, y] = raw(point)
    return [
      width / 2 + (x - (left + right) / 2) * scale,
      viewportHeight / 2 + (y - (top + bottom) / 2) * scale,
    ]
  }
  return {
    height: viewportHeight,
    paths: drawing.paths.map((path) => ({ ...path, points: path.points.map(project) })),
    dots: drawing.dots.map(project),
    labels: drawing.labels.map(({ along, sector, ...label }) => {
      const segment = along && ([project(along[0]), project(along[1])] as const)
      let at = project(label.at)
      if (segment && label.at === along?.[1]) {
        const [[x, y], [u, v]] = segment
        // A short shaft reads as a single mark. Keep its caption beside the shaft.
        if (Math.hypot(u - x, v - y) < 44) at = [(x + u) / 2, (y + v) / 2]
      }
      return {
        ...label,
        at,
        along: segment,
        sector: sector && ([project(sector[0]), project(sector[1]), project(sector[2])] as const),
      }
    }),
  }
}

export type ProjectedDrawing = ReturnType<typeof projectDrawing>
type Box = { x: number; y: number; width: number; height: number }
type LabelSize = Pick<Box, 'width' | 'height'>

export function drawingArrowHead(points: Point2[]): [Point2, Point2, Point2] | undefined {
  const [x, y] = points[points.length - 1]
  const [a, b] = points[points.length - 2]
  const length = Math.hypot(x - a, y - b)
  if (length <= 1) return
  const ux = (x - a) / length
  const uy = (y - b) / length
  const head = Math.min(9, length * 0.45)
  const px = x - ux * head
  const py = y - uy * head
  const wing = head * 0.46
  return [
    [px - uy * wing, py + ux * wing],
    [x, y],
    [px + uy * wing, py - ux * wing],
  ]
}

function outsideSector(box: Box, sector: ProjectedDrawing['labels'][number]['sector']) {
  if (!sector) return false
  const [first, vertex, last] = sector
  const turn = (a: Point2, b: Point2) =>
    (a[0] - vertex[0]) * (b[1] - vertex[1]) - (a[1] - vertex[1]) * (b[0] - vertex[0])
  const orientation = turn(first, last)
  const center: Point2 = [box.x + box.width / 2, box.y + box.height / 2]
  return turn(first, center) * orientation < 0 || turn(center, last) * orientation < 0
}

function drawingSegments(projected: ProjectedDrawing) {
  return projected.paths.flatMap(({ points, closed, arrow }) => {
    const path = closed ? [...points, points[0]] : points
    const segments = path.slice(1).map((end, i) => [path[i], end] as const)
    const head = arrow && drawingArrowHead(points)
    if (head) segments.push([head[0], head[1]], [head[1], head[2]])
    return segments
  })
}

function overlapsLabel(a: Box, b: Box) {
  return (
    a.x < b.x + b.width + 3 &&
    b.x < a.x + a.width + 3 &&
    a.y < b.y + b.height + 3 &&
    b.y < a.y + a.height + 3
  )
}

export function fitDrawingLabels(
  projected: ProjectedDrawing,
  sizes: LabelSize[],
  width: number,
  height: number,
  shrink = true
) {
  const segments = drawingSegments(projected)
  let boxes = placeDrawingLabels(projected, sizes, width, height)
  let scale = 1
  for (const next of shrink ? [0.94, 0.88, 0.82] : []) {
    if (
      boxes.every(
        (box, i) =>
          !segments.some(([a, b]) => intersects(box, a, b)) &&
          !boxes.slice(0, i).some((other) => overlapsLabel(box, other))
      )
    )
      break
    scale = next
    boxes = placeDrawingLabels(
      projected,
      sizes.map(({ width, height }) => ({
        width: width * scale,
        height: height * scale,
      })),
      width,
      height
    )
  }
  return { boxes, scale }
}

export function placeDrawingLabels(
  projected: ProjectedDrawing,
  sizes: LabelSize[],
  width: number,
  height: number
): Box[] {
  const boxes: Box[] = []
  const occupied: Box[] = []
  const segments = drawingSegments(projected)
  const priority = projected.labels.map(({ sector, at }) =>
    sector ? 2 : Number(projected.dots.some(([x, y]) => x === at[0] && y === at[1]))
  )
  const order = projected.labels
    .map((_, i) => i)
    .sort((a, b) => priority[b] - priority[a] || sizes[b].width - sizes[a].width)
  for (const i of order) {
    const label = projected.labels[i]
    const size = sizes[i]
    const [x, y] = label.at
    const gap = Math.min(5 + (label.offset ?? 0), size.height)
    const preferred = label.side ?? 'above'
    const [start, end] = label.along ?? [
      [0, 0],
      [0, 0],
    ]
    const length = Math.hypot(end[0] - start[0], end[1] - start[1])
    let best: Box | undefined
    let bestScore = Infinity
    const consider = (dx: number, dy: number, cost: number) => {
      const rect = {
        ...size,
        x: Math.max(2, Math.min(width - size.width - 2, x + dx)),
        y: Math.max(2, Math.min(height - size.height - 2, y + dy)),
      }
      const gapFromAnchor = Math.hypot(
        Math.max(0, rect.x - x, x - rect.x - rect.width),
        Math.max(0, rect.y - y, y - rect.y - rect.height)
      )
      if (gapFromAnchor > size.height * 1.5) return Infinity
      const overlaps = occupied.some((box) => overlapsLabel(rect, box))
      const hit = segments.some(([a, b]) => intersects(rect, a, b))
      const outside = outsideSector(rect, label.sector)
      const opposite =
        (preferred === 'left' && dx + size.width / 2 > 0) ||
        (preferred === 'right' && dx + size.width / 2 < 0) ||
        (preferred === 'above' && dy + size.height / 2 > 0) ||
        (preferred === 'below' && dy + size.height / 2 < 0)
      const score =
        (outside ? size.height * (opposite ? 2 : 1) + 1 : 0) +
        (overlaps ? 10000 : 0) +
        (hit ? 1000 : 0) +
        cost
      if (score < bestScore) {
        best = rect
        bestScore = score
      }
      return score
    }
    if (label.sector) {
      for (const fraction of [0.25, 0.5, 0.75, 1, 1.125, 1.25]) {
        const distance = fraction * size.height
        for (let direction = 0; direction < 32; direction++) {
          const angle = (direction * Math.PI) / 16
          consider(
            distance * Math.cos(angle) - size.width / 2,
            distance * Math.sin(angle) - size.height / 2,
            distance
          )
        }
      }
    } else {
      candidates: for (const shift of [
        0, -4, 4, -8, 8, -12, 12, -16, 16, -24, 24, -32, 32, -40, 40,
      ]) {
        if (length && Math.abs(shift) > length / 2) continue
        for (const extra of [0, 3, 6, 9, 12, 16, 20]) {
          for (const side of ['above', 'below', 'left', 'right'] as const) {
            const distance = gap + extra
            const lateral = length ? (shift * (end[0] - start[0])) / length : 0
            const vertical = length ? (shift * (end[1] - start[1])) / length : 0
            const dx =
              side === 'above' || side === 'below'
                ? (length ? 0 : shift) - size.width / 2
                : side === 'left'
                  ? -size.width - distance
                  : distance
            const dy =
              side === 'left' || side === 'right'
                ? (length ? 0 : shift) - size.height / 2
                : side === 'above'
                  ? -size.height - distance
                  : distance
            const score = consider(
              dx + lateral,
              dy + vertical,
              extra * 2 + Math.abs(shift) + (side === preferred ? 0 : 18)
            )
            if (score === 0) break candidates
          }
        }
      }
      if (bestScore >= 1000) {
        const reach = 1.5 * size.height
        // Search the local area when the preferred alignment is boxed in by nearby objects.
        for (let dx = -reach - size.width; dx <= reach; dx += 3) {
          for (let dy = -reach - size.height; dy <= reach; dy += 3) {
            consider(dx, dy, Math.hypot(dx + size.width / 2, dy + size.height / 2))
          }
        }
      }
    }
    if (!best) consider(-size.width / 2, -size.height / 2, 0)
    if (best) {
      boxes[i] = best
      occupied.push(best)
    }
  }
  return boxes
}

function intersects(box: Box, a: Point2, b: Point2): boolean {
  let lo = 0,
    hi = 1
  const lower = [box.x - 2, box.y - 2]
  const upper = [box.x + box.width + 2, box.y + box.height + 2]
  for (const i of [0, 1]) {
    const delta = b[i] - a[i]
    if (Math.abs(delta) < 1e-10) {
      if (a[i] < lower[i] || a[i] > upper[i]) return false
    } else {
      const t0 = (lower[i] - a[i]) / delta
      const t1 = (upper[i] - a[i]) / delta
      lo = Math.max(lo, Math.min(t0, t1))
      hi = Math.min(hi, Math.max(t0, t1))
    }
  }
  return lo <= hi
}
