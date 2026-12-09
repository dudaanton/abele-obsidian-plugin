import { afterEach, expect, it, vi } from 'vitest'
import { rendererEvalDeadline } from '../e2e/helpers/rendererEvalDeadline'

afterEach(() => {
  vi.useRealTimers()
  delete (window as Window & { __abeleRendererDirty?: string }).__abeleRendererDirty
})

it('aborts cooperative work before reporting the deadline', async () => {
  vi.useFakeTimers()
  let aborted = false
  const pending = rendererEvalDeadline(
    (signal) =>
      new Promise(() => {
        signal.addEventListener('abort', () => {
          aborted = true
        })
      }),
    50,
    'sample'
  )
  const failed = expect(pending).rejects.toThrow(/timed out/)
  await vi.advanceTimersByTimeAsync(50)
  await failed
  expect(aborted).toBe(true)
})

it('fences subsequent evals after an unresolved renderer timeout', async () => {
  vi.useFakeTimers()
  const pending = rendererEvalDeadline(() => new Promise(() => {}), 50, 'sample')
  const failed = expect(pending).rejects.toThrow(/timed out/)
  await vi.advanceTimersByTimeAsync(50)
  await failed
  const mutate = vi.fn()
  await expect(rendererEvalDeadline(mutate, 50, 'next')).rejects.toThrow(/dirty.*sample/i)
  expect(mutate).not.toHaveBeenCalled()
})
