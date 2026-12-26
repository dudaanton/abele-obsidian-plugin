import { terminalBounds } from './terminalPlan'
import { grid, pinPitch, type Placement } from './placement'
import type { Circuit } from './types'

export function refinePlacement(
  model: Circuit,
  placement: Placement,
  ranks: number[],
  byRank: ReadonlyMap<number, number[]>,
  compact: boolean,
  laneGap: number,
  planned: ReadonlySet<number>,
  parallelGroups: number[][]
): void {
  const { parts, terminals } = placement
  const horizontal = model.direction === 'LR'
  const ranksInOrder = [...byRank.keys()]
  const footprint = terminalBounds(model, placement, planned).map((bounds, id) => ({
    ...bounds,
    x: bounds.x - parts[id].x,
    y: bounds.y - parts[id].y,
  }))
  if (horizontal && compact) {
    const aligned = new Set<number>()
    for (const rank of ranksInOrder) {
      for (const net of model.nets) {
        if (net.role !== 'signal' && net.style !== 'wire') continue
        const source = net.pins.find(
          (pin) => terminals[pin].side === 'right' && ranks[model.pins[pin].component] === rank - 1
        )
        const target = net.pins.find(
          (pin) => terminals[pin].side === 'left' && ranks[model.pins[pin].component] === rank
        )
        if (source === undefined || target === undefined) continue
        const id = model.pins[target].component
        if (aligned.has(id)) continue
        const delta = terminals[source].y - terminals[target].y
        const part = parts[id]
        if (
          parts.some(
            (other) =>
              other !== part &&
              part.x < other.x + other.width &&
              other.x < part.x + part.width &&
              part.y + delta < other.y + other.height + 16 &&
              other.y < part.y + delta + part.height + 16
          )
        )
          continue
        if (move(id, part.x, part.y + delta)) aligned.add(id)
      }
    }
  }
  function moveAll(moves: { id: number; x: number; y: number }[]): boolean {
    const boundsAt = (id: number, x: number, y: number) => ({
      ...footprint[id],
      x: x + footprint[id].x,
      y: y + footprint[id].y,
    })
    const proposed = new Map(moves.map(({ id, x, y }) => [id, boundsAt(id, x, y)]))
    for (const [id, next] of proposed) {
      if (
        parts.some((part, other) => {
          if (id === other) return false
          const occupied = proposed.get(other) ?? boundsAt(other, part.x, part.y)
          return (
            next.x < occupied.x + occupied.width + 8 &&
            occupied.x < next.x + next.width + 8 &&
            next.y < occupied.y + occupied.height + 8 &&
            occupied.y < next.y + next.height + 8
          )
        })
      )
        return false
    }
    for (const { id, x, y } of moves) {
      const part = parts[id]
      for (const pin of model.components[id].pins) {
        terminals[pin].x += x - part.x
        terminals[pin].y += y - part.y
      }
      part.x = x
      part.y = y
    }
    return true
  }

  function move(id: number, x: number, y: number): boolean {
    return moveAll([{ id, x, y }])
  }

  if (horizontal && compact) {
    for (const net of model.nets) {
      if (net.role !== 'signal' && net.style !== 'wire') continue
      const tap = net.pins.find((pin) => {
        const part = model.components[model.pins[pin].component]
        return (
          part.pins.length === 2 &&
          terminals[pin].side === 'top' &&
          part.pins.some((id) => model.nets[model.pins[id].net]?.role === 'ground')
        )
      })
      const left = net.pins.find((pin) => terminals[pin].side === 'right')
      const right = net.pins.find((pin) => terminals[pin].side === 'left')
      if (tap === undefined || left === undefined || right === undefined) continue
      const a = terminals[left],
        b = terminals[right]
      if (a.x >= b.x || a.y !== b.y) continue
      const id = model.pins[tap].component
      const leftPart = parts[model.pins[left].component]
      const rightPart = parts[model.pins[right].component]
      const x =
        grid((leftPart.x + leftPart.width + rightPart.x) / 2) - (terminals[tap].x - parts[id].x)
      const y =
        Math.max(
          ...[left, right].map((pin) => {
            const part = parts[model.pins[pin].component]
            return part.y + part.height
          })
        ) + 72
      if (
        parts.some(
          (part) =>
            part !== parts[id] &&
            x < part.x + part.width &&
            part.x < x + parts[id].width &&
            y < part.y + part.height &&
            part.y < y + parts[id].height
        )
      )
        continue
      move(id, x, y)
    }

    for (const [id, component] of model.components.entries()) {
      if (component.kind !== 'BAT') continue
      const supply = component.pins
        .map((pin) => model.nets[model.pins[pin].net])
        .find((net) => net?.role === 'power' && net.pins.length === 2)
      const remote = supply?.pins.find((pin) => model.pins[pin].component !== id)
      if (remote === undefined) continue
      const target = parts[model.pins[remote].component]
      if (target.x === parts[id].x && parts[id].y < target.y) {
        const targetId = model.pins[remote].component
        const y = parts[id].y
        const x = target.x - parts[id].width - 48
        if (
          parts.some(
            (part) =>
              part !== target &&
              part !== parts[id] &&
              target.x < part.x + part.width &&
              part.x < target.x + target.width &&
              y < part.y + part.height &&
              part.y < y + target.height
          )
        )
          continue
        moveAll([
          { id, x, y },
          { id: targetId, x: target.x, y },
        ])
      }
    }
  }

  if (horizontal && compact) {
    for (const net of model.nets) {
      if (net.role !== 'signal' || net.pins.length !== 2) continue
      const upper = net.pins.find((pin) => terminals[pin].side === 'bottom')
      const lower = net.pins.find((pin) => terminals[pin].side === 'top')
      if (upper === undefined || lower === undefined) continue
      const id = model.pins[lower].component
      const topId = model.pins[upper].component
      if (!parts[id].symbol || !parts[topId].symbol || parts[id].symbol.anchors.length !== 2)
        continue
      const x = parts[id].x + terminals[upper].x - terminals[lower].x
      const y = parts[topId].y + parts[topId].height + 36
      if (
        parts.some(
          (part) =>
            part !== parts[id] &&
            x < part.x + part.width &&
            part.x < x + parts[id].width &&
            y < part.y + part.height &&
            part.y < y + parts[id].height
        )
      )
        continue
      move(id, x, y)
    }

    const parallel = new Map<string, number>()
    for (const [id, component] of model.components.entries()) {
      if (!parts[id].symbol || component.pins.length !== 2) continue
      const top = component.pins.find((pin) => terminals[pin].side === 'top')
      const bottom = component.pins.find((pin) => terminals[pin].side === 'bottom')
      if (top === undefined || bottom === undefined) continue
      const supply = model.pins[top].net
      const tail = model.pins[bottom].net
      if (
        supply === undefined ||
        tail === undefined ||
        model.nets[supply].role !== 'power' ||
        model.nets[tail].role !== 'signal'
      )
        continue
      const key = supply + ':' + tail
      const previous = parallel.get(key)
      if (previous !== undefined) {
        const neighbor = parts[previous]
        const x = neighbor.x + neighbor.width + 48
        if (
          !parts.some(
            (part) =>
              part !== parts[id] &&
              x < part.x + part.width &&
              part.x < x + parts[id].width &&
              neighbor.y < part.y + part.height &&
              part.y < neighbor.y + parts[id].height
          )
        )
          move(id, x, neighbor.y)
      }
      parallel.set(key, id)
    }
    for (const net of model.nets) {
      if (net.role !== 'signal' || net.pins.length < 3) continue
      const collector = net.pins.find(
        (pin) =>
          terminals[pin].side === 'top' &&
          ['NPN', 'PNP', 'NMOS', 'PMOS'].includes(model.components[model.pins[pin].component].kind)
      )
      if (collector === undefined) continue
      const origin = terminals[collector]
      const branches = net.pins.filter((pin) => pin !== collector)
      const targets = branches.map((pin) => {
        const id = model.pins[pin].component
        const part = parts[id]
        const power = model.components[id].pins.some(
          (remote) =>
            terminals[remote].side === 'top' && model.nets[model.pins[remote].net]?.role === 'power'
        )
        if (terminals[pin].side !== 'bottom' || !power || part.x <= origin.x) return undefined
        return { id, part, y: origin.y - part.height - 16 }
      })
      if (
        targets.some(
          (target) =>
            !target ||
            parts.some(
              (other) =>
                other !== target.part &&
                target.part.x < other.x + other.width &&
                other.x < target.part.x + target.part.width &&
                target.y < other.y + other.height &&
                other.y < target.y + target.part.height
            )
        )
      )
        continue
      const ordered = [...targets].sort((a, b) => a.part.x - b.part.x)
      if (
        ordered.some(
          ({ part }, i) => i > 0 && ordered[i - 1].part.x + ordered[i - 1].part.width >= part.x
        )
      )
        continue
      if (moveAll(targets.map(({ id, part, y }) => ({ id, x: part.x, y })))) origin.side = 'right'
    }
  }

  if (!horizontal) {
    for (const net of model.nets) {
      if (net.role !== 'signal') continue
      const upper = net.pins.find((pin) => terminals[pin].side === 'bottom')
      if (upper === undefined) continue
      const a = terminals[upper]
      const lower = net.pins.find((pin) => {
        const b = terminals[pin]
        return b.side === 'top' && b.y > a.y && Math.abs(a.x - b.x) < pinPitch
      })
      if (lower === undefined) continue
      const b = terminals[lower]
      const id = model.pins[lower].component
      const part = parts[id]
      const x = part.x + a.x - b.x
      if (
        parts.some(
          (other) =>
            other !== part &&
            x < other.x + other.width &&
            other.x < x + part.width &&
            part.y < other.y + other.height &&
            other.y < part.y + part.height
        )
      )
        continue
      move(id, x, part.y)
    }
  }

  if (!horizontal) {
    for (const net of model.nets) {
      if (net.role !== 'signal' || net.pins.length !== 3) continue
      const upper = net.pins.find((pin) => terminals[pin].side === 'bottom')
      const lower = net.pins.find((pin) => terminals[pin].side === 'top')
      const tap = net.pins.find((pin) => terminals[pin].side === 'left')
      if (upper === undefined || lower === undefined || tap === undefined) continue
      const a = terminals[upper],
        b = terminals[lower]
      if (a.x !== b.x || b.y <= a.y) continue
      const id = model.pins[tap].component
      if (model.components[id].kind !== 'connector') continue
      const y = grid((a.y + b.y) / 2) - (terminals[tap].y - parts[id].y)
      const upperPart = parts[model.pins[upper].component]
      const lowerPart = parts[model.pins[lower].component]
      const x = Math.max(upperPart.x + upperPart.width, lowerPart.x + lowerPart.width) + 48
      // Move the supply connector out of the tap's lane before checking the tap's footprint.
      for (const [supplyId, component] of model.components.entries()) {
        if (supplyId === id || component.kind !== 'connector') continue
        const suppliesUpper = component.pins.some((pin) => {
          const rail = model.nets[model.pins[pin].net]
          return (
            rail?.role === 'power' &&
            rail.pins.some((remote) => model.pins[remote].component === model.pins[upper].component)
          )
        })
        if (suppliesUpper) move(supplyId, upperPart.x - parts[supplyId].width - 48, upperPart.y)
      }
      move(id, x, y)
    }
  }

  for (const group of parallelGroups) {
    const first = parts[group[0]]
    const stack = (x: number, y: number) =>
      group.map((id, i) => ({
        id,
        x: x + (horizontal ? 0 : i * (first.width + 16)),
        y: y + (horizontal ? i * (first.height + 16) : 0),
      }))
    if (moveAll(stack(first.x, first.y))) continue
    // Keep the entire bank together when the preferred lane is occupied.
    const right = Math.max(
      ...parts.map((part, id) => part.x + footprint[id].x + footprint[id].width)
    )
    const bottom = Math.max(
      ...parts.map((part, id) => part.y + footprint[id].y + footprint[id].height)
    )
    moveAll(stack(horizontal ? first.x : right + 48, horizontal ? bottom + 48 : first.y))
  }

  const simpleChain =
    ranksInOrder.length >= 12 &&
    ranksInOrder.length === parts.length &&
    model.components.every((part) => part.kind === 'block' && part.pins.length <= 2) &&
    model.nets.every((net) => net.role === 'signal' && net.pins.length === 2)
  if (horizontal && simpleChain) {
    const columns = Math.ceil(Math.sqrt(parts.length))
    const cellWidth = Math.max(...parts.map((part) => part.width)) + Math.max(64, laneGap)
    const cellHeight = Math.max(...parts.map((part) => part.height)) + 92
    const folded = ranksInOrder.map((rank, index) => {
      const row = Math.floor(index / columns)
      const slot = index % columns
      const column = row % 2 ? columns - 1 - slot : slot
      return { id: byRank.get(rank)[0], x: 24 + column * cellWidth, y: 48 + row * cellHeight, row }
    })
    if (!moveAll(folded)) return
    for (const { id, row } of folded) {
      if (row % 2 && !model.components[id].pins.some((pin) => model.pins[pin].side)) {
        for (const pin of model.components[id].pins) {
          const anchor = terminals[pin]
          if (anchor.side !== 'left' && anchor.side !== 'right') continue
          anchor.x = 2 * parts[id].x + parts[id].width - anchor.x
          anchor.side = anchor.side === 'left' ? 'right' : 'left'
        }
      }
    }
  }
}
