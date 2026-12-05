import { expect, it } from 'vitest'
import { matrixPhaseBudget } from '../e2e/helpers/chatScrollPhaseBudget'

it('names the matrix phase that exceeded its active-time budget', () => {
  let now = 0
  const budget = matrixPhaseBudget(() => now, 90_000)
  budget.begin('collapsed tail')
  now = 89_999
  expect(() => budget.check()).not.toThrow()
  now = 90_001
  expect(() => budget.check()).toThrow('collapsed tail exceeded its 90000 ms input budget')
  budget.begin('navigation')
  now = 180_000
  expect(() => budget.check()).not.toThrow()
})
