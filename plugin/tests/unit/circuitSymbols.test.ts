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
