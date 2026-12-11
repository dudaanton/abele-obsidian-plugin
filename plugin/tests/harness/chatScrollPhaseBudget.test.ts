import { expect, it } from 'vitest'
import { matrixPhaseBudget } from '../e2e/helpers/chatScrollPhaseBudget'
import { script } from '../e2e/helpers/chatScrollMatrix'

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

it('keeps fake provider streaming outside the foreground scroll budget', () => {
  const source = script('long', 'text', true)
  const provider = source.slice(
    source.indexOf('while (!cancelled'),
    source.indexOf("emit({}, 'stop')", source.indexOf('while (!cancelled'))
  )
  expect(provider).not.toContain('await wait(')
  expect(provider).toContain('setTimeout')
  expect(source).toContain('phaseBudget?.check()')
})

it('bounds live reply text even when native input keeps the provider open for minutes', () => {
  const source = script('long', 'text', false)
  const words = source.slice(
    source.indexOf('            const words ='),
    source.indexOf('            emit(toolReply')
  )
  const content = new Function('n', 'size', `${words}; return words`)
  expect(content(12, 'long')).toContain('Sample live paragraph')
  expect(content(2400, 'long')).toBe('')
})

it('allows a long phase that keeps making forward progress, but rejects a stalled one', () => {
  let now = 0
  const budget = matrixPhaseBudget(() => now, 90_000)
  budget.begin('slow return')
  for (let i = 0; i < 10; i++) {
    now += 30_000
    budget.check()
    budget.progress()
  }
  now += 90_001
  expect(() => budget.check()).toThrow('slow return exceeded its 90000 ms input budget')
})
