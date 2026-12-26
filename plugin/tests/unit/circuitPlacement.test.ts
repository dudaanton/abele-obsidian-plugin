import { expect, it } from 'vitest'
import examples from '../fixtures/circuitExamples.json'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'
import { routeCircuit } from '../../src/circuit/routing'

it('stacks shared bus participants and keeps explicit terminal sides', () => {
  const { model } = parseCircuit(`circuit
U1: Controller
U2: First
U3: Second
pin U1.SDA right
net SDA: U1.SDA U2.SDA U3.SDA
net SCL: U1.SCL U2.SCL U3.SCL
net GND: U1.GND U2.GND U3.GND`)
  if (!model) throw new Error('Invalid circuit fixture')
  const { parts, terminals } = placeCircuit(model)
  expect(parts[0].x).toBeLessThan(parts[1].x)
  expect(parts[1].x).toBe(parts[2].x)
  expect(parts[1].y).toBeLessThan(parts[2].y)
  expect(terminals.map(({ side }) => side)).toEqual([
    'right',
    'left',
    'left',
    'right',
    'left',
    'left',
    'bottom',
    'bottom',
    'bottom',
  ])
})

it('places divider resistors on the same vertical axis', () => {
  const { model } = parseCircuit(`circuit
direction TB
J1: connector Supply
R1: R 10k
R2: R 10k
J2: connector Output
net 5V: J1.1 R1.1
net OUT: R1.2 R2.1 J2.1
net GND: J1.2 R2.2 J2.2`)
  if (!model) throw new Error('Invalid divider fixture')
  const { parts, terminals } = placeCircuit(model)
  const [upper, lower] = [parts[1], parts[2]]
  expect(upper.x).toBe(lower.x)
  expect(upper.y).toBeLessThan(lower.y)
  expect(terminals[model.components[1].pins[1]].x).toBe(terminals[model.components[2].pins[0]].x)
})

it('aligns the filter chain and the regulator rails', () => {
  for (const [source, nets] of [
    [examples.d, ['IN', 'FILTERED', 'OUT']],
    [examples.f, ['5V', '3V3']],
  ] as const) {
    const { model } = parseCircuit(source)
    if (!model) throw new Error('Invalid circuit fixture')
    const { terminals } = placeCircuit(model)
    for (const name of nets) {
      const along = model.nets
        .find((net) => net.name === name)
        .pins.map((pin) => terminals[pin])
        .filter((pin) => pin.side === 'left' || pin.side === 'right')
      expect(
        along.some(
          (pin) =>
            pin.side === 'right' &&
            along.some((other) => other.side === 'left' && other.y === pin.y && other.x > pin.x)
        )
      ).toBe(true)
    }
  }
})

it('folds a long linear board into a compact drawing', () => {
  const { model } = parseCircuit(
    [
      'circuit',
      ...Array.from({ length: 20 }, (_, id) => 'U' + id + ': Sample interface'),
      ...Array.from(
        { length: 19 },
        (_, id) => 'net bus' + id + ': U' + id + '.OUT U' + (id + 1) + '.IN'
      ),
    ].join('\n')
  )
  if (!model) throw new Error('Invalid circuit fixture')
  const { parts } = placeCircuit(model)
  const width =
    Math.max(...parts.map((part) => part.x + part.width)) - Math.min(...parts.map((part) => part.x))
  const height =
    Math.max(...parts.map((part) => part.y + part.height)) -
    Math.min(...parts.map((part) => part.y))
  expect(width / height).toBeGreaterThan(0.5)
  expect(width / height).toBeLessThan(3)
})

it('keeps supply and ground glyphs on vertical leads in the discrete schematics', () => {
  for (const source of [examples.b, examples.d, examples.f]) {
    const { model } = parseCircuit(source)
    if (!model) throw new Error('Invalid circuit fixture')
    const placement = placeCircuit(model)
    const { labels } = routeCircuit(model, placement)
    for (const label of labels) {
      const role = model.nets[label.net].role
      if (role === 'signal') continue
      const terminal = placement.terminals[label.pin]
      expect(label.x).toBe(terminal.x)
      if (role === 'ground') expect(label.y).toBeGreaterThan(terminal.y)
      else expect(label.y).toBeLessThan(terminal.y)
    }
  }
})

