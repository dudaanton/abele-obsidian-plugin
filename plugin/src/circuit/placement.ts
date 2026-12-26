import { terminalLabelWidth, terminalPlan } from './terminalPlan'
import { preflightLabels } from './workBudget'
import { glyphWidth, grid, textWidth, visiblePinCaptions } from './metrics'
export { grid, textWidth } from './metrics'
import { refinePlacement } from './refinePlacement'
import { rankSignalGraph } from './graph'
import { fixedSymbol, symbolLabelOffset, symbolOrigin, type Anchor } from './symbols'
import { orientations, textbookGrid, type Circuit, type Side } from './types'

const sides = ['left', 'right', 'top', 'bottom'] as const
export const pinPitch = 24

function wrapCaption(text: string): string[] {
  const lines: string[] = []
  const limit = Math.floor(280 / 1.15)
  let line = ''
  let width = 0
  function wrap(): void {
    lines.push(line.trimEnd())
    line = ''
    width = 0
  }
  for (const word of text.match(/[^\s/-]+[\s/-]*|[\s/-]+/gu) ?? []) {
    const glyphs = Array.from(word, (char) => ({ char, width: glyphWidth(char) }))
    const wordWidth = glyphs.reduce((sum, glyph) => sum + glyph.width, 0)
    if (line && width + wordWidth > limit) wrap()
    for (const glyph of glyphs) {
      if (width + glyph.width > limit && glyph.width) wrap()
      line += glyph.char
      width += glyph.width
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
  terminalNumbers?: string[]
  symbol?: ReturnType<typeof fixedSymbol>
}

export interface Placement {
  parts: PlacedPart[]
  terminals: Anchor[]
  pinCaptions: string[]
}

function signalRanks(model: Circuit): { ranks: number[]; busRanks: Set<number> } {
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
    if (model.direction === 'TB' && part.kind === 'R') {
      return pin.name === '2' ? 1 : -1
    }
    return part.pins.some((id) => {
      const net = model.pins[id].net
      return net !== undefined && model.nets[net].role !== 'signal'
    })
      ? -4
      : 0
  }
  for (const [id, net] of model.nets.entries()) {
    if (peers[id].length < 2) continue
    if (net.role !== 'signal') {
      if (net.role === 'power' && net.style === 'wire') {
        const input = net.pins.find((pin) => model.pins[pin].side === 'left')
        const output = net.pins.find((pin) => model.pins[pin].side === 'right')
        if (output !== undefined) {
          const driver = model.pins[output].component
          for (const peer of peers[id]) if (peer !== driver) edges[driver].add(peer)
        } else {
          const receiver = input === undefined ? undefined : model.pins[input].component
          const driver =
            peers[id].find(
              (peer) => peer !== receiver && model.components[peer].kind === 'connector'
            ) ??
            (receiver === undefined ? peers[id][0] : peers[id].find((peer) => peer !== receiver))
          if (driver !== undefined)
            for (const peer of peers[id]) if (peer !== driver) edges[driver].add(peer)
        }
      }
      continue
    }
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

  return { ranks, busRanks: new Set([...stack.keys()].map((id) => ranks[id])) }
}

function terminalSide(model: Circuit, id: number, ranks: number[]): Side {
  const pin = model.pins[id]
  if (pin.side) return pin.side
  const net = pin.net === undefined ? undefined : model.nets[pin.net]
  if (net?.role === 'power' && net.style !== 'wire') return 'top'
  if (net?.role === 'ground' && net.style !== 'wire') return 'bottom'
  const rank = ranks[pin.component]
  const positions =
    net?.pins.filter((other) => other !== id).map((other) => ranks[model.pins[other].component]) ??
    []
  const forward = positions.length > 0 && positions.every((position) => position >= rank)
  if (model.direction === 'TB') {
    if (model.components[pin.component].kind === 'connector' && (net?.pins.length ?? 0) > 2)
      return 'left'
    return forward ? 'bottom' : 'top'
  }
  return forward ? 'right' : 'left'
}

export function placeCircuit(model: Circuit): Placement {
  const { ranks, busRanks } = signalRanks(model)
  const labelWidths = model.nets.map((net) => terminalLabelWidth(net.name))
  const netLabelWidth = (pin: number) => {
    const net = model.pins[pin].net
    return net === undefined ? 0 : labelWidths[net]
  }
  const busy = model.nets.length >= 24
  let laneGap = Math.max(
    busRanks.size ? 144 : 48,
    busRanks.size
      ? 64 + 2 * Math.max(0, ...labelWidths)
      : 56 +
          2 *
            Math.max(
              0,
              ...model.nets.flatMap((net, id) => (net.style === 'label' ? [labelWidths[id]] : []))
            ),
    busy ? 24 * model.nets.length + 96 : 0
  )
  const pullups = model.components.flatMap((part, id) => {
    if (part.place || model.direction !== 'LR' || part.kind !== 'R') return []
    const [high, low] = part.pins.map((pin) => {
      const net = model.pins[pin].net
      return net === undefined ? undefined : model.nets[net]
    })
    return high?.role === 'power' && low?.role === 'signal' && low.pins.length > 2 ? [id] : []
  })
  const pullupIds = new Set(pullups)
  const pairs = new Map<string, number[]>()
  for (const [id, part] of model.components.entries()) {
    if (part.place || part.pins.length !== 2 || part.kind === 'block' || part.kind === 'connector')
      continue
    const [a, b] = part.pins.map((pin) => model.pins[pin].net)
    if (a === undefined || b === undefined || a === b) continue
    if (
      ![a, b].every((net) => model.nets[net].role === 'signal' && model.nets[net].style !== 'label')
    )
      continue
    const key = Math.min(a, b) + ':' + Math.max(a, b)
    const pair = pairs.get(key) ?? []
    pair.push(id)
    pairs.set(key, pair)
  }
  const parallel = [...pairs.values()].filter((group) => group.length > 1)
  const parallelIds = new Set(parallel.flat())
  const terminals: Anchor[] = []
  const pinCaptions = visiblePinCaptions(model.pins)
  const parts: PlacedPart[] = model.components.map((part, id) => {
    const caption = wrapCaption(part.value)
    const labelWidth = Math.max(textWidth(part.ref), ...caption.map(textWidth)) + 32
    if (part.kind !== 'block' && part.kind !== 'connector') {
      const [first, second, third] = part.pins.map((pin) => {
        const net = model.pins[pin].net
        return net === undefined ? undefined : model.nets[net].role
      })
      const orientation = part.place
        ? orientations[part.place.facing]
        : first === 'ground' || second === 'power'
          ? 'BT'
          : first === 'power' || second === 'ground'
            ? 'TB'
            : model.direction
      const transistor = ['NPN', 'PNP', 'NMOS', 'PMOS'].includes(part.kind)
      const positiveSide = part.kind === 'PNP' || part.kind === 'PMOS'
      const flip =
        transistor &&
        (third === 'power' ||
          second === 'ground' ||
          (positiveSide && third !== 'ground' && second !== 'power'))
      const reversed =
        parallelIds.has(id) &&
        (model.pins[part.pins[0]].net ?? -1) > (model.pins[part.pins[1]].net ?? -1)
      const symbol = fixedSymbol(
        part.kind,
        reversed && !part.place ? (orientation === 'LR' ? 'RL' : 'BT') : orientation,
        flip,
        model.resistorStyle
      )
      const terminalNumbers = part.pins.flatMap((id) => {
        const { name, number } = model.pins[id]
        return number === undefined ? [] : wrapCaption(name + ' ' + number)
      })
      const origin = symbolOrigin(part.kind)
      const width = Math.max(
        96,
        symbolLabelOffset(symbol, origin) +
          8 +
          Math.max(textWidth(part.ref), textWidth(part.value), ...terminalNumbers.map(textWidth)) *
            (part.place ? 1.5 : 1)
      )
      const height = Math.max(2 * origin, 80 + 16 * terminalNumbers.length)
      for (const [index, id] of part.pins.entries()) {
        const anchor = symbol.anchors[index]
        terminals[id] = { ...anchor, x: anchor.x + origin, y: anchor.y + origin }
      }
      return { x: 0, y: 0, width, height, symbol, terminalNumbers }
    }
    const bySide = {
      left: [] as number[],
      right: [] as number[],
      top: [] as number[],
      bottom: [] as number[],
    }
    for (const id of part.pins) bySide[terminalSide(model, id, ranks)].push(id)
    const room = (side: 'left' | 'right') =>
      Math.max(0, ...bySide[side].map((id) => textWidth(pinCaptions[id])))
    const requiredSlot = (id: number) =>
      grid(Math.max(pinPitch, Math.max(textWidth(pinCaptions[id]), netLabelWidth(id)) + 12))
    const columns = [...bySide.top, ...bySide.bottom]
    const slot = Math.max(pinPitch, ...columns.map(requiredSlot))
    const compactSlots = columns.length > 12 || slot > 160
    const slotFor = (id: number) => (compactSlots ? requiredSlot(id) : slot)
    const sideWidth = (side: 'top' | 'bottom') =>
      bySide[side].reduce((sum, id) => sum + slotFor(id), 0)
    const width = Math.max(
      96,
      labelWidth,
      room('left') + room('right') + 32,
      Math.max(sideWidth('top'), sideWidth('bottom')) + 24
    )
    const pinTop = 64 + 16 * Math.max(0, caption.length - 1) + (caption.length > 1 ? 12 : 0)
    const height = pinTop + 24 + pinPitch * Math.max(bySide.left.length, bySide.right.length)
    for (const side of sides) {
      bySide[side].sort((a, b) => {
        const left = model.pins[a]
        const right = model.pins[b]
        return (left.order ?? Infinity) - (right.order ?? Infinity) || a - b
      })
      const vertical = side === 'top' || side === 'bottom'
      let offset = 12
      for (const [index, id] of bySide[side].entries()) {
        terminals[id] = {
          name: model.pins[id].name,
          side,
          x: vertical ? offset + grid(slotFor(id) / 2) : side === 'left' ? 0 : width,
          y: vertical ? (side === 'top' ? 0 : height) : pinTop + index * pinPitch,
        }
        if (vertical) offset += slotFor(id)
      }
    }
    return { x: 0, y: 0, width, height, caption }
  })

  for (const group of parallel) {
    const width = Math.max(...group.map((id) => parts[id].width))
    const height = Math.max(...group.map((id) => parts[id].height))
    for (const id of group) Object.assign(parts[id], { width, height })
  }
  const planned = preflightLabels(model)
  for (const [id, terminal] of terminals.entries()) {
    if (terminal.side !== 'left' && terminal.side !== 'right') continue
    const plan = terminalPlan(model, id, planned)
    if (plan && plan.draw !== 'wire') laneGap = Math.max(laneGap, 56 + 2 * plan.width)
  }

  let primary = 24
  const horizontal = model.direction === 'LR'
  const ranksInOrder = [...new Set(ranks)].sort((a, b) => a - b)
  function priority(id: number): number {
    const part = model.components[id]
    if (!horizontal && part.kind === 'R') return -1
    if (
      horizontal &&
      ['C', 'CP'].includes(part.kind) &&
      part.pins.some((pin) => {
        const net = model.pins[pin].net
        return net !== undefined && model.nets[net].role === 'ground'
      })
    )
      return 1
    return 0
  }
  const order = parts.map((_part, id) => id).sort((a, b) => priority(a) - priority(b) || a - b)
  const byRank = new Map(
    ranksInOrder.map((rank) => [rank, order.filter((id) => ranks[id] === rank)])
  )
  const positions = model.components.map(() => 0)
  const incident = model.components.map(() => new Set<number>())
  const participants = model.nets.map((net, id) => {
    if (net.role !== 'signal') return []
    const members = [...new Set(net.pins.map((pin) => model.pins[pin].component))]
    for (const member of members) incident[member].add(id)
    return members
  })
  for (const bucket of byRank.values())
    bucket.forEach((id, i) => {
      positions[id] = i
    })
  for (let sweep = 0; sweep < 4; sweep++) {
    const sequence = sweep % 2 === 0 ? ranksInOrder : [...ranksInOrder].reverse()
    for (const rank of sequence) {
      const bucket = byRank.get(rank)
      if (!bucket || busRanks.has(rank) || bucket.length < 2) continue
      const barycenter = new Map(
        bucket.map((id) => {
          const peers = [...incident[id]].flatMap((net) =>
            participants[net].filter((peer) =>
              sweep % 2 === 0 ? ranks[peer] < rank : ranks[peer] > rank
            )
          )
          const center = peers.length
            ? peers.reduce((sum, peer) => sum + positions[peer], 0) / peers.length
            : positions[id]
          return [id, center]
        })
      )
      bucket.sort(
        (a, b) =>
          priority(a) - priority(b) || (barycenter.get(a) ?? 0) - (barycenter.get(b) ?? 0) || a - b
      )
      bucket.forEach((id, i) => {
        positions[id] = i
      })
    }
  }

  for (const rank of ranksInOrder) {
    let secondary = 48
    let extent = 0
    for (const id of byRank.get(rank) ?? []) {
      const part = parts[id]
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
    } else primary += extent + (horizontal || busy ? laneGap : 144)
  }
  const placement = { parts, terminals, pinCaptions }
  refinePlacement(
    model,
    placement,
    ranks,
    byRank,
    !busRanks.size && !pullupIds.size,
    laneGap,
    planned,
    parallel
  )
  for (const [id, component] of model.components.entries()) {
    if (!component.place) continue
    const part = parts[id]
    const x = component.place.x * textbookGrid - symbolOrigin(component.kind)
    const y = component.place.y * textbookGrid - symbolOrigin(component.kind)
    for (const pin of component.pins) {
      terminals[pin].x += x - part.x
      terminals[pin].y += y - part.y
    }
    part.x = x
    part.y = y
  }
  if (
    model.panels &&
    !model.components.some(({ place }) => place) &&
    !model.nets.some(({ via }) => via)
  ) {
    let edge = 48
    for (const { name } of model.panels) {
      const members = model.components.flatMap((component, id) =>
        component.panel === name ? [id] : []
      )
      const left = Math.min(...members.map((id) => parts[id].x))
      const offset = edge - left
      for (const id of members) {
        parts[id].x += offset
        for (const pin of model.components[id].pins) terminals[pin].x += offset
      }
      edge = Math.max(...members.map((id) => parts[id].x + parts[id].width)) + 144
    }
  }
  return placement
}
