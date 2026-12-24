import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  utimesSync,
} from 'node:fs'
import { spawn } from 'node:child_process'
import { buildSync } from 'esbuild'
import { join } from 'node:path'
import Module from 'node:module'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { script } from '../e2e/helpers/chatScrollMatrix'
import {
  withNativeInput,
  withNativeInputDeadline,
  withNativeGesture,
  nativeInputProbe,
  nativeInputSource,
  registerNativeInputCleanup,
  inputQueueAdmission,
} from '../e2e/helpers/nativeInput'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(process.cwd(), 'node_modules/native-input-test-'))
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

it('returns a late broker lease exactly once after admission expired without replaying acquisition', async () => {
  vi.useFakeTimers()
  const release = vi.fn(async () => {})
  let admit!: (release: () => Promise<void>) => void
  const acquire = vi.fn(
    () =>
      new Promise<() => Promise<void>>((resolve) => {
        admit = resolve
      })
  )
  const failed = expect(inputQueueAdmission(acquire, 1000)).rejects.toThrow(/input queue busy/)
  await vi.advanceTimersByTimeAsync(1000)
  await failed
  admit(release)
  await vi.advanceTimersByTimeAsync(0)
  expect(acquire).toHaveBeenCalledOnce()
  expect(release).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('preserves an immediate admission failure and clears its timer', async () => {
  vi.useFakeTimers()
  const error = new Error('sample broker disconnected')
  await expect(
    inputQueueAdmission(async () => {
      throw error
    }, 1000)
  ).rejects.toBe(error)
  expect(vi.getTimerCount()).toBe(0)
})

it('does not request a lease when the caller budget is already exhausted', async () => {
  vi.useFakeTimers()
  const acquire = vi.fn(async () => () => {})
  await expect(inputQueueAdmission(acquire, 0)).rejects.toThrow(/input queue busy after 0 ms/)
  expect(acquire).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it('returns a lease granted after the deadline even if the timeout callback has not run', async () => {
  vi.useFakeTimers()
  let now = 0
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now)
  const release = vi.fn()
  try {
    const result = inputQueueAdmission(async () => {
      now = 5000
      return release
    }, 1000)
    await expect(result).rejects.toThrow(/input queue busy after 1000 ms.*not sent/)
    expect(release).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    clock.mockRestore()
  }
})

it('cancels a queued admission with its parent job and releases a late lease', async () => {
  vi.useFakeTimers()
  const parent = new AbortController()
  const release = vi.fn()
  let admit!: (release: () => void) => void
  const result = inputQueueAdmission(
    () =>
      new Promise((resolve) => {
        admit = resolve
      }),
    10000,
    parent.signal
  )
  const failed = expect(result).rejects.toThrow('sample job cancelled')
  await vi.advanceTimersByTimeAsync(100)
  parent.abort(new Error('sample job cancelled'))
  await failed
  admit(release)
  await vi.advanceTimersByTimeAsync(0)
  expect(release).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

it('reports exhaustion of an explicit caller admission budget and never sends late input', async () => {
  vi.useFakeTimers()
  const lock = join(dir, 'busy.lock')
  mkdirSync(lock)
  writeFileSync(join(lock, String(process.pid)), '')
  const send = vi.fn(async () => {})
  const source = nativeInputSource(
    `nativeInputCommand(api, 'Input.insertText', { text: 'sample' })`,
    lock,
    5000,
    false,
    1000
  )
  const execute = new Function('require', 'api', `return (${source})`)
  let outcome: unknown
  const pending = execute(Module.createRequire(import.meta.url), { sendCommand: send }).catch(
    (error: unknown) => {
      outcome = error
    }
  )
  await vi.advanceTimersByTimeAsync(1000)
  const deadlineOutcome = outcome
  // Release the fake holder so even the old implementation leaves no pending work.
  rmSync(lock, { recursive: true })
  await vi.advanceTimersByTimeAsync(100)
  await pending
  expect(String(deadlineOutcome)).toMatch(/input queue busy.*1000 ms.*not sent/i)
  expect(send).not.toHaveBeenCalled()
  expect(existsSync(lock)).toBe(false)
  expect(readdirSync(lock + '.queue')).toEqual([])
})

it('does not deliver input from a fenced renderer', async () => {
  const lock = join(dir, 'fenced.lock')
  const send = vi.fn(async () => {})
  const api = { sendCommand: send }
  const page = { __abeleRendererDirty: 'sample deadline' }
  const source = nativeInputSource(
    `nativeInputCommand(api, 'Input.insertText', { text: 'sample' })`,
    lock,
    20
  )
  const execute = new Function('require', 'api', 'window', `return (${source})`)
  await expect(execute(Module.createRequire(import.meta.url), api, page)).rejects.toThrow(
    /dirty|detached/
  )
  expect(send).not.toHaveBeenCalled()
  expect(existsSync(lock)).toBe(false)
})

it('releases a held button when its renderer becomes dirty without sending the next move', async () => {
  const lock = join(dir, 'fenced-drag.lock')
  const send = vi.fn(async (_method: string, _params: { type: string }) => {})
  const api = { sendCommand: send }
  const page = {}
  const source = nativeInputSource(
    `(async () => {
    await nativeInputCommand(api, 'Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left' })
    window.__abeleRendererDirty = 'sample deadline'
    await nativeInputCommand(api, 'Input.dispatchMouseEvent', { type: 'mouseMoved' })
  })()`,
    lock,
    20
  )
  const execute = new Function('require', 'api', 'window', `return (${source})`)
  await expect(execute(Module.createRequire(import.meta.url), api, page)).rejects.toThrow(/dirty/)
  expect(send.mock.calls.map((call) => call[1].type)).toEqual(['mousePressed', 'mouseReleased'])
  expect(existsSync(lock)).toBe(false)
})

it.each([false, true])(
  'retires a destroyed audience before another audience inputs (destroy after reply: %s)',
  async (afterReply) => {
    const lock = join(dir, 'destroyed.lock')
    let destroyed = false
    const owner = new (await import('node:events')).EventEmitter()
    const destroy = () => {
      destroyed = true
      owner.emit('destroyed')
    }
    const send = vi.fn(async (_method: string, params: { key?: string }) => {
      if (!afterReply && params.key === 'Escape') destroy()
    })
    const api = {
      sendCommand: send,
      isAttached: () => {
        if (destroyed) throw new Error('Object has been destroyed')
        return true
      },
    }
    const next = { sendCommand: vi.fn(async () => {}) }
    const source = nativeInputSource(
      `(async () => {
    await nativeInputCommand(api, 'Input.insertText', { text: 'sample' })
    await nativeInputCommand(api, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape' }, owner)
    ${afterReply ? 'destroy()' : ''}
    freed()
    await nativeInputCommand(next, 'Input.insertText', { text: 'sample' })
  })()`,
      lock,
      20
    )
    const execute = new Function(
      'require',
      'api',
      'next',
      'owner',
      'freed',
      'destroy',
      `return ${source}`
    )
    await expect(
      execute(
        Module.createRequire(import.meta.url),
        api,
        next,
        owner,
        () => expect(existsSync(lock)).toBe(false),
        destroy
      )
    ).resolves.toBeUndefined()
    expect(send).toHaveBeenCalledTimes(2)
    expect(next.sendCommand).toHaveBeenCalledOnce()
    expect(existsSync(lock)).toBe(false)
  }
)

it('retires a port when its owner proxy reports a released context', async () => {
  const lock = join(dir, 'released-context.lock')
  let released = false
  const owner = new (await import('node:events')).EventEmitter()
  owner.removeListener = () => {
    if (released) throw new Error('IPC method called after context was released')
    return owner
  }
  const api = {
    sendCommand: vi.fn(async () => {}),
    isAttached: () => {
      if (released) throw new Error('IPC method called after context was released')
      return true
    },
  }
  const source = nativeInputSource(
    `(async () => {
    await nativeInputCommand(api, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape' }, owner)
    released()
  })()`,
    lock,
    20
  )
  const execute = new Function('require', 'api', 'owner', 'released', `return ${source}`)
  await expect(
    execute(Module.createRequire(import.meta.url), api, owner, () => {
      released = true
    })
  ).resolves.toBeUndefined()
  expect(api.sendCommand).toHaveBeenCalledOnce()
  expect(existsSync(lock)).toBe(false)
})

it.each([false, true])(
  'frees a closed audience gesture when its proxy never reports destruction (cleanup rejects: %s)',
  async (cleanupRejects) => {
    vi.useFakeTimers()
    const lock = join(dir, 'silent-audience.lock')
    let closed = false
    const owner = new (await import('node:events')).EventEmitter()
    const api = {
      isAttached: () => true,
      sendCommand: async () => {
        if (closed && cleanupRejects)
          throw new Error('IPC method called after context was released')
        return closed ? 'closed' : 'open'
      },
    }
    const next = { sendCommand: vi.fn(async () => {}) }
    const source = nativeInputSource(
      `(async () => {
      await nativeInputCommand(api, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape' }, owner)
      closed()
      await new Promise(resolve => setTimeout(resolve, 60))
      freed()
      await nativeInputCommand(next, 'Input.insertText', { text: 'sample' })
    })()`,
      lock,
      20
    )
    const execute = new Function(
      'require',
      'api',
      'next',
      'owner',
      'closed',
      'freed',
      `return ${source}`
    )
    const finished = expect(
      execute(
        Module.createRequire(import.meta.url),
        api,
        next,
        owner,
        () => {
          closed = true
        },
        () => {
          expect(existsSync(lock)).toBe(false)
        }
      )
    ).resolves.toBeUndefined()
    await vi.advanceTimersByTimeAsync(19)
    expect(existsSync(lock)).toBe(true)
    await vi.advanceTimersByTimeAsync(41)
    await finished
    expect(next.sendCommand).toHaveBeenCalledOnce()
  }
)

it.each([
  ['Input.dispatchMouseEvent', 'mousePressed', 'mouseReleased'],
  ['Input.dispatchTouchEvent', 'touchStart', 'touchEnd'],
])('bounds a lost %s reply and its cleanup, then frees the lane', async (method, down, up) => {
  const lock = join(dir, 'lost-reply.lock')
  const events: string[] = []
  const api = {
    sendCommand: (_method: string, params: { type: string }) => {
      expect(existsSync(lock)).toBe(true)
      events.push(params.type)
      return new Promise(() => {})
    },
  }
  const source = nativeInputSource(
    `(async () => {
    await nativeInputCommand(api, '${method}', { type: '${down}' })
  })()`,
    lock,
    10
  )
  const execute = new Function('require', 'api', `return ${source}`)
  await expect(execute(Module.createRequire(import.meta.url), api)).rejects.toThrow(
    `native input ${method} timed out after 10 ms`
  )
  expect(events).toEqual([down, up])
  await withNativeInput(() => {}, lock, 0)
})

it('holds the lane during caller cleanup and releases it even when cleanup fails', async () => {
  const lock = join(dir, 'caller-cleanup.lock')
  await expect(
    withNativeInput(() => {
      registerNativeInputCleanup(() => {
        expect(existsSync(lock)).toBe(true)
        throw new Error('cleanup failed')
      })
    }, lock)
  ).rejects.toThrow('cleanup failed')
  await withNativeInput(() => {}, lock, 0)
})

it('retains CLI down/up state across evaluations and closes before detach', async () => {
  const lock = join(dir, 'cli-pair.lock')
  const events: string[] = []
  const api = {
    sendCommand: async (_method: string, params: { type: string }) => {
      expect(existsSync(lock)).toBe(true)
      events.push(params.type)
    },
    detach: () => {
      expect(existsSync(lock)).toBe(false)
      events.push('detach')
    },
  }
  const window = {}
  const nodeRequire = Module.createRequire(import.meta.url)
  const run = (source: string) =>
    new Function(
      'require',
      'window',
      'api',
      `return ${nativeInputSource(source, lock, 100, true)}`
    )(nodeRequire, window, api)
  await run(
    `(async () => { await nativeInputCommand(api, 'Input.dispatchTouchEvent', { type: 'touchStart' }) })()`
  )
  expect(existsSync(lock)).toBe(true)
  await run(`(async () => {
    await nativeInputCommand(api, 'Input.dispatchTouchEvent', { type: 'touchMove' })
    api.detach()
  })()`)
  expect(events).toEqual(['touchStart', 'touchMove', 'touchEnd', 'detach'])
  expect(existsSync(lock)).toBe(false)
})

it('does not transform unrelated workspace detach methods or wrap a port twice', () => {
  const source = nativeInputSource(`(async () => {
    const closeLeaf = () => leaf.detach()
    await nativeInputCommand(api, 'Input.insertText', { text: 'sample' })
    closeLeaf()
  })()`)
  expect(source).toContain('const closeLeaf = () => leaf.detach()')
  expect(nativeInputSource(source)).toBe(source)
  expect(() => new Function(`return ${source}`)).not.toThrow()
})

it('serves an already waiting gesture before a newly arriving gesture', async () => {
  vi.useFakeTimers()
  const lock = join(dir, 'fair.lock')
  const events: string[] = []
  let finish!: () => void
  const held = new Promise<void>((resolve) => {
    finish = resolve
  })
  const first = withNativeInput(() => held, lock)
  const waiting = withNativeInput(() => {
    events.push('waiting')
  }, lock)
  await vi.advanceTimersByTimeAsync(20)
  finish()
  await first
  const newcomer = withNativeInput(() => {
    events.push('newcomer')
  }, lock)
  const both = Promise.all([waiting, newcomer])
  await vi.advanceTimersByTimeAsync(200)
  await both
  expect(events).toEqual(['waiting', 'newcomer'])
})

it('keeps waiting while earlier gestures continue to leave the queue', async () => {
  vi.useFakeTimers()
  const lock = join(dir, 'moving-queue.lock')
  const events: string[] = []
  let releaseFirst!: () => void
  const firstHeld = new Promise<void>((resolve) => {
    releaseFirst = resolve
  })
  const first = withNativeInput(() => firstHeld, lock)
  const second = withNativeInput(async () => {
    events.push('second')
    await new Promise((resolve) => setTimeout(resolve, 180))
  }, lock)
  await vi.advanceTimersByTimeAsync(10)
  const third = withNativeInput(
    () => {
      events.push('third')
    },
    lock,
    300
  )
  const all = Promise.all([first, second, third])
  await vi.advanceTimersByTimeAsync(180)
  releaseFirst()
  // Drive both admissions and the second gesture's hold on a virtual clock. The
  // aggregate wait exceeds 300 ms, while each changing queue front stays bounded.
  await vi.advanceTimersByTimeAsync(400)
  await all
  expect(events).toEqual(['second', 'third'])
  expect(readdirSync(lock + '.queue')).toEqual([])
})

it('leaves renderer job setup and post-release settlement outside the gesture lease', async () => {
  const lock = join(dir, 'job-gesture.lock')
  const phases: string[] = []
  const source = nativeInputProbe(
    `(async () => {
    const cdp = (method, params) => debuggerApi.sendCommand(method, params)
    // Job sequences release at native up; measured inputGesture scopes separately
    // retain ownership through receipt and measurement, never around a whole job.
    const inputSequence = async run => run()
    await inputSequence(async () => {
      phase('setup', false)
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left' })
      phase('down', true)
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left' })
      phase('settle', false)
    })
  })()`,
    lock
  )
  const api = { sendCommand: vi.fn(async () => {}) }
  const nodeRequire = Module.createRequire(import.meta.url)
  const execute = new Function('require', 'phase', `return (${source})`)
  await execute(
    (id: string) =>
      id === '@electron/remote'
        ? { getCurrentWebContents: () => ({ debugger: api }) }
        : nodeRequire(id),
    (phase: string, held: boolean) => {
      expect(existsSync(lock), phase).toBe(held)
      phases.push(phase)
    }
  )
  expect(phases).toEqual(['setup', 'down', 'settle'])
})

it('keeps complete input sequences together, not individual events', async () => {
  vi.useFakeTimers()
  const events: string[] = []
  const lock = join(dir, 'input.lock')
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const first = withNativeInput(async () => {
    events.push('down-a')
    await held
    events.push('up-a')
  }, lock)
  const second = withNativeInput(() => {
    events.push('down-b', 'up-b')
  }, lock)
  // Let the second sequence poll the held lane more than once.
  await vi.advanceTimersByTimeAsync(120)
  expect(events).toEqual(['down-a'])
  release()
  const both = Promise.all([first, second])
  await vi.advanceTimersByTimeAsync(100)
  await both
  expect(events).toEqual(['down-a', 'up-a', 'down-b', 'up-b'])
})

it('releases a failed sequence without retrying its events', async () => {
  const lock = join(dir, 'input.lock')
  let calls = 0
  await expect(
    withNativeInput(() => {
      calls++
      throw new Error('lost key answer')
    }, lock)
  ).rejects.toThrow('lost key answer')
  await withNativeInput(() => {
    calls++
  }, lock)
  expect(calls).toBe(2)
  expect(readdirSync(lock + '.queue')).toEqual([])
})

it('serializes sequences in independent worker processes', async () => {
  const bundle = join(dir, 'input.mjs')
  buildSync({
    entryPoints: [join(__dirname, '../e2e/helpers/nativeInput.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: bundle,
  })
  const lock = join(dir, 'process.lock'),
    log = join(dir, 'events')
  const children: ReturnType<typeof spawn>[] = []
  const worker = (name: string) =>
    new Promise<void>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          `
      import { withNativeInput } from ${JSON.stringify(bundle)}
      import { appendFileSync, readFileSync, readdirSync } from 'node:fs'
      const log = ${JSON.stringify(log)}
      const entries = () => readFileSync(log, 'utf8').trim().split('\\n').length
      await withNativeInput(async () => {
        appendFileSync(log, 'down-${name}\\n')
        // The first owner holds the lane until the other process is queued behind
        // it (or has wrongly entered), however long that process takes to start.
        while (entries() === 1 && !readdirSync(${JSON.stringify(lock + '.queue')}).length)
          await new Promise(r => setTimeout(r, 5))
        appendFileSync(log, 'up-${name}\\n')
      }, ${JSON.stringify(lock)})
    `,
        ],
        { stdio: 'pipe' }
      )
      children.push(child)
      child.on('error', reject)
      child.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error('input worker exited: ' + code))
      )
    })
  try {
    await Promise.all([worker('a'), worker('b')])
  } finally {
    for (const child of children) child.kill()
  }
  const events = readFileSync(log, 'utf8').trim().split('\n')
  expect(events).toEqual(
    events[0] === 'down-a'
      ? ['down-a', 'up-a', 'down-b', 'up-b']
      : ['down-b', 'up-b', 'down-a', 'up-a']
  )
})

it('never steals an old lock held by a live worker', async () => {
  const lock = join(dir, 'input.lock')
  mkdirSync(lock)
  writeFileSync(join(lock, String(process.pid)), '')
  utimesSync(lock, new Date(0), new Date(0))
  await expect(withNativeInput(() => {}, lock, 0)).rejects.toThrow(
    `native input lock was not released in time; holder: ${process.pid}`
  )
  expect(readdirSync(lock + '.queue')).toEqual([])
})

it('reaps a dead waiting worker before serving the next gesture', async () => {
  const lock = join(dir, 'dead-waiter.lock')
  mkdirSync(lock + '.queue')
  writeFileSync(join(lock + '.queue', '0000000000000000-2147483647-stale'), '')
  await withNativeInput(() => {}, lock, 0)
  expect(readdirSync(lock + '.queue')).toEqual([])
})

it('leaves the lane free between probe gestures and releases a failed down', async () => {
  const lock = join(dir, 'probe.lock')
  const source = `(async () => {
    const cdp = (method, params) => debuggerApi.sendCommand(method, params)
    await between()
    await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'End' })
  })()`
  const events: string[] = []
  const debuggerApi = {
    sendCommand: async (_method: string, params: { type: string }) => {
      events.push(params.type)
      if (params.type === 'rawKeyDown') throw new Error('lost answer')
    },
  }
  const between = () =>
    withNativeInput(
      () => {
        events.push('other gesture')
      },
      lock,
      0
    )
  const execute = new Function(
    'require',
    'debuggerApi',
    'between',
    `return ${nativeInputProbe(source, lock)}`
  )
  const nodeRequire = Module.createRequire(import.meta.url)
  const requireProbe = (name: string) =>
    name === '@electron/remote'
      ? { getCurrentWebContents: () => ({ debugger: debuggerApi }) }
      : nodeRequire(name)
  await expect(execute(requireProbe, debuggerApi, between)).rejects.toThrow('lost answer')
  expect(events).toEqual(['other gesture', 'rawKeyDown', 'keyUp'])
  await withNativeInput(() => {}, lock, 0)
})

it('holds touch, drag and keyboard pairs but frees the lane during probe idle work', async () => {
  const lock = join(dir, 'probe.lock')
  const events: string[] = []
  const source = `(async () => {
    const cdp = (method, params) => debuggerApi.sendCommand(method, params)
    for (const [method, down, up] of pairs) {
      await between()
      await cdp(method, { type: down })
      held()
      await cdp(method, { type: up })
      await between()
    }
    await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel' })
    await between()
    return 'finished'
  })()`
  const debuggerApi = {
    sendCommand: async (_method: string, params: { type: string }) => {
      expect(existsSync(lock)).toBe(true)
      events.push(params.type)
    },
  }
  const nodeRequire = Module.createRequire(import.meta.url)
  const requireProbe = (name: string) =>
    name === '@electron/remote'
      ? { getCurrentWebContents: () => ({ debugger: debuggerApi }) }
      : nodeRequire(name)
  const execute = new Function(
    'require',
    'debuggerApi',
    'pairs',
    'between',
    'held',
    `return ${nativeInputProbe(source, lock)}`
  )
  const pairs = [
    ['Input.dispatchTouchEvent', 'touchStart', 'touchEnd'],
    ['Input.dispatchMouseEvent', 'mousePressed', 'mouseReleased'],
    ['Input.dispatchKeyEvent', 'rawKeyDown', 'keyUp'],
  ]
  const between = () => withNativeInput(() => {}, lock, 0)
  const held = () => expect(existsSync(lock)).toBe(true)
  await expect(execute(requireProbe, debuggerApi, pairs, between, held)).resolves.toBe('finished')
  expect(events).toEqual([...pairs.flatMap(([, down, up]) => [down, up]), 'mouseWheel'])
  expect(existsSync(lock)).toBe(false)
})

it('rejects a probe without an explicit input port instead of silently running unlocked', () => {
  expect(() => nativeInputProbe('(async () => {})()')).toThrow('no explicit CDP port')
})

it('reports zero queue time when a clock tick occurs during a queue read', async () => {
  let tick = 1000
  const source = `(async () => {
    const cdp = (method, params) => debuggerApi.sendCommand(method, params)
    return readQueue()
  })()`
  let readQueue!: () => number
  const execute = new Function(
    'require',
    'setLongScriptQueueTime',
    'readQueue',
    'Date',
    `return ${nativeInputProbe(source, join(dir, 'clock.lock'))}`
  )
  const result = await execute(
    () => ({ getCurrentWebContents: () => ({ debugger: { sendCommand: async () => {} } }) }),
    (read: () => number) => {
      readQueue = read
    },
    () => readQueue(),
    { now: () => tick++ }
  )
  expect(result).toBe(0)
})

it.each([false, true])(
  'reports matrix lane wait separately from the active input deadline (measurement: %s)',
  async (measure) => {
    // Every clock and timer below is virtual, so the 100 ms budget is spent only
    // by the waits written here, never by a busy machine.
    vi.useFakeTimers()
    const lock = join(dir, 'deadline.lock')
    let release!: () => void
    const held = withNativeInput(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        }),
      lock
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(release).toBeTypeOf('function')
    const source = `(async () => {
    const cdp = (method, params) => debuggerApi.sendCommand(method, params)
    ${script('long', 'text', true, 0, measure)
      .split('  const chats =')[0]
      .match(/(?:let|const) deadline[\s\S]*/)?.[0]
      ?.replace('+ 360000', '+ 100')}
    const originalDeadline = deadline
    const background = wait(120).then(() => true, () => false)
    const inputGesture = async run => run()
    await inputGesture(() => cdp('Input.dispatchMouseEvent', {type:'mouseWheel'}))
    await wait(0)
    if (deadline !== originalDeadline) throw Error('Deadline was extended')
    const queued = nativeQueuedMs
    const backgroundPassed = await background
    // The queue wait neither consumed the 100 ms budget nor added to it.
    await wait(99)
    let expired = false
    try { await wait(2) } catch (error) { expired = error.message.includes('Matrix case exceeded') }
    return { queued, backgroundPassed, expired }
  })()`
    const nodeRequire = Module.createRequire(import.meta.url)
    const api = { sendCommand: async () => {} }
    let readQueueTime: (() => number) | undefined
    const execute = new Function(
      'require',
      'setLongScriptQueueTime',
      `return ${nativeInputProbe(source, lock)}`
    )
    const pending = execute(
      (name: string) =>
        name === '@electron/remote'
          ? { getCurrentWebContents: () => ({ debugger: api }) }
          : nodeRequire(name),
      (read: () => number) => {
        readQueueTime = read
      }
    )
    const settled = Promise.allSettled([pending])
    // Keep a live owner in front of the probe's queued gesture. The wait is
    // reported while it lasts, and ends at the first 50 ms poll after release.
    await vi.advanceTimersByTimeAsync(160)
    expect(readQueueTime?.()).toBe(160)
    release()
    await held
    await vi.advanceTimersByTimeAsync(1000)
    expect(await settled).toEqual([
      { status: 'fulfilled', value: { queued: 200, backgroundPassed: true, expired: true } },
    ])
    expect(readQueueTime?.()).toBe(200)
  }
)

