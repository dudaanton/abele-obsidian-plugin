import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import * as cli from '../e2e/helpers/obsidianCli'

const exec = vi.hoisted(() => vi.fn())
const diagnostics = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async () => {
  const { framedSpawn } = await import('../helpers/cliProtocolMock')
  const methods = {
    execFileSync: (...args: unknown[]) =>
      (args[1] as string[]).some((arg) => arg.startsWith('code=JSON.stringify({window:'))
        ? diagnostics(...args)
        : exec(...args),
    spawnSync: framedSpawn(exec),
  }
  return { ...methods, default: methods }
})
vi.mock('../e2e/helpers/target', () => ({ onPhone: () => false }))
vi.mock('node:os', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:os')>()
  const tmpdir = () => join(process.cwd(), 'node_modules')
  // Only the lock directory is test-owned. Keep real CLI-discovery exports, including
  // homedir, so an unset OBSIDIAN_CLI behaves the same as an ordinary checkout/CI host.
  return { ...original, default: { ...original.default, tmpdir }, tmpdir }
})

const noAnswer = () => Object.assign(new Error('timeout'), { code: 'ETIMEDOUT', signal: 'SIGKILL' })

beforeEach(() => {
  exec.mockReset()
  diagnostics
    .mockReset()
    .mockReturnValue(
      '=> {"window":"Sample window","readyState":"complete","modals":[],"errors":[]}'
    )
  vi.spyOn(Atomics, 'wait').mockImplementation((_array, _index, _value, ms) => {
    if (vi.isFakeTimers()) vi.advanceTimersByTime(ms ?? 0)
    return 'timed-out'
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  rmSync(join(process.cwd(), 'node_modules/abele-e2e-reload.lock'), {
    recursive: true,
    force: true,
  })
})

describe('explicitly idempotent CLI calls', () => {
  it('can repeat enabling debug capture after its acknowledgement is lost', () => {
    exec
      .mockImplementationOnce(() => {
        throw noAnswer()
      })
      .mockReturnValueOnce('enabled')
    expect(cli.runCli(['dev:debug', 'on'], 30_000)).toBe('enabled')
    expect(exec).toHaveBeenCalledTimes(2)
    expect(exec.mock.calls[1][1]).toEqual(exec.mock.calls[0][1])
  })

  it('waits for the test API rather than collecting a busy explicit run as skipped', () => {
    vi.stubEnv('ABELE_E2E_EXPLICIT', '1')
    exec.mockReturnValueOnce('=> false').mockReturnValue('=> true')
    expect(cli.hasTestApi()).toBe(true)
    expect(exec).toHaveBeenCalledTimes(2)
  })

  it('fails collection with the readiness cause when an explicit API never appears', () => {
    vi.stubEnv('ABELE_E2E_EXPLICIT', '1')
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 6000))
    exec.mockReturnValue('=> false')
    expect(() => cli.hasTestApi()).toThrow(/test API did not become available.*API absent/)
  })

  it('allows phone replay only for named read expressions', () => {
    expect(cli.phoneReadOnlyAllowlist('typeof window.__abeleTest !== "undefined"')).toBe(true)
    expect(cli.phoneReadOnlyAllowlist('(window.__e2eJobs || {})["job-1"] ?? null')).toBe(true)
    expect(cli.phoneReadOnlyAllowlist('(() => { app.setting.close(); return 0 })()')).toBe(false)
    expect(cli.phoneReadOnlyAllowlist('(() => { leaf.detach(); return [] })()')).toBe(false)
  })
  it('isolates only the reload-lock directory while preserving CLI-discovery OS exports', async () => {
    const os = await import('node:os')
    expect(os.tmpdir()).toBe(join(process.cwd(), 'node_modules'))
    expect(os.default.tmpdir()).toBe(os.tmpdir())
    expect(os.homedir()).toBe(os.default.homedir())
    expect(os.homedir()).toEqual(expect.any(String))
  })

  it('repeats the exact read after a lost answer', () => {
    exec
      .mockImplementationOnce(() => {
        throw noAnswer()
      })
      .mockReturnValueOnce('=> [1280,800]')
    expect(cli.evalJsonIdempotent('getSize()')).toEqual([1280, 800])
    expect(exec).toHaveBeenCalledTimes(2)
    expect(diagnostics).toHaveBeenCalledTimes(1)
    expect(exec.mock.calls[1][1]).toEqual(exec.mock.calls[0][1])
  })

  it('bounds a never-answering call, names the attempt count and stays below the worker ceiling', () => {
    exec.mockImplementation(() => {
      throw noAnswer()
    })
    expect(() => cli.evalRawIdempotent('setSize()')).toThrow(/no answer.*3 attempts/)
    expect(exec).toHaveBeenCalledTimes(3)
    expect(diagnostics).toHaveBeenCalledTimes(3)
    const blocked = [...exec.mock.calls, ...diagnostics.mock.calls].reduce(
      (ms, call) => ms + call[2].timeout,
      0
    )
    expect(blocked).toBeLessThan(60_000)
  })

  it('retains the transport cause without retaining raw output or spawn arguments', () => {
    exec.mockImplementation(() => {
      throw Object.assign(noAnswer(), {
        stdout: 'sample-private-output',
        stderr: 'sample-private-output',
        spawnargs: ['sample-private-output'],
      })
    })
    let failure: Error | undefined
    try {
      cli.evalRaw('getValue()')
    } catch (error) {
      failure = error as Error
    }
    const cause = (failure!.cause as Error).cause as Error
    expect(cause.message).toContain('timeout')
    expect(cause.stack).toContain('Error: timeout')
    expect(cause).not.toHaveProperty('stdout')
    expect(cause).not.toHaveProperty('stderr')
    expect(cause).not.toHaveProperty('spawnargs')
  })

  it('never repeats an arbitrary eval, reload, or native input after a lost answer', () => {
    for (const call of [
      () => cli.evalRaw('createNote()'),
      () => cli.reloadPlugin(),
      () => cli.runCli(['dev:cdp', 'method=Input.dispatchKeyEvent']),
    ]) {
      diagnostics.mockClear()
      exec.mockReset().mockImplementation(() => {
        throw noAnswer()
      })
      expect(call).toThrow(/no answer.*1 attempt/)
      expect(exec).toHaveBeenCalledOnce()
      expect(diagnostics).toHaveBeenCalledOnce()
      expect(diagnostics.mock.calls[0][1].join(' ')).not.toContain('createNote()')
    }
  })

  it('routes plugin:reload through a fresh API handshake instead of the disappearing CLI handler', () => {
    let probes = 0
    exec.mockImplementation((_bin, args: string[]) => {
      expect(args).not.toContain('plugin:reload')
      const source = args.find((arg) => arg.startsWith('code='))!.slice(5)
      if (source.startsWith('({ generation:')) return '=> {"generation":100,"vault":"sample-vault"}'
      if (source.includes('state.done')) {
        if (source.includes('const oldApi')) return '=> 100'
        expect(source).toContain('performance.timeOrigin !== 100')
        expect(source).toContain('!window.__abeleRendererDirty')
        return '=> ' + (++probes >= 3)
      }
      throw new Error('unexpected lifecycle command')
    })
    expect(cli.runCli(['plugin:reload', 'id=abele'])).toBe('ok')
    expect(probes).toBe(3)
    const launches = exec.mock.calls.filter((call) => call[1].join(' ').includes('disablePlugin'))
    expect(launches).toHaveLength(1)
    expect(launches[0][1].join(' ')).toContain('window.__abeleTest !== oldApi')
  })

  it('does not retry process failures or a returned script error', () => {
    exec.mockImplementationOnce(() => {
      throw Object.assign(new Error('failed'), { stderr: 'bad command' })
    })
    expect(() => cli.evalRawIdempotent('getSize()')).toThrow('bad command')
    expect(exec).toHaveBeenCalledOnce()
    exec.mockReset().mockReturnValue('Error: broken script')
    expect(cli.evalRawIdempotent('getSize()')).toBe('Error: broken script')
    expect(exec).toHaveBeenCalledOnce()
  })

  it('retries shared-key cleanup under the reload lock even when readiness fails', async () => {
    vi.useFakeTimers()
    let cleanup = 0
    let reads = 0
    let launches = 0
    const lock = join(process.cwd(), 'node_modules/abele-e2e-reload.lock')
    exec.mockImplementation((_bin, args) => {
      const code = args.join(' ')
      // Capture the owned old document before injecting the same invalid readiness answer.
      if (code.includes('performance.timeOrigin')) {
        // The lifecycle control handshake is separate from the deliberately broken witness.
        if (code.includes('owner ===')) return '=> true'
        if (reads++ === 0)
          return '=> {"owner":"sample-window","generation":100,"requestId":null,"mobile":false,"apiReady":true,"layoutReady":true}'
        return 'Error: invalid API probe'
      }
      if (code.includes('location.reload')) launches++
      if (code.includes('typeof window.__abeleTest')) return 'Error: invalid API probe'
      if (
        code.includes("localStorage.removeItem('EmulateMobile')") &&
        !code.includes('location.reload')
      ) {
        expect(readdirSync(lock)).toEqual([String(process.pid)])
        if (++cleanup === 1) throw noAnswer()
      }
      return '=> ok'
    })
    try {
      const result = cli.reloadApp().catch((error) => error)
      await vi.runAllTimersAsync()
      expect(await result).toBeInstanceOf(Error)
      expect((await result).message).toContain('Could not parse')
      expect(cleanup).toBe(2)
      expect(launches).toBe(1)
      expect(existsSync(lock)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not replay a process killed for a reason other than the call timeout', () => {
    exec.mockImplementation(() => {
      throw Object.assign(new Error('killed externally'), { signal: 'SIGKILL' })
    })
    expect(() => cli.evalRawIdempotent('getSize()')).toThrow('killed externally')
    expect(exec).toHaveBeenCalledOnce()
  })

  it('does not turn a missing CLI into a no-answer retry', () => {
    exec.mockImplementation(() => {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })
    expect(() => cli.evalRawIdempotent('getSize()')).toThrow(cli.ObsidianUnavailableError)
    expect(exec).toHaveBeenCalledOnce()
  })

  it('retries job reads without replaying a long script or deleting its result before receiving it', async () => {
    vi.useFakeTimers()
    try {
      exec
        .mockReturnValueOnce('=> sample-job')
        .mockImplementationOnce(() => {
          throw noAnswer()
        })
        .mockReturnValueOnce('=> {"done":true,"out":"=> completed"}')
        .mockReturnValueOnce('=> ok')
      const result = cli.evalLong('createNotes()')
      await vi.runAllTimersAsync()
      await expect(result).resolves.toBe('completed')
      expect(exec).toHaveBeenCalledTimes(4)
      expect(diagnostics).toHaveBeenCalledTimes(1)
      expect(exec.mock.calls[0][1].join(' ')).toContain('createNotes()')
      const poll = exec.mock.calls[1][1].join(' ')
      expect(poll).not.toContain('delete')
      expect(exec.mock.calls[2][1]).toEqual(exec.mock.calls[1][1])
      expect(exec.mock.calls[3][1].join(' ')).toContain('delete')
    } finally {
      vi.useRealTimers()
    }
  })

  it('preserves a rejection through the emitted long job, polling, cleanup and worker error', async () => {
    vi.useFakeTimers()
    exec.mockImplementation((_bin, args: string[]) => {
      const source = args.find((arg) => arg.startsWith('code='))!.slice(5)
      return '=> ' + new Function('window', `return (${source})`)(window)
    })
    try {
      const result = cli
        .evalLong(
          `(async () => {
        const cause = new TypeError('sample job cause')
        cause.stack = 'TypeError: sample job cause\\n    at root (sample-job.js:2:3)'
        const error = new Error('sample job failure', { cause })
        error.stack = 'Error: sample job failure\\n    at work (sample-job.js:4:5)'
        throw error
      })()`
        )
        .catch((error) => error)
      await vi.runAllTimersAsync()
      const error = await result
      expect(error).toBeInstanceOf(Error)
      expect(error.message).toMatch(/evalLong.*vault=.*sample job failure/)
      expect(error.stack).toContain('work (sample-job.js:4:5)')
      expect(error.cause.message).toBe('sample job cause')
      expect(error.cause.stack).toContain('root (sample-job.js:2:3)')
      expect((window as any).__e2eJobs).toEqual({})
    } finally {
      vi.useRealTimers()
    }
  })

  it('records a long-job result serialization failure instead of returning an empty success', async () => {
    vi.useFakeTimers()
    exec.mockImplementation((_bin, args: string[]) => {
      const source = args.find((arg) => arg.startsWith('code='))!.slice(5)
      return '=> ' + new Function('window', `return (${source})`)(window)
    })
    try {
      const result = cli
        .evalLong(`(() => { const value = {}; value.self = value; return value })()`)
        .then(
          (value) => ({ value }),
          (error) => ({ error })
        )
      await vi.runAllTimersAsync()
      const outcome = await result
      expect(outcome).toHaveProperty('error')
      expect((outcome as { error: Error }).error.message).toMatch(/evalLong.*vault=.*circular/i)
      expect((window as any).__e2eJobs).toEqual({})
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a lost long job as a reloaded non-idempotent step', async () => {
    vi.useFakeTimers()
    try {
      exec
        .mockReturnValueOnce('=> sample-job')
        .mockReturnValueOnce('=> null')
        .mockReturnValueOnce('=> ok')
      const result = cli.evalLong('createNotes()').catch((error) => error)
      await vi.runAllTimersAsync()
      expect((await result).message).toContain('page reloaded during long script')
      expect(
        exec.mock.calls.filter((call) => call[1].join(' ').includes('createNotes()'))
      ).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['Wide fixture did not render', 'Phone host transport (swipe): connection lost'])(
    'reports a rejected long probe before any feature JSON parser: %s',
    async (message) => {
      vi.useFakeTimers()
      try {
        exec
          .mockReturnValueOnce('=> sample-job')
          .mockReturnValueOnce('=> ' + JSON.stringify({ done: true, out: 'Error: ' + message }))
          .mockReturnValueOnce('=> ok')
        const result = cli.evalLong('probe()').catch((error) => error)
        await vi.runAllTimersAsync()
        expect(await result).toBeInstanceOf(Error)
        expect((await result).message).toContain(message)
      } finally {
        vi.useRealTimers()
      }
    }
  )

  it('observes short jobs within 100 ms without changing action or cleanup semantics', async () => {
    vi.useFakeTimers()
    try {
      exec
        .mockReturnValueOnce('=> sample-job')
        .mockReturnValueOnce('=> {"done":true,"out":"=> ready"}')
        .mockReturnValueOnce('=> ok')
      const result = cli.evalLong('probe()')
      await vi.advanceTimersByTimeAsync(100)
      expect(exec).toHaveBeenCalledTimes(3)
      await expect(result).resolves.toBe('ready')
    } finally {
      vi.useRealTimers()
    }
  })

  it('backs off unfinished jobs to one-second polls and retains the deadline', async () => {
    vi.useFakeTimers()
    try {
      exec.mockReturnValue('=> {"done":false}')
      const result = cli.evalLong('probe()', 2000).catch((error) => error)
      await vi.advanceTimersByTimeAsync(750)
      // launch, then polls at 50, 150, 350 and 750 ms
      expect(exec).toHaveBeenCalledTimes(5)
      await vi.runAllTimersAsync()
      expect((await result).message).toContain('did not finish in 2000 ms')
    } finally {
      vi.useRealTimers()
    }
  })

  it('excludes reported native-input queue time but still expires the active script budget', async () => {
    vi.useFakeTimers()
    try {
      const started = Date.now()
      exec.mockImplementation(
        () =>
          '=> ' + JSON.stringify({ done: false, queuedMs: Math.min(Date.now() - started, 5000) })
      )
      let failed = false
      const result = cli.evalLong('probe()', 2000).catch((error) => {
        failed = true
        return error
      })
      await vi.advanceTimersByTimeAsync(5000)
      expect(failed, 'waiting for another window is not script execution').toBe(false)
      await vi.advanceTimersByTimeAsync(4000)
      expect((await result).message).toContain('did not finish in 2000 ms')
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for a settled test API instead of classifying one false probe as a missing build', async () => {
    vi.useFakeTimers()
    try {
      exec.mockReturnValueOnce('=> false').mockReturnValueOnce('=> true')
      const ready = cli.waitForTestApi(5000)
      await vi.runAllTimersAsync()
      await expect(ready).resolves.toBeUndefined()
      expect(exec).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('preserves a transport failure when the test API never answers', async () => {
    exec.mockImplementation(() => {
      throw noAnswer()
    })
    await expect(cli.waitForTestApi(0)).rejects.toThrow(/test API.*no answer.*3 attempts/)
  })

  it('still rejects a settled window with no development API', async () => {
    exec.mockReturnValue('=> false')
    await expect(cli.waitForTestApi(0)).rejects.toThrow('development build')
  })
})
