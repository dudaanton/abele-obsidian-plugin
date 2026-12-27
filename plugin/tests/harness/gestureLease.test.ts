import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Module from 'node:module'
import { spawnSync } from 'node:child_process'
import { buildSync } from 'esbuild'
import { stopScrollProfilers } from '../e2e/helpers/stopScrollProfilers.mjs'
import {
  withNativeGesture,
  nativeInputLeaseMode,
  nativeInputProbe,
  nativeInputSource,
  withNativeInput,
} from '../e2e/helpers/nativeInput'

const saved = { ...process.env }
afterEach(() => {
  for (const key of Object.keys(process.env))
    if (key.startsWith('ABELE_GESTURE_LEASE_')) delete process.env[key]
  Object.assign(process.env, saved)
})

it('passes through when no gesture lease is configured', async () => {
  for (const key of Object.keys(process.env))
    if (key.startsWith('ABELE_GESTURE_LEASE_')) delete process.env[key]
  expect(nativeInputLeaseMode()).toBe('whole-file')
  expect(await withNativeGesture(async () => 42)).toBe(42)
})

it('rejects a partially configured lease before running input', async () => {
  process.env.ABELE_GESTURE_LEASE_PYTHON = process.execPath
  expect(() => nativeInputLeaseMode()).toThrow('native gesture lease environment is incomplete')
  let called = false
  await expect(
    withNativeGesture(() => {
      called = true
    })
  ).rejects.toThrow('native gesture lease environment is incomplete')
  expect(called).toBe(false)
})

