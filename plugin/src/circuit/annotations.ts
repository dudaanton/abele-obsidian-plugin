import { measureMathLabel, parseMathLabel } from '../math/labels'
import { equal, horizontal, touches, type Wire } from './geometry'
import { textWidth } from './metrics'
import type { Placement, Rect } from './placement'
import { symbolOrigin, type Point } from './symbols'
import type { Circuit, Diagnostic } from './types'

const length = ({ a, b }: Pick<Wire, 'a' | 'b'>) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)

function overlaps(a: Rect, b: Rect): boolean {
  return (
    a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
  )
}

function bounds(points: Point[], padding: number): Rect {
  const x = Math.min(...points.map(({ x }) => x)) - padding
  const y = Math.min(...points.map(({ y }) => y)) - padding
  return {
    x,
    y,
    width: Math.max(...points.map(({ x }) => x)) + padding - x,
    height: Math.max(...points.map(({ y }) => y)) + padding - y,
  }
}

function cornerArrow(wires: Wire[], reverse: boolean, terminals: Point[]) {
  for (const first of wires) {
    const second = wires.find(
      (wire) => equal(first.b, wire.a) && horizontal(first) !== horizontal(wire)
    )
    if (!second || length(first) < 52 || length(second) < 30) continue
    const corner = first.b
    const start = reverse ? second.b : first.a
    const end = reverse ? first.a : second.b
    const incoming = { x: Math.sign(corner.x - start.x), y: Math.sign(corner.y - start.y) }
    const outgoing = { x: Math.sign(end.x - corner.x), y: Math.sign(end.y - corner.y) }
    const offset = 21
    const extension = terminals.some((pin) => equal(pin, end)) ? 20 : -3
    const control = {
      x: corner.x + offset * (outgoing.x - incoming.x),
      y: corner.y + offset * (outgoing.y - incoming.y),
    }
    const entry = {
      x: control.x - incoming.x * Math.min(96, length({ a: start, b: corner }) - 16),
      y: control.y - incoming.y * Math.min(96, length({ a: start, b: corner }) - 16),
    }
    const a = { x: control.x - incoming.x * 11, y: control.y - incoming.y * 11 }
    const exit = { x: control.x + outgoing.x * 11, y: control.y + outgoing.y * 11 }
    const b = {
      x: end.x - incoming.x * offset + outgoing.x * extension,
      y: end.y - incoming.y * offset + outgoing.y * extension,
    }
    const cornerPath = `M ${entry.x} ${entry.y} L ${a.x} ${a.y} Q ${control.x} ${control.y} ${exit.x} ${exit.y} L ${b.x} ${b.y}`
    return { a, b, control, entry, exit, outgoing, cornerPath }
  }
}

