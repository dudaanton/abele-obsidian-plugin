import { expect, it } from 'vitest'
import examples from '../fixtures/circuitTextbook.json'
import { renderCircuit } from '../../src/circuit'
import { parseCircuit } from '../../src/circuit/parser'
import { placeAnnotations } from '../../src/circuit/annotations'
import { touches } from '../../src/circuit/geometry'

it.each(
  (['above', 'below', 'left', 'right'] as const).flatMap((side) =>
    [false, true].flatMap((reverse) => [false, true].map((curved) => ({ side, reverse, curved })))
  )
)(
  'clears the net arrow and wires on $side (curved=$curved, reverse=$reverse)',
  ({ side, reverse, curved }) => {
    const model = parseCircuit(
      `circuit\nA: terminal\nB: terminal\nnet rail: A.a B.a\ncurrent "I_R" along rail ${side}${curved ? ' curved' : ''}${reverse ? ' reverse' : ''}`
    ).model!
    const sign = side === 'above' || side === 'left' ? -1 : 1
    const wires = [
      { net: 0, a: { x: 0, y: 120 * sign }, b: { x: 0, y: 0 } },
      { net: 0, a: { x: 0, y: 0 }, b: { x: 180 * sign, y: 0 } },
    ]
    if (!curved) wires.splice(0, 2, side === 'left' || side === 'right' ? wires[0] : wires[1])
    const { annotations } = placeAnnotations(
      model,
      { parts: [], terminals: [], pinCaptions: [] },
      wires,
      []
    )
    const annotation = annotations[0]
    if (curved) expect(annotation.cornerPath).toContain(' Q ')
    else expect(annotation.cornerPath).toBeUndefined()
    const caption = annotation.bounds.at(-1)!
    expect(wires.some((wire) => touches(wire, caption))).toBe(false)
    for (const arrow of annotation.bounds.slice(0, -1)) {
      expect(
        caption.x > arrow.x + arrow.width ||
          caption.x + caption.width < arrow.x ||
          caption.y > arrow.y + arrow.height ||
          caption.y + caption.height < arrow.y
      ).toBe(true)
    }
  }
)

const source = `circuit
style iec
E: emf "E"
R: R "R"
net top: E.b R.1
net bottom: E.a R.2`

it('resolves textbook terminals and renders indexed labels', () => {
  expect(parseCircuit(source).model?.components.map(({ kind }) => kind)).toEqual(['emf', 'R'])
  const result = renderCircuit(source.replace('R "R"', 'R "R_к"'), {
    idPrefix: 'textbook',
    theme: 'light',
  })
  expect(result).toMatchObject({ ok: true, warnings: [] })
  expect(result.ok && result.svg).toMatch(/<text[^>]+font-size="15\.12"[^>]*>к<\/text>/)
})

it.each([
  ['current-source', 'a', 'b'],
  ['ac-source', 'a', 'b'],
  ['ammeter', 'a', 'b'],
  ['voltmeter', 'a', 'b'],
  ['lamp', 'a', 'b'],
  ['network', 'a', 'b'],
  ['terminal', 'a'],
  ['transformer', 'p1', 'p2', 's1', 's2'],
  ['coupled-inductors', 'p1', 'p2', 's1', 's2'],
  ['potentiometer', 'a', 'b', 'w'],
])('draws the %s symbol with canonical terminals', (kind, ...pins) => {
  const block = 'circuit\nS: ' + kind + '\nnc ' + pins.map((pin) => 'S.' + pin).join(' ')
  expect(parseCircuit(block).model?.pins.map(({ name }) => name)).toEqual(pins)
  expect(renderCircuit(block, { idPrefix: 'textbook', theme: 'light' }).ok).toBe(true)
})

it.each(Object.entries(examples))('renders the textbook %s example', (_name, source) => {
  expect(renderCircuit(source, { idPrefix: 'textbook', theme: 'light' })).toMatchObject({
    ok: true,
    warnings: [],
  })
})

it('keeps the branches of a small unpositioned loop on rectangular rails', () => {
  const result = renderCircuit(source, { idPrefix: 'textbook', theme: 'light' })
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  expect(result.svg).toContain('<line x1="64" y1="64" x2="224" y2="64"/>')
  expect(result.svg).toContain('<line x1="64" y1="256" x2="224" y2="256"/>')
})

it('rejects diagonal waypoints and repeated endpoints with a correction', () => {
  const mistyped = examples.norton.replace('via 19,3', 'via 20,3')
  expect(renderCircuit(mistyped, { idPrefix: 'textbook', theme: 'light' })).toMatchObject({
    ok: false,
    diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'net-path' })]),
  })
  expect(parseCircuit(mistyped.replace('J.b R.1', 'J.b J.b')).diagnostics).toEqual(
    expect.arrayContaining([expect.objectContaining({ code: 'net-path-endpoints' })])
  )
})

it('checks placed parts and arrows with full caption bounds', () => {
  const collision = examples.norton.replace('8,6 down', '3,6 down')
  expect(renderCircuit(collision, { idPrefix: 'textbook', theme: 'light' })).toMatchObject({
    ok: false,
    diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'part-overlap' })]),
  })
  const arrow = examples.norton.replace('along lower curved', 'along J right')
  expect(renderCircuit(arrow, { idPrefix: 'textbook', theme: 'light' })).toMatchObject({
    ok: false,
    diagnostics: expect.arrayContaining([expect.objectContaining({ code: 'annotation-overlap' })]),
  })
})

it('adds a parallel meter branch with two rail junctions', () => {
  const result = renderCircuit(examples.meters, { idPrefix: 'textbook', theme: 'light' })
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  expect(result.svg.match(/<circle [^>]+r="3"/g)).toHaveLength(2)
  expect(result.svg).toContain('<line x1="64" y1="256" x2="512" y2="256"/>')
})

it('preserves a legacy endpoint whose reference is via', () => {
  expect(
    parseCircuit('circuit\nR: R 10\nvia: R 20\nnet A: R.1 via.2').model?.nets[0].pins
  ).toHaveLength(2)
})

it('renders a reversed voltage arrow with a smaller, lowered index', () => {
  const block = examples.switched.replace(
    'current "I" along R left',
    'voltage "U_R" across R left reverse'
  )
  const result = renderCircuit(block, { idPrefix: 'textbook', theme: 'light' })
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  expect(result.svg).toMatch(/<line x1="424" y1="186" x2="424" y2="134"\/>/)
  expect(result.svg).toMatch(/<text[^>]+y="170\.3"[^>]+font-size="15\.12"[^>]*>R<\/text>/)
})

it('stacks the Norton panels at a narrow width', () => {
  const result = renderCircuit(examples.norton, {
    idPrefix: 'narrow',
    theme: 'light',
    availableWidth: 390,
  })
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics))
  expect(result.height).toBeGreaterThan(result.width)
  expect(result.svg).toContain(' Q ')
})
