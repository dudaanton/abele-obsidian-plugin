import { Platform } from 'obsidian'
import { EventEmitter } from 'node:events'
import * as fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { build } from 'esbuild'
import { afterEach, expect, it, vi } from 'vitest'
import { installMainRecovery } from '../../src/diagnostics/mainRecovery'
import { bindDesktopRecovery, scheduleHealthSamples } from '../../src/diagnostics/desktopHealth'
import { deviceFiles, incidentWriter } from '../../src/diagnostics/deviceFile'

function fixture(source = installMainRecovery.toString()) {
  vi.useFakeTimers()
  const install = runInNewContext('(' + source + ')', {
    Date,
  }) as typeof installMainRecovery
  const clock = { setTimeout, clearTimeout, now: () => performance.now() }
  const app = new EventEmitter()
  const record = vi.fn()
  function window(id: number) {
    const contents = Object.assign(new EventEmitter(), {
      id,
      isCrashed: vi.fn(() => true),
      isDestroyed: vi.fn(() => false),
      isLoading: vi.fn(() => false),
      reload: vi.fn(),
    })
    const win = new EventEmitter()
    const register = () => install(app, contents, win, record, clock)
    const die = (reason = 'crashed') =>
      contents.emit('render-process-gone', {}, { reason, exitCode: -5 })
    return { contents, win, register, die }
  }
  return { app, record, window }
}

afterEach(() => vi.useRealTimers())

it('samples above 60 percent every five seconds without duplicating regular samples', () => {
  vi.useFakeTimers()
  const readHeap = vi.fn(() => ({ used: 60, limit: 100 }))
  const sample = vi.fn()
  const stop = scheduleHealthSamples(readHeap, sample)
  vi.advanceTimersByTime(5000)
  expect(sample).toHaveBeenCalledTimes(1)
  readHeap.mockReturnValue({ used: 61, limit: 100 })
  vi.advanceTimersByTime(25000)
  expect(sample).toHaveBeenCalledTimes(6)
  stop()
  vi.advanceTimersByTime(5000)
  expect(sample).toHaveBeenCalledTimes(6)
})

it('omits desktop diagnostics when remote, vm or the native window is unavailable', () => {
  expect(bindDesktopRecovery(() => undefined)).toBeUndefined()
  expect(bindDesktopRecovery(() => ({ require: () => ({}) }))).toBeUndefined()
  const host = { webContents: { fromId: () => undefined } }
  const remote = {
    require: (name: string) => (name === 'vm' ? { runInThisContext: runInNewContext } : host),
    getCurrentWebContents: () => ({ id: 1 }),
  }
  expect(bindDesktopRecovery(() => remote)).toBeUndefined()
})

it('releases the current lease and ignores a stale release even after re-registering', () => {
  const { window, app } = fixture()
  const { contents, register, die } = window(1)
  const first = register()
  const second = register()
  first?.()
  expect(contents.listenerCount('render-process-gone')).toBe(1)
  second?.()
  expect(app.listenerCount('child-process-gone')).toBe(0)
  register()
  first?.()
  die()
  vi.advanceTimersByTime(750)
  expect(contents.reload).toHaveBeenCalledTimes(1)
})

it('replaces an older registry and removes the last registry without resetting the budget', () => {
  const { window, app, record } = fixture()
  const first = window(12)
  const second = window(13)
  const key = Symbol.for('abele.desktop-recovery')
  const release = first.register()
  first.die()
  vi.advanceTimersByTime(750)
  expect(record).toHaveBeenCalledWith(expect.objectContaining({ contentsId: 12, exitCode: -5 }))
  const older = Reflect.get(app, key)
  older.version = -1
  const releaseSecond = second.register()
  expect(Reflect.get(app, key)).not.toBe(older)
  expect(first.contents.listenerCount('render-process-gone')).toBe(0)
  release?.()
  releaseSecond?.()
  expect(Reflect.has(app, key)).toBe(false)
  for (let i = 0; i < 3; i++) {
    const unregister = first.register()
    first.die()
    vi.advanceTimersByTime(750)
    unregister?.()
  }
  expect(first.contents.reload).toHaveBeenCalledTimes(3)
})

it('keeps one listener and handles each death once, including after minification', async () => {
  const { outputFiles } = await build({
    entryPoints: ['src/diagnostics/mainRecovery.ts'],
    format: 'cjs',
    target: ['es2022', 'chrome91', 'safari15'],
    bundle: true,
    minify: true,
    write: false,
  })
  const module = { exports: { installMainRecovery } }
  runInNewContext(outputFiles[0].text, { module })
  const { window, app, record } = fixture(module.exports.installMainRecovery.toString())
  const { contents, register, die } = window(1)
  for (let i = 0; i < 20; i++) register()
  expect(contents.listenerCount('render-process-gone')).toBe(1)
  expect(app.listenerCount('child-process-gone')).toBe(1)
  die('clean-exit')
  expect(record).not.toHaveBeenCalled()
  die()
  die()
  vi.advanceTimersByTime(750)
  expect(contents.reload).toHaveBeenCalledTimes(1)
  expect(record).toHaveBeenCalledTimes(1)
  contents.isCrashed.mockReturnValue(false)
  register()
  expect(record.mock.calls.map(([entry]) => entry.kind)).toEqual(['incident', 'recovered'])
})

