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

it('keeps transistor leads attached and puts bipolar arrow tips on the emitter', () => {
  for (const kind of ['NPN', 'PNP', 'NMOS', 'PMOS'] as const) {
    const { anchors, lines } = fixedSymbol(kind, 'LR')
    for (const { x, y } of anchors) {
      expect(lines.some(([a, b, c, d]) => (x === a && y === b) || (x === c && y === d))).toBe(true)
    }
    if (kind === 'NMOS' || kind === 'PMOS') continue
    const [x, y] = lines.at(-1)
    const [a, b, c, d] = lines.at(-4)
    expect((x - a) * (d - b)).toBe((y - b) * (c - a))
  }
})
