import { expect, it } from 'vitest'
import { renderCircuit } from '../../src/circuit'

it('escapes circuit text and keeps internal destinations out of initial SVG attributes', () => {
  const result = renderCircuit(
    `circuit
title "<sample & layout>"
U1: "Example <part>"
link U1 "Examples/Sample & fixture"
nc U1.INT`,
    { idPrefix: 'example', theme: 'dark' }
  )
  expect(result.ok).toBe(true)
  if (!result.ok) throw new Error('Invalid circuit fixture')
  expect(result.svg).toContain('&lt;sample &amp; layout&gt;')
  expect(result.svg).toContain('aria-labelledby="example-title example-description"')
  expect(result.svg).not.toContain('href=')
  expect(result.links).toEqual([
    { id: 'component-0', href: 'Examples/Sample & fixture', internal: true },
  ])
})
