import { rankSignalGraph } from './graph'
import { fixedSymbol, type Anchor } from './symbols'
import type { Circuit, Side } from './types'

const sides = ['left', 'right', 'top', 'bottom'] as const
const pitch = 24

export function grid(value: number): number {
  return Math.ceil(value / 4) * 4
}

export function textWidth(text: string): number {
  let width = 0
  for (const char of text) {
    if (/\p{Mark}/u.test(char)) continue
    width += /^[ilI.,' ]$/.test(char) ? 5 : /^[\x20-\x7e]$/.test(char) ? 10 : 16
  }
  return grid(width * 1.15)
}

function wrapCaption(text: string): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/(?<=[ \/-])/u)) {
    if (line && textWidth(line + word) > 280) {
      lines.push(line.trimEnd())
      line = ''
    }
    for (const char of word) {
      if (textWidth(line + char) > 280 && !/\p{Mark}/u.test(char)) {
        lines.push(line.trimEnd())
        line = ''
      }
      line += char
    }
  }
  if (line) lines.push(line.trimEnd())
  return lines
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface PlacedPart extends Rect {
  caption?: string[]
  symbol?: ReturnType<typeof fixedSymbol>
}

export interface Placement {
  parts: PlacedPart[]
  terminals: Anchor[]
}

function signalRanks(model: Circuit): number[] {
  const stack = new Map<number, number>()
  const groups = new Map<string, number>()
  const peers = model.nets.map((net) =>
    [...new Set(net.pins.map((id) => model.pins[id].component))].sort((a, b) => a - b)
  )
  for (const [id, net] of model.nets.entries()) {
    if (net.role !== 'signal' || peers[id].length < 3) continue
    const key = peers[id].join(',')
    groups.set(key, (groups.get(key) ?? 0) + 1)
  }
  for (const [key, count] of groups) {
    if (count < 2) continue
    const [head, ...tail] = key.split(',').map(Number)
    for (const id of tail) {
      if (!stack.has(id)) stack.set(id, head)
    }
  }
  const edges = model.components.map(() => new Set<number>())
  function preference(pinId: number): number {
    const pin = model.pins[pinId]
    if (pin.side === 'right' || pin.side === 'bottom') return 3
    if (pin.side === 'left' || pin.side === 'top') return -3
    if (/^(OUT|TX|Q)$/i.test(pin.name)) return 2
    if (/^(IN|RX)$/i.test(pin.name)) return -2
    const part = model.components[pin.component]
    if (part.kind === 'block' || part.kind === 'connector') return 0
    return part.pins.some((id) => {
      const net = model.pins[id].net
      return net !== undefined && model.nets[net].role !== 'signal'
    })
      ? -4
      : 0
  }
  for (const [id, net] of model.nets.entries()) {
    if (net.role !== 'signal' || peers[id].length < 2) continue
    const first = [...net.pins].sort(
      (a, b) => preference(b) - preference(a) || model.pins[a].component - model.pins[b].component
    )[0]
    const driver = model.pins[first].component
    for (const peer of peers[id]) {
      if (peer !== driver) edges[driver].add(peer)
    }
  }
  const ranks = rankSignalGraph(edges)
  for (const [id, head] of stack) ranks[id] = ranks[head] + 1

  return ranks
}

function terminalSide(model: Circuit, id: number, ranks: number[]): Side {
  const pin = model.pins[id]
  if (pin.side) return pin.side
  const net = pin.net === undefined ? undefined : model.nets[pin.net]
  if (net?.role === 'power') return 'top'
  if (net?.role === 'ground') return 'bottom'
  const rank = ranks[pin.component]
  const positions =
    net?.pins.filter((other) => other !== id).map((other) => ranks[model.pins[other].component]) ??
    []
  const forward = positions.length > 0 && positions.every((position) => position >= rank)
  if (model.direction === 'TB') return forward ? 'bottom' : 'top'
  return forward ? 'right' : 'left'
}

