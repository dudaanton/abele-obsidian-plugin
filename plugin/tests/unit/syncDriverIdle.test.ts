import { rendererReloadError } from '../e2e/helpers/rendererError'
// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { SyncDriver, SYNC_PRELUDE } from '../e2e/helpers/syncDriver'
import * as diagnostics from '../e2e/helpers/syncDiagnostics'

let evidenceDirectory: string
beforeEach(() => {
  evidenceDirectory = mkdtempSync(join(tmpdir(), 'sync-driver-idle-'))
  vi.stubEnv('ABELE_SCENARIO_EVIDENCE', evidenceDirectory)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(evidenceDirectory, { recursive: true, force: true })
})

it('keeps failure and progress diagnostics in the temporary fixture directory', () => {
  const cli = { evalAwait: () => ({}) }
  const driver = new SyncDriver(() => cli as never)
  const failure = driver.failure('sample failure', new Error('Sample sync error'))
  const evidence = JSON.parse((failure as Error & { syncDiagnostic: string }).syncDiagnostic)
  expect(dirname(evidence.evidence)).toBe(evidenceDirectory)
  diagnostics.captureSyncProgress(cli as never, 'sample progress')
  expect(readdirSync(evidenceDirectory).filter((name) => name.endsWith('.json'))).toHaveLength(2)
})

it('shares using the populated replacement select rather than the detached loading select', async () => {
  const driver = new SyncDriver(() => {
    throw new Error('No live vault expected')
  })
  let body = ''
  vi.spyOn(driver, 'long').mockImplementation(async (_label, code) => {
    body = code
    return 'sample-token' as never
  })
  await driver.share('sample', 'Folder: Shared')
  const old: { options: { textContent: string; value: string }[] } = { options: [] }
  const populated = {
    options: [{ textContent: 'Folder: Shared', value: '1' }],
    value: '',
    ownerDocument: { defaultView: { Event } },
    dispatchEvent: vi.fn(),
  }
  let current: { options: { textContent: string; value: string }[] } = old
  const name = { value: '' },
    issued = { value: 'sample-token' }
  const box = {
    querySelector: (selector: string) =>
      selector === 'select' ? current : selector === 'textarea' ? issued : name,
  }
  let polls = 0
  const poll = async (check: () => boolean) => {
    if (++polls === 2) current = populated
    expect(await check(), 'poll must observe the live populated select').toBeTruthy()
  }
  const execute = new Function(
    'openSyncTab',
    'icon',
    'connectionRow',
    'modal',
    'poll',
    'typeInto',
    'press',
    'closeSettings',
    `return (async()=>{${body}})()`
  )
  expect(
    await execute(
      async () => ({}),
      () => {},
      () => ({}),
      () => box,
      poll,
      (input: HTMLInputElement, text: string) => {
        input.value = text
      },
      async () => {},
      async () => {}
    )
  ).toBe('sample-token')
  expect(name.value).toBe('Sample recipient')
  expect(populated.value).toBe('1')
})

it.each([true, false])(
  'explains a missing indexed note when its disk existence is %s',
  async (disk) => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    let body = ''
    vi.spyOn(driver, 'run').mockImplementation((code) => {
      body = code
      return true as never
    })
    driver.open('Notes/member.md')
    const exists = vi.fn(async () => disk),
      read = vi.fn()
    const app = {
      vault: {
        getFileByPath: (): null => null,
        getAbstractFileByPath: () => ({}),
        adapter: { exists, read },
      },
    }
    const host = {
      live: new Map([
        [
          'sample',
          {
            trace: {
              snapshot: () => ({
                lastPull: {
                  paths: ['Notes/root.md', 'Notes/member.md'],
                  writes: 2,
                  complete: true,
                },
              }),
            },
          },
        ],
      ]),
    }
    const svc = { rows: { value: [{ id: 'sample', status: 'idle' }] } }
    const execute = new Function('app', 'host', 'svc', `return (async()=>{${body}})()`)
    await expect(execute(app, host, svc)).rejects.toThrow(`"disk":${disk}`)
    await expect(execute(app, host, svc)).rejects.toThrow('"parent":true')
    await expect(execute(app, host, svc)).rejects.toThrow('Notes/member.md')
    expect(read).not.toHaveBeenCalled()
  }
)