export function placeAnnotations(
  model: Circuit,
  placement: Placement,
  wires: Wire[],
  labels: Rect[]
) {
  const annotations: {
    a: Point
    b: Point
    control: Point
    head: Point[]
    label: string
    caption: Point
    bounds: Rect[]
    panel?: string
    cornerPath?: string
  }[] = []
  const boxes: Rect[] = []
  const diagnostics: Diagnostic[] = []
  for (const { kind, target, side, reverse, curved, label, span } of model.arrows ?? []) {
    const component = model.components.find(({ ref }) => ref === target)
    const net = model.nets.findIndex(({ name }) => name === target)
    const routed = kind === 'current' && net >= 0 ? wires.filter((wire) => wire.net === net) : []
    const panel =
      component?.panel ?? model.components[model.pins[model.nets[net]?.pins[0]]?.component]?.panel
    const corner =
      curved && !component ? cornerArrow(routed, reverse, placement.terminals) : undefined
    if (corner) {
      const { a, b, control, entry, exit, outgoing, cornerPath } = corner
      const angle = Math.atan2(outgoing.y, outgoing.x)
      const head = [-0.48, 0.48].map((turn) => ({
        x: b.x - 8 * Math.cos(angle + turn),
        y: b.y - 8 * Math.sin(angle + turn),
      }))
      const metrics = measureMathLabel(parseMathLabel(label), (value) => textWidth(value) * 1.5, 21)
      const occupied = [
        bounds([entry, a], 2),
        bounds([a, control, exit], 2),
        bounds([exit, b, ...head], 2),
      ]
      const bodies = placement.parts.map((part, id) => {
        if (!part.symbol) return part
        const { kind } = model.components[id]
        const origin = symbolOrigin(kind)
        const vertical = part.symbol.anchors.every(({ x }) => x === 0)
        const span = kind === 'network' ? 72 : 32
        const width = kind === 'R' && vertical ? 12 : span
        const height = kind === 'R' && !vertical ? 12 : span
        return {
          x: part.x + origin - width,
          y: part.y + origin - height,
          width: 2 * width,
          height: 2 * height,
        }
      })
      const clear = (box: Rect) =>
        !wires.some((wire) => touches(wire, box)) &&
        ![...bodies, ...labels, ...boxes].some((other) => overlaps(box, other))
      const [first, , last] = occupied
      const candidates = [first, last].flatMap((leg) => {
        const x = leg.x + leg.width / 2
        const y = leg.y + leg.height / 2
        return [
          { side: 'above', x: x - metrics.width / 2, y: leg.y - metrics.bottom - 5 },
          { side: 'below', x: x - metrics.width / 2, y: leg.y + leg.height - metrics.top + 5 },
          { side: 'left', x: leg.x - metrics.width - 5, y: y - (metrics.top + metrics.bottom) / 2 },
          { side: 'right', x: leg.x + leg.width + 5, y: y - (metrics.top + metrics.bottom) / 2 },
        ]
      })
      const captionBounds = ({ x, y }: Point): Rect => ({
        x,
        y: y + metrics.top,
        width: metrics.width,
        height: metrics.bottom - metrics.top,
      })
      const caption =
        occupied.every(clear) &&
        candidates.find((candidate) => {
          if (side && side !== candidate.side) return false
          const box = captionBounds(candidate)
          return clear(box) && occupied.every((stroke) => !overlaps(stroke, box))
        })
      if (caption) {
        occupied.push(captionBounds(caption))
        boxes.push(...occupied)
        annotations.push({
          a,
          b,
          control,
          head,
          caption,
          label,
          panel,
          cornerPath,
          bounds: occupied,
        })
        continue
      }
    }
    const terminals = component?.pins.map((id) => placement.terminals[id])
    const segment =
      terminals?.length === 2
        ? { a: terminals[0], b: terminals[1] }
        : kind === 'current' && net >= 0
          ? [...routed].sort((a, b) => length(b) - length(a))[0]
          : undefined
    if (
      !segment ||
      length(segment) < 24 ||
      (segment.a.x !== segment.b.x && segment.a.y !== segment.b.y)
    ) {
      diagnostics.push({
        ...span,
        severity: 'error',
        code: 'annotation-target',
        message:
          'Use a two-terminal component for across, or a two-terminal component or visible net for along.',
      })
      continue
    }
    const start = reverse ? segment.b : segment.a
    const end = reverse ? segment.a : segment.b
    const vertical = start.x === end.x
    const sides = vertical ? ['left', 'right'] : ['above', 'below']
    const metrics = measureMathLabel(parseMathLabel(label), (value) => textWidth(value) * 1.5, 21)
    let placed = false
    for (const candidate of side ? [side] : sides) {
      if (!sides.includes(candidate)) continue
      const sign = candidate === 'left' || candidate === 'above' ? -1 : 1
      const offset = (component ? 56 : 18) * sign
      const dx = Math.sign(end.x - start.x)
      const dy = Math.sign(end.y - start.y)
      const a = {
        x: start.x + (vertical ? offset : dx * 6),
        y: start.y + (vertical ? dy * 6 : offset),
      }
      const b = {
        x: end.x + (vertical ? offset : -dx * 6),
        y: end.y + (vertical ? -dy * 6 : offset),
      }
      const control = {
        x: (a.x + b.x) / 2,
        y: (a.y + b.y) / 2,
      }
      const angle = Math.atan2(b.y - a.y, b.x - a.x)
      const head = [-0.48, 0.48].map((turn) => ({
        x: b.x - 8 * Math.cos(angle + turn),
        y: b.y - 8 * Math.sin(angle + turn),
      }))
      const caption = {
        x: vertical
          ? control.x + (sign < 0 ? -metrics.width - 6 : 6)
          : control.x - metrics.width / 2,
        y: vertical
          ? control.y + 4
          : control.y + (sign < 0 ? -metrics.bottom - 6 : -metrics.top + 6),
      }
      const arrowBox = bounds([a, b, control, ...head], 2)
      const captionBox = {
        x: caption.x,
        y: caption.y + metrics.top,
        width: metrics.width,
        height: metrics.bottom - metrics.top,
      }
      const obstacles = [...placement.parts, ...labels, ...boxes]
      if (
        overlaps(arrowBox, captionBox) ||
        [arrowBox, captionBox].some(
          (box) =>
            obstacles.some((obstacle) => overlaps(box, obstacle)) ||
            wires.some((wire) => touches(wire, box))
        )
      )
        continue
      boxes.push(arrowBox, captionBox)
      annotations.push({
        a,
        b,
        control,
        head,
        label,
        caption,
        panel,
        bounds: [arrowBox, captionBox],
      })
      placed = true
      break
    }
    if (!placed) {
      diagnostics.push({
        ...span,
        severity: 'error',
        code: 'annotation-overlap',
        message:
          'Move the annotation with above, below, left or right, or leave more space beside its target.',
      })
    }
  }
  return { annotations, boxes, diagnostics }
}
