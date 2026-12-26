import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'

it('reports the malformed sole declaration at its source', () => {
  expect(parseCircuit('circuit\nU1: "Bad').diagnostics[0]).toMatchObject({ line: 2, column: 5 })
})
