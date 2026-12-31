import { vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

const source = (file: string) => readFileSync('tests/e2e/' + file + '.ts', 'utf8')

it('keeps build identity weak and retires giant session instrumentation', () => {
  expect(source('helpers/phoneHost')).toContain('apiRef: new WeakRef(window.__abeleTest)')
  expect(source('helpers/phoneBatchReset')).toContain('apiRef?.deref()')
  expect(source('nodeGiantSession.e2e.test')).toContain('observer?.disconnect()')
  expect(source('nodeGiantSession.e2e.test')).toContain('presenter.refresh = refreshOf')
})

it.each([false, true])(
  'restores transaction instrumentation and disconnects on failure=%s',
  async (fail) => {
    const script = source('nodeGiantSession.e2e.test')
    const start = script.indexOf('      window.__giantProbe={')
    const instrumentation = script.slice(start, script.indexOf('      const t0=', start))
    const transaction = vi.fn(async () => 'sample result')
    const disconnect = vi.fn()
    const store = { transaction }
    const page = {} as { __giantProbeCleanup?: () => void }
    new Function('window', 'store', 'tx', 'PerformanceObserver', instrumentation)(
      page,
      store,
      transaction,
      class {
        observe() {}
        disconnect = disconnect
      }
    )
    const run = async () => {
      try {
        expect(store.transaction).not.toBe(transaction)
        if (fail) throw Error('sample failure')
      } finally {
        page.__giantProbeCleanup?.()
      }
    }
    if (fail) await expect(run()).rejects.toThrow('sample failure')
    else await run()
    expect(store.transaction).toBe(transaction)
    expect(disconnect).toHaveBeenCalledOnce()
    expect(page).not.toHaveProperty('__giantProbe')
  }
)
