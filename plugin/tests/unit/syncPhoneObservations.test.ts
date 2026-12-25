// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { PhoneEvalTimeoutError } from '../e2e/helpers/phone'
import { SyncDriver } from '../e2e/helpers/syncDriver'

afterEach(() => vi.useRealTimers())

it('retries a lost job observation without restarting the action or consuming the receipt', async () => {
  vi.useFakeTimers()
  const evaluate = vi
    .fn()
    .mockReturnValueOnce(null)
    .mockImplementationOnce(() => {
      throw new PhoneEvalTimeoutError(5000)
    })
    .mockReturnValueOnce({ result: { ok: true, value: 'sample receipt' }, waiting: 'token ready' })
  const driver = new SyncDriver(() => ({ evalAwaitPrivate: evaluate }) as never)
  const checked = expect(
    driver.long('issue token', 'await issueSampleToken()', true)
  ).resolves.toBe('sample receipt')
  void checked.catch(() => {})
  await vi.advanceTimersByTimeAsync(500)
  await checked
  expect(evaluate.mock.calls.filter(([code]) => code.includes('issueSampleToken()'))).toHaveLength(
    1
  )
  expect(evaluate.mock.calls[1][0]).toBe(evaluate.mock.calls[2][0])
  const script = evaluate.mock.calls[2][0] as string
  const key = script.match(/window\["(__abeleSyncJob[^"]+)"\]/)?.[1] ?? ''
  const page = { [key]: { ok: true, value: 'sample receipt' } }
  const read = new Function('window', 'document', 'return ' + script)
  const doc = { querySelector: () => null }
  expect(read(page, doc).result).toEqual({ ok: true, value: 'sample receipt' })
  expect(read(page, doc).result).toEqual({ ok: true, value: 'sample receipt' })
})

it('keeps the last waiting state when the observation deadline expires', async () => {
  vi.useFakeTimers()
  const evaluate = vi
    .fn()
    .mockReturnValueOnce(null)
    .mockReturnValueOnce({
      result: null,
      waiting: 'sample picker ready',
      picker: { searching: true, queryLength: 3, results: 0 },
    })
    .mockImplementation((_code, remaining: number) => {
      vi.setSystemTime(Date.now() + remaining)
      throw new PhoneEvalTimeoutError(remaining)
    })
  const driver = new SyncDriver(() => ({ evalAwait: evaluate }) as never)
  vi.spyOn(driver, 'failure').mockImplementation((_what, error) => error as Error)
  const checked = expect(
    driver.long('share item', 'await sampleAction()', false, 1000)
  ).rejects.toThrow(
    'sample picker ready; last observed picker: {"searching":true,"queryLength":3,"results":0}'
  )
  void checked.catch(() => {})
  await vi.advanceTimersByTimeAsync(1500)
  await checked
  expect(evaluate.mock.calls[2][1]).toBe(500)
  expect(evaluate).toHaveBeenCalledTimes(3)
})

it('does not resubmit a job whose start reply was lost', async () => {
  const evaluate = vi.fn(() => {
    throw new PhoneEvalTimeoutError(5000)
  })
  const driver = new SyncDriver(() => ({ evalAwaitPrivate: evaluate }) as never)
  vi.spyOn(driver, 'failure').mockImplementation((_what, error) => error as Error)
  await expect(driver.long('confirm deletion', 'await sampleDelete()', true)).rejects.toThrow()
  expect(evaluate).toHaveBeenCalledOnce()
})

it.each([29_999, 30_000, 30_001])(
  'uses the phone settlement interval of %i ms',
  async (elapsedMs) => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    vi.useFakeTimers()
    vi.spyOn(driver, 'long').mockImplementation(async () => {
      vi.setSystemTime(Date.now() + 35_000)
      return { id: 'sample connection', elapsedMs } as never
    })
    const result = driver.connect('sample-token', undefined, 30_000, 30_000)
    if (elapsedMs < 30_000) await expect(result).resolves.toBe('sample connection')
    else await expect(result).rejects.toThrow('connect exceeded 30000 ms')
  }
)