it('preserves independent rolling budgets across reloads', () => {
  const { window } = fixture()
  const first = window(1)
  const second = window(2)
  second.register()
  for (let i = 0; i < 4; i++) {
    first.contents.isCrashed.mockReturnValue(false)
    first.register()
    first.contents.isCrashed.mockReturnValue(true)
    first.die('oom')
    vi.advanceTimersByTime(750)
  }
  second.die('killed')
  vi.advanceTimersByTime(750)
  expect(first.contents.reload).toHaveBeenCalledTimes(3)
  expect(second.contents.reload).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(600_001)
  first.contents.emit('did-start-loading')
  first.die()
  vi.advanceTimersByTime(750)
  expect(first.contents.reload).toHaveBeenCalledTimes(4)
})

it('stands down on close, quit, disable, destruction and manual reload', () => {
  const { window, app } = fixture()
  const windows = Array.from({ length: 5 }, (_, i) => window(i))
  const releases = windows.map(({ register, die }) => {
    const release = register()
    die()
    return release
  })
  windows[0].win.emit('close', {})
  releases[1]?.()
  windows[2].contents.emit('destroyed')
  windows[3].contents.isLoading.mockReturnValue(true)
  vi.advanceTimersByTime(800)
  for (const { contents } of windows.slice(0, 4)) expect(contents.reload).not.toHaveBeenCalled()
  expect(windows[4].contents.reload).toHaveBeenCalledTimes(1)
  windows[4].contents.emit('did-start-loading')
  windows[4].die()
  app.emit('before-quit', {})
  vi.advanceTimersByTime(800)
  expect(windows[4].contents.reload).toHaveBeenCalledTimes(1)
})

it('recovers after a vetoed quit even if the disk is full, and logs GPU deaths alone', () => {
  const { window, app, record } = fixture()
  const { register, die, contents } = window(1)
  register()
  app.on('before-quit', (event) => {
    event.defaultPrevented = true
  })
  app.emit('before-quit', {})
  app.emit('child-process-gone', {}, { type: 'Utility', reason: 'crashed' })
  app.emit('child-process-gone', {}, { type: 'GPU', reason: 'clean-exit' })
  app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed' })
  expect(record).toHaveBeenCalledTimes(1)
  expect(record).toHaveBeenCalledWith(expect.objectContaining({ reason: 'gpu' }))
  record.mockImplementation(() => {
    throw new Error('ENOSPC')
  })
  die('memory-eviction')
  vi.advanceTimersByTime(750)
  expect(contents.reload).toHaveBeenCalledTimes(1)
})

it('allows recovery when a window vetoes closing during quit', () => {
  const { app, window } = fixture()
  const { register, die, contents, win } = window(1)
  register()
  app.emit('before-quit', {})
  win.on('close', (event) => {
    event.defaultPrevented = true
  })
  win.emit('close', {})
  die()
  vi.advanceTimersByTime(750)
  expect(contents.reload).toHaveBeenCalledTimes(1)
})

it('rotates both device logs and skips an unterminated record on read', async () => {
  const directory = await fs.promises.mkdtemp(join(tmpdir(), 'abele-device-log-'))
  try {
    const files = deviceFiles(fs, directory)
    const incidents = join(directory, 'incidents.jsonl')
    const samples = join(directory, 'samples.jsonl')
    const full = '\n'.repeat(65_536)
    await Promise.all([
      fs.promises.writeFile(incidents, full),
      fs.promises.writeFile(samples, full),
    ])
    const record = { kind: 'incident', at: 1, reason: 'oom' } as const
    // Both writer functions are exercised with real device-style filesystem semantics.
    incidentWriter(fs, directory)(record)
    await files.appendSample({ kind: 'sample', at: 0 })
    await fs.promises.appendFile(incidents, '{"kind":"recovered","at":1}')
    const [oldIncidents, newIncidents, oldSamples, newSamples] = await files.read()
    expect(oldIncidents).toHaveLength(65_536)
    expect(oldSamples).toHaveLength(65_536)
    expect(newIncidents.filter(Boolean)).toEqual([JSON.stringify(record)])
    expect(newSamples.filter(Boolean)).toEqual(['{"kind":"sample","at":0}'])
  } finally {
    await fs.promises.rm(directory, { recursive: true, force: true })
  }
})

it('does not request desktop modules in emulated mobile mode', () => {
  const mobile = Platform.isMobile
  Platform.isMobile = true
  const load = vi.fn()
  try {
    expect(bindDesktopRecovery(load)).toBeUndefined()
    expect(load).not.toHaveBeenCalled()
  } finally {
    Platform.isMobile = mobile
  }
})
