import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'

it.each(['GND ', ' GND', 'G\u200bND', 'G\u00adND'])('rejects ambiguous net labels %s', (name) => {
  const result = parseCircuit(`circuit
A: block
B: block
net GND: A.X B.X
net "${name}" as ground: A.Y B.Y`)
  expect(result.model).toBeUndefined()
  expect(result.diagnostics).toContainEqual(
    expect.objectContaining({
      line: 5,
      message: expect.stringContaining('line 4'),
    })
  )
})
