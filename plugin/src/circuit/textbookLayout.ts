import { measureMathLabel, parseMathLabel } from '../math/labels'
import { touches, type Wire } from './geometry'
import { textWidth } from './metrics'
import type { PlacedPart, Placement, Rect } from './placement'
import { symbolLabelOffset, symbolOrigin } from './symbols'
import type { Component, Diagnostic } from './types'
import { isTextbookKind, type Circuit, type GridPoint } from './types'

export function usesTextbookLayout(model: Circuit): boolean {
  return (
    model.resistorStyle !== undefined ||
    model.panels !== undefined ||
    model.arrows !== undefined ||
    model.nets.some(({ via }) => via) ||
    model.components.some(({ kind, place }) => place || isTextbookKind(kind))
  )
}

/** Follow the series loop, with an optional voltmeter across its last load. */
export function arrangeTextbookLoop(model: Circuit): void {
  if (!usesTextbookLayout(model)) return
  const { components, pins, nets } = model
  if (
    components.length < 2 ||
    components.length > 6 ||
    model.panels?.length ||
    components.some(
      ({ pins, place, kind }) =>
        place || pins.length !== 2 || kind === 'network' || kind === 'block' || kind === 'connector'
    ) ||
    nets.some(({ via, style }) => via || style === 'label')
  )
    return
  const sources = components.filter(({ kind }) =>
    ['emf', 'BAT', 'ac-source', 'current-source'].includes(kind)
  )
  if (sources.length !== 1) return
  const branched = nets.filter((net) => net.pins.length !== 2)
  const meters = components.filter(({ kind }) => kind === 'voltmeter')
  const meter = branched.length ? meters[0] : undefined
  if (
    branched.length &&
    (branched.length !== 2 ||
      !meter ||
      meters.length !== 1 ||
      branched.some(
        (net) =>
          net.pins.length !== 3 || net.pins.filter((pin) => meter.pins.includes(pin)).length !== 1
      ))
  )
    return
  const loopPins = nets.map((net) => net.pins.filter((pin) => !meter?.pins.includes(pin)))
  const [source] = sources
  const sourceOutput = source.kind === 'BAT' ? source.pins[0] : source.pins[1]
  const sourceInput = source.pins.find((pin) => pin !== sourceOutput)
  const visited = new Set([source])
  const loads: { id: number; inlet: number; wire: number }[] = []
  let output = sourceOutput
  let closing: number | undefined
  while (true) {
    const wire = pins[output].net
    if (wire === undefined) return
    const inlet = loopPins[wire].find((pin) => pin !== output)
    if (inlet === undefined) return
    if (inlet === sourceInput) {
      closing = wire
      break
    }
    const id = pins[inlet].component
    const load = components[id]
    if (visited.has(load)) return
    visited.add(load)
    loads.push({ id, inlet, wire })
    output = load.pins[0] === inlet ? load.pins[1] : load.pins[0]
  }
  if (visited.size !== components.length - Number(Boolean(meter))) return

  const lastLoad = loads.at(-1)
  if (
    meter &&
    (!lastLoad || !branched.includes(nets[lastLoad.wire]) || !branched.includes(nets[closing]))
  )
    return

  const right = 7 + 4 * (loads.length - 1)
  source.place = { x: 2, y: 5, facing: sourceOutput === source.pins[0] ? 'down' : 'up' }
  for (const [index, { id, inlet, wire }] of loads.entries()) {
    const load = components[id]
    const last = index === loads.length - 1
    const forward = load.pins[0] === inlet
    load.place = last
      ? { x: right, y: 5, facing: forward ? 'down' : 'up' }
      : { x: 6 + index * 4, y: 2, facing: forward ? 'right' : 'left' }
    const corners: GridPoint[] = []
    if (index === 0) corners.push({ x: 2, y: 2 })
    if (last) corners.push({ x: right, y: 2 })
    const incoming = nets[wire]
    incoming.via = loopPins[wire][1] === inlet ? corners : corners.reverse()
  }
  const bottom = nets[closing]
  const corners = [
    { x: right, y: 8 },
    { x: 2, y: 8 },
  ]
  bottom.via = loopPins[closing][1] === sourceInput ? corners : corners.reverse()
  if (meter && lastLoad) {
    const top = nets[lastLoad.wire]
    const high = meter.pins.find((pin) => pins[pin].net === lastLoad.wire)
    const low = meter.pins.find((pin) => pins[pin].net === closing)
    if (high === undefined || low === undefined) return
    const x = right + 5
    meter.place = { x, y: 5, facing: meter.pins[0] === high ? 'down' : 'up' }
    top.tap = {
      pin: high,
      via: [
        { x: right, y: 2 },
        { x, y: 2 },
      ],
    }
    bottom.tap = {
      pin: low,
      via: [
        { x: right, y: 8 },
        { x, y: 8 },
      ],
    }
  }
}

export function placedCaption(component: Component, part: PlacedPart) {
  if (!component.place || !part.symbol) return
  const mark = part.symbol.marks.find(([x]) => x === 0)?.[2]
  const label =
    component.value || (component.kind === 'network' || mark === component.ref ? '' : component.ref)
  if (!label) return
  const { width, top, bottom } = measureMathLabel(
    parseMathLabel(label),
    (value) => textWidth(value) * 1.5,
    21
  )
  const horizontal = part.symbol.anchors.some(({ y }) => y === 0)
  const origin = symbolOrigin(component.kind)
  const x =
    horizontal || component.kind === 'network'
      ? part.x + origin - width / 2
      : part.x +
        (component.kind === 'ac-source' ? origin + 30 : symbolLabelOffset(part.symbol, origin) + 6)
  const y = part.y + origin + (horizontal && component.kind !== 'network' ? -27 : 6)
  return { label, x, y, box: { x, y: y + top, width, height: bottom - top } }
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

export function verifyTextbookPlacement(model: Circuit, placement: Placement, wires: Wire[]) {
  const diagnostics: Diagnostic[] = []
  const captions: Rect[] = []
  for (const [id, component] of model.components.entries()) {
    if (!component.place) continue
    const part = placement.parts[id]
    const caption = placedCaption(component, part)
    if (placement.parts.some((other, index) => index < id && overlaps(other, part))) {
      diagnostics.push({
        ...component.span,
        severity: 'error',
        code: 'part-overlap',
        message: 'Move this component with at x,y to leave space around both symbols.',
      })
    }
    if (caption) {
      if (
        wires.some((wire) => touches(wire, caption.box)) ||
        captions.some((box) => overlaps(box, caption.box))
      ) {
        diagnostics.push({
          ...component.span,
          severity: 'error',
          code: 'caption-overlap',
          message: 'Move this component or change the via path to clear its label.',
        })
      }
      captions.push(caption.box)
    }
  }
  return { captions, diagnostics }
}
