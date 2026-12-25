import { clearCrossing, horizontal, intersection, type Wire } from './geometry'
import type { Point } from './symbols'
import type { Circuit, Diagnostic } from './types'

interface Contact extends Point {
  net: number
  directions: Set<string>
}

export function verifyWires(model: Circuit, wires: Wire[]) {
  const diagnostics: Diagnostic[] = []
  const contacts = new Map<string, Contact>()
  const crossingPoints = new Map<number, Point[]>()
  const crossingGaps = new Map<number, number[]>()
  const ranges = wires
    .map(({ a, b }, index) => ({
      index,
      left: Math.min(a.x, b.x),
      right: Math.max(a.x, b.x),
      top: Math.min(a.y, b.y),
      bottom: Math.max(a.y, b.y),
    }))
    .sort((a, b) => a.left - b.left || a.index - b.index)

  function error(net: number, code: string, message: string): void {
    const { line, column, endColumn } = model.nets[net].span
    diagnostics.push({ line, column, endColumn, code, message, severity: 'error' })
  }

  for (const [i, first] of ranges.entries()) {
    const wire = wires[first.index]
    for (let j = i + 1; j < ranges.length && ranges[j].left <= first.right; j++) {
      const second = ranges[j]
      if (first.top > second.bottom || second.top > first.bottom) continue
      const other = wires[second.index]
      const point = intersection(wire, other)
      if (!point) continue
      if (point === 'overlap') {
        error(wire.net, 'wire-overlap', 'Wire segments overlap. Use draw label to separate them.')
        continue
      }
      if (wire.net === other.net) {
        const key = wire.net + ':' + point.x + ',' + point.y
        const contact = contacts.get(key) ?? {
          ...point,
          net: wire.net,
          directions: new Set<string>(),
        }
        for (const endpoint of [wire.a, wire.b, other.a, other.b]) {
          const dx = Math.sign(endpoint.x - point.x)
          const dy = Math.sign(endpoint.y - point.y)
          if (dx || dy) contact.directions.add(dx + ',' + dy)
        }
        contacts.set(key, contact)
      } else if (clearCrossing(wire, other, point)) {
        const vertical = horizontal(wire) ? second.index : first.index
        const gaps = crossingGaps.get(vertical) ?? []
        gaps.push(point.y)
        crossingGaps.set(vertical, gaps)
        for (const index of [first.index, second.index]) {
          const points = crossingPoints.get(index) ?? []
          points.push(point)
          crossingPoints.set(index, points)
        }
      } else {
        error(wire.net, 'wire-contact', 'Two nets would touch. Use named labels to separate them.')
      }
    }
  }

  const junctions = [...contacts.values()]
    .filter(({ directions }) => directions.size >= 3)
    .map(({ x, y, net }) => ({ x, y, net }))
  const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
  for (const [index, points] of crossingPoints) {
    points.sort((a, b) => a.x - b.x || a.y - b.y)
    if (
      points.some(
        (point, i) =>
          (i > 0 && distance(point, points[i - 1]) < 8) ||
          junctions.some((dot) => distance(dot, point) < 8)
      )
    ) {
      error(
        wires[index].net,
        'crossing-clearance',
        'Wire crossings are too close to distinguish. Use draw label on this net.'
      )
    }
  }
  return { junctions, crossingGaps, diagnostics }
}
