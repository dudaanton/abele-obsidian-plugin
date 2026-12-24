import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SyncDriver } from '../e2e/helpers/syncDriver'
vi.mock('../e2e/helpers/syncVault', () => ({ waitFor: vi.fn() }))

/** The CLI kills one call after this long, whatever its script still waits for. */
const CALL_CEILING_MS = 45_000

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  for (const key of Object.keys(window))
    if (key.startsWith('__abeleSync')) Reflect.deleteProperty(window, key)
})

it.each([90_000, 900_000])(
  'an inline action allowed %i ms names its wait before the call carrying it is killed',
  async (timeoutMs) => {
    let sent = ''
    const cli = { evalAwait: (code: string) => void (sent = code) }
    new SyncDriver(() => cli as never, timeoutMs).run(
      `await poll(()=>false,undefined,'sample state');return true`
    )
    const app = {
      plugins: {
        plugins: { abele: { tokenEngines: { ui: { rows: { value: [] } }, live: new Map() } } },
      },
      vault: { getName: () => 'sample' },
    }
    const failed = (new Function('app', `return ${sent}`)(app) as Promise<unknown>).catch(
      (error: unknown) => String(error)
    )
    await vi.advanceTimersByTimeAsync(CALL_CEILING_MS - 1000)
    expect(vi.getTimerCount()).toBe(0)
    expect(await failed).toMatch(/./)
    expect(window).toHaveProperty('__abeleSyncWaiting', 'sample state')
  }
)

it('sends the actions that may outlast one call as tracked jobs', async () => {
  const driver = new SyncDriver(() => {
    throw new Error('No live vault')
  })
  const long = vi.spyOn(driver, 'long').mockResolvedValue(true)
  const run = vi.spyOn(driver, 'run')
  await driver.pause('sample', true)
  await driver.disconnect('sample')
  await driver.review('Scripts/sample.js', 'Approve')
  expect(long.mock.calls.map(([what]) => what)).toEqual([
    'pause connection',
    'disconnect connection',
    'review incoming code',
  ])
  expect(run).not.toHaveBeenCalled()
})
