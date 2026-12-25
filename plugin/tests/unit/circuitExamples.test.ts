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
