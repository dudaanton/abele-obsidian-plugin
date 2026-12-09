// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { createServer } from 'node:http'
import { once, EventEmitter } from 'node:events'
import { gzipSync } from 'node:zlib'
import { runInNewContext } from 'node:vm'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { planVault, contentChunk, shapes } from '../scale/generate.mjs'
import {
  compareInventory,
  budgets,
  pauseMetrics,
  noticeDetails,
  startupTiming,
  expectedSet,
  comparePeer,
  markdown,
  compareReports,
  attributePauseRequests,
} from '../scale/oracles.mjs'
import { WireProxy } from '../scale/proxy.mjs'
import { RealVault } from '../scale/run.mjs'

describe('scale harness independent guarantees', () => {
  for (const active of [0, 1]) {
    it(`stops request-boundary waits on a fatal state with ${active} active requests`, async () => {
      const vault = new RealVault({ vaults: ['/sample-vault'] }, '/sample-vault')
      const snapshot = { rows: [{ status: 'error' }], engines: [{ lastError: 'sample conflict' }] }
      vault.snapshot = async () => snapshot
      await expect(
        vault.inFlight(
          { active: new Set(Array.from({ length: active }, (_, i) => i)) },
          'request',
          500
        )
      ).rejects.toMatchObject({ scaleFatalSnapshot: snapshot, scaleFatalDevice: 0 })
    })
  }

  it('records the pause invocation time separately from the controller observation boundary', async () => {
    const vault = new RealVault({}, '/sample-vault')
    const window = {},
      calls = []
    const app = {
      plugins: {
        plugins: {
          abele: {
            tokenEngines: {
              ui: {
                rows: { value: [{ id: 'sample' }] },
                pause: async (...args) => {
                  calls.push(args)
                },
              },
            },
          },
        },
      },
    }
    vault.evaluate = async (body) =>
      runInNewContext(`(async()=>{${body}})()`, { app, window, Date: { now: () => 42 } })
    expect(await vault.paused(true)).toBe(42)
    expect(calls).toEqual([['sample', true]])
    expect(window.__scaleCaptureCallers).toBe(true)
  })
  it('does not call an un-timestamped paused cancellation zero latency', () => {
    const measured = pauseMetrics(
      [{ event: 'start', id: 1, at: 900 }],
      1000,
      new Set([1]),
      new Set(),
      3500
    )
    expect(measured.pauseLatencyMs).toBeUndefined()
    expect(measured.pauseClosedWithoutTimestamp).toBe(1)
    expect(budgets(measured).find((row) => row.name === 'pause latency').status).toBe('FAIL')
    const timed = pauseMetrics(
      [
        { event: 'start', id: 1, at: 900 },
        { event: 'close', id: 1, at: 1100, completed: false },
      ],
      1000,
      new Set([1]),
      new Set(),
      3500
    )
    expect(timed.pauseLatencyMs).toBe(100)
    const later = pauseMetrics(
      [{ event: 'start', id: 2, at: 1050, method: 'GET', route: '/v2/changes' }],
      1000,
      new Set(),
      new Set([2]),
      3500
    )
    expect(later.pauseInFlight).toBe(1)
    expect(later.pauseLatencyMs).toBe(2500)
  })
  it('matches each pause request to its nearest preceding caller once, without guessing missing callers', () => {
    const starts = [110, 210, 220].map((at) => ({
      device: '0',
      method: 'GET',
      route: '/v2/changes',
      at,
      component: null,
    }))
    attributePauseRequests(
      starts,
      [100, 200].map((at) => ({
        device: '0',
        method: 'GET',
        route: '/v2/changes',
        at,
        stack: `sample-${at}`,
      }))
    )
    expect(starts.map((row) => row.callerStack ?? null)).toEqual(['sample-100', 'sample-200', null])
  })
  it('compares clocks explicitly and leaves missing baseline product timing unknown', () => {
    const rows = compareReports(
      { restartRequestMs: 5200, budgets: [{ name: 'notices', value: 5, status: 'FAIL' }] },
      {
        startupClock: 'plugin-load',
        restartRequestMs: 5100,
        restartPluginRequestMs: 100,
        budgets: [{ name: 'notices', value: 0, status: 'PASS' }],
      }
    )
    expect(rows.find((row) => row.metric === 'First request from plugin load (ms)')).toMatchObject({
      master: null,
      candidate: 100,
    })
    expect(rows.find((row) => row.metric === 'First request from app launch (ms)')).toMatchObject({
      master: 5200,
      candidate: 5100,
    })
    expect(rows.find((row) => row.metric === 'notices')).toMatchObject({
      master: '5 (FAIL)',
      candidate: '0 (PASS)',
    })
  })
  it('budgets restart from product onload while retaining launch timing', () => {
    const timing = startupTiming(1000, 6200, [{ event: 'plugin-load', at: 6000 }], 6500)
    expect(timing).toMatchObject({
      launchToFirstRequestMs: 5200,
      pluginLoadToFirstRequestMs: 200,
      pluginLoadToIdleMs: 500,
    })
    expect(
      budgets({
        restartRequestMs: 5200,
        restartIdleMs: 5500,
        restartPluginRequestMs: 200,
        restartPluginIdleMs: 500,
        startupClock: 'plugin-load',
      }).find((r) => r.name === 'restart first request').status
    ).toBe('PASS')
    expect(
      budgets({ restartRequestMs: 200, startupClock: 'plugin-load' }).find(
        (r) => r.name === 'restart first request'
      ).status
    ).toBe('FAIL')
  })
  it('observes the existing product performance mark without wrapping product onload', async () => {
    const evidence = [],
      registrations = [],
      debugCalls = []
    const window = {}
    const console = { debug: (...args) => debugCalls.push(args) }
    const source = await readFile(new URL('../scale/observer.cjs', import.meta.url), 'utf8')
    const module = { exports: null }
    runInNewContext(source, {
      module,
      performance: { timeOrigin: 1000 },
      console,
      window,
      setInterval: () => 0,
      clearInterval: () => {},
      URL,
      Error,
      require: (name) =>
        name === '@electron/remote'
          ? {
              getCurrentWebContents: () => ({ id: 7 }),
              require: () => ({ openEvidencePort: () => 'sample-evidence' }),
            }
          : name === 'electron'
            ? {
                ipcRenderer: {
                  send: (_channel, line) => evidence.push(JSON.parse(line)),
                  invoke: async () => true,
                },
              }
            : name === '/sample/reindex.cjs'
              ? { observeRebuild: () => {}, observeHashes: () => () => {} }
              : name === 'obsidian'
                ? {
                    Plugin: class {
                      app = { vault: { adapter: { getBasePath: () => '/sample' } } }
                      register() {}
                    },
                  }
                : name === '/sample/absolute-writes.cjs'
                  ? { configureModules() {}, observeWrites: () => () => {} }
                  : name === 'fs'
                    ? {
                        existsSync: () => false,
                        readFileSync: () =>
                          JSON.stringify({
                            device: '0',
                            evidence: 'sample',
                            writeObserver: '/sample/absolute-writes.cjs',
                            reindexObserver: '/sample/reindex.cjs',
                          }),
                        appendFileSync: (_path, value) => evidence.push(JSON.parse(value)),
                      }
                    : { join: (...parts) => parts.join('/') },
      document: { body: {}, querySelectorAll: () => [] },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
      PerformanceObserver: class {
        constructor(callback) {
          this.callback = callback
        }
        observe(options) {
          registrations.push(options)
          if (options.type === 'mark')
            this.callback({
              getEntries: () => [
                { name: 'abele:onload-start', startTime: 250 },
                { name: 'unrelated', startTime: 300 },
              ],
            })
        }
        disconnect() {}
      },
    })
    await new module.exports().onload()
    expect(evidence.filter((row) => row.event === 'plugin-load')).toMatchObject([
      { at: 1250, device: '0', source: 'abele:onload-start' },
    ])
    expect(registrations).toContainEqual({ type: 'mark', buffered: true })
    console.debug('[abele-sync] GET http://127.0.0.1:1234/v2/changes')
    expect(evidence.filter((row) => row.event === 'request-caller')).toHaveLength(0)
    window.__scaleCaptureCallers = true
    console.debug('[abele-sync] GET http://127.0.0.1:1234/v2/changes?key=sample-secret')
    expect(evidence.filter((row) => row.event === 'request-caller')).toMatchObject([
      { method: 'GET', route: '/v2/changes', stack: expect.any(String) },
    ])
    expect(debugCalls).toHaveLength(2)
    expect(JSON.stringify(evidence)).not.toContain('sample-secret')
  })
  it('reads configured policy and exact refusals from the primary UI', async () => {
    const vault = new RealVault({}, '/sample-vault')
    const app = {
      vault: {
        configDir: '.prefs',
        adapter: { exists: async () => true, read: async () => 'Private/' },
      },
      plugins: {
        plugins: {
          abele: {
            tokenEngines: {
              ui: {
                registry: { records: () => [{ selective: { excludedFolders: ['Private'] } }] },
                activity: {
                  value: {
                    sample: {
                      refused: [{ path: 'Notes/case.md', reason: 'Case collision' }],
                      events: [
                        {
                          at: 42,
                          text: 'scan: held Notes/case.md: Notes/Case.md is synced under the same name but for case; rename one of them to sync both',
                        },
                      ],
                    },
                  },
                },
              },
            },
          },
        },
      },
    }
    vault.evaluate = async (body) => runInNewContext(`(async()=>{${body}})()`, { app })
    expect(await vault.policy()).toMatchObject({
      configDir: '.prefs',
      ignoreText: 'Private/',
      selective: { excludedFolders: ['Private'] },
    })
    expect(await vault.refusals()).toMatchObject([
      { path: 'Notes/case.md', source: 'status' },
      { path: 'Notes/case.md', source: 'log', at: 42 },
    ])
  })
  it('captures notice text even when the DOM fills an initially empty notice later', async () => {
    const evidence = []
    const node = { textContent: '' }
    let observe
    const source = await readFile(new URL('../scale/observer.cjs', import.meta.url), 'utf8')
    const module = { exports: null }
    runInNewContext(source, {
      module,
      setInterval: () => 0,
      clearInterval: () => {},
      require: (name) =>
        name === '@electron/remote'
          ? {
              getCurrentWebContents: () => ({ id: 7 }),
              require: () => ({ openEvidencePort: () => 'sample-evidence' }),
            }
          : name === 'electron'
            ? {
                ipcRenderer: {
                  send: (_channel, line) => evidence.push(JSON.parse(line)),
                  invoke: async () => true,
                },
              }
            : name === '/sample/reindex.cjs'
              ? { observeRebuild: () => {}, observeHashes: () => () => {} }
              : name === 'obsidian'
                ? {
                    Plugin: class {
                      app = { vault: { adapter: { getBasePath: () => '/sample' } } }
                      register() {}
                    },
                  }
                : name === '/sample/absolute-writes.cjs'
                  ? { configureModules() {}, observeWrites: () => () => {} }
                  : name === 'fs'
                    ? {
                        existsSync: () => false,
                        readFileSync: () =>
                          JSON.stringify({
                            device: '0',
                            evidence: 'sample',
                            writeObserver: '/sample/absolute-writes.cjs',
                            reindexObserver: '/sample/reindex.cjs',
                          }),
                        appendFileSync: (_path, value) => evidence.push(JSON.parse(value)),
                      }
                    : { join: (...parts) => parts.join('/') },
      document: { body: {}, querySelectorAll: () => [node] },
      MutationObserver: class {
        constructor(callback) {
          observe = callback
        }
        observe() {}
        disconnect() {}
      },
      PerformanceObserver: class {
        observe() {}
        disconnect() {}
      },
    })
    await new module.exports().onload()
    node.textContent = 'Sample notice'
    observe()
    expect(evidence.filter((row) => row.event === 'notice')).toMatchObject([
      { text: 'Sample notice', device: '0' },
    ])
  })
  it('retains notice text, time and phase, including unavailable legacy text', () => {
    const details = noticeDetails(
      [
        { event: 'notice', at: 15, text: 'Sample warning' },
        { event: 'notice', at: 25 },
      ],
      [
        { name: 'pull', at: 10 },
        { name: 'pause', at: 20 },
      ]
    )
    expect(details[0]).toMatchObject({ text: 'Sample warning', at: 15, phase: 'pull' })
    expect(details[1]).toMatchObject({ text: null, phase: 'pause' })
    expect(markdown({ budgets: [], noticeDetails: details })).toContain('Sample warning')
  })
  it('splits pause traffic by endpoint and click-relative time without inventing a caller', () => {
    const result = pauseMetrics(
      [
        { event: 'start', id: 2, at: 1100, method: 'GET', route: '/v2/changes' },
        {
          event: 'start',
          id: 3,
          at: 2200,
          method: 'POST',
          route: '/v2/commit',
          contentCommit: true,
          component: 'sample',
        },
      ],
      1000,
      new Set(),
      new Set(),
      2500
    )
    expect(result.pauseRequests.map((r) => [r.afterPauseMs, r.kind, r.component])).toEqual([
      [100, 'metadata', null],
      [1200, 'content commit', 'sample'],
    ])
    expect(result.pauseByEndpoint.map((r) => r.count)).toEqual([1, 1])
  })
  it('keeps startup components unknown when no sync-start marker exists', () => {
    expect(startupTiming(1000, 6200, [{ event: 'renderer-start', at: 2000 }])).toMatchObject({
      launchToFirstRequestMs: 5200,
      pluginLoadToSyncStartMs: null,
      syncStartToFirstRequestMs: null,
    })
    expect(
      startupTiming(1000, 6200, [
        { event: 'renderer-start', at: 2000 },
        { event: 'sync-start', at: 3000 },
      ])
    ).toMatchObject({ pluginLoadToSyncStartMs: null, syncStartToFirstRequestMs: 3200 })
    expect(
      startupTiming(1000, 6200, [
        { event: 'plugin-load', at: 2000 },
        { event: 'sync-start', at: 3000 },
      ])
    ).toMatchObject({ pluginLoadToSyncStartMs: 1000, syncStartToFirstRequestMs: 3200 })
  })
  it('derives exclusions from settings and requires exact visible case refusals', () => {
    const files = [
      'Scope/Notes/Case.md',
      'Scope/Notes/case.md',
      'Scope/Private/a.md',
      'Scope/.prefs/a.json',
    ].map((path) => ({ path, sha: 'aa', size: 2 }))
    const set = expectedSet(files, {
      configDir: '.prefs',
      selective: { excludedFolders: ['Scope/Private'] },
    })
    expect(set.excluded.map((f) => f.path)).toEqual(['Scope/Private/a.md', 'Scope/.prefs/a.json'])
    expect(
      expectedSet(files, { configDir: '.prefs', selective: { excludedFolders: [] } }).synced
    ).toHaveLength(3)
    expect(comparePeer(set, [files[0]], [])).toEqual([{ path: files[1].path, kind: 'missing' }])
    expect(
      comparePeer(set, [files[0]], [{ path: files[0].path, reason: 'Case collision' }])
    ).toHaveLength(1)
    expect(
      comparePeer(set, [files[0]], [{ path: files[1].path, reason: 'Case collision' }])
    ).toEqual([])
    expect(
      comparePeer(set, [files[0], files[2]], [{ path: files[1].path, reason: 'Case collision' }])
    ).toContainEqual({ path: files[2].path, kind: 'extra' })
  })
  it('accepts a framed CLI reply even while a descendant keeps its output pipe open', async () => {
    // Model inherited pipes by never emitting close. Drive stdout and the direct
    // child's exit separately: process startup speed is not this guarantee.
    const source = await readFile(
      join(process.cwd(), 'tests/e2e/helpers/obsidianEvalProcess.mjs'),
      'utf8'
    )
    const pipe = () => Object.assign(new EventEmitter(), { setEncoding: vi.fn(), destroy: vi.fn() })
    const child = Object.assign(new EventEmitter(), {
      pid: 12345,
      exitCode: null,
      signalCode: null as string | null,
      stdout: pipe(),
      stderr: pipe(),
      kill: vi.fn((_signal: string) => true),
    })
    const exit = vi.fn()
    const output: string[] = []
    const write = (value: string, done: () => void) => {
      output.push(value)
      done()
    }
    const spawn = vi.fn(() => child)
    const frame = JSON.stringify({ __abeleReply: 'sample-nonce', hasValue: true, value: true })
    vi.useFakeTimers()
    try {
      runInNewContext(source.replace("import { spawn } from 'node:child_process'", ''), {
        spawn,
        setTimeout,
        clearTimeout,
        Date,
        process: {
          argv: ['node', 'proxy', 'sample-cli', 'sample-nonce', String(Date.now() + 12000)],
          stdout: { write },
          stderr: { write },
          exit,
        },
      })
      child.stdout.emit('data', '=> ' + frame)
      expect(exit).not.toHaveBeenCalled() // An incomplete frame is not an answer.
      child.stdout.emit('data', '\n')
      expect(child.kill).toHaveBeenCalledWith('SIGKILL')
      expect(exit).not.toHaveBeenCalled() // Reap the direct child before returning.
      child.signalCode = 'SIGKILL'
      child.emit('exit', null, 'SIGKILL')
      // No pipe close event: the inherited writer still owns both descriptors.
      expect(exit).toHaveBeenCalledExactlyOnceWith(0)
      expect(output.join('')).toBe('=> ' + frame + '\n')
      expect(child.stdout.destroy).toHaveBeenCalledOnce()
      expect(child.stderr.destroy).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
  it('requires server verification to finish before byte equality can pass', () => {
    expect(
      budgets({ verifiedFiles: 1000, mismatches: [] }).find((row) => row.name === 'byte equality')
        .status
    ).toBe('FAIL')
  })
  it('reports a device error promptly instead of waiting for an idle timeout', async () => {
    const vault = new RealVault({}, '/sample-vault')
    vault.snapshot = async () => ({ rows: [{ status: 'error' }], engines: [] })
    await expect(vault.idle(5)).rejects.toThrow('Vault entered an error state')
  })
  it('retains the fatal engine reason in the private device snapshot', async () => {
    const vault = new RealVault({}, '/sample-vault')
    const app = {
      plugins: {
        plugins: {
          abele: {
            tokenEngines: {
              ui: {
                rows: { value: [{ id: 'sample', status: 'error', paused: false }] },
                activity: { value: {} },
              },
              live: new Map([
                [
                  'sample',
                  {
                    engine: {
                      status: {
                        state: 'error',
                        lastSyncAt: null,
                        lastError: 'Sample directory recovery failed',
                      },
                    },
                  },
                ],
              ]),
            },
          },
        },
      },
    }
    vault.evaluate = async (body) => runInNewContext(`(async()=>{${body}})()`, { app, window: {} })
    expect((await vault.snapshot()).engines[0]).toMatchObject({
      state: 'error',
      lastSyncAt: null,
      lastError: 'Sample directory recovery failed',
    })
  })
  it('retains a visible fatal reason after the engine clears its transient error', async () => {
    const vault = new RealVault({}, '/sample-vault')
    const app = {
      plugins: {
        plugins: {
          abele: {
            tokenEngines: {
              ui: {
                rows: { value: [{ id: 'sample', status: 'error', paused: false }] },
                activity: {
                  value: {
                    sample: {
                      error: 'Sample local recovery failed',
                      failure: { code: 'local-placement', reason: 'Sample local recovery failed' },
                    },
                  },
                },
              },
              live: new Map([
                [
                  'sample',
                  { engine: { status: { state: 'paused', lastSyncAt: null, lastError: null } } },
                ],
              ]),
            },
          },
        },
      },
    }
    vault.evaluate = async (body) => runInNewContext(`(async()=>{${body}})()`, { app, window: {} })
    const snapshot = await vault.snapshot()
    expect(snapshot.engines[0].lastError).toBe(null)
    expect(snapshot.activity[0]).toMatchObject({
      error: 'Sample local recovery failed',
      failure: { code: 'local-placement', reason: 'Sample local recovery failed' },
    })
  })
  it('cuts a content batch after the server applied it and before its acknowledgement reaches the client', async () => {
    let applied = false
    const upstream = createServer(async (req, res) => {
      for await (const _ of req) {
        /* drain metadata */
      }
      applied = true
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          results: [{ status: 'applied', version_id: 'sample-version', sha: 'c'.repeat(64) }],
        })
      )
    })
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
    const address = upstream.address()
    if (!address || typeof address === 'string') throw new Error('Expected TCP fixture')
    const proxy = new WireProxy(`http://127.0.0.1:${address.port}`, 'sample-device')
    const url = await proxy.start()
    proxy.breakpoint = 'batch'
    const hit = new Promise((resolve) =>
      proxy.on('wire', (event) => {
        if (event.event === 'trigger') resolve(true)
      })
    )
    const transfer = globalThis
      .fetch(url + '/v2/commit', {
        method: 'POST',
        body: JSON.stringify({ ops: [{ sha: 'c'.repeat(64) }] }),
      })
      .then((r) => r.text())
      .catch(() => null)
    try {
      await hit
      expect(applied).toBe(true)
    } finally {
      proxy.release()
      await proxy.close()
      await transfer
      upstream.closeAllConnections()
      await new Promise<void>((resolve) => upstream.close(() => resolve()))
      expect(
        proxy.events.some((event) => event.event === 'close' && event.completed === true)
      ).toBe(true)
    }
  })
  it('fences a late failure from the job that a plugin reload retired', async () => {
    let reject!: (reason: Error) => void
    const pending = new Promise<void>((_resolve, fail) => {
      reject = fail
    })
    const window = {}
    const app = {
      plugins: {
        plugins: {
          abele: {
            tokenEngines: { ui: { rows: { value: [{ id: 'sample' }] }, sync: () => pending } },
          },
        },
      },
    }
    const vault = new RealVault({}, '/sample-vault')
    vault.evaluate = async (body) => runInNewContext(`(async()=>{${body}})()`, { app, window })
    await vault.sync()
    await vault.invalidateJob()
    reject(new Error('sample interrupted action'))
    await new Promise((resolve) => setImmediate(resolve))
    expect(window.__scaleJob).toBe(null)
  })
  it('does not report an unfinished paused request as zero stop latency', () => {
    const measured = pauseMetrics(
      [{ event: 'start', id: 1, at: 900 }],
      1000,
      new Set([1]),
      new Set([1]),
      3500
    )
    expect(measured.pauseLatencyMs).toBe(2500)
    expect(measured.pauseNewRequests).toBe(0)
    expect(measured.pauseInFlight).toBe(1)
    expect(budgets(measured).find((row) => row.name === 'pause latency').status).toBe('FAIL')
  })
  it('keeps only a few very large attachments in the full shape without generating its data', () => {
    const plan = planVault({ ...shapes.scale, seed: 42 })
    expect(plan.filter((file) => file.size > 100 * 1024 ** 2)).toHaveLength(3)
    expect(Math.max(...plan.map((file) => file.size))).toBeLessThanOrEqual(256 * 1024 ** 2)
    expect(plan.reduce((sum, file) => sum + file.size, 0)).toBe(shapes.scale.bytes)
  })
  it('reproduces exact count and bytes with a large attachment tail', () => {
    const a = planVault({ seed: 42, files: 1000, bytes: 200 * 1024 ** 2 })
    expect(a).toEqual(planVault({ seed: 42, files: 1000, bytes: 200 * 1024 ** 2 }))
    expect(a).toHaveLength(1000)
    expect(a.reduce((sum, file) => sum + file.size, 0)).toBe(200 * 1024 ** 2)
    expect(a.filter((file) => file.path.endsWith('.md')).length).toBeGreaterThan(850)
    expect(Math.max(...a.map((file) => file.size))).toBeGreaterThan(100 * 1024 ** 2)
    expect(new Set(a.map((file) => file.path)).size).toBe(a.length)
    expect(
      new Set(a.map((file) => file.path.slice(0, file.path.lastIndexOf('/')))).size
    ).toBeLessThan(150)
    expect(
      a.some((file) =>
        a.some(
          (other) =>
            file.path !== other.path && file.path.toLowerCase() === other.path.toLowerCase()
        )
      )
    ).toBe(true)
    expect(contentChunk(42, 1, 0)).toEqual(contentChunk(42, 1, 0))
    expect(contentChunk(42, 1, 0)).not.toEqual(contentChunk(43, 1, 0))
  })
  it('detects missing, extra and corrupt bytes independently of matching sizes', () => {
    const expected = [
      { path: 'a.md', size: 2, sha: 'aa' },
      { path: 'b.md', size: 2, sha: 'bb' },
    ]
    expect(
      compareInventory(expected, [
        { path: 'a.md', size: 2, sha: 'cc' },
        { path: 'c.md', size: 2, sha: 'bb' },
      ])
        .map((x) => x.kind)
        .sort()
    ).toEqual(['extra', 'missing', 'sha'])
  })
  it('never passes a missing observation or an untriggered interruption', () => {
    const result = budgets({ interruptions: [], mismatches: [], ownDownloads: 0 })
    expect(result.find((row) => row.name === 'restart first request').status).toBe('FAIL')
    expect(result.find((row) => row.name === 'interruptions').status).toBe('FAIL')
    expect(result.find((row) => row.name === 'byte equality').status).toBe('FAIL')
  })
  it('uses strict timing boundaries', () => {
    const result = budgets({
      verifiedFiles: 1000,
      mismatches: [],
      ownDownloads: 0,
      notices: 0,
      restartRequestMs: 5000,
      restartIdleMs: 60000,
      resumeUploadMs: 30000,
      pauseLatencyMs: 2000,
      pauseNewRequests: 0,
      interruptions: Array.from({ length: 6 }, (_, i) => ({ kind: String(i), triggered: true })),
    })
    expect(
      result
        .filter(
          (row) =>
            row.name.includes('restart') ||
            row.name === 'resume upload' ||
            row.name === 'pause latency'
        )
        .every((row) => row.status === 'FAIL')
    ).toBe(true)
  })
  it('observes owned content outside the plugin and omits secrets from its trace', async () => {
    const digest = 'a'.repeat(64)
    const upstream = createServer(async (req, res) => {
      for await (const _ of req) {
        /* drain upload metadata */
      }
      res.setHeader('content-type', 'application/json')
      if (req.url === '/v2/commit') {
        res.setHeader('content-encoding', 'gzip')
        res.end(gzipSync(JSON.stringify({ results: [{ version_id: 'v1', sha: digest }] })))
      } else res.end('content')
    })
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
    const address = upstream.address()
    if (!address || typeof address === 'string') throw new Error('Expected TCP fixture')
    const proxy = new WireProxy(`http://127.0.0.1:${address.port}`, 'sample-device')
    const url = await proxy.start()
    try {
      // A legitimate remote download must not become an own-download retroactively.
      await (await globalThis.fetch(url + '/v2/files/f1/content?version_id=v1')).text()
      await (
        await globalThis.fetch(url + '/v2/commit', {
          method: 'POST',
          headers: { authorization: 'Bearer sample-secret' },
          body: JSON.stringify({ ops: [{ sha: digest }] }),
        })
      ).text()
      expect(proxy.ownDownloads()).toBe(0)
      await (
        await globalThis.fetch(url + '/v2/files/f1/content?version_id=v1&key=sample-secret')
      ).text()
      expect(proxy.ownDownloads()).toBe(1)
      expect(proxy.unresolvedDownloads()).toBe(0)
      expect(JSON.stringify(proxy.events)).not.toContain('sample-secret')
      await (await globalThis.fetch(url + '/v2/files/f1/content?version_id=unknown')).text()
      expect(proxy.unresolvedDownloads()).toBe(1)
      proxy.drop()
      await expect(globalThis.fetch(url + '/v2/manifest')).rejects.toThrow()
    } finally {
      await proxy.close()
      upstream.closeAllConnections()
      await new Promise<void>((resolve) => upstream.close(() => resolve()))
    }
  })
  it('interrupts a large file inside a bounded multipart chunk', async () => {
    const upstream = createServer(async (req, res) => {
      for await (const _ of req) {
        /* drain synthetic bytes */
      }
      res.end('ok')
    })
    upstream.listen(0, '127.0.0.1')
    await once(upstream, 'listening')
    const address = upstream.address()
    if (!address || typeof address === 'string') throw new Error('Expected TCP fixture')
    const proxy = new WireProxy(`http://127.0.0.1:${address.port}`, 'sample-device')
    const url = await proxy.start()
    proxy.breakpoint = 'large-upload'
    proxy.breakpointSha = 'b'.repeat(64)
    let timer
    const hit = new Promise((resolve) => {
      proxy.on('wire', (event) => {
        if (event.event === 'trigger') resolve(true)
      })
      timer = setTimeout(() => resolve(false), 1000)
    })
    const transfer = globalThis
      .fetch(`${url}/v2/uploads/${proxy.breakpointSha}/sample-upload/0`, {
        method: 'PUT',
        body: Buffer.alloc(256 * 1024),
      })
      .then((r) => r.text())
      .catch(() => null)
    try {
      expect(await hit).toBe(true)
    } finally {
      clearTimeout(timer)
      await proxy.close()
      await transfer
      expect(
        proxy.events.some((event) => event.event === 'close' && event.completed === false)
      ).toBe(true)
      upstream.closeAllConnections()
      await new Promise<void>((resolve) => upstream.close(() => resolve()))
    }
  })
})

it('holds even a small upload body until the rebuild click releases it', async () => {
  let received = 0
  const upstream = createServer((req, res) => {
    req.on('data', (chunk) => {
      received += chunk.length
    })
    req.on('end', () => res.end('ok'))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const address = upstream.address() as any
  const proxy = new WireProxy(`http://127.0.0.1:${address.port}`, '0')
  const url = await proxy.start()
  proxy.breakpoint = 'reindex-upload'
  const started = once(proxy, 'wire')
  const transfer = globalThis.fetch(url + '/v2/uploads/' + 'a'.repeat(64) + '/sample/0', {
    method: 'PUT',
    body: 'data',
  })
  try {
    await started
    expect(
      proxy.events.some((row) => row.event === 'trigger' && row.kind === 'reindex-upload')
    ).toBe(true)
    expect(received).toBe(0)
    proxy.release()
    expect(await (await transfer).text()).toBe('ok')
    expect(received).toBe(4)
  } finally {
    proxy.release()
    await transfer.catch(() => {})
    await proxy.close()
    upstream.closeAllConnections()
    await new Promise<void>((resolve) => upstream.close(() => resolve()))
  }
})
