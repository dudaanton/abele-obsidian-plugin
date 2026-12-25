import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'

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
