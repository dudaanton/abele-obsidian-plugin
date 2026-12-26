import { appendLabels } from './labels'
import {
  separateTerminals,
  terminalEscape,
  terminalLabel,
  terminalPlan,
  type Label,
} from './terminalPlan'
import { describeBudgetLabels, preflightLabels, routeCheckBudget } from './workBudget'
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
import { pinPitch, type Placement, type Rect } from './placement'
import { textbookGrid, type Circuit, type Diagnostic } from './types'

export type { Wire } from './geometry'

interface Routing {
  wires: Wire[]
  junctions: (Point & { net: number })[]
  labels: Label[]
  crossingGaps: Map<number, number[]>
  diagnostics: Diagnostic[]
  labelsFit: boolean
  work: { routeChecks: number; pairChecks: number }
}

export function routeCircuit(model: Circuit, placement: Placement): Routing {
  const planned = preflightLabels(model)
  const first = routeWithLabels(model, placement, planned, true)
  if (first.labelsFit || model.components.some(({ place }) => place)) return first
  const named = new Set([
    ...planned,
    ...model.nets.flatMap((net, id) =>
      net.style === 'auto' && net.role === 'signal' && net.pins.length > 1 ? [id] : []
    ),
  ])
  separateTerminals(model, placement, named)
  const spaced = routeWithLabels(model, placement, planned, true)
  const result = spaced.labelsFit ? spaced : routeWithLabels(model, placement, named, true)
  result.work.routeChecks +=
    first.work.routeChecks + (spaced === result ? 0 : spaced.work.routeChecks)
  result.work.pairChecks += first.work.pairChecks + (spaced === result ? 0 : spaced.work.pairChecks)
  return result
}

function routeWithLabels(
  model: Circuit,
  placement: Placement,
  fixedLabels: ReadonlySet<number>,
  preflight = false
): Routing {
  const { parts, terminals } = placement
  const diagnostics: Diagnostic[] = preflight ? describeBudgetLabels(model, fixedLabels) : []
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

  function pointsIntoPart(pin: number, toward: Point): boolean {
    const { x, y, side } = terminals[pin]
    switch (side) {
      case 'left':
        return toward.x > x
      case 'right':
        return toward.x < x
      case 'top':
        return toward.y > y
      case 'bottom':
        return toward.y < y
    }
  }

  const manual = new Set<number>()
  for (const [id, net] of model.nets.entries()) {
    if (!net.via) continue
    manual.add(id)
    const [first, last] = net.pins.filter((pin) => pin !== net.tap?.pin)
    const gridPoints = (points: { x: number; y: number }[]) =>
      points.map(({ x, y }) => ({ x: x * textbookGrid, y: y * textbookGrid }))
    const paths = [
      {
        points: [terminals[first], ...gridPoints(net.via), terminals[last]],
        firstPin: first,
        lastPin: last,
      },
    ]
    if (net.tap) {
      paths.push({
        points: [...gridPoints(net.tap.via), terminals[net.tap.pin]],
        firstPin: -1,
        lastPin: net.tap.pin,
      })
    }
    const segments: Wire[] = []
    const invalid = paths.some(({ points, firstPin, lastPin }) => {
      const corners = points.filter(
        (point, index) => index === 0 || !equal(point, points[index - 1])
      )
      if (
        corners.length < 2 ||
        (firstPin >= 0 && pointsIntoPart(firstPin, corners[1])) ||
        pointsIntoPart(lastPin, corners[corners.length - 2])
      )
        return true
      const firstPart = model.pins[firstPin]?.component
      const lastPart = model.pins[lastPin].component
      return corners.slice(1).some((b, index) => {
        const wire = { a: corners[index], b, net: id }
        segments.push(wire)
        return (
          (!horizontal(wire) && wire.a.x !== wire.b.x) ||
          parts.some(
            (part, component) =>
              !(index === 0 && component === firstPart) &&
              !(index === corners.length - 2 && component === lastPart) &&
              touches(wire, part)
          )
        )
      })
    })
    if (invalid) {
      diagnostics.push({
        ...net.span,
        severity: 'error',
        code: 'net-path',
        message:
          'Use horizontal and vertical via segments that clear other components, or remove via.',
      })
      continue
    }
    segments.forEach(reserveWire)
  }

  const plans = model.pins.map(({ net }, pin) =>
    net !== undefined && manual.has(net) ? undefined : terminalPlan(model, pin, fixedLabels)
  )
  const escapes = terminals.map((anchor, id) =>
    terminalEscape(anchor, parts[model.pins[id].component])
  )
  const stubs = terminals.map(
    (a, id): Wire => ({ a, b: escapes[id], net: model.pins[id].net ?? -1 })
  )
  const reservedLabels = plans.map(
    (plan, pin) =>
      plan && terminalLabel(pin, plan.net, plan.width, escapes[pin], terminals[pin].side)
  )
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
  if (!preflight) for (const id of fixedLabels) warnFallback(id)
  const reserve = (pins: number[]) => {
    for (const pin of pins) activeLabels.add(pin)
  }
  for (const [pin, plan] of plans.entries()) {
    if (plan && plan.draw !== 'wire') activeLabels.add(pin)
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

  const wireCheckLimit = routeCheckBudget(model)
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
    for (let x = from + 24; x <= to - 24 && ++checks <= wireCheckLimit; x += 12) {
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
            if (++checks > wireCheckLimit) return false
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
          if (checks >= wireCheckLimit) break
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
            () => ++expansions < 3000 && checks < wireCheckLimit
          )
        }
        if (found) break
        if (checks >= wireCheckLimit) break
      }
      found ??= shortRoute
      if (!found) return
      tree.push(...found)
    }
    return tree
  }

  for (const [id, net] of model.nets.entries()) {
    if (manual.has(id)) continue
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

  if (
    fixedLabels.size === 0 &&
    fallback.size > 0 &&
    [...activeLabels].some((pin) =>
      wires.some((wire) => labelObstacles(reservedLabels[pin]).some((box) => touches(wire, box)))
    )
  )
    return routeWithLabels(model, placement, fallback)

  const labelsFit = appendLabels(
    parts,
    wires,
    labels,
    [...activeLabels].map((pin) => ({
      label: reservedLabels[pin],
      stub: stubs[pin],
      boxes: labelObstacles(reservedLabels[pin]),
    }))
  )
  const verified = verifyWires(model, wires)
  return {
    wires,
    labels,
    labelsFit,
    ...verified,
    work: { routeChecks: checks, pairChecks: verified.pairChecks },
    diagnostics: [...diagnostics, ...verified.diagnostics],
  }
}
