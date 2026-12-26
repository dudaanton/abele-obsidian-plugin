import { compileExpression, resolveParameters, type Scalar } from '@/editor/physicsExpression'
import type { Point3 } from './fields'

export type VectorSpec = [Scalar, Scalar, Scalar]
export type PointSpec = VectorSpec | string

export function sceneCoordinates(spec: {
  params?: Record<string, Scalar>
  points?: Record<string, VectorSpec>
}) {
  const params = resolveParameters(spec.params)
  const names = Object.keys(params)
  function scalar(source: Scalar) {
    const value = compileExpression(source, names).evaluate(params)
    if (!Number.isFinite(value)) throw new Error('Use finite scene coordinates and dimensions.')
    return value
  }
  function vector(source: VectorSpec): Point3 {
    if (!Array.isArray(source) || source.length !== 3) {
      throw new Error('Write coordinates as [x, y, z].')
    }
    return [scalar(source[0]), scalar(source[1]), scalar(source[2])]
  }
  const points = new Map<string, Point3>()
  if (spec.points && (typeof spec.points !== 'object' || Array.isArray(spec.points))) {
    throw new Error('Write named points as a mapping, such as points: { O: [0, 0, 0] }.')
  }
  const definitions = Object.entries(spec.points ?? {})
  if (definitions.length > 128) throw new Error('Use at most 128 named points.')
  for (const [name, position] of definitions) points.set(name, vector(position))
  function point(source: PointSpec): Point3 {
    if (typeof source !== 'string') return vector(source)
    const resolved = points.get(source)
    if (!resolved)
      throw new Error(`Unknown point "${source}". Define it under points or write [x, y, z].`)
    return resolved
  }
  return { params, names, scalar, vector, point }
}
