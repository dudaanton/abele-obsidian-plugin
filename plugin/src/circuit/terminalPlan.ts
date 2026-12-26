import { textWidth } from './metrics'
import type { Placement, Rect } from './placement'
import type { Anchor, Point } from './symbols'
import type { Circuit } from './types'

export interface Label extends Point {
  pin: number
  net: number
  box: Rect
}

export const terminalLabelWidth = (name: string): number => textWidth(name) + 8

export function terminalPlan(model: Circuit, pin: number, labels: ReadonlySet<number>) {
  const net = model.pins[pin].net
  if (net === undefined) return undefined
  const { name, style, role, pins } = model.nets[net]
  const draw =
    role !== 'signal' && (style !== 'wire' || pins.length === 1 || labels.has(net))
      ? 'supply'
      : pins.length === 1
        ? 'stub'
        : style === 'label' || labels.has(net)
          ? 'label'
          : 'wire'
  return { net, draw, width: terminalLabelWidth(name) }
}

export function terminalEscape(anchor: Anchor, part: Rect): Point {
  const point = { x: anchor.x, y: anchor.y }
  if (anchor.side === 'left') point.x = part.x - 16
  if (anchor.side === 'right') point.x = part.x + part.width + 16
  if (anchor.side === 'top') point.y = part.y - 16
  if (anchor.side === 'bottom') point.y = part.y + part.height + 16
  return point
}

export function terminalLabel(
  pin: number,
  net: number,
  width: number,
  point: Point,
  side: Anchor['side']
): Label {
  const x =
    side === 'left' ? point.x - width - 8 : side === 'right' ? point.x + 8 : point.x - width / 2
  const y = side === 'top' ? point.y - 28 : side === 'bottom' ? point.y + 12 : point.y - 8
  return { ...point, pin, net, box: { x, y, width, height: 16 } }
}

export function terminalBounds(
  model: Circuit,
  placement: Placement,
  labels: ReadonlySet<number>
): Rect[] {
  return placement.parts.map((part, id) => {
    let left = part.x
    let right = part.x + part.width
    let top = part.y
    let bottom = part.y + part.height
    for (const pin of model.components[id].pins) {
      const plan = terminalPlan(model, pin, labels)
      if (!plan || plan.draw === 'wire') continue
      const anchor = placement.terminals[pin]
      const { box } = terminalLabel(
        pin,
        plan.net,
        plan.width,
        terminalEscape(anchor, part),
        anchor.side
      )
      left = Math.min(left, box.x)
      right = Math.max(right, box.x + box.width)
      top = Math.min(top, box.y)
      bottom = Math.max(bottom, box.y + box.height)
    }
    return { x: left, y: top, width: right - left, height: bottom - top }
  })
}

/** Give each component a disjoint cell that contains all of its named terminals. */
export function separateTerminals(
  model: Circuit,
  placement: Placement,
  labels: ReadonlySet<number>
): void {
  const bounds = terminalBounds(model, placement, labels)
  const cellWidth = 24 + Math.max(...bounds.map((part) => part.width))
  const cellHeight = 24 + Math.max(...bounds.map((part) => part.height))
  const columns = Math.max(1, Math.ceil(Math.sqrt((bounds.length * cellHeight) / cellWidth)))
  for (const [id, part] of placement.parts.entries()) {
    const dx = 24 + (id % columns) * cellWidth - bounds[id].x
    const dy = 24 + Math.floor(id / columns) * cellHeight - bounds[id].y
    part.x += dx
    part.y += dy
    for (const pin of model.components[id].pins) {
      placement.terminals[pin].x += dx
      placement.terminals[pin].y += dy
    }
  }
}
