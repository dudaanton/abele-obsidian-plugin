import { createHash } from "node:crypto"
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

it("keeps the approved I²C schematic", () => {
  const result = renderCircuit(examples.a, { idPrefix: "fixture", theme: "light" })
  if (!result.ok) throw new Error("Expected a drawing")
  expect(createHash("sha256").update(result.svg).digest("hex")).toBe(
    '3113075d0ed9d1b3513b4910f8a961071dbc559a69641d8b09ac82e8f9e8095d'
  )
})
