// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { rendererEvalDeadline } from '../e2e/helpers/rendererEvalDeadline'

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
  vi.restoreAllMocks()
  // Each case represents a fresh leased page; a timed-out page must remain dirty in its own case.
  delete (window as Window & { __abeleRendererDirty?: string }).__abeleRendererDirty
  delete (window as Window & { __abeleEvalErrors?: string[] }).__abeleEvalErrors
})

it('distinguishes a responsive pending operation from an event-loop stall at the deadline', async () => {
  vi.useFakeTimers()
  const result = rendererEvalDeadline(() => new Promise<never>(() => {}), 2500, 'eval')
  const failure = expect(result).rejects.toThrow(/"heartbeatTicks":2.*"maxHeartbeatGapMs":1000/)
  await vi.advanceTimersByTimeAsync(2500)
  await failure
  expect(vi.getTimerCount()).toBe(0)
})

it('retains the wait condition and overlapping eval count before the page is retired', async () => {
  vi.useFakeTimers()
  const host = window as Window & { __abeleSyncWaiting?: string }
  host.__abeleSyncWaiting = 'visible sample control'
  let finish!: () => void
  const peer = rendererEvalDeadline(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
    5000,
    'peer'
  )
  const failure = rendererEvalDeadline(() => new Promise<never>(() => {}), 2500, 'eval').catch(
    (error: Error) => error
  )
  try {
    await vi.advanceTimersByTimeAsync(2500)
    expect(String(await failure)).toMatch(/"activeEvals":2.*"waiting":"visible sample control"/)
  } finally {
    finish()
    await peer
    delete host.__abeleSyncWaiting
  }
  expect(vi.getTimerCount()).toBe(0)
})

it('bounds a pending stage once and reports the current page and errors', async () => {
  vi.useFakeTimers()
  document.title = 'Sample window'
  const modal = document.createElement('div')
  modal.className = 'modal'
  const title = document.createElement('h2')
  title.className = 'modal-title'
  title.textContent = 'Sample modal'
  modal.append(title)
  document.body.append(modal)
  const work = vi.fn(() => new Promise<never>(() => {}))
  const original = console.error
  const result = rendererEvalDeadline(work, 100, 'plugin reload: disable')
  const failure = expect(result).rejects.toThrow(
    /plugin reload: disable.*Sample window.*readyState.*Sample modal.*Sample error/s
  )
  console.error('Sample error')
  await vi.advanceTimersByTimeAsync(100)
  await failure
  expect(work).toHaveBeenCalledTimes(1)
  await expect(rendererEvalDeadline(() => 'unsafe', 100, 'next')).rejects.toThrow(/Renderer dirty/)
  expect(work).toHaveBeenCalledTimes(1)
  expect(console.error).toBe(original)
  expect(vi.getTimerCount()).toBe(0)
})

it('cleans up after success and preserves the original rejection', async () => {
  vi.useFakeTimers()
  const original = console.error
  await expect(rendererEvalDeadline(async () => 42, 100, 'sample')).resolves.toBe(42)
  const error = new Error('Sample rejection')
  await expect(rendererEvalDeadline(() => Promise.reject(error), 100, 'sample')).rejects.toBe(error)
  expect(console.error).toBe(original)
  expect(vi.getTimerCount()).toBe(0)
})

it('adds page evidence to a native input deadline that fires before the eval deadline', async () => {
  document.title = 'Sample input window'
  await expect(
    rendererEvalDeadline(
      () =>
        Promise.reject(new Error('native input Input.dispatchMouseEvent timed out after 5000 ms')),
      7000,
      'Input.dispatchMouseEvent mouseReleased'
    )
  ).rejects.toThrow(/mouseReleased.*Sample input window.*readyState/s)
})

it('is self-contained when injected into a renderer', async () => {
  const evaluate = new Function(
    `return (${rendererEvalDeadline.toString()})`
  )() as typeof rendererEvalDeadline
  await expect(evaluate(() => 'ok', 100, 'sample')).resolves.toBe('ok')
})

it('cleans up console capture when overlapping evals finish out of order', async () => {
  const original = console.error
  let firstDone!: () => void
  let secondDone!: () => void
  const first = rendererEvalDeadline(
    () =>
      new Promise<void>((done) => {
        firstDone = done
      }),
    1000,
    'first'
  )
  const second = rendererEvalDeadline(
    () =>
      new Promise<void>((done) => {
        secondDone = done
      }),
    1000,
    'second'
  )
  await Promise.resolve()
  firstDone()
  await first
  secondDone()
  await second
  expect(console.error).toBe(original)
})
