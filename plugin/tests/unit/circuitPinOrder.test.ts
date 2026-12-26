import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'

it('keeps unspecified pin orders in first-appearance order', () => {
  const { model } = parseCircuit(`circuit
A: block
B: block
pin A.X right
pin A.Y right
net FIRST: A.Y B.Y
net SECOND: A.X B.X`)
  if (!model) throw new Error('Expected model')
  const { terminals } = placeCircuit(model)
  expect(terminals[0].y).toBeLessThan(terminals[1].y)
})
