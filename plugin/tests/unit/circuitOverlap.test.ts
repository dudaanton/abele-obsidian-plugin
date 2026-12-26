import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'

it('does not place a divider connector over an unrelated NC pin', () => {
  for (const count of [10, 11, 12, 16, 24]) {
    const source = [
      'circuit',
      'direction TB',
      'R1: R',
      'R2: R',
      'U: block',
      'J: connector',
      'net OUT: R1.2 R2.1 J.1',
      'nc R1.1 R2.2',
      ...Array.from({ length: count }, (_, i) => 'pin U.P' + i + ' left'),
      'nc ' + Array.from({ length: count }, (_, i) => 'U.P' + i).join(' '),
    ].join('\n')
    const { model } = parseCircuit(source)
    if (!model) throw new Error('Expected model')
    const { parts, terminals } = placeCircuit(model)
    const [, , u, j] = parts
    expect(
      j.x > u.x + u.width || u.x > j.x + j.width || j.y > u.y + u.height || u.y > j.y + j.height
    ).toBe(true)
    expect(new Set(terminals.map(({ x, y }) => x + ',' + y)).size).toBe(terminals.length)
  }
})
