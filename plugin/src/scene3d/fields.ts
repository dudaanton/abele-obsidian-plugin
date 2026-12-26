export type Point3 = [number, number, number]
export type Field = (point: Point3) => Point3 | undefined

const circle = Array.from({ length: 64 }, (_, index) => {
  const angle = (2 * Math.PI * index) / 64
  return [Math.cos(angle), Math.sin(angle)] as const
})

/** Midpoint quadrature of the Biot–Savart integral in SI units. */
export function circularLoopField(
  radius: number,
  current: number,
  [x, y, z]: Point3
): Point3 | undefined {
  if (Math.hypot(Math.hypot(x, y) - radius, z) < radius / 32) return
  const factor = 1e-7 * current * radius * ((2 * Math.PI) / circle.length)
  const field: Point3 = [0, 0, 0]
  for (const [cos, sin] of circle) {
    const dx = x - radius * cos
    const dy = y - radius * sin
    const distanceSquared = dx * dx + dy * dy + z * z
    const weight = factor / (distanceSquared * Math.sqrt(distanceSquared))
    field[0] += weight * cos * z
    field[1] += weight * sin * z
    field[2] -= weight * (sin * dy + cos * dx)
  }
  return field.every(Number.isFinite) ? field : undefined
}

export function translated(point: Point3, direction: Point3, scale: number): Point3 {
  return [
    point[0] + direction[0] * scale,
    point[1] + direction[1] * scale,
    point[2] + direction[2] * scale,
  ]
}

export function unit(vector: Point3): Point3 | undefined {
  const length = Math.hypot(...vector)
  if (length > 1e-20 && Number.isFinite(length)) {
    return [vector[0] / length, vector[1] / length, vector[2] / length]
  }
}

export function traceField(
  field: Field,
  seed: Point3,
  step: number,
  limit: number,
  inside: (point: Point3) => boolean
): Point3[] {
  const normalized = (point: Point3) => {
    const vector = field(point)
    return vector && unit(vector)
  }
  if (!inside(seed)) return []
  const points = [seed]
  let point = seed
  function boundary(end: Point3) {
    // Each crossing starts inside the rectangular frame. Bisect this last step
    // so the visible polyline reaches the boundary even when an RK stage exits.
    const delta = translated(end, point, -1)
    let lo = 0
    let hi = 1
    for (let i = 0; i < 32; i++) {
      const t = (lo + hi) / 2
      if (inside(translated(point, delta, t))) lo = t
      else hi = t
    }
    points.push(translated(point, delta, hi))
    return points
  }
  for (let index = 0; index < limit; index++) {
    const a = normalized(point)
    if (!a) break
    const stageB = translated(point, a, step / 2)
    if (!inside(stageB)) return boundary(stageB)
    const b = normalized(stageB)
    if (!b) break
    const stageC = translated(point, b, step / 2)
    if (!inside(stageC)) return boundary(stageC)
    const c = normalized(stageC)
    if (!c) break
    const stageD = translated(point, c, step)
    if (!inside(stageD)) return boundary(stageD)
    const d = normalized(stageD)
    if (!d) break
    const next: Point3 = [
      point[0] + (step * (a[0] + 2 * b[0] + 2 * c[0] + d[0])) / 6,
      point[1] + (step * (a[1] + 2 * b[1] + 2 * c[1] + d[1])) / 6,
      point[2] + (step * (a[2] + 2 * b[2] + 2 * c[2] + d[2])) / 6,
    ]
    if (!inside(next)) return boundary(next)
    const separation = Math.hypot(next[0] - seed[0], next[1] - seed[1], next[2] - seed[2])
    if (index > 12 && separation < Math.abs(step)) {
      points.push(seed)
      return points
    }
    points.push(next)
    point = next
  }
  // An exhausted budget or singular field does not define an endpoint.
  return []
}