it.each([false, true])(
  'holds one wheel sweep through receipt waits and releases it on exit (failure: %s)',
  async (fail) => {
    const lock = join(dir, 'wheel-sweep.lock')
    const events: string[] = []
    const source = `(async () => {
      const cdp = (method, params) => debuggerApi.sendCommand(method, params)
      const inputGesture = async run => run()
      await between()
      try {
        await inputGesture(async () => {
          for (let step = 0; step < 3; step++) {
            await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel' })
            held()
            await Promise.resolve()
            if (fail) throw new Error('sweep interrupted')
          }
        })
      } finally { await between() }
    })()`
    const debuggerApi = {
      sendCommand: async () => {
        expect(existsSync(lock)).toBe(true)
        events.push('wheel')
      },
    }
    const nodeRequire = Module.createRequire(import.meta.url)
    const requireProbe = (name: string) =>
      name === '@electron/remote'
        ? { getCurrentWebContents: () => ({ debugger: debuggerApi }) }
        : nodeRequire(name)
    const between = () => withNativeInput(() => events.push('between'), lock, 0)
    const held = () => expect(existsSync(lock)).toBe(true)
    const execute = new Function(
      'require',
      'debuggerApi',
      'between',
      'held',
      'fail',
      `return ${nativeInputProbe(source, lock)}`
    )
    const execution = execute(requireProbe, debuggerApi, between, held, fail)
    if (fail) await expect(execution).rejects.toThrow('sweep interrupted')
    else await execution
    expect(events).toEqual(['between', ...Array(fail ? 1 : 3).fill('wheel'), 'between'])
    expect(existsSync(lock)).toBe(false)
    expect(readdirSync(lock + '.queue')).toEqual([])
  }
)

