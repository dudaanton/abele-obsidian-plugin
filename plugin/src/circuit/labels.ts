import { touches, type Wire } from './geometry'
import type { Rect } from './placement'
import type { Point } from './symbols'
import type { Circuit, Diagnostic } from './types'

export interface Label extends Point {
  pin: number
  net: number
  box: Rect
}

function overlapping(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  )
}

function verticalIndex<T>() {
  const bands = new Map<number, Set<T>>()
  const band = (y: number) => Math.floor(y / 128)
  return {
    add(value: T, top: number, bottom: number) {
      for (let i = band(top); i <= band(bottom); i++) {
        const bucket = bands.get(i) ?? new Set<T>()
        bucket.add(value)
        bands.set(i, bucket)
      }
    },
    near(top: number, bottom: number): Set<T> {
      const bucket = new Set<T>()
      for (let i = band(top); i <= band(bottom); i++) {
        for (const value of bands.get(i) ?? []) bucket.add(value)
      }
      return bucket
    },
  }
}

export function appendLabels(
  model: Circuit,
  parts: Rect[],
  wires: Wire[],
  labels: Label[],
  diagnostics: Diagnostic[],
  pending: { label: Label; stub: Wire; boxes: Rect[] }[]
): void {
  const wireIndex = verticalIndex<Wire>()
  const labelIndex = verticalIndex<Rect>()
  const indexWire = (wire: Wire) =>
    wireIndex.add(wire, Math.min(wire.a.y, wire.b.y), Math.max(wire.a.y, wire.b.y))
  wires.forEach(indexWire)
  for (const { label, stub, boxes } of pending) {
    const top = Math.min(label.box.y, stub.a.y, stub.b.y)
    const bottom = Math.max(label.box.y + label.box.height, stub.a.y, stub.b.y)
    if (
      parts.some((part) => overlapping(part, label.box)) ||
      [...labelIndex.near(top, bottom)].some(
        (box) => overlapping(box, label.box) || touches(stub, box)
      ) ||
      boxes.some((box) =>
        [...wireIndex.near(box.y, box.y + box.height)].some((wire) => touches(wire, box))
      )
    ) {
      diagnostics.push({
        ...model.nets[label.net].span,
        severity: 'error',
        code: 'label-clearance',
        message:
          'A named label would cover a wire. Shorten the net name or use draw label on the affected wires.',
      })
    }
    labels.push(label)
    wires.push(stub)
    labelIndex.add(label.box, label.box.y, label.box.y + label.box.height)
    indexWire(stub)
  }
}
