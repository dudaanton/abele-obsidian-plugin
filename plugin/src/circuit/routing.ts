import { candidates, searchChannels } from './search'
import type { Point } from './symbols'
import { textWidth, type Placement, type Rect } from './placement'
import type { Circuit, Diagnostic } from './types'

export interface Wire {
  a: Point
  b: Point
  net: number
}

interface Label extends Point {
  pin: number
  net: number
  box: Rect
}

const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y
const horizontal = (wire: Wire) => wire.a.y === wire.b.y
const between = (value: number, a: number, b: number) =>
  value >= Math.min(a, b) && value <= Math.max(a, b)

function intersection(a: Wire, b: Wire): Point | 'overlap' | undefined {
  if (horizontal(a) !== horizontal(b)) {
    const [h, v] = horizontal(a) ? [a, b] : [b, a]
    const point = { x: v.a.x, y: h.a.y }
    if (between(point.x, h.a.x, h.b.x) && between(point.y, v.a.y, v.b.y)) return point
    return
  }
  const along = horizontal(a) ? 'x' : 'y'
  const across = horizontal(a) ? 'y' : 'x'
  if (a.a[across] !== b.a[across]) return
  const lo = Math.max(Math.min(a.a[along], a.b[along]), Math.min(b.a[along], b.b[along]))
  const hi = Math.min(Math.max(a.a[along], a.b[along]), Math.max(b.a[along], b.b[along]))
  if (lo < hi) return 'overlap'
  if (lo === hi) return horizontal(a) ? { x: lo, y: a.a.y } : { x: a.a.x, y: lo }
}

function touches(wire: Wire, box: Rect): boolean {
  return (
    Math.min(wire.a.x, wire.b.x) <= box.x + box.width &&
    Math.max(wire.a.x, wire.b.x) >= box.x &&
    Math.min(wire.a.y, wire.b.y) <= box.y + box.height &&
    Math.max(wire.a.y, wire.b.y) >= box.y
  )
}

function clearCrossing(a: Wire, b: Wire, point: Point): boolean {
  return (
    horizontal(a) !== horizontal(b) &&
    [a.a, a.b, b.a, b.b].every((end) => Math.abs(end.x - point.x) + Math.abs(end.y - point.y) >= 8)
  )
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
  const junctions: (Point & { net: number })[] = []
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
            ![...activeLabels].some((id) =>
              labelObstacles(reservedLabels[id]!).some((box) => touches(wire, box))
            ) &&
            !wires.some((other) => {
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

  function routeNet(pins: number[], net: number): Wire[] | undefined {
    const tree: Wire[] = []
    const labelBoxes = [...activeLabels].flatMap((id) => labelObstacles(reservedLabels[id]!))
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
              wires.some((other) => {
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
        for (const route of candidates(origin, target, tracks, net, outer)) {
          if (checks >= 20000) return
          if (route.length && accepts(route)) {
            found = route
            break
          }
        }
        if (!found && index === 1) {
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
        if (checks > 20000) return
      }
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
    wires.push(...tree, ...net.pins.map((pin) => stubs[pin]))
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
      wires.some((wire) => labelObstacles(reservedLabels[pin]!).some((box) => touches(wire, box)))
    )
  )
    return routeWithLabels(model, placement, fallback)

  for (const pin of activeLabels) {
    const label = reservedLabels[pin]!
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
  const crossingGaps = new Map<number, number[]>()
  for (const [i, wire] of wires.entries()) {
    const contacts = new Map<string, { point: Point; degree: number }>()
    for (const [j, other] of wires.entries()) {
      if (i === j) continue
      const point = intersection(wire, other)
      if (point === 'overlap') {
        if (j > i)
          diagnostics.push({
            ...model.nets[wire.net].span,
            severity: 'error',
            code: 'overlap',
            message: 'Wire segments overlap. Use draw label to separate them.',
          })
        continue
      }
      if (!point) continue
      if (wire.net !== other.net) {
        if (!horizontal(wire) && clearCrossing(wire, other, point)) {
          const gaps = crossingGaps.get(i) ?? []
          gaps.push(point.y)
          crossingGaps.set(i, gaps)
        } else if (!clearCrossing(wire, other, point)) {
          diagnostics.push({
            ...model.nets[wire.net].span,
            severity: 'error',
            code: 'wire-contact',
            message: 'Two nets would touch. Use named labels to separate them.',
          })
        }
        continue
      }
      const key = point.x + ',' + point.y
      const own = equal(wire.a, point) || equal(wire.b, point) ? 1 : 2
      const degree = equal(other.a, point) || equal(other.b, point) ? 1 : 2
      const contact = contacts.get(key) ?? { point, degree: own }
      contact.degree += degree
      contacts.set(key, contact)
    }
    for (const { point, degree } of contacts.values()) {
      if (
        degree >= 3 &&
        !junctions.some((junction) => junction.net === wire.net && equal(junction, point))
      ) {
        junctions.push({ ...point, net: wire.net })
      }
    }
  }
  for (const [id, gaps] of crossingGaps) {
    const wire = wires[id]
    for (const [index, y] of gaps.entries()) {
      if (
        gaps.slice(0, index).some((other) => Math.abs(y - other) < 8) ||
        junctions.some((dot) => Math.abs(dot.x - wire.a.x) + Math.abs(dot.y - y) < 8)
      ) {
        diagnostics.push({
          ...model.nets[wire.net].span,
          severity: 'error',
          code: 'crossing-clearance',
          message: 'Wire crossings are too close to distinguish. Use draw label on this net.',
        })
      }
    }
  }
  return { wires, junctions, labels, crossingGaps, diagnostics }
}
