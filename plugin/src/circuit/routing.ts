import {
  between,
  clearCrossing,
  equal,
  horizontal,
  intersection,
  touches,
  type Wire,
} from './geometry'
import { verifyWires } from './verify'
import { candidates, dedicatedLane, searchChannels } from './search'
import type { Point } from './symbols'
import { pinPitch, textWidth, type Placement, type Rect } from './placement'
import type { Circuit, Diagnostic } from './types'

export type { Wire } from './geometry'

interface Label extends Point {
  pin: number
  net: number
  box: Rect
}

interface Routing {
  wires: Wire[]
  junctions: (Point & { net: number })[]
  labels: Label[]
  crossingGaps: Map<number, number[]>
  diagnostics: Diagnostic[]
}

export function routeCircuit(model: Circuit, placement: Placement): Routing {
  return routeWithLabels(model, placement, new Set())
}

function routeWithLabels(
  model: Circuit,
  placement: Placement,
  fixedLabels: ReadonlySet<number>
): Routing {
  const { parts, terminals } = placement
  const diagnostics: Diagnostic[] = []
  const labels: Label[] = []
  const wires: Wire[] = []
  const occupied =
    model.nets.length >= 24
      ? { x: new Map<number, Wire[]>(), y: new Map<number, Wire[]>() }
      : undefined
  const band = (position: number) => Math.floor(position / 512)
  function reserveWire(wire: Wire): void {
    wires.push(wire)
    if (!occupied) return
    for (const axis of ['x', 'y'] as const) {
      const first = band(Math.min(wire.a[axis], wire.b[axis]))
      const last = band(Math.max(wire.a[axis], wire.b[axis]))
      for (let lane = first; lane <= last; lane++) {
        const bucket = occupied[axis].get(lane) ?? []
        bucket.push(wire)
        occupied[axis].set(lane, bucket)
      }
    }
  }
  function occupiedAlong(wire: Wire): Wire[] {
    if (!occupied) return wires
    const axis = horizontal(wire) ? 'y' : 'x'
    return occupied[axis].get(band(wire.a[axis])) ?? []
  }

  const escapes = terminals.map((anchor, id) => {
    const part = parts[model.pins[id].component]
    const point = { x: anchor.x, y: anchor.y }
    if (anchor.side === 'left') point.x = part.x - 16
    if (anchor.side === 'right') point.x = part.x + part.width + 16
    if (anchor.side === 'top') point.y = part.y - 16
    if (anchor.side === 'bottom') point.y = part.y + part.height + 16
    return point
  })
  const stubs = terminals.map(
    (a, id): Wire => ({ a, b: escapes[id], net: model.pins[id].net ?? -1 })
  )
  const reservedLabels = escapes.map((point, pin): Label | undefined => {
    const net = model.pins[pin].net
    if (net === undefined) return
    const width = textWidth(model.nets[net].name) + 8
    const side = terminals[pin].side
    const x =
      side === 'left' ? point.x - width - 8 : side === 'right' ? point.x + 8 : point.x - width / 2
    const y = side === 'top' ? point.y - 28 : side === 'bottom' ? point.y + 12 : point.y - 8
    return { ...point, pin, net, box: { x, y, width, height: 16 } }
  })
  function labelObstacles(label: Label): Rect[] {
    const { x, y } = label
    const role = model.nets[label.net].role
    const glyph =
      role === 'ground'
        ? { x: x - 8, y, width: 16, height: 8 }
        : role === 'power'
          ? { x: x - 4, y: y - 8, width: 8, height: 8 }
          : { x: x - 2, y: y - 2, width: 4, height: 4 }
    return [label.box, glyph]
  }

  const activeLabels = new Set<number>()
  const fallback = new Set(fixedLabels)
  function warnFallback(id: number): void {
    const net = model.nets[id]
    diagnostics.push({
      line: net.span.line,
      column: net.span.column,
      endColumn: net.span.endColumn,
      severity: net.style === 'wire' ? 'error' : 'warning',
      code: 'unroutable',
      message:
        net.style === 'wire'
          ? 'Cannot route ' + net.name + ' safely. Use draw label or remove draw wire.'
          : net.name + ' uses named labels because no safe wire route was found.',
    })
  }
  for (const id of fixedLabels) warnFallback(id)
  const reserve = (pins: number[]) => {
    for (const pin of pins) activeLabels.add(pin)
  }
  for (const [id, net] of model.nets.entries()) {
    if (
      fixedLabels.has(id) ||
      net.style === 'label' ||
      net.pins.length === 1 ||
      (net.style === 'auto' && net.role !== 'signal')
    )
      reserve(net.pins)
  }

  function obstaclesForLabels(net: number): Rect[] {
    const ids = fixedLabels.size
      ? model.nets.flatMap((other, id) => (id === net ? [] : other.pins))
      : [...activeLabels]
    return ids.flatMap((id) => {
      const label = reservedLabels[id]
      return label ? labelObstacles(label) : []
    })
  }

  const tracks = {
    x: [
      ...new Set(
        parts.flatMap((part) => [part.x - 36, part.x + part.width + 36, part.x + part.width + 60])
      ),
    ],
    y: [
      ...new Set(
        parts.flatMap((part) => [part.y - 36, part.y + part.height + 36, part.y + part.height + 60])
      ),
    ],
  }
  // Tracks reuse obstacle projections, so checking repeated candidate segments does
  // not rescan every component or terminal on the board.
  const partTracks = { x: new Map<number, Rect[]>(), y: new Map<number, Rect[]>() }
  const stubTracks = { x: new Map<number, number[]>(), y: new Map<number, number[]>() }
  function obstacles(wire: Wire): Rect[] {
    const axis = horizontal(wire) ? 'y' : 'x'
    const position = wire.a[axis]
    const cache = partTracks[axis]
    const cached = cache.get(position)
    if (cached) return cached
    const dimension = axis === 'x' ? 'width' : 'height'
    const matching = parts.filter((part) =>
      between(position, part[axis], part[axis] + part[dimension])
    )
    cache.set(position, matching)
    return matching
  }

  function terminalObstacles(wire: Wire): number[] {
    const axis = horizontal(wire) ? 'y' : 'x'
    const position = wire.a[axis]
    const cache = stubTracks[axis]
    const cached = cache.get(position)
    if (cached) return cached
    const matching = stubs.flatMap((stub, id) =>
      between(position, stub.a[axis], stub.b[axis]) ? [id] : []
    )
    cache.set(position, matching)
    return matching
  }

  let checks = 0
  let expansions = 0

  function busTree(pins: number[], net: number): Wire[] | undefined {
    if (model.direction !== 'LR' || pins.length < 3) return
    const left = pins.filter((pin) => terminals[pin].side === 'right')
    const right = pins.filter((pin) => terminals[pin].side === 'left')
    if (left.length !== 1 || right.length !== pins.length - 1) return
    const from = escapes[left[0]].x
    const to = Math.min(...right.map((pin) => escapes[pin].x))
    const ys = pins.map((pin) => escapes[pin].y)
    const low = Math.min(...ys)
    const high = Math.max(...ys)
    if (to - from < 48 || low === high || new Set(ys).size < ys.length - 1) return
    const labelBoxes = obstaclesForLabels(net)
    for (let x = from + 24; x <= to - 24; x += 12) {
      const trunk: Wire = { a: { x, y: low }, b: { x, y: high }, net }
      const taps = pins.map((pin): Wire => ({ a: escapes[pin], b: { x, y: escapes[pin].y }, net }))
      const tree = [trunk, ...taps]
      if (
        taps.some((tap, i) =>
          taps.slice(0, i).some((other) => intersection(tap, other) === 'overlap')
        )
      )
        continue
      if (
        tree.every(
          (wire, i) =>
            !obstacles(wire).some((part) => touches(wire, part)) &&
            !labelBoxes.some((box) => touches(wire, box)) &&
            !occupiedAlong(wire).some((other) => {
              const contact = intersection(wire, other)
              return (
                contact === 'overlap' ||
                (contact !== undefined &&
                  (!clearCrossing(wire, other, contact) ||
                    (i === 0 && ys.some((y) => Math.abs(y - contact.y) < 8))))
              )
            }) &&
            !terminalObstacles(wire).some((id) => {
              const contact = intersection(wire, stubs[id])
              return (
                contact !== undefined &&
                (contact === 'overlap' ||
                  i === 0 ||
                  pins[i - 1] !== id ||
                  !equal(contact, escapes[id]))
              )
            })
        )
      )
        return tree
    }
  }

  function terminalOrder(pins: number[]): number[] {
    if (
      pins.length > 2 &&
      pins.some((pin) => terminals[pin].side === 'bottom') &&
      pins.every((pin) => escapes[pin].y === escapes[pins[0]].y)
    ) {
      return [...pins].sort((a, b) => escapes[a].x - escapes[b].x)
    }
    if (pins.length === 3) {
      const pair = pins.flatMap((a) =>
        pins
          .filter(
            (b) =>
              terminals[a].side === 'right' &&
              terminals[b].side === 'left' &&
              escapes[a].x < escapes[b].x &&
              escapes[a].y === escapes[b].y
          )
          .map((b) => [a, b])
      )[0]
      if (pair) return [...pair, ...pins.filter((pin) => !pair.includes(pin))]
    }
    if (pins.length < 5) return pins
    let pair = [pins[0], pins[1]]
    let span = 0
    for (const sign of [-1, 1]) {
      const projection = (id: number) => escapes[id].x + sign * escapes[id].y
      let min = pins[0]
      let max = pins[0]
      for (const id of pins) {
        if (projection(id) < projection(min)) min = id
        if (projection(id) > projection(max)) max = id
      }
      const distance = projection(max) - projection(min)
      if (distance > span) {
        span = distance
        pair = min < max ? [min, max] : [max, min]
      }
    }
    const distanceToPair = (id: number) =>
      Math.min(
        ...pair.map(
          (end) =>
            Math.abs(escapes[id].x - escapes[end].x) + Math.abs(escapes[id].y - escapes[end].y)
        )
      )
    return [
      ...pair,
      ...pins
        .filter((id) => !pair.includes(id))
        .sort((a, b) => distanceToPair(a) - distanceToPair(b) || a - b),
    ]
  }

  function routeNet(endpoints: number[], net: number): Wire[] | undefined {
    const pins = terminalOrder(endpoints)
    const tree: Wire[] = []
    const labelBoxes = obstaclesForLabels(net)
    for (const [index, pin] of pins.entries()) {
      if (index === 0) continue
      const origin = escapes[pin]
      const targets =
        index === 1
          ? [escapes[pins[0]]]
          : tree.flatMap((wire) => {
              const points = [wire.a, wire.b]
              const projection = horizontal(wire)
                ? { x: origin.x, y: wire.a.y }
                : { x: wire.a.x, y: origin.y }
              if (
                between(projection.x, wire.a.x, wire.b.x) &&
                between(projection.y, wire.a.y, wire.b.y)
              )
                points.push(projection)
              return points
            })
      targets.sort(
        (a, b) =>
          Math.abs(origin.x - a.x) +
          Math.abs(origin.y - a.y) -
          Math.abs(origin.x - b.x) -
          Math.abs(origin.y - b.y)
      )
      let found: Wire[] | undefined
      let shortRoute: Wire[] | undefined
      for (const target of targets.slice(0, 12)) {
        const accepts = (route: Wire[]) =>
          route.every((wire, i) => {
            if (++checks > 20000) return false
            if (
              obstacles(wire).some((part) => touches(wire, part)) ||
              labelBoxes.some((box) => touches(wire, box))
            )
              return false
            if (
              occupiedAlong(wire).some((other) => {
                const contact = intersection(wire, other)
                return (
                  contact === 'overlap' ||
                  (contact !== undefined && !clearCrossing(wire, other, contact))
                )
              })
            )
              return false
            if (
              terminalObstacles(wire).some((id) => {
                const contact = intersection(wire, stubs[id])
                return (
                  contact !== undefined &&
                  (contact === 'overlap' ||
                    !equal(contact, escapes[id]) ||
                    !(
                      (id === pin && i === 0) ||
                      (pins.slice(0, index).includes(id) &&
                        equal(target, contact) &&
                        i === route.length - 1)
                    ))
                )
              })
            )
              return false
            return (
              tree.every((other) => {
                const contact = intersection(wire, other)
                return (
                  contact === undefined ||
                  (contact !== 'overlap' && equal(contact, target) && i === route.length - 1)
                )
              }) &&
              route
                .slice(0, i - 1 < 0 ? 0 : i - 1)
                .every((other) => intersection(wire, other) === undefined)
            )
          })
        const terminal = terminals[pin]
        const other = terminals[pins[0]]
        const outer =
          index === 1
            ? {
                x: Math.min(...parts.map((part) => part.x)) - 48 - 12 * net,
                y: Math.min(...parts.map((part) => part.y)) - 48 - 12 * net,
                start: { x: Math.sign(origin.x - terminal.x), y: Math.sign(origin.y - terminal.y) },
                end: { x: Math.sign(target.x - other.x), y: Math.sign(target.y - other.y) },
              }
            : undefined
        if (outer && model.nets.length >= 24) {
          const dedicated = dedicatedLane(
            origin,
            target,
            net,
            outer.x,
            outer.y,
            outer.start,
            outer.end
          )
          if (dedicated.length && accepts(dedicated)) {
            found = dedicated
            break
          }
        }
        for (const route of candidates(origin, target, tracks, net, outer)) {
          if (checks >= 20000) break
          if (route.length && accepts(route)) {
            const axis = (i: number) =>
              i < 0
                ? horizontal(stubs[pin])
                : i >= route.length
                  ? index === 1
                    ? horizontal(stubs[pins[0]])
                    : undefined
                  : horizontal(route[i])
            if (
              route.some(
                (wire, i) =>
                  horizontal(wire) !== axis(i - 1) &&
                  axis(i - 1) === axis(i + 1) &&
                  Math.abs(wire.a.x - wire.b.x) + Math.abs(wire.a.y - wire.b.y) < pinPitch
              )
            ) {
              shortRoute ??= route
              continue
            }
            found = route
            break
          }
        }
        if (!found && !shortRoute) {
          found = searchChannels(
            origin,
            target,
            tracks,
            net,
            accepts,
            () => ++expansions < 3000 && checks < 20000
          )
        }
        if (found) break
        if (checks >= 20000) break
      }
      found ??= shortRoute
      if (!found) return
      tree.push(...found)
    }
    return tree
  }

  for (const [id, net] of model.nets.entries()) {
    if (activeLabels.has(net.pins[0])) continue
    const tree =
      net.role === 'signal'
        ? (busTree(net.pins, id) ?? routeNet(net.pins, id))
        : routeNet(net.pins, id)
    if (!tree) {
      reserve(net.pins)
      fallback.add(id)
      warnFallback(id)
      continue
    }
    for (const wire of tree) reserveWire(wire)
    for (const pin of net.pins) reserveWire(stubs[pin])
  }

  function overlapping(a: Rect, b: Rect): boolean {
    return (
      a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height
    )
  }

  if (
    fixedLabels.size === 0 &&
    fallback.size > 0 &&
    [...activeLabels].some((pin) =>
      wires.some((wire) => labelObstacles(reservedLabels[pin]).some((box) => touches(wire, box)))
    )
  )
    return routeWithLabels(model, placement, fallback)

  for (const pin of activeLabels) {
    const label = reservedLabels[pin]
    if (
      parts.some((part) => overlapping(part, label.box)) ||
      labels.some((other) => overlapping(other.box, label.box) || touches(stubs[pin], other.box)) ||
      wires.some((wire) => labelObstacles(label).some((box) => touches(wire, box)))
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
    wires.push(stubs[pin])
  }
  const verified = verifyWires(model, wires)
  return { wires, labels, ...verified, diagnostics: [...diagnostics, ...verified.diagnostics] }
}
