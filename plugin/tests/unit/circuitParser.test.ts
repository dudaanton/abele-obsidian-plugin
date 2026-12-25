import { describe, expect, it } from 'vitest'
import { isCircuitSource } from '../../src/circuit/detect'
import { parseCircuit } from '../../src/circuit/parser'

describe('circuit source', () => {
  it('recognizes a standalone header after comments and a BOM', () => {
    expect(isCircuitSource('\ufeff# example\r\n %% comment\r\n circuit # diagram')).toBe(true)
    expect(isCircuitSource('circuit --> A')).toBe(false)
    expect(isCircuitSource('%%{init: {}}%%\ncircuit')).toBe(false)
  })

  it('resolves forward endpoints and preserves quoted names and decimal values', () => {
    const { model, diagnostics } = parseCircuit(`circuit
net VIN: U1."Input #1" R1.1
nc R1.2
pin U1."Input #1" left number A4
R1: R 4.7k
U1: "LED"`)
    expect(diagnostics).toEqual([])
    expect(model?.components.map(({ kind, value }) => [kind, value])).toEqual([
      ['R', '4.7k'],
      ['block', 'LED'],
    ])
    expect(model?.nets[0]).toMatchObject({ role: 'signal', pins: [2, 0] })
    expect(model?.pins[2]).toMatchObject({ name: 'Input #1', side: 'left', number: 'A4' })
  })

  it('points to the second conflicting endpoint', () => {
    const result = parseCircuit('circuit\r\nU1: Sample\r\nnet A: U1.X\r\nnc U1.X')
    expect(result.model).toBeUndefined()
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ severity: 'error', code: 'connected-nc', line: 4, column: 4 })
    )
  })
})
