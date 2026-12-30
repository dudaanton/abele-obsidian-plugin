import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

it('waits for the resend control after the refusal and chip have appeared', async () => {
  const source = readFileSync('tests/e2e/nodeExpectedTarget.e2e.test.ts', 'utf8')
  const probe = source.match(/includes\('sample-topic'\)\);(.*?)const retained=/)?.[1]
  expect(probe).toBeDefined()
  vi.useFakeTimers()
  try {
    let ready = false
    const root = {
      querySelector: (selector: string) =>
        ready && selector === '[aria-label="Send again"]' ? {} : null,
    }
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const until = async (condition: () => unknown, label: string) => {
      expect(label).toBe('Send again after target refusal')
      while (!condition()) await wait(50)
    }
    const settled = vi.fn()
    const result = new Function('root', 'wait', 'until', 'return (async()=>{' + probe + '})()')(
      root,
      wait,
      until
    ).then(settled)
    await vi.advanceTimersByTimeAsync(350)
    expect(settled).not.toHaveBeenCalled()
    ready = true
    await vi.advanceTimersByTimeAsync(50)
    await result
    expect(settled).toHaveBeenCalledOnce()
  } finally {
    vi.useRealTimers()
  }
})
