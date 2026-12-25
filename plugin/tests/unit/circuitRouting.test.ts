import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'
import { routeCircuit } from '../../src/circuit/routing'

it('makes a real three-terminal junction, while leaving ground as named terminals', () => {
  const { model } = parseCircuit(`circuit
U1: Driver
U2: First
U3: Second
net DATA: U1.OUT U2.IN U3.IN
net GND: U1.GND U2.GND U3.GND`)
  if (!model) throw new Error('Invalid circuit fixture')
  const result = routeCircuit(model, placeCircuit(model))
  expect(result.diagnostics).toEqual([])
  expect(result.junctions).toHaveLength(1)
  expect(result.labels.map(({ net }) => net)).toEqual([1, 1, 1])
})