it('locks nested control probes and direct synthesized input through the same port', async () => {
  const lock = join(dir, 'nested-probe.lock')
  const events: string[] = []
  const source = `(async () => {
    const cdp = (method, params) => debuggerApi.sendCommand(method, params)
    await (async () => {
      const cdp = (method, params) => debuggerApi.sendCommand(method, params)
      await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel' })
      await debuggerApi.sendCommand('Input.synthesizeScrollGesture', {})
    })()
  })()`
  const debuggerApi = {
    sendCommand: async (method: string) => {
      expect(existsSync(lock)).toBe(true)
      events.push(method)
    },
  }
  const nodeRequire = Module.createRequire(import.meta.url)
  const requireProbe = (name: string) =>
    name === '@electron/remote'
      ? { getCurrentWebContents: () => ({ debugger: debuggerApi }) }
      : nodeRequire(name)
  const execute = new Function('require', 'debuggerApi', `return ${nativeInputProbe(source, lock)}`)
  await execute(requireProbe, debuggerApi)
  expect(events).toEqual(['Input.dispatchMouseEvent', 'Input.synthesizeScrollGesture'])
  expect(existsSync(lock)).toBe(false)
})

it('ends an interrupted gesture before the probe detaches its debugger', async () => {
  const lock = join(dir, 'probe.lock')
  const events: string[] = []
  const source = `(async () => {
    const cdp = (method, params) => debuggerApi.sendCommand(method, params)
    try {
      await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 1, y: 1 }] })
      throw new Error('probe interrupted')
    } finally {
      debuggerApi.detach()
    }
  })()`
  const debuggerApi = {
    sendCommand: async (_method: string, params: { type: string }) => {
      expect(existsSync(lock)).toBe(true)
      events.push(params.type)
    },
    detach: () => {
      expect(existsSync(lock)).toBe(false)
      events.push('detach')
    },
  }
  const nodeRequire = Module.createRequire(import.meta.url)
  const requireProbe = (name: string) =>
    name === '@electron/remote'
      ? { getCurrentWebContents: () => ({ debugger: debuggerApi }) }
      : nodeRequire(name)
  const execute = new Function('require', 'debuggerApi', `return ${nativeInputProbe(source, lock)}`)
  await expect(execute(requireProbe, debuggerApi)).rejects.toThrow('probe interrupted')
  expect(events).toEqual(['touchStart', 'touchEnd', 'detach'])
})

