import { afterEach, expect, it, vi } from 'vitest'
import { wideWheelStep } from '../e2e/helpers/wideWheelStep'
import { settleScrollPosition } from '../e2e/helpers/scrollCompletion'

afterEach(() => vi.useRealTimers())

it.each([true, false])(
  'allows continuous motion only at the live boundary (%s)',
  async (boundary) => {
    const el = document.createElement('div')
    let now = 0
    let receipts = 0
    const result = wideWheelStep(
      el,
      async () => {
        receipts++
        el.dispatchEvent(new Event('wheel'))
      },
      () => receipts,
      settleScrollPosition,
      () => el.scrollTop,
      40,
      async (ms) => {
        now += ms
        el.scrollTop += 0.5
      },
      () => now,
      () => boundary && now >= 32
    )
    if (boundary) {
      await expect(result).resolves.toMatchObject({ boundary: true, moved: 1 })
      expect(now).toBe(32)
    } else {
      await expect(result).rejects.toThrow(/did not complete.*deadline/)
      expect(now).toBe(750)
    }
  }
)

it('waits for renderer receipt and scroll completion after CDP acknowledgement', async () => {
  vi.useFakeTimers()
  const el = document.createElement('div')
  Object.defineProperty(el, 'scrollHeight', { value: 2000 })
  let receipts = 0,
    finished = false
  const run = wideWheelStep(
    el,
    async () => undefined,
    () => receipts,
    settleScrollPosition,
    () => el.scrollTop,
    40,
    undefined,
    Date.now
  ).then(() => {
    finished = true
  })
  await vi.advanceTimersByTimeAsync(32)
  expect(finished).toBe(false)
  receipts++
  el.dispatchEvent(new Event('wheel'))
  el.dispatchEvent(new Event('scrollend'))
  await vi.advanceTimersByTimeAsync(80)
  expect(finished).toBe(false)
  el.scrollTop = 40
  el.dispatchEvent(new Event('scroll'))
  await vi.advanceTimersByTimeAsync(80)
  await run
  expect(finished).toBe(true)
})

it.each(['receipt', 'completion'])(
  'bounds a missing %s and removes its observers',
  async (missing) => {
    vi.useFakeTimers()
    const el = document.createElement('div')
    Object.defineProperty(el, 'scrollHeight', { value: 2000 })
    const remove = vi.spyOn(el, 'removeEventListener')
    let receipts = 0
    const run = wideWheelStep(
      el,
      async () => {
        if (missing === 'completion') {
          receipts++
          el.dispatchEvent(new Event('wheel'))
        }
      },
      () => receipts,
      settleScrollPosition,
      () => el.scrollTop,
      40,
      undefined,
      Date.now
    )
    const failed = expect(run).rejects.toThrow(
      missing === 'receipt' ? 'not received' : 'did not complete'
    )
    await vi.advanceTimersByTimeAsync(2200)
    await failed
    expect(remove.mock.calls.map(([type]) => type)).toEqual(['wheel'])
  }
)

it('accepts full travel observed at receipt before a delayed acknowledgement', async () => {
  const el = document.createElement('div')
  let now = 0
  let receipts = 0
  await expect(
    wideWheelStep(
      el,
      async () => {
        el.scrollTop = 40
        receipts++
        el.dispatchEvent(new Event('wheel'))
        now = 489
      },
      () => receipts,
      settleScrollPosition,
      () => el.scrollTop,
      40,
      async (ms) => {
        now += ms
      },
      () => now
    )
  ).resolves.toMatchObject({ top: 40, moved: 40, boundary: false })
})
