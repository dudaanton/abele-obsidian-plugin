import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'
import { routeCircuit, type Wire } from '../../src/circuit/routing'
import { verifyWires } from '../../src/circuit/verify'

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

it('reserves a gap at an interior crossing and rejects a different-net T contact', () => {
  const { model } = parseCircuit(`circuit
U1: Sample
net DATA: U1.DATA
net CLOCK: U1.CLOCK`)
  if (!model) throw new Error('Invalid crossing fixture')
  const data: Wire = { net: 0, a: { x: 0, y: 20 }, b: { x: 40, y: 20 } }
  const clock: Wire = { net: 1, a: { x: 20, y: 0 }, b: { x: 20, y: 40 } }
  const crossing = verifyWires(model, [data, clock])
  expect(crossing.diagnostics).toEqual([])
  expect([...crossing.crossingGaps]).toEqual([[1, [20]]])
  expect(crossing.junctions).toEqual([])

  const contact = verifyWires(model, [data, { ...clock, b: { x: 20, y: 20 } }])
  expect(contact.diagnostics).toMatchObject([{ severity: 'error', code: 'wire-contact' }])
})