it('gives admission a fresh budget even after an earlier body clock has elapsed', async () => {
  vi.useFakeTimers()
  const action = vi.fn()
  // Body work and previous queue waits cannot consume the next admission's budget.
  await withNativeInputDeadline(Date.now() - 849, () =>
    withNativeInput(action, join(dir, 'fresh'), 1000)
  )
  expect(action).toHaveBeenCalledOnce()
})

it('cancels a host admission when its test is cancelled without sending late input', async () => {
  vi.useFakeTimers()
  const lock = join(dir, 'cancelled-body')
  mkdirSync(lock)
  writeFileSync(join(lock, String(process.pid)), '')
  const controller = new AbortController()
  const action = vi.fn()
  const result = withNativeInputDeadline(
    undefined,
    () => withNativeInput(action, lock),
    controller.signal
  )
  const failed = expect(result).rejects.toThrow('sample test cancelled')
  await vi.advanceTimersByTimeAsync(100)
  controller.abort(new Error('sample test cancelled'))
  await failed
  rmSync(lock, { recursive: true, force: true })
  await vi.advanceTimersByTimeAsync(100)
  expect(action).not.toHaveBeenCalled()
  expect(readdirSync(lock + '.queue')).toEqual([])
})

it('gives a renderer admission its own clock instead of an exhausted probe budget', async () => {
  vi.useFakeTimers()
  const api = { sendCommand: vi.fn(async () => 'sent') }
  const source = nativeInputSource(
    "(async () => nativeInputCommand(api, 'Input.insertText', {text:'sample'}))()",
    join(dir, 'fresh-renderer'),
    5000,
    false,
    1000
  )
  await expect(
    new Function('require', 'api', 'remainingInputBudget', `return ${source}`)(
      Module.createRequire(import.meta.url),
      api,
      () => -80
    )
  ).resolves.toBe('sent')
  expect(api.sendCommand).toHaveBeenCalledOnce()
})

