import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import Module from 'node:module'
import { transformSync } from 'esbuild'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nativeInputSource } from '../e2e/helpers/nativeInput'
import {
  rendererReloadError,
  serializeRendererError,
  restoreRendererError,
} from '../e2e/helpers/rendererError'

const source = readFileSync(resolve(__dirname, '../e2e/helpers/obsidianCli.ts'), 'utf8')
const body = source.match(/export async function evalLong[\s\S]*?\n}\n/)![0].replace('export ', '')
const compiled = transformSync(body, { loader: 'ts', target: 'es2022' }).code
const directories: string[] = []
afterEach(() => {
  vi.useRealTimers()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
})

function fixture(
  lost: 'launch' | 'result',
  lock?: string,
  persistent = false,
  task?: {
    timeout: number
    result: { startTime: number }
    meta?: { nativeInputDeadline: number }
    context?: { signal: AbortSignal }
  },
  pollMs = 5,
  phone = false
) {
  const page = { starts: 0, queueReads: 0, __e2eJobs: {} }
  let launchLost = false,
    resultLost = false
  const api = {
    sendCommand: async () => {
      page.starts++
      return 'delivered'
    },
  }
  const evaluate = (code: string) =>
    new Function('window', 'require', 'api', `return (${code})`)(
      page,
      Module.createRequire(import.meta.url),
      api
    )
  const evalRaw = (code: string) => {
    const value = evaluate(code)
    if (lost === 'launch' && !launchLost) {
      launchLost = true
      throw Error('obsidian eval gave no answer in 30000 ms and was killed')
    }
    return value
  }
  const evalJson = (code: string) => {
    const value = evaluate(code)
    if (lost === 'result' && value?.done && !resultLost) {
      resultLost = true
      throw Error('obsidian eval gave no answer in 30000 ms and was killed')
    }
    return value
  }
  // The CLI layer owns the idempotent retry; evalLong must not add an outer budget.
  const idempotent = (call: (code: string) => unknown) => (code: string) => {
    try {
      return call(code)
    } catch (error) {
      if (!/gave no answer/.test(String(error))) throw error
      return call(code)
    }
  }
  const run = new Function(
    'nativeInputSource',
    'evalRawIdempotent',
    'evalJsonIdempotent',
    'pauseAsync',
    'assertPhoneTransport',
    'getCurrentTest',
    'serializeRendererError',
    'restoreRendererError',
    'rendererReloadError',
    'TARGET_VAULT',
    'onPhone',
    'phoneLifecycle',
    compiled + '; return evalLong'
  )(
    (code: string) => nativeInputSource(code, lock, undefined, persistent),
    idempotent(evalRaw),
    idempotent(evalJson),
    () => new Promise((resolve) => setTimeout(resolve, pollMs)),
    () => {},
    () => task,
    serializeRendererError,
    restoreRendererError,
    rendererReloadError,
    'sample-vault',
    () => phone,
    (_win: unknown, action?: string) => ({
      snapshot: () => ({
        previous: { action: 'model timeout capture', actionAt: Date.now() - 150 },
        current: { navigation: 'back_forward', action, actionAt: Date.now() },
        storageAvailable: true,
      }),
    })
  ) as (code: string, timeoutMs?: number) => Promise<string>
  return { page, run }
}

