import { expect, it } from 'vitest'
import { parseCircuit } from '../../src/circuit/parser'
import { placeCircuit } from '../../src/circuit/placement'

it('preserves explicit pin sides on a folded row', () => {
  const { model } = parseCircuit(
    [
      'circuit',
      ...Array.from({ length: 12 }, (_, i) => 'U' + i + ': block'),
      'pin U5.IN left',
      ...Array.from({ length: 11 }, (_, i) => `net N${i}: U${i}.OUT U${i + 1}.IN`),
    ].join('\n')
  )
  if (!model) throw new Error('Expected model')
  const pin = model.components[5].pins.find((id) => model.pins[id].name === 'IN')
  expect(placeCircuit(model).terminals[pin].side).toBe('left')
})
