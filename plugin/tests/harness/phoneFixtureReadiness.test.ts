import { EventEmitter } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
const fake = vi.hoisted(() => ({ sync: vi.fn(), async: vi.fn(), spawn: vi.fn() }))
vi.mock('node:child_process', () => ({
  default: { execFileSync: fake.sync, execFile: fake.async, spawn: fake.spawn },
  execFileSync: fake.sync,
  execFile: fake.async,
  spawn: fake.spawn,
}))
import { exposeToPhone } from '../e2e/helpers/phone'
afterEach(() => vi.useRealTimers())

it('rejects a reverse that exits while its successful HTTP probe is in flight', async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null as number | null,
    signalCode: null,
    kill: vi.fn(),
  })
  fake.spawn.mockReset().mockReturnValue(child)
  fake.sync.mockReturnValue('{"reverse":[12420]}')
  fake.async.mockImplementation((_driver, _args, _options, done) => {
    child.exitCode = 1
    child.emit('exit', 1)
    done(null, '{"type":"boolean","value":true}', '')
  })
  await expect(exposeToPhone(12420)).rejects.toThrow('exited before readiness')
  expect(child.kill).not.toHaveBeenCalled()
})

it('waits for the page route and keeps the reverse until the consumer stops it', async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    kill: vi.fn(),
  })
  child.kill.mockImplementation(() => {
    child.emit('exit', 0)
    return true
  })
  fake.spawn.mockReturnValue(child)
  fake.sync.mockReturnValue('{"reverse":[12345]}')
  let finish: ((error: null, result: string, stderr: string) => void) | undefined
  fake.async.mockImplementation((_driver, _args, _options, done) => {
    finish = done
  })
  let ready = false
  const starting = exposeToPhone(12345).then((stop) => {
    ready = true
    return stop
  })
  await Promise.resolve()
  expect(ready).toBe(false)
  expect(fake.async).toHaveBeenCalledOnce()
  expect(fake.async.mock.calls[0][1].at(-1)).toContain('requestUrl')
  finish!(null, '{"type":"boolean","value":true}', '')
  const stop = await starting
  expect(child.kill).not.toHaveBeenCalled()
  await stop()
  expect(child.kill).toHaveBeenCalledOnce()
})

it('closes the owned reverse when the registered route never answers HTTP', async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    kill: vi.fn(),
  })
  child.kill.mockImplementation(() => {
    child.emit('exit', 0)
    return true
  })
  fake.spawn.mockReturnValue(child)
  fake.sync.mockReturnValue('{"reverse":[12346]}')
  fake.async.mockImplementation((_driver, _args, _options, done) =>
    done(null, '{"type":"boolean","value":false}', '')
  )
  await expect(exposeToPhone(12346, -1)).rejects.toThrow('did not open port')
  expect(child.kill).toHaveBeenCalledOnce()
})

it.each([false, true])(
  'rebinds when the first reverse never opens (listed: %s)',
  async (listed) => {
    vi.useFakeTimers()
    const children = Array.from({ length: 2 }, () => {
      const child = Object.assign(new EventEmitter(), {
        exitCode: null,
        signalCode: null,
        kill: vi.fn(),
      })
      child.kill.mockImplementation(() => {
        child.emit('exit', 0)
        return true
      })
      return child
    })
    fake.spawn.mockReset().mockReturnValueOnce(children[0]).mockReturnValueOnce(children[1])
    fake.sync.mockImplementation(() =>
      JSON.stringify({ reverse: listed ? [12347, 12348] : [12348] })
    )
    fake.async.mockImplementation((_driver, _args, _options, done) =>
      done(null, JSON.stringify({ type: 'boolean', value: _args.at(-1).includes(':12348/') }), '')
    )
    const rebind = vi.fn(async () => {
      expect(children[0].kill).toHaveBeenCalledOnce()
      return 12348
    })
    const starting = exposeToPhone(12347, 1000, true, rebind)
    void starting.catch(() => {})
    await vi.advanceTimersByTimeAsync(1200)
    const stop = await starting
    expect(rebind).toHaveBeenCalledWith(12347)
    expect(fake.spawn.mock.calls.map((call) => call[1])).toEqual([
      ['reverse', '12347'],
      ['reverse', '12348'],
    ])
    expect(children[0].kill).toHaveBeenCalledOnce()
    expect(children[1].kill).not.toHaveBeenCalled()
    await stop()
    expect(children[1].kill).toHaveBeenCalledOnce()
    vi.useRealTimers()
  }
)

it('changes ports at most three times when no forward registers', async () => {
  vi.useFakeTimers()
  const children: { kill: ReturnType<typeof vi.fn> }[] = []
  fake.spawn.mockReset().mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), {
      exitCode: null,
      signalCode: null,
      kill: vi.fn(() => child.emit('exit', 0)),
    })
    children.push(child)
    return child
  })
  fake.sync.mockReturnValue('{"reverse":[]}')
  fake.async.mockClear()
  const rebind = vi.fn(async (port: number) => port + 1)
  const failed = expect(exposeToPhone(12400, 100, true, rebind)).rejects.toThrow(
    'did not open port 12403'
  )
  await vi.advanceTimersByTimeAsync(1000)
  await failed
  expect(rebind.mock.calls).toEqual([[12400], [12401], [12402]])
  expect(children).toHaveLength(4)
  for (const child of children) expect(child.kill).toHaveBeenCalledOnce()
  expect(fake.async).not.toHaveBeenCalled()
})

it('rejects a callback that returns an already failed port', async () => {
  const child = Object.assign(new EventEmitter(), {
    exitCode: null,
    signalCode: null,
    kill: vi.fn(() => child.emit('exit', 0)),
  })
  fake.spawn.mockReset().mockReturnValue(child)
  fake.sync.mockReturnValue('{"reverse":[]}')
  await expect(exposeToPhone(12410, -1, true, async () => 12410)).rejects.toThrow(
    'reused a failed port'
  )
  expect(child.kill).toHaveBeenCalledOnce()
  expect(fake.spawn).toHaveBeenCalledOnce()
})

it('allows the phone reverse service to recover after an early exit', async () => {
  vi.useFakeTimers()
  const started = Date.now()
  fake.spawn.mockReset().mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), {
      exitCode: Date.now() - started < 1000 ? 1 : null,
      signalCode: null,
      kill: (): boolean => child.emit('exit', 0),
    })
    return child
  })
  fake.sync.mockReturnValue('{"reverse":[12351]}')
  fake.async.mockImplementation((_driver, _args, _options, done) =>
    done(null, '{"type":"boolean","value":true}', '')
  )
  const starting = exposeToPhone(12350, 20000, true, async (port) => port + 1)
  void starting.catch(() => {})
  await vi.advanceTimersByTimeAsync(1500)
  const stop = await starting
  await stop()
  expect(fake.spawn).toHaveBeenCalledTimes(2)
})