describe('waiting for a real sync state snapshot', () => {
  it('clicks the current target when an earlier embed has been replaced', async () => {
    let queries = 0
    const click = vi.fn()
    const document = {
      querySelector: () => (++queries === 1 ? null : { click, checkVisibility: () => true }),
    }
    const action = new Function(
      'app',
      'document',
      'window',
      'console',
      SYNC_PRELUDE + ';return clickSelector'
    )(
      { plugins: { plugins: { abele: { tokenEngines: { ui: {} } } } } },
      document,
      {},
      { debug: () => {} }
    )
    await action('.sample-embed')
    expect(queries).toBe(2)
    expect(click).toHaveBeenCalledOnce()
  })

  it('observes a mutation after page reload without sending it a second time', async () => {
    const evalAwait = vi.fn((_expression: string) => {
      throw rendererReloadError('page reloaded during eval: replacement page is ready')
    })
    const driver = new SyncDriver(() => ({ evalAwait }) as never)
    const observed = vi.fn(async () => 'saved')
    await expect(driver.runObserved('performMutation()', observed)).resolves.toBe('saved')
    // Failure capture also evaluates read-only diagnostics in the vault.
    expect(
      evalAwait.mock.calls.filter(([expression]) => expression.includes('performMutation()'))
    ).toHaveLength(1)
    expect(observed).toHaveBeenCalledOnce()
  })

  it('does not turn a product error into an observed success', async () => {
    const evalAwait = vi.fn((_expression: string) => {
      throw new Error('Delete refused by server')
    })
    const driver = new SyncDriver(() => ({ evalAwait }) as never)
    const observed = vi.fn(async () => 'saved')
    await expect(driver.runObserved('performMutation()', observed)).rejects.toThrow(
      'Delete refused by server'
    )
    expect(
      evalAwait.mock.calls.filter(([expression]) => expression.includes('performMutation()'))
    ).toHaveLength(1)
    expect(observed).not.toHaveBeenCalled()
  })

  it('keeps an unobserved reload failure red', async () => {
    const evalAwait = vi.fn((_expression: string) => {
      throw rendererReloadError('page reloaded during eval')
    })
    const driver = new SyncDriver(() => ({ evalAwait }) as never)
    const observed = vi.fn(async () => {
      throw new Error('Server still has the file')
    })
    await expect(driver.runObserved('performMutation()', observed)).rejects.toThrow(
      'Server still has the file'
    )
    expect(
      evalAwait.mock.calls.filter(([expression]) => expression.includes('performMutation()'))
    ).toHaveLength(1)
  })

  it('resumes a read-only idle wait after reload without syncing again', async () => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    const long = vi.spyOn(driver, 'long')
    long
      .mockRejectedValueOnce(
        new Error('page reloaded during eval', {
          cause: rendererReloadError('page reloaded during eval'),
        })
      )
      .mockResolvedValueOnce([
        { id: 'sample', status: 'idle', paused: false, address: 'https://sync.example' },
      ])
    await expect(driver.waitIdle('sample')).resolves.toMatchObject([
      { id: 'sample', status: 'idle' },
    ])
    expect(long).toHaveBeenCalledTimes(2)
    expect(long.mock.calls.every((call) => call[0] === 'token connection to settle')).toBe(true)
  })

  it('does not resume a read-only wait after a sync error', async () => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    const long = vi.spyOn(driver, 'long').mockRejectedValue(new Error('Sync failed'))
    await expect(driver.waitIdle('sample')).rejects.toThrow('Sync failed')
    expect(long).toHaveBeenCalledOnce()
  })

  it('waits for a queued file before treating idle as delivered', async () => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    const waitingFiles = [{ path: 'Shared/Note.md' }]
    const svc = {
      rows: {
        value: [{ id: 'sample', status: 'idle', paused: false, address: 'https://sync.example' }],
      },
      connectionActivity: () => ({}),
      registry: { records: () => [{ id: 'sample' }] },
      itemSets: { store: { get: (): null => null } },
    }
    const host = { live: new Map([['sample', { engine: { status: { waitingFiles } } }]]) }
    let polls = 0
    const poll = async (check: () => unknown) => {
      for (;;) {
        polls++
        if (await check()) return true
        waitingFiles.splice(0)
      }
    }
    vi.spyOn(driver, 'long').mockImplementation(async (_label, body) =>
      new Function('svc', 'host', 'poll', 'window', `return (async()=>{${body}})()`)(
        svc,
        host,
        poll,
        {}
      )
    )
    expect(await driver.waitDelivered('sample', ['Shared/Note.md'])).toMatchObject([
      { id: 'sample', status: 'idle' },
    ])
    expect(polls).toBe(2)
  })

  it('maps mounted local paths before checking queued server paths', async () => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    const waitingFiles = [{ path: 'Shared/note.md' }]
    const record = { id: 'sample', scopePlacement: { server: 'Shared', local: 'Mounted' } }
    const svc = {
      rows: { value: [{ id: 'sample', status: 'idle', paused: false, address: '' }] },
      connectionActivity: () => ({}),
      registry: { records: () => [record] },
      itemSets: { store: { get: (): null => null } },
    }
    const host = { live: new Map([['sample', { engine: { status: { waitingFiles } } }]]) }
    let polls = 0
    const poll = async (check: () => unknown) => {
      for (;;) {
        polls++
        if (await check()) return true
        waitingFiles.splice(0)
      }
    }
    vi.spyOn(driver, 'long').mockImplementation(async (_label, body) =>
      new Function('svc', 'host', 'poll', 'window', `return (async()=>{${body}})()`)(
        svc,
        host,
        poll,
        {}
      )
    )
    await driver.waitDelivered('sample', ['Mounted/note.md'])
    expect(polls).toBe(2)
  })

  it('surfaces an issuance alert while waiting for the token', async () => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    let body = ''
    vi.spyOn(driver, 'long').mockImplementation(async (_label, code) => {
      body = code
      return { token: '', image: '' } as never
    })
    await driver.shareSet('sample', ['Folder: Shared'])
    expect(body).toContain('[role="alert"]')
    expect(body).toContain('Sharing token failed')
  })

  it.each([true, false])(
    'counts completed exchange work, never an aging request, in the outer connect wait (advancing=%s)',
    async (advancing) => {
      vi.useFakeTimers()
      const started = Date.now()
      const cli = {
        evalAwaitPrivate: (code: string) => {
          if (!code.includes('snapshot:syncSnapshot()')) return null
          const elapsed = Date.now() - started
          return {
            result: advancing && elapsed >= 45000 ? { ok: true, value: 'sample-connection' } : null,
            snapshot: {
              connections: [
                {
                  id: 'sample',
                  transfer: { stage: 'Downloading', completed: 0, bytes: 0 },
                  engine: {
                    exchange: {
                      scanProgress: { phase: 'complete', samples: [] as never[] },
                      firstSync: {
                        stages: [
                          {
                            stage: 'transfer',
                            completed: 9000 + (advancing ? Math.floor(elapsed / 1000) : 0),
                            durationMs: elapsed,
                          },
                        ],
                      },
                      active: [
                        { operation: 'POST /v2/commit', startedAt: started, elapsedMs: elapsed },
                      ],
                    },
                  },
                },
              ],
            },
          }
        },
      }
      const capture = vi.spyOn(diagnostics, 'captureSyncFailure').mockReturnValue('sample snapshot')
      const driver = new SyncDriver(() => cli as never)
      try {
        const result = driver.long<string>('connect by token', '', true, 90000, false, true)
        const checked = advancing
          ? expect(result).resolves.toBe('sample-connection')
          : expect(result).rejects.toThrow('Sync startup progress stalled')
        void checked.catch(() => {})
        await vi.advanceTimersByTimeAsync(46000)
        await checked
      } finally {
        capture.mockRestore()
        vi.useRealTimers()
      }
    }
  )

  it('keeps the failed sharing condition in confidential diagnostics without exposing the token', async () => {
    const cli = {
      evalAwaitPrivate: () => ({
        ok: false,
        error: 'sample-secret-token',
        waiting: 'enabled Create token button',
      }),
    }
    const capture = vi.spyOn(diagnostics, 'captureSyncFailure').mockReturnValue('sample snapshot')
    try {
      const driver = new SyncDriver(() => cli as never)
      const error: Error = await driver
        .long<never>('issue sharing token', '', true)
        .catch((error: unknown) => {
          expect(error).toBeInstanceOf(Error)
          return error as Error
        })
      expect(error.message).toContain('waiting for enabled Create token button')
      expect(error.message).not.toContain('sample-secret-token')
    } finally {
      capture.mockRestore()
    }
  })
  it('lets browser waits use the caller budget beyond twenty seconds and names their condition', async () => {
    vi.useFakeTimers()
    const window = { __abeleSyncActionTimeoutMs: 60000 }
    const debug = vi.fn()
    const poll = new Function('app', 'window', 'console', SYNC_PRELUDE + ';return poll')(
      { plugins: { plugins: { abele: { tokenEngines: { ui: {} } } } } },
      window,
      { debug }
    )
    const started = Date.now()
    try {
      const result = expect(
        poll(() => Date.now() - started >= 25000, undefined, 'sharing choices ready')
      ).resolves.toBe(true)
      await vi.advanceTimersByTimeAsync(26000)
      await result
      expect(debug).toHaveBeenCalledWith('[sync wait]', 'sharing choices ready', expect.any(Object))
    } finally {
      vi.useRealTimers()
    }
  })
  it('uses the caller default for both owner connect and share', async () => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    driver.timeoutMs = 150000
    const long = vi.spyOn(driver, 'long').mockResolvedValue('sample')
    await driver.connect('sample-token')
    await driver.share('sample', 'Whole vault')
    expect(long.mock.calls[0][3]).toBe(150000)
    expect(long.mock.calls[1][3]).toBe(150000)
  })
  it('serializes transfer counts and bytes into diagnostics without replacing them with a state label', () => {
    const transfer = {
      stage: 'Downloading',
      completed: 2,
      total: 8,
      totalKnown: true,
      bytes: 1024,
      totalBytes: 4096,
    }
    const app = {
      setting: { activeTab: null as null },
      plugins: {
        plugins: {
          abele: {
            tokenEngines: {
              ui: {
                rows: { value: [{ id: 'sample', status: 'syncing' }] },
                activity: { value: { sample: { transfer } } },
                registry: { records: (): never[] => [] },
                connectionActivity: () => ({ transfer }),
              },
            },
          },
        },
      },
    }
    const snapshot = new Function(
      'app',
      'document',
      'window',
      'performance',
      diagnostics.SYNC_SNAPSHOT + ';return syncSnapshot()'
    )(
      app,
      { querySelectorAll: (): never[] => [] },
      {},
      { timeOrigin: 0, getEntriesByName: (): never[] => [] }
    )
    expect(snapshot.connections[0].statusText).toBe('Downloading · 2 of 8 files · 1 of 4 KB')
    expect(snapshot.connections[0].transfer).toEqual(transfer)
  })
  it('passes a caller timeout to the connect action and includes transfer progress in both waits', async () => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    const long = vi.spyOn(driver, 'long').mockResolvedValue('sample-connection')
    await driver.connect('sample-token', undefined, 150000)
    expect(long.mock.calls[0][3]).toBe(150000)
    expect(long.mock.calls[0][1]).toContain('activity.transfer')
  })
  it('captures a pending long operation before the test timeout can remove its connection', async () => {
    vi.useFakeTimers()
    let finished = false
    const cli = {
      evalAwait: vi.fn((code: string) =>
        code.includes('return true})()')
          ? true
          : code.includes('slowOperation')
            ? null
            : { result: finished ? { ok: true, value: 'done' } : null }
      ),
    }
    const capture = vi.spyOn(diagnostics, 'captureSyncProgress').mockImplementation(() => {})
    const driver = new SyncDriver(() => cli as never)
    try {
      const result = driver.long('large attachment', 'await slowOperation()', false, 600000)
      await vi.advanceTimersByTimeAsync(30500)
      expect(capture).toHaveBeenCalledWith(cli, 'large attachment')
      expect(driver.ended).toBe(false)
      finished = true
      await vi.advanceTimersByTimeAsync(500)
      expect(await result).toBe('done')
    } finally {
      capture.mockRestore()
      vi.useRealTimers()
    }
  })
  it('deletes an engine-written file before Obsidian indexes it', async () => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    let body = ''
    vi.spyOn(driver, 'run').mockImplementation((code) => {
      body = code
      return true as never
    })
    driver.remove(['Shared/remote.md'])
    let exists = true
    const remove = vi.fn(async () => {
      exists = false
    })
    const app = {
      vault: {
        getAbstractFileByPath: (): null => null,
        adapter: { exists: async () => exists, stat: async () => ({ type: 'file' }), remove },
      },
    }
    await new Function('app', `return (async()=>{${body}})()`)(app)
    expect(remove).toHaveBeenCalledWith('Shared/remote.md')
    expect(exists).toBe(false)
  })
  it('rejects a failed explicit sync rather than reporting a later idle observation as success', async () => {
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    vi.spyOn(driver, 'long').mockRejectedValue(new Error('Sync interrupted'))
    const idle = vi.spyOn(driver, 'waitIdle')
    await expect(driver.syncNow()).rejects.toThrow('Sync interrupted')
    expect(idle).not.toHaveBeenCalled()
  })
  it('waits for idle and returns that observation even if a new watcher cycle starts next', async () => {
    // The wait runs in the page now, in the same action as the sync: run what syncNow sends
    // against a connection that goes syncing, idle, syncing again.
    const driver = new SyncDriver(() => {
      throw new Error('No live vault expected')
    })
    const states = ['syncing', 'idle', 'syncing']
    let status = 'syncing'
    const svc = {
      rows: {
        get value() {
          return [{ id: 'sample', status, paused: false, address: 'https://sync.example' }]
        },
      },
      activity: { value: {} },
      connectionActivity: () => ({}),
      sync: async () => {},
    }
    // A new cycle starts the moment the wait is satisfied.
    const poll = async (fn: () => unknown) => {
      for (;;) {
        status = states.shift() ?? status
        if (await fn()) {
          status = 'syncing'
          return true
        }
      }
    }
    vi.spyOn(driver, 'long').mockImplementation(async (_what, body) =>
      new Function('svc', 'poll', `return (async()=>{${body}})()`)(svc, poll)
    )
    const settled = await driver.syncNow()
    expect(settled[0].status).toBe('idle')
    expect(status).toBe('syncing')
  })
})

it('evaluates memory evidence as an expression accepted by the vault CLI', async () => {
  const evalAwait = vi.fn((expression: string) =>
    new Function('window', 'document', 'return (' + expression + ')')(
      { performance: {} },
      { getElementsByTagName: (): never[] => [] }
    )
  )
  const sample = new SyncDriver(() => ({ evalAwait }) as never)
  sample.traceMemory = true
  const debug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  try {
    Reflect.get(sample, 'phaseMemory').call(sample, 'sample case', 'before')
    expect(evalAwait).toHaveBeenCalledOnce()
    expect(debug).toHaveBeenCalledWith(
      '[sync phase memory]',
      expect.objectContaining({
        sample: expect.any(Promise),
      })
    )
    await evalAwait.mock.results[0].value
  } finally {
    debug.mockRestore()
  }
})
