import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'
import { routeCircuit, type Wire } from '../../src/circuit/routing'
import type { Point } from '../../src/circuit/symbols'

const contains = ({ a, b }: Wire, p: Point): boolean =>
  (a.x === b.x && a.x === p.x && (p.y - a.y) * (p.y - b.y) <= 0) ||
  (a.y === b.y && a.y === p.y && (p.x - a.x) * (p.x - b.x) <= 0)

const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y

const batchSize = 128
const starts = Array.from({ length: 2048 / batchSize }, (_, index) => 1 + index * batchSize)

it.each(starts)(
  'preserves geometry for generated circuits starting at seed %i',
  (start) => {
    for (let seed = start; seed < start + batchSize; seed++) {
      const random = (offset: number) => {
        const mixed = Math.imul(seed ^ (offset * 65537), 1597334677)
        return (mixed ^ (mixed >>> 16)) & 3
      }
      const variant = seed % 8
      const count = 3 + random(3)
      const components = Array.from(
        { length: count },
        (_, id) => 'U' + id + ': Sample ' + 'measurement module '.repeat(random(id) + 1)
      )
      const endpoints = (pin: string) =>
        components.map((_part, id) => 'U' + id + '.' + pin).join(' ')
      const signals =
        variant < 2
          ? ['net SDA: ' + endpoints('SDA'), 'net SCL: ' + endpoints('SCL')]
          : Array.from(
              { length: count - 1 },
              (_, id) => 'net bus' + id + ': U' + id + '.OUT U' + (id + 1) + '.IN'
            )
      const extras = [
        [],
        [],
        ['R8: R 1k', 'nc R8.1 R8.2'],
        ['pin U0.OUT right order 2 number A8'],
        ['net FEEDBACK draw label: U' + (count - 1) + '.RETURN U0.RX'],
        ['pin U0.OUT bottom order 1'],
        [
          'net "Filtered measurement reference with isolated remote return" draw label: U0.REF U1.REF',
        ],
        ['R8: R 1k', 'nc R8.1 R8.2'],
      ][variant]
      const source = [
        'circuit',
        'direction ' + (variant < 2 || seed % 2 ? 'LR' : 'TB'),
        ...components,
        ...signals,
        'net GND: ' + endpoints('GND'),
        'nc U0.NC',
        ...extras,
      ].join('\n')
      const { model } = parseCircuit(source)
      if (!model) throw new Error('Invalid generated fixture')
      const placement = placeCircuit(model)
      const result = routeCircuit(model, placement)
      expect(result.diagnostics.filter(({ severity }) => severity === 'error')).toEqual([])
      for (const [i, wire] of result.wires.entries()) {
        expect(wire.a.x === wire.b.x || wire.a.y === wire.b.y).toBe(true)
        expect(equal(wire.a, wire.b)).toBe(false)
        for (const point of [wire.a, wire.b]) {
          expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true)
          expect(Math.abs(point.x % 4) + Math.abs(point.y % 4)).toBe(0)
          expect(
            result.wires.every(
              (other, j) => i === j || wire.net === other.net || !contains(other, point)
            )
          ).toBe(true)
        }
      }
      const points = result.wires.flatMap(({ a, b }) => [a, b])
      for (const point of points) {
        const incident = result.wires.filter((wire) => contains(wire, point))
        const directions = new Set(
          incident
            .flatMap(({ a, b }) => [a, b])
            .filter((end) => !equal(point, end))
            .map((end) => Math.sign(end.x - point.x) + ',' + Math.sign(end.y - point.y))
        )
        const dots = result.junctions.filter((junction) => equal(junction, point))
        expect(dots).toHaveLength(directions.size >= 3 ? 1 : 0)
        for (const dot of dots) expect(incident.every((wire) => wire.net === dot.net)).toBe(true)
      }
      for (const [id, pin] of model.pins.entries()) {
        const connected = result.wires.filter((wire) => contains(wire, placement.terminals[id]))
        expect(connected.map(({ net }) => net)).toEqual(pin.net === undefined ? [] : [pin.net])
      }
      for (const [net, expected] of model.nets.entries()) {
        const wires = result.wires.filter((wire) => wire.net === net)
        const reached = new Set([wires[0]])
        const labels = result.labels.filter((label) => label.net === net)
        if (labels.length) {
          expect(labels.map(({ pin }) => pin).sort((a, b) => a - b)).toEqual(
            [...expected.pins].sort((a, b) => a - b)
          )
        } else {
          for (const _wire of wires) {
            for (const wire of wires) {
              if (
                [...reached].some(
                  (other) =>
                    [wire.a, wire.b].some((point) => contains(other, point)) ||
                    [other.a, other.b].some((point) => contains(wire, point))
                )
              )
                reached.add(wire)
            }
          }
          expect(reached.size).toBe(wires.length)
          const vertices = new Map(
            wires.flatMap(({ a, b }) => [a, b]).map((point) => [point.x + ',' + point.y, point])
          )
          const edges = wires.reduce(
            (sum, wire) =>
              sum + [...vertices.values()].filter((point) => contains(wire, point)).length - 1,
            0
          )
          expect(edges).toBe(vertices.size - 1)
        }
      }
    }
  },
  60_000
)

it('keeps generated divider bodies, connector labels and NC marks apart', () => {
  for (let seed = 0; seed < 64; seed++) {
    const random = Math.imul(seed + 1, 0x85ebca6b) >>> 12
    const count = 8 + (random % 24)
    const pins = Array.from({ length: count }, (_, pin) => 'U.P' + pin)
    const source = [
      'circuit',
      'direction TB',
      'R1: R',
      'R2: R',
      'U: block',
      'J: connector ' + 'sample '.repeat(1 + (random % 6)),
      'net OUT: R1.2 R2.1 J.1',
      'nc R1.1 R2.2',
      ...pins.map((pin) => 'pin ' + pin + ' left'),
      'nc ' + pins.join(' '),
    ].join('\n')
    const { model } = parseCircuit(source)
    if (!model) throw new Error('Expected generated divider')
    const { parts, terminals } = placeCircuit(model)
    for (const [index, a] of parts.entries()) {
      for (const b of parts.slice(index + 1)) {
        expect(
          a.x + a.width < b.x || b.x + b.width < a.x || a.y + a.height < b.y || b.y + b.height < a.y
        ).toBe(true)
      }
    }
    for (const [id, pin] of model.pins.entries()) {
      const terminal = terminals[id]
      for (const [other, part] of parts.entries()) {
        if (other === pin.component) continue
        expect(
          terminal.x + 6 < part.x ||
            part.x + part.width < terminal.x - 6 ||
            terminal.y + 6 < part.y ||
            part.y + part.height < terminal.y - 6
        ).toBe(true)
      }
    }
  }
})
