import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'

it('waits for the modifier tooltip response before releasing the key', async () => {
  vi.useFakeTimers()
  try {
    const source = readFileSync('tests/e2e/nodeLspAcceptance.e2e.test.ts', 'utf8')
    const script = source.match(/press\(true\);([\s\S]*?)variants.push\(/)![1]
    let visible = false
    let response: ReturnType<typeof setTimeout>
    const press = (down: boolean) => {
      clearTimeout(response)
      visible = false
      if (down) response = setTimeout(() => (visible = true), 1250)
    }
    const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
    const until = async (find: () => unknown) => {
      for (let i = 0; i < 100; i++) {
        if (find()) return
        await wait(25)
      }
      throw Error('Tooltip never ready')
    }
    const run = new Function(
      'document',
      'press',
      'wait',
      'until',
      'variant',
      `return (async()=>{press(true);${script};return {shown,hidden}})()`
    )
    const result = run(
      { querySelector: () => (visible ? {} : null) },
      press,
      wait,
      until,
      'editor focus'
    )
    await vi.advanceTimersByTimeAsync(2000)
    expect(await result).toEqual({ shown: true, hidden: true })
  } finally {
    vi.clearAllTimers()
    vi.useRealTimers()
  }
})
