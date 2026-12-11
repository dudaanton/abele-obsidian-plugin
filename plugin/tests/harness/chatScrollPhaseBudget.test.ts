import { expect, it } from 'vitest'
import { matrixPhaseBudget } from '../e2e/helpers/chatScrollPhaseBudget'
import { script, followScript } from '../e2e/helpers/chatScrollMatrix'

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
  const content = new Function('n', 'size', 'textUntil', `${words}; return words`)
  expect(content(12, 'long', 240)).toContain('Sample live paragraph')
  expect(content(2400, 'long', 240)).toBe('')
  expect(content(2412, 'long', 2640)).toContain('Sample live paragraph')
  expect(content(2641, 'long', 2640)).toBe('')
})

it('requests new provider lines after the follow probe returns to the tail', async () => {
  const source = followScript(false)
  const body = source.slice(
    source.indexOf('    const beforeParagraphs ='),
    source.indexOf('    await wait(200)', source.indexOf('    const beforeParagraphs ='))
  )
  const run = new Function(`return (async () => {
    let textUntil = 240, providerChunks = 2400
    const paragraphs = () => 20, beforeHeight = 100, box = () => ({ scrollHeight: 100 })
    const until = async () => { if (textUntil <= providerChunks) throw Error('Provider text budget exhausted') }
    ${body}
  })()`)
  await expect(run()).resolves.toBeUndefined()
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
