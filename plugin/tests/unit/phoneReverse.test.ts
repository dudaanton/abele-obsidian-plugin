import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'
const calls = vi.hoisted(() => ({
  spawn: vi.fn(),
  execFileSync: vi.fn(() => '{"reverse":[54321]}'),
  execFile: vi.fn(
    (
      _driver: string,
      _args: string[],
      _options: unknown,
      done: (error: null, stdout: string, stderr: string) => void
    ) => done(null, '{"type":"boolean","value":true}', '')
  ),
}))
vi.mock('node:child_process', async (original) => {
  const actual = await original<typeof import('node:child_process')>()
  return { ...actual, ...calls, default: { ...actual, ...calls } }
})
import { exposeToPhone, waitForPhoneRoute, phoneReverseStatus } from '../e2e/helpers/phone'

it('bounds the HTTP readiness probe inside the page before the driver eval deadline', async () => {
  const child = Object.assign(new EventEmitter(), {
    kill: vi.fn(() => child.emit('exit', 0)),
    exitCode: null,
    signalCode: null,
  })
  calls.spawn.mockReturnValueOnce(child)
  const stop = await exposeToPhone(54321)
  const script = calls.execFile.mock.calls.at(-1)![1].at(-1)!
  vi.useFakeTimers()
  try {
    const requestUrl = vi.fn(() => new Promise(() => {}))
    const result = runInNewContext(script, { requestUrl, setTimeout, clearTimeout })
    await vi.advanceTimersByTimeAsync(3000)
    expect(await result).toBe(false)
    expect(requestUrl).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
    await stop()
  }
})
it('reports only reverse membership and never raw driver status or errors', () => {
  calls.execFileSync.mockReturnValueOnce('{"reverse":[54321],"credential":"private"}')
  expect(phoneReverseStatus(54321)).toBe('listed')
  calls.execFileSync.mockReturnValueOnce('{"reverse":[]}')
  expect(phoneReverseStatus(54321)).toBe('absent')
  calls.execFileSync.mockImplementationOnce(() => {
    throw new Error('Bearer private')
  })
  expect(phoneReverseStatus(54321)).toBe('unavailable')
})
it('retries authenticated readiness and keeps only a sanitized probe error', async () => {
  const probe = vi.fn().mockRejectedValueOnce(new Error('route not ready')).mockResolvedValue(true)
  await waitForPhoneRoute(probe)
  expect(probe).toHaveBeenCalledTimes(2)
  await expect(
    waitForPhoneRoute(async () => {
      throw new Error('route https://secret.example Bearer secret-token; observed credentials')
    }, 0)
  ).rejects.toThrow('Phone authenticated route readiness failed: route [address] [credential]')
})
it('awaits the owned reverse exit before allowing a replacement on the same port', async () => {
  const first = Object.assign(new EventEmitter(), {
    kill: vi.fn(),
    exitCode: null,
    signalCode: null,
  })
  const second = Object.assign(new EventEmitter(), {
    kill: vi.fn(),
    exitCode: null,
    signalCode: null,
  })
  calls.spawn.mockReturnValueOnce(first).mockReturnValueOnce(second)
  const stop = await exposeToPhone(54321)
  const closing = stop()
  let opened = false
  const replacement = Promise.resolve(exposeToPhone(54321)).then((value) => {
    opened = true
    return value
  })
  await Promise.resolve()
  expect(opened).toBe(false)
  expect(calls.spawn).toHaveBeenCalledTimes(1)
  first.emit('exit', 0)
  await closing
  const stopSecond = await replacement
  expect(calls.spawn).toHaveBeenCalledTimes(2)
  const done = stopSecond()
  second.emit('exit', 0)
  await done
})

it('repairs only an owned pre-authentication upgrade failure once within the original deadline', async () => {
  const refused = Object.assign(new Error('upgrade closed'), { phoneRouteUpgradeClosed: true })
  const probe = vi
    .fn()
    .mockRejectedValueOnce(refused)
    .mockRejectedValueOnce(refused)
    .mockResolvedValue(true)
  const repair = vi.fn(async (remaining: number) => {
    expect(remaining).toBeGreaterThan(0)
    expect(remaining).toBeLessThanOrEqual(30000)
  })
  await waitForPhoneRoute(probe, 30000, repair)
  expect(probe).toHaveBeenCalledTimes(3)
  expect(repair).toHaveBeenCalledOnce()
})

it('does not repair an authenticated refusal or a route whose deadline already expired', async () => {
  const repair = vi.fn()
  await waitForPhoneRoute(
    vi.fn().mockRejectedValueOnce(new Error('authentication refused')).mockResolvedValue(true),
    30000,
    repair
  )
  const refused = Object.assign(new Error('upgrade closed'), { phoneRouteUpgradeClosed: true })
  await expect(
    waitForPhoneRoute(
      async () => {
        throw refused
      },
      0,
      repair
    )
  ).rejects.toThrow('upgrade closed')
  expect(repair).not.toHaveBeenCalled()
})

it('suppresses raw driver failures while repairing the owned reverse', async () => {
  const refused = Object.assign(new Error('upgrade closed'), { phoneRouteUpgradeClosed: true })
  await expect(
    waitForPhoneRoute(
      async () => {
        throw refused
      },
      30000,
      async () => {
        throw new Error('Bearer sample-private-key; raw device status')
      }
    )
  ).rejects.toThrow('Phone authenticated route readiness failed: owned reverse repair failed')
})