it('never runs a host gesture after its explicit admission budget', async () => {
  vi.useFakeTimers()
  const lock = join(dir, 'body-deadline')
  mkdirSync(lock)
  writeFileSync(join(lock, String(process.pid)), '')
  const action = vi.fn()
  const result = withNativeInputDeadline(Date.now() + 1000, () =>
    withNativeInput(action, lock, 1000)
  ).then(
    () => 'sent',
    (error) => String(error)
  )
  await vi.advanceTimersByTimeAsync(1001)
  rmSync(lock, { recursive: true, force: true })
  await vi.advanceTimersByTimeAsync(100)
  expect(await result).toMatch(/input queue busy after 1000 ms/)
  expect(action).not.toHaveBeenCalled()
})

it.each([1000, 70000])(
  'returns a late scoped host lease after its explicit admission budget (budget: %i)',
  async (budget) => {
    vi.useFakeTimers()
    let admit!: (value: string) => void
    const request = vi.fn((_port, _secret, path: string) =>
      path === '/acquire'
        ? new Promise<string>((resolve) => {
            admit = resolve
          })
        : Promise.resolve('released')
    )
    const gesture = new Function(
      'broker',
      'gestureLeaseRequest',
      'request',
      'inputQueueAdmission',
      'inputDeadline',
      'return (' + withNativeGesture.toString() + ')'
    )(() => ({ port: 1, secret: 'sample' }), request, {}, inputQueueAdmission, {
      getStore: () => budget,
    })
    vi.setSystemTime(0)
    const action = vi.fn()
    // Admission has its own budget; the surrounding test clock is no longer its timer.
    const result = gesture(action, budget).then(
      () => 'sent',
      (error) => String(error)
    )
    await vi.advanceTimersByTimeAsync(budget + 1)
    expect(await result).toContain(`input queue busy after ${budget} ms`)
    admit(JSON.stringify({ id: 'sample-lease' }))
    await vi.advanceTimersByTimeAsync(0)
    expect(action).not.toHaveBeenCalled()
    expect(request.mock.calls.map((call) => call[2])).toEqual(['/acquire', '/release/sample-lease'])
  }
)

it('allows a setup gesture to queue beyond a minute without a synthetic admission failure', async () => {
  vi.useFakeTimers()
  let admit!: (value: string) => void
  const request = vi.fn((_port, _secret, path: string) =>
    path === '/acquire'
      ? new Promise<string>((resolve) => {
          admit = resolve
        })
      : Promise.resolve('released')
  )
  const gesture = new Function(
    'broker',
    'gestureLeaseRequest',
    'request',
    'inputQueueAdmission',
    'inputDeadline',
    'return (' + withNativeGesture.toString() + ')'
  )(() => ({ port: 1, secret: 'sample' }), request, {}, inputQueueAdmission, {
    getStore: () => undefined,
  })
  const action = vi.fn(() => 'sent')
  let outcome: unknown
  const result = gesture(action).then(
    (value) => {
      outcome = value
    },
    (error) => {
      outcome = String(error)
    }
  )
  await vi.advanceTimersByTimeAsync(70000)
  expect(outcome).toBeUndefined()
  admit(JSON.stringify({ id: 'sample-lease' }))
  await result
  expect(outcome).toBe('sent')
  expect(action).toHaveBeenCalledOnce()
})
