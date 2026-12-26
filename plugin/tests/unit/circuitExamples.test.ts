import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import examples from '../fixtures/circuitExamples.json'
import textbook from '../fixtures/circuitTextbook.json'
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

it('links only the designator and model of a linked component', () => {
  const result = renderCircuit(examples.f, { idPrefix: 'fixture', theme: 'light' })
  if (!result.ok) throw new Error('Expected a drawing')
  const link = result.svg.match(/<a>(.*?)<\/a>/)?.[1] ?? ''
  expect(Array.from(link.matchAll(/<text[^>]*>(.*?)<\/text>/g), (match) => match[1])).toEqual([
    'U1',
    'LDO',
  ])
})

it.each(Object.entries(examples))(
  'preserves wire geometry across text sizes in %s',
  (name, source) => {
    const render = (fontSize: number) => {
      const result = renderCircuit(source, {
        idPrefix: 'fixture',
        theme: 'light',
        fontSize,
        fontFamily: 'Inter, system-ui, sans-serif',
      })
      if (!result.ok) throw new Error('Expected a drawing')
      return result.svg
    }
    const lines = (svg: string) => svg.match(/<(?:line|path|circle)\b[^>]*>/g)
    const baseline = render(14)
    for (let size = 12; size <= 20; size++) {
      const svg = render(size)
      expect(lines(svg)).toEqual(lines(baseline))
      if (name !== 'c') continue
      const branch = /<circle cx="(\d+)" cy="(\d+)" r="3"/.exec(svg)
      expect(branch).not.toBeNull()
      if (!branch) throw new Error('Expected a divider junction')
      const [, x, y] = branch
      const trunk = new RegExp('<line x1="' + x + '" y1="(\\d+)" x2="' + x + '" y2="(\\d+)"')
      expect(
        Array.from(svg.matchAll(new RegExp(trunk.source, 'g'))).some(
          ([, start, end]) => Number(y) === (Number(start) + Number(end)) / 2
        )
      ).toBe(true)
      const output = /<rect x="(\d+)"[^>]*\/><text[^>]*>J2<\/text>/.exec(svg)
      expect(output).not.toBeNull()
      expect(svg).toContain(
        '<line x1="' + x + '" y1="' + y + '" x2="' + output?.[1] + '" y2="' + y + '"/>'
      )
    }
  }
)

it.each(['LR', 'TB'])('joins parallel passive parts on straight rails in %s', (direction) => {
  const result = renderCircuit(
    'circuit\ndirection ' +
      direction +
      '\nR1: R 10k\nC1: C 100nF\nR2: R 22k\n' +
      'net A: R1.1 C1.2 R2.1\nnet B: R1.2 C1.1 R2.2',
    { idPrefix: 'fixture', theme: 'light' }
  )
  if (!result.ok) throw new Error('Expected drawing')
  expect(result.warnings).toEqual([])
  const dots = [...result.svg.matchAll(/<circle cx="(-?\d+)" cy="(-?\d+)" r="3"/g)]
  expect(dots).toHaveLength(2)
  expect(dots[0][direction === 'LR' ? 2 : 1]).toBe(dots[1][direction === 'LR' ? 2 : 1])
})

it('connects two parallel resistors with two short straight rails', () => {
  const result = renderCircuit(
    'circuit\nR1: R 10k\nR2: R 22k\nnet A: R1.1 R2.1\nnet B: R1.2 R2.2',
    { idPrefix: 'fixture', theme: 'light' }
  )
  if (!result.ok) throw new Error('Expected drawing')
  expect(result.warnings).toEqual([])
  const rails = [
    ...result.svg.matchAll(/<line x1="(-?\d+)" y1="(-?\d+)" x2="\1" y2="(-?\d+)"\/>/g),
  ].filter(([, , start, end]) => Number(end) - Number(start) > 32)
  expect(rails.map(([, , start, end]) => Number(end) - Number(start))).toEqual([104, 104])
  expect(result.svg).not.toContain('r="3"')
})

it.each(Object.entries(examples))('preserves the legacy SVG for %s', (_name, source) => {
  const result = renderCircuit(source, { idPrefix: 'fixture', theme: 'light' })
  if (!result.ok) throw new Error('Expected a drawing')
  expect(createHash('sha256').update(result.svg).digest('hex')).toMatchSnapshot()
})

it('preserves the Norton comparison SVG', () => {
  const result = renderCircuit(textbook.norton, { idPrefix: 'fixture', theme: 'light' })
  if (!result.ok) throw new Error('Expected the Norton comparison')
  expect(createHash('sha256').update(result.svg).digest('hex')).toMatchSnapshot()
})
