import { afterEach, expect, it, vi } from 'vitest'
import { dateRelativeScript } from '../e2e/helpers/dateRelativeClock'

afterEach(() => vi.useRealTimers())
it('keeps fixture and UI on one local day across midnight with advancing deadlines', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2031, 11, 31, 23, 59, 59))
  const original = globalThis.Date
  const run = new Function(
    `return ${dateRelativeScript(`(async () => {
    const fixture = new Date().toDateString()
    const start = Date.now()
    await new Promise(resolve => setTimeout(resolve, 2000))
    return { fixture, today: new Date().toDateString(), elapsed: Date.now() - start }
  })()`)}`
  )
  const result = run()
  await vi.advanceTimersByTimeAsync(2000)
  expect(await result).toEqual({
    fixture: new Date(2032, 5, 15).toDateString(),
    today: new Date(2032, 5, 15).toDateString(),
    elapsed: 2000,
  })
  expect(globalThis.Date).toBe(original)
})
it('restores the clock when a yielded probe is cancelled or throws', async () => {
  const original = globalThis.Date
  const run = new Function(
    `return ${dateRelativeScript('(async function* () { yield new Date().getDate(); throw Error("sample") })()', true)}`
  )
  const cancelled = run()
  expect((await cancelled.next()).value).toBe(15)
  await cancelled.return()
  expect(globalThis.Date).toBe(original)
  const failed = run()
  await failed.next()
  await expect(failed.next()).rejects.toThrow('sample')
  expect(globalThis.Date).toBe(original)
})
