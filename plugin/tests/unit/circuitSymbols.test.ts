import { expect, it } from 'vitest'
import { fixedPins } from '../../src/circuit/types'
import { fixedSymbol } from '../../src/circuit/symbols'

it('preserves canonical identities and rotates two-terminal anchors together', () => {
  for (const [kind, pins] of Object.entries(fixedPins)) {
    const horizontal = fixedSymbol(kind as keyof typeof fixedPins, 'LR')
    expect(horizontal.anchors.map(({ name }) => name)).toEqual(pins)
    expect(horizontal.lines.length + horizontal.circles.length).toBeGreaterThan(0)
    if (pins.length !== 2) continue
    const vertical = fixedSymbol(kind as keyof typeof fixedPins, 'TB')
    expect(vertical.anchors.map(({ name, x, y }) => [name, x, y])).toEqual(
      horizontal.anchors.map(({ name, x, y }) => [name, y, x])
    )
  }
})

it('keeps each transistor arrow centered on its conducting line', () => {
  for (const kind of ['NPN', 'PNP', 'NMOS', 'PMOS'] as const) {
    for (const flipped of [false, true]) {
      const { anchors, lines, arrow } = fixedSymbol(kind, 'LR', flipped)
      for (const { x, y } of anchors) {
        expect(lines.some(([a, b, c, d]) => (x === a && y === b) || (x === c && y === d))).toBe(
          true
        )
      }
      if (!arrow) throw new Error('Expected a filled arrow')
      const [tip, wingA, wingB] = arrow
      const center = { x: (wingA.x + wingB.x) / 2, y: (wingA.y + wingB.y) / 2 }
      const line = kind === 'NPN' || kind === 'PNP' ? lines[4] : lines[5]
      const [a, b, c, d] = line
      for (const { x, y } of [tip, center]) {
        expect(Math.abs((x - a) * (d - b) - (y - b) * (c - a))).toBe(0)
        expect(x).toBeGreaterThanOrEqual(Math.min(a, c))
        expect(x).toBeLessThanOrEqual(Math.max(a, c))
      }
      expect(tip.x > center.x).toBe(kind === 'NPN' || kind === 'PMOS')
    }
  }
})

it('draws the coil as four semicircles between its leads', () => {
  const coil = fixedSymbol('L', 'LR')
  expect(coil.lines).toHaveLength(2)
  expect(coil.arcs).toHaveLength(4)
  for (const [x, y, endX, endY, radius] of coil.arcs ?? []) {
    expect(endX - x).toBe(radius * 2)
    expect(y).toBe(endY)
  }
})
