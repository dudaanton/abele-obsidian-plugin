import { expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { boundedCapture } from '../e2e/helpers/boundedCapture'

it('ends a stalled screenshot capture within its own deadline', async () => {
  vi.useFakeTimers()
  try {
    const result = boundedCapture(() => new Promise<never>(() => {}), 250)
    const rejection = expect(result).rejects.toThrow('Screenshot capture did not finish in 250 ms')
    await vi.advanceTimersByTimeAsync(250)
    await rejection
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it('gives each auto retry probe phase its own deadline', () => {
  const source = readFileSync('tests/e2e/autoRetrySettings.e2e.test.ts', 'utf8')
  expect(source).not.toContain('150_000')
  expect(source).toContain('boundedCapture.toString()')
})