it('kills the test process if an admitted lease disappears during input', () => {
  const dir = mkdtempSync(join(process.cwd(), 'node_modules/gesture-loss-'))
  const helper = join(dir, 'vanishing-helper.cjs')
  const bundle = join(dir, 'nativeInput.mjs')
  const child = join(dir, 'action.mjs')
  try {
    writeFileSync(
      helper,
      `const readline = require('node:readline');
if (process.argv[2] !== 'gesture-lease-session') process.exit(2);
readline.createInterface({ input: process.stdin }).once('line', line => {
  if (line !== 'acquire') process.exit(2);
  process.stdout.write(JSON.stringify({status:'acquired',max_seconds:15})+'\\n');
  setTimeout(() => process.exit(0), 50);
})`
    )
    buildSync({
      entryPoints: [join(process.cwd(), 'tests/e2e/helpers/nativeInput.ts')],
      outfile: bundle,
      bundle: true,
      platform: 'node',
      format: 'esm',
    })
    writeFileSync(
      child,
      `import { withNativeGesture } from './nativeInput.mjs'
process.on('SIGTERM', () => {})
setInterval(() => {}, 1000)
await withNativeGesture(() => new Promise(() => {}))`
    )
    const started = Date.now()
    const result = spawnSync(process.execPath, [child], {
      cwd: process.cwd(),
      timeout: 5_000,
      killSignal: 'SIGKILL',
      env: {
        ...process.env,
        ABELE_GESTURE_LEASE_PYTHON: process.execPath,
        ABELE_GESTURE_LEASE_HELPER: helper,
        ABELE_GESTURE_LEASE_BATCH: join(dir, 'batch'),
        ABELE_GESTURE_LEASE_FILE: 'tests/e2e/sample.e2e.test.ts',
        ABELE_GESTURE_LEASE_MAX_SECONDS: '15',
      },
    })
    expect(result.signal, String(result.stderr)).toBe('SIGKILL')
    expect(Date.now() - started).toBeLessThan(4_000)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('acquires before input and releases after success and failure', async () => {
  const dir = mkdtempSync(join(process.cwd(), 'node_modules/gesture-lease-'))
  const log = join(dir, 'events')
  const helper = join(dir, 'fake-helper.cjs')
  writeFileSync(
    helper,
    `const fs = require('node:fs');
const readline = require('node:readline');
if (process.argv[2] !== 'gesture-lease-session') process.exit(2);
fs.appendFileSync(${JSON.stringify(log)}, 'spawn\\n');
let held = false;
readline.createInterface({ input: process.stdin }).on('line', line => {
 if (line === 'acquire' && !held) {
   held = true; fs.appendFileSync(${JSON.stringify(log)}, 'acquire\\n');
   process.stdout.write(JSON.stringify({status:'acquired',max_seconds:15})+'\\n');
 } else if (line === 'release' && held) {
   held = false; fs.appendFileSync(${JSON.stringify(log)}, 'release\\n');
   process.stdout.write(JSON.stringify({status:'released'})+'\\n');
 } else process.exit(2);
})`
  )
  Object.assign(process.env, {
    ABELE_GESTURE_LEASE_PYTHON: process.execPath,
    ABELE_GESTURE_LEASE_HELPER: helper,
    ABELE_GESTURE_LEASE_BATCH: join(dir, 'batch'),
    ABELE_GESTURE_LEASE_FILE: 'tests/e2e/sample.e2e.test.ts',
    ABELE_GESTURE_LEASE_MAX_SECONDS: '15',
  })
  try {
    expect(nativeInputLeaseMode()).toBe('gesture')
    expect(
      await withNativeGesture(async () => {
        expect(readFileSync(log, 'utf8')).toBe('spawn\nacquire\n')
        return 7
      })
    ).toBe(7)
    await expect(
      withNativeGesture(async () => {
        throw Error('action failed')
      })
    ).rejects.toThrow('action failed')
    expect(readFileSync(log, 'utf8')).toBe('spawn\nacquire\nrelease\nacquire\nrelease\n')
    const api = {
      sendCommand: async () => {
        expect(readFileSync(log, 'utf8')).toContain(
          'spawn\nacquire\nrelease\nacquire\nrelease\nacquire\n'
        )
      },
    }
    const source = nativeInputSource(
      "(async () => nativeInputCommand(api, 'Input.insertText', { text: 'sample' }))()"
    )
    await new Function('require', 'api', `return ${source}`)(
      Module.createRequire(import.meta.url),
      api
    )
    await expect
      .poll(() => readFileSync(log, 'utf8'))
      .toBe('spawn\nacquire\nrelease\nacquire\nrelease\nacquire\nrelease\n')
    const probe = nativeInputProbe(`(async () => {
      const cdp = (method, params) => debuggerApi.sendCommand(method, params)
      return cdp('Input.insertText', { text: 'sample' })
    })()`)
    const remote = { getCurrentWebContents: () => ({ debugger: api }) }
    const nodeRequire = Module.createRequire(import.meta.url)
    const probeRequire = (id: string) => (id === '@electron/remote' ? remote : nodeRequire(id))
    await new Function('require', `return ${probe}`)(probeRequire)
    await expect
      .poll(() => readFileSync(log, 'utf8'))
      .toBe('spawn\nacquire\nrelease\nacquire\nrelease\nacquire\nrelease\nacquire\nrelease\n')
    let firstStarted!: () => void
    let finishFirst!: () => void
    const started = new Promise<void>((resolve) => (firstStarted = resolve))
    const hold = new Promise<void>((resolve) => (finishFirst = resolve))
    const first = withNativeGesture(async () => {
      firstStarted()
      await hold
    })
    await started
    let secondStarted = false
    const second = withNativeGesture(async () => {
      secondStarted = true
    })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(secondStarted).toBe(false)
    finishFirst()
    await Promise.all([first, second])
    expect(readFileSync(log, 'utf8')).toBe('spawn\n' + 'acquire\nrelease\n'.repeat(6))
    await withNativeInput(async () => {
      const source = nativeInputSource(
        "(async () => nativeInputCommand(api, 'Input.insertText', { text: 'sample' }))()"
      )
      await new Function('require', 'api', `return ${source}`)(
        Module.createRequire(import.meta.url),
        { sendCommand: async () => {} }
      )
    })
    expect(readFileSync(log, 'utf8')).toBe('spawn\n' + 'acquire\nrelease\n'.repeat(7))
    await withNativeInput(async () => {
      const source = nativeInputProbe(`(async () => {
        const cdp = (method, params) => debuggerApi.sendCommand(method, params)
        return cdp('Input.insertText', { text: 'sample' })
      })()`)
      await new Function('require', `return ${source}`)(probeRequire)
      expect(() => nativeInputSource('api.sendCommand(method, params)')).not.toThrow()
    })
    expect(readFileSync(log, 'utf8')).toBe('spawn\n' + 'acquire\nrelease\n'.repeat(8))
    await withNativeInput(async () => {
      // Some control probes provide their own bounded CDP port rather than nativeInputCommand.
      const source = nativeInputSource('api.sendCommand(method, params)')
      expect(source).toContain('/watch/')
      expect(
        await new Function('require', 'api', 'method', 'params', `return ${source}`)(
          Module.createRequire(import.meta.url),
          { sendCommand: async () => 11 },
          'Input.insertText',
          { text: 'sample' }
        )
      ).toBe(11)
    })
    expect(readFileSync(log, 'utf8')).toBe('spawn\n' + 'acquire\nrelease\n'.repeat(9))
    const pure = "document.querySelector('.sample')?.click()"
    expect(nativeInputSource(pure)).toBe(pure)
    expect(readFileSync(log, 'utf8')).toBe('spawn\n' + 'acquire\nrelease\n'.repeat(9))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('rejects a direct native command in a scoped renderer script', () => {
  Object.assign(process.env, {
    ABELE_GESTURE_LEASE_PYTHON: process.execPath,
    ABELE_GESTURE_LEASE_HELPER: 'sample-helper',
    ABELE_GESTURE_LEASE_BATCH: 'sample-batch',
    ABELE_GESTURE_LEASE_FILE: 'tests/e2e/sample.e2e.test.ts',
    ABELE_GESTURE_LEASE_MAX_SECONDS: '15',
  })
  const direct = ['api.sendCommand(', "'Input.dispatchMouseEvent'", ', {})'].join('')
  expect(() => nativeInputSource(direct)).toThrow('native input outside helper')
  expect(() => nativeInputSource('api.sendCommand(method, {})')).toThrow(
    'native input outside helper'
  )
  expect(() => nativeInputSource("web.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 })")).toThrow(
    'native input outside helper'
  )
  expect(nativeInputSource("api.sendCommand('Page.captureScreenshot', {})")).toContain(
    'Page.captureScreenshot'
  )
})

it('allows profiler cleanup in a scoped renderer script', () => {
  Object.assign(process.env, {
    ABELE_GESTURE_LEASE_PYTHON: process.execPath,
    ABELE_GESTURE_LEASE_HELPER: 'sample-helper',
    ABELE_GESTURE_LEASE_BATCH: 'sample-batch',
    ABELE_GESTURE_LEASE_FILE: 'tests/e2e/sample.e2e.test.ts',
    ABELE_GESTURE_LEASE_MAX_SECONDS: '15',
  })
  const source = `(async () => {
    const debuggerApi = require('@electron/remote').getCurrentWebContents().debugger;
    return (${stopScrollProfilers.toString()})(debuggerApi, false);
  })()`
  expect(() => nativeInputSource(source)).not.toThrow()
})