it('puts high-side emitter and source pins above the part', () => {
  for (const [kind, high, low, control] of [
    ['PNP', 'E', 'C', 'B'],
    ['PMOS', 'S', 'D', 'G'],
  ]) {
    const source = [
      'circuit',
      'Q1: ' + kind,
      'net VCC: Q1.' + high,
      'net GND: Q1.' + low,
      'nc Q1.' + control,
    ].join('\n')
    const { model } = parseCircuit(source)
    if (!model) throw new Error('Invalid circuit fixture')
    const { terminals } = placeCircuit(model)
    expect(terminals.find((pin) => pin.name === high)?.side).toBe('top')
    expect(terminals.find((pin) => pin.name === low)?.side).toBe('bottom')
  }
})

it('routes the filter shunt straight down from its junction', () => {
  const { model } = parseCircuit(examples.d)
  if (!model) throw new Error('Invalid circuit fixture')
  const placement = placeCircuit(model)
  const route = routeCircuit(model, placement)
  const net = model.nets.findIndex(({ name }) => name === 'FILTERED')
  const pin = model.nets[net].pins.find(
    (id) => model.components[model.pins[id].component].kind === 'C'
  )
  const anchor = placement.terminals[pin]
  const dot = route.junctions.find((junction) => junction.net === net)
  expect(dot?.x).toBe(anchor.x)
  expect(
    route.wires
      .filter((wire) => wire.net === net && wire.a.x === wire.b.x)
      .every((wire) => wire.a.x === anchor.x)
  ).toBe(true)
})

it('routes parallel supply branches on one straight collector run', () => {
  const { model } = parseCircuit(`circuit
Q1: NPN switch
L1: L Coil
D1: D Flyback
J1: connector Control
net DRIVE: J1.OUT Q1.B
net 12V: J1.VCC L1.1 D1.K
net COIL: Q1.C L1.2 D1.A
net GND: Q1.E J1.GND`)
  if (!model) throw new Error('Invalid circuit fixture')
  const placement = placeCircuit(model)
  const route = routeCircuit(model, placement)
  expect(route.diagnostics).toEqual([])
  const net = model.nets.findIndex(({ name }) => name === 'COIL')
  const terminal = placement.terminals[model.nets[net].pins[0]]
  const crossbars = route.wires.filter(({ a, b, net: id }) => id === net && a.y === b.y)
  expect(crossbars.length).toBeGreaterThan(0)
  expect(crossbars.every(({ a }) => a.y === terminal.y)).toBe(true)
})

it('snaps small cross-axis offsets in unobstructed vertical chains', () => {
  for (const name of ['Port', 'Sample controller', 'Input output connector']) {
    const { model } = parseCircuit(`circuit
direction TB
J1: connector ${name}
R1: R 22k
net IN: J1.1 R1.1
net GND: J1.2 R1.2`)
    if (!model) throw new Error('Invalid circuit fixture')
    const placement = placeCircuit(model)
    const route = routeCircuit(model, placement)
    expect(route.diagnostics).toEqual([])
    expect(route.wires.filter(({ net }) => net === 0).every(({ a, b }) => a.x === b.x)).toBe(true)
  }
})

it('aligns the vertical shunt with the preceding chain wire', () => {
  const { model } = parseCircuit(`circuit
direction TB
J1: connector Input
R1: R 22k
C1: C 100nF
U1: Signal buffer
net IN: J1.1 R1.1
net FILTERED: R1.2 C1.1 U1.IN
net 5V: J1.3 U1.VDD
net GND: J1.2 C1.2 U1.GND
nc U1.ENABLE`)
  if (!model) throw new Error('Expected model')
  const placement = placeCircuit(model)
  const [before, after] = model.nets[1].pins.map((id) => placement.terminals[id])
  expect(after.x).toBe(before.x)
  const route = routeCircuit(model, placement)
  for (let y = before.y; y <= after.y; y += 4) {
    expect(
      route.wires.some(
        ({ a, b, net }) =>
          net === 1 &&
          a.x === before.x &&
          b.x === before.x &&
          Math.min(a.y, b.y) <= y &&
          Math.max(a.y, b.y) >= y
      )
    ).toBe(true)
  }
})
