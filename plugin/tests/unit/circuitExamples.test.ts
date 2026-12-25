import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import examples from '../fixtures/circuitExamples.json'
import { renderCircuit } from '../../src/circuit'

it.each(Object.entries(examples))(
  'renders acceptance schematic %s without routing fallback',
  (_name, source) => {
    const options = { idPrefix: 'fixture', theme: 'light' as const }
    const result = renderCircuit(source, options)
    expect(result).toMatchObject({ ok: true, type: 'circuit', warnings: [] })
    expect(renderCircuit(source, options)).toEqual(result)
  }
)

it('keeps the approved I²C schematic', () => {
  const result = renderCircuit(examples.a, { idPrefix: 'fixture', theme: 'light' })
  if (!result.ok) throw new Error('Expected a drawing')
  expect(createHash('sha256').update(result.svg).digest('hex')).toBe(
    '018dd8a5d453036637918a250bc01ee21ac655eaf1c735e83f54fbf02c6fd649'
  )
})

it('preserves natural long label widths and uses open connector contacts', () => {
  const result = renderCircuit(examples.d, { idPrefix: 'fixture', theme: 'light' })
  if (!result.ok) throw new Error('Expected a drawing')
  expect(result.svg).not.toContain('textLength')
  expect(result.svg).not.toContain('lengthAdjust')
  expect(result.svg).toMatch(/<circle [^>]+r="2" fill="none"\/>/)
})
