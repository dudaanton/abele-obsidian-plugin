import { expect, it } from 'vitest'
import { renderCircuit } from '../../src/circuit'

it('leaves room for facing named labels', () => {
  expect(
    renderCircuit('circuit\nA: block\nB: block\nnet DATA draw label: A.OUT B.IN', {
      idPrefix: 'labels',
      theme: 'light',
    })
  ).toMatchObject({ ok: true })
})
