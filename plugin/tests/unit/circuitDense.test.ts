import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'
import { routeCircuit } from '../../src/circuit/routing'
import { renderCircuit } from '../../src/circuit'

it('uses labels instead of constructing a quadratic crossover field', () => {
  const source = [
    'circuit',
    'A: block',
    'B: block',
    ...Array.from({ length: 256 }, (_, i) => `net N${i}: A.p${i} B.p${i}`),
  ].join('\n')
  const { model } = parseCircuit(source)
  if (!model) throw new Error('Expected model')
  const route = routeCircuit(model, placeCircuit(model))
  expect(route.work.routeChecks).toBe(0)
  expect(route.work.pairChecks).toBeLessThan(1024)
  expect(route.crossingGaps.size).toBe(0)
  const result = renderCircuit(source, { idPrefix: 'dense', theme: 'light' })
  if (!result.ok) throw new Error(result.diagnostics.map(({ code }) => code).join(', '))
  expect(result.warnings).toMatchObject([{ code: 'dense-labels' }])
  expect(result.svg.match(/<line /g)?.length).toBeLessThanOrEqual(512)
  expect(result.svg.length).toBeLessThan(400_000)
})

it('rejects larger notes before attempting to route them', () => {
  const result = renderCircuit(
    'circuit\nA: block\n' +
      Array.from({ length: 240 }, () => 'title ' + 'x'.repeat(110)).join('\n'),
    {
      idPrefix: 'dense',
      theme: 'light',
    }
  )
  expect(result).toMatchObject({ ok: false, diagnostics: [{ code: 'source-limit' }] })
})

it('preflights the aggregate cost of a crowded circuit with non-parallel nets', () => {
  const size = 20
  const source = [
    'circuit',
    ...Array.from({ length: size }, (_, i) => 'U' + i + ': block'),
    ...Array.from(
      { length: 64 },
      (_, i) => `net N${i}: U${i % size}.O${i} U${(i * 7 + Math.floor(i / size) + 3) % size}.I${i}`
    ),
  ].join('\n')
  const { model } = parseCircuit(source)
  if (!model) throw new Error('Expected model')
  const route = routeCircuit(model, placeCircuit(model))
  expect(route.work.routeChecks).toBe(0)
  expect(route.diagnostics.filter(({ severity }) => severity === 'error')).toEqual([])
})