describe('long eval jobs with a lost CLI reply', () => {
  it('lets a setup capture wait behind a whole-file lease without spending its active budget', async () => {
    vi.useFakeTimers()
    const directory = mkdtempSync(join(process.cwd(), 'node_modules/input-budget-'))
    directories.push(directory)
    const lock = join(directory, 'input.lock')
    mkdirSync(lock)
    writeFileSync(join(lock, String(process.pid)), '')
    setTimeout(() => rmSync(lock, { recursive: true, force: true }), 70000)
    // This case measures a 70s lease, not poll cadence: avoid 14,000 fake-timer polls.
    const f = fixture('result', lock, false, undefined, 100)
    const outcome = f
      .run(
        `(async () => {
      await nativeInputCommand(api, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 })
      await new Promise(resolve => setTimeout(resolve, 100))
      return 'captured'
    })()`,
        1000
      )
      .then(
        (value) => ({ value }),
        (error) => ({ error: String(error) })
      )
    await vi.advanceTimersByTimeAsync(70200)
    expect(await outcome).toEqual({ value: 'captured' })
    expect(f.page.starts).toBe(1)
    expect(Object.keys(f.page.__e2eJobs)).toHaveLength(0)
  })

  it('uses the body deadline rather than charging earlier setup against its admission', async () => {
    vi.useFakeTimers()
    const directory = mkdtempSync(join(process.cwd(), 'node_modules/input-budget-'))
    directories.push(directory)
    const lock = join(directory, 'input.lock')
    mkdirSync(lock)
    writeFileSync(join(lock, String(process.pid)), '')
    setTimeout(() => rmSync(lock, { recursive: true, force: true }), 5000)
    const f = fixture('result', lock, false, {
      timeout: 10000,
      result: { startTime: Date.now() - 15000 },
      meta: { nativeInputDeadline: Date.now() + 10000 },
    })
    const outcome = f
      .run(`nativeInputCommand(api, 'Input.insertText', { text: 'sample' })`, 10000)
      .then(
        (value) => ({ value }),
        (error) => ({ error: String(error) })
      )
    await vi.advanceTimersByTimeAsync(5100)
    expect(await outcome).toEqual({ value: 'delivered' })
  })
  it('does not spend admission on body work before the renderer job', async () => {
    vi.useFakeTimers()
    const directory = mkdtempSync(join(process.cwd(), 'node_modules/input-budget-'))
    directories.push(directory)
    const lock = join(directory, 'input.lock')
    mkdirSync(lock)
    writeFileSync(join(lock, String(process.pid)), '')
    setTimeout(() => rmSync(lock, { recursive: true, force: true }), 5000)
    const f = fixture('result', lock, false, {
      timeout: 10000,
      result: { startTime: Date.now() - 7500 },
    })
    // Admission now owns a fresh clock; the active-work timeout still excludes queue time.
    const admitted = expect(
      f.run(`nativeInputCommand(api, 'Input.insertText', { text: 'sample' })`, 10000)
    ).resolves.toBe('delivered')
    await vi.advanceTimersByTimeAsync(5100)
    await admitted
    expect(f.page.starts).toBe(1)
  })

  it('keeps an async native call transport allowance separate from its test admission budget', async () => {
    const fn = source
      .match(/export async function runCliAsync[\s\S]*?\n}\n/)![0]
      .replace('export ', '')
    const code = transformSync(fn, { loader: 'ts', target: 'es2022' }).code
    const job = vi.fn(async (_code: string, _budget: number) => 'delivered')
    const raw = vi.fn(() => 'raw')
    const wrap = vi.fn((code: string, ..._options: unknown[]) => code)
    const run = new Function(
      'getCurrentTest',
      'registerNativeInputCleanup',
      'cleanupNativeCli',
      'nativeInputSource',
      'evalLong',
      'runCli',
      code + '; return runCliAsync'
    )(
      () => ({ timeout: 10000 }),
      () => {},
      () => {},
      wrap,
      job,
      raw
    )
    await expect(
      run(['dev:cdp', 'method=Input.insertText', 'params={"text":"sample"}'], 1000)
    ).resolves.toBe('delivered')
    expect(job.mock.calls[0][1]).toBe(10000)
    expect(wrap.mock.calls[0][2]).toBe(1000)
    expect(raw).not.toHaveBeenCalled()
    await expect(run(['dev:debug', 'on'], 1000)).resolves.toBe('raw')
    expect(raw).toHaveBeenCalledWith(['dev:debug', 'on'], 1000)
  })
  it('refreshes a persistent port with the next caller budget and queue observer', async () => {
    vi.useFakeTimers()
    const directory = mkdtempSync(join(process.cwd(), 'node_modules/input-budget-'))
    directories.push(directory)
    const lock = join(directory, 'input.lock')
    const f = fixture('result', lock, true)
    const first = f.run(`nativeInputCommand(api, 'Input.insertText', { text: 'first' })`, 1000)
    await vi.advanceTimersByTimeAsync(10)
    await expect(first).resolves.toBe('delivered')
    await vi.advanceTimersByTimeAsync(1500)
    mkdirSync(lock)
    writeFileSync(join(lock, String(process.pid)), '')
    setTimeout(() => rmSync(lock, { recursive: true, force: true }), 5000)
    const next = f.run(`nativeInputCommand(api, 'Input.insertText', { text: 'next' })`, 10000)
    await vi.advanceTimersByTimeAsync(5100)
    await expect(next).resolves.toBe('delivered')
    expect(f.page.starts).toBe(2)
  })
  it.each([10000, 2500])(
    'keeps a five-second admission wait separate from the active budget (budget=%s)',
    async (budget) => {
      vi.useFakeTimers()
      const directory = mkdtempSync(join(process.cwd(), 'node_modules/input-budget-'))
      directories.push(directory)
      const lock = join(directory, 'input.lock')
      mkdirSync(lock)
      writeFileSync(join(lock, String(process.pid)), '')
      setTimeout(() => rmSync(lock, { recursive: true, force: true }), 5000)
      // Queue time belongs to admission, even when it exceeds the active-work budget.
      const f = fixture('result', lock, false, {
        timeout: budget,
        result: { startTime: Date.now() },
        meta: { nativeInputDeadline: Date.now() + budget },
      })
      const outcome = f
        .run(`nativeInputCommand(api, 'Input.insertText', { text: 'sample' })`, budget)
        .then(
          (value) => ({ value }),
          (error) => ({ error: String(error) })
        )
      await vi.advanceTimersByTimeAsync(5100)
      const result = await outcome
      expect(result).toEqual({ value: 'delivered' })
      expect(f.page.starts).toBe(1)
    }
  )
  it('cancels a queued renderer when its test ends, without delivering input later', async () => {
    vi.useFakeTimers()
    const directory = mkdtempSync(join(process.cwd(), 'node_modules/input-cancel-'))
    directories.push(directory)
    const lock = join(directory, 'input.lock')
    mkdirSync(lock)
    writeFileSync(join(lock, String(process.pid)), '')
    const controller = new AbortController()
    const f = fixture(
      'result',
      lock,
      false,
      { timeout: 10000, result: { startTime: Date.now() }, context: { signal: controller.signal } },
      1000
    )
    const outcome = f.run(`nativeInputCommand(api, 'Input.insertText', { text: 'sample' })`, 10000)
    const failed = expect(outcome).rejects.toThrow('sample test cancelled')
    await vi.advanceTimersByTimeAsync(100)
    controller.abort(new Error('sample test cancelled'))
    // The lane becomes free before the next host poll. Cancellation must reach it now.
    rmSync(lock, { recursive: true, force: true })
    await vi.advanceTimersByTimeAsync(1100)
    await failed
    expect(f.page.starts).toBe(0)
    expect(Object.keys(f.page.__e2eJobs)).toEqual([])
    expect(f.page).toMatchObject({ __abeleRendererDirty: expect.stringContaining('cancelled') })
  })

  it('aborts timed-out work and retains the dirty-page fence after removing the job', async () => {
    vi.useFakeTimers()
    const f = fixture('result')
    const failed = expect(
      f.run(
        `(async () => {
      await new Promise(resolve => setTimeout(resolve, 40))
      evalSignal.throwIfAborted()
      window.starts++
    })()`,
        1
      )
    ).rejects.toThrow(/did not finish/)
    await vi.advanceTimersByTimeAsync(10)
    await failed
    // The dirty-page fence retains the reload requirement without retaining abandoned jobs.
    expect(Object.keys(f.page.__e2eJobs)).toHaveLength(0)
    expect(f.page).toHaveProperty('__abeleRendererDirty', expect.stringMatching(/cancelled/))
    await vi.advanceTimersByTimeAsync(60)
    expect(f.page.starts).toBe(0)
    expect(Object.keys(f.page.__e2eJobs)).toHaveLength(0)
    expect(f.page).toHaveProperty('__abeleRendererDirty', expect.stringMatching(/cancelled/))
  })
  it('reads live native queue evidence from the running job', async () => {
    const f = fixture('launch')
    await expect(
      f.run(`(async () => {
      setLongScriptQueueTime(() => { window.queueReads++; return 0 })
      await new Promise(resolve => setTimeout(resolve, 30))
      return 'finished'
    })()`)
    ).resolves.toBe('finished')
    expect(f.page.queueReads).toBeGreaterThan(0)
    expect(Object.keys(f.page.__e2eJobs)).toHaveLength(0)
  })
  it('preserves a page launch error instead of claiming the page reloaded', async () => {
    const run = new Function(
      'getCurrentTest',
      'nativeInputSource',
      'evalRawIdempotent',
      'evalJsonIdempotent',
      'pauseAsync',
      'serializeRendererError',
      'onPhone',
      compiled + '; return evalLong'
    )(
      () => undefined,
      nativeInputSource,
      () => 'Error: invalid sample script',
      () => null,
      async () => {},
      serializeRendererError,
      () => false
    ) as (code: string) => Promise<string>
    await expect(run('sample')).rejects.toThrow('invalid sample script')
  })
  for (const lost of ['launch', 'result'] as const) {
    it(`recovers a lost ${lost} reply without running the page action twice`, async () => {
      const f = fixture(lost)
      expect(await f.run(`(() => { window.starts++; return 'sample output' })()`)).toBe(
        'sample output'
      )
      expect(f.page.starts).toBe(1)
      expect(Object.keys(f.page.__e2eJobs)).toHaveLength(0)
    })
  }
})

it('includes page lifecycle evidence when a direct phone long job disappears', async () => {
  const { run } = fixture('launch', undefined, false, undefined, 5, true)
  await expect(run('(window.__e2eJobs = {}, true)')).rejects.toMatchObject({
    code: 'RENDERER_RELOADED',
    message: expect.stringMatching(
      /job was lost.*model timeout capture.*back_forward|job was lost.*back_forward.*model timeout capture/
    ),
  })
})