export function placeCircuit(model: Circuit): Placement {
  const ranks = signalRanks(model)
  const labelWidths = model.nets.map((net) => textWidth(net.name) + 8)
  const netLabelWidth = (pin: number) => {
    const net = model.pins[pin].net
    return net === undefined ? 0 : labelWidths[net]
  }
  const laneGap = Math.max(144, 64 + 2 * Math.max(0, ...labelWidths))
  const pullups = model.components.flatMap((part, id) => {
    if (model.direction !== 'LR' || part.kind !== 'R') return []
    const [high, low] = part.pins.map((pin) => {
      const net = model.pins[pin].net
      return net === undefined ? undefined : model.nets[net]
    })
    return high?.role === 'power' && low?.role === 'signal' ? [id] : []
  })
  const pullupIds = new Set(pullups)
  const terminals: Anchor[] = []
  const parts: PlacedPart[] = model.components.map((part, id) => {
    const caption = wrapCaption(part.value)
    const labelWidth = Math.max(textWidth(part.ref), ...caption.map(textWidth)) + 32
    if (part.kind !== 'block' && part.kind !== 'connector') {
      const symbol = fixedSymbol(part.kind, pullupIds.has(id) ? 'TB' : model.direction)
      const width = 96 + Math.max(labelWidth, textWidth(part.value) + 32)
      const height = 112
      for (const [index, id] of part.pins.entries()) {
        const anchor = symbol.anchors[index]
        terminals[id] = { ...anchor, x: anchor.x + 44, y: anchor.y + 44 }
      }
      return { x: 0, y: 0, width, height, symbol }
    }
    const bySide = {
      left: [] as number[],
      right: [] as number[],
      top: [] as number[],
      bottom: [] as number[],
    }
    for (const id of part.pins) bySide[terminalSide(model, id, ranks)].push(id)
    const label = (id: number) => {
      const pin = model.pins[id]
      return pin.number ? pin.name + ' ' + pin.number : pin.name
    }
    const room = (side: 'left' | 'right') =>
      Math.max(0, ...bySide[side].map((id) => textWidth(label(id))))
    const columns = [...bySide.top, ...bySide.bottom]
    const slot = Math.max(
      pitch,
      ...columns.map((id) => Math.max(textWidth(label(id)), netLabelWidth(id)) + 12)
    )
    const width = Math.max(
      96,
      labelWidth,
      room('left') + room('right') + 32,
      slot * Math.max(bySide.top.length, bySide.bottom.length) + 24
    )
    const pinTop = 64 + 16 * Math.max(0, caption.length - 1)
    const height = pinTop + 24 + pitch * Math.max(bySide.left.length, bySide.right.length)
    for (const side of sides) {
      bySide[side].sort((a, b) => {
        const left = model.pins[a]
        const right = model.pins[b]
        return (
          (left.order ?? Infinity) - (right.order ?? Infinity) ||
          (left.net ?? Infinity) - (right.net ?? Infinity) ||
          a - b
        )
      })
      const vertical = side === 'top' || side === 'bottom'
      for (const [index, id] of bySide[side].entries()) {
        terminals[id] = {
          name: model.pins[id].name,
          side,
          x: vertical ? 12 + grid(slot / 2) + index * slot : side === 'left' ? 0 : width,
          y: vertical ? (side === 'top' ? 0 : height) : pinTop + index * pitch,
        }
      }
    }
    return { x: 0, y: 0, width, height, caption }
  })

  let primary = 24
  const horizontal = model.direction === 'LR'
  const ranksInOrder = [...new Set(ranks)].sort((a, b) => a - b)
  for (const rank of ranksInOrder) {
    let secondary = 48
    let extent = 0
    for (const [id, part] of parts.entries()) {
      if (ranks[id] !== rank || pullupIds.has(id)) continue
      part.x = horizontal ? primary : secondary
      part.y = horizontal ? secondary : primary
      secondary += horizontal ? part.height + 96 : part.width + laneGap
      extent = Math.max(extent, horizontal ? part.width : part.height)
      for (const pin of model.components[id].pins) {
        terminals[pin].x += part.x
        terminals[pin].y += part.y
      }
    }
    if (rank === 0 && pullups.length) {
      let x = primary + extent + 48
      for (const id of pullups) {
        const part = parts[id]
        part.x = x
        part.y = -128
        for (const pin of model.components[id].pins) {
          terminals[pin].x += part.x
          terminals[pin].y += part.y
        }
        x += part.width + 48
      }
      primary = x + 72
    } else primary += extent + (horizontal ? laneGap : 144)
  }
  return { parts, terminals }
}
