import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => vi.useRealTimers())

it('waits for the wheel zoom to apply before issuing the next wheel', async () => {
  vi.useFakeTimers()
  const source = readFileSync(resolve(__dirname, '../e2e/bookPdfZoom.e2e.test.ts'), 'utf8')
  const wheel = source.slice(source.indexOf('  const wheel ='), source.indexOf('  const touches ='))
  const view = { scale: 1 }
  const ready = async (predicate: () => boolean) => {
    while (!predicate()) await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const send = async () => {
    setTimeout(() => {
      view.scale = 1.2
    }, 500)
  }
  const run = new Function('nativeInputCommand', 'cdp', 'R', 'zoomReady', `${wheel}; return wheel`)(
    send,
    {},
    (value: unknown) => value,
    async (_view: unknown, predicate: () => boolean) => ready(predicate)
  )
  const done = vi.fn()
  void run(view, 100, 100, -60).then(done)
  await vi.advanceTimersByTimeAsync(300)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(300)
  expect(done).toHaveBeenCalledOnce()
})
