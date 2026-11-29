import { afterEach, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Module from 'node:module'
import { withNativeGesture, nativeInputProbe, nativeInputSource } from '../e2e/helpers/nativeInput'

const saved = { ...process.env }
afterEach(() => {
  for (const key of Object.keys(process.env))
    if (key.startsWith('ABELE_GESTURE_LEASE_')) delete process.env[key]
  Object.assign(process.env, saved)
})

it('passes through when no gesture lease is configured', async () => {
  expect(await withNativeGesture(async () => 42)).toBe(42)
})

it('acquires before input and releases after success and failure', async () => {
  const dir = mkdtempSync(join(process.cwd(), 'node_modules/gesture-lease-'))
  const log = join(dir, 'events')
  const helper = join(dir, 'fake-helper.cjs')
  writeFileSync(
    helper,
    `const fs = require('fs'); fs.appendFileSync(${JSON.stringify(log)}, 'acquire\\n');
process.stdout.write(JSON.stringify({status:'acquired',max_seconds:15})+'\\n');
process.stdin.on('data', data => { if(data.toString() !== 'release\\n') process.exit(2);
 fs.appendFileSync(${JSON.stringify(log)}, 'release\\n'); process.exit(0) })`
  )
  Object.assign(process.env, {
    ABELE_GESTURE_LEASE_PYTHON: process.execPath,
    ABELE_GESTURE_LEASE_HELPER: helper,
    ABELE_GESTURE_LEASE_BATCH: join(dir, 'batch'),
    ABELE_GESTURE_LEASE_FILE: 'tests/e2e/sample.e2e.test.ts',
    ABELE_GESTURE_LEASE_MAX_SECONDS: '15',
  })
  try {
    expect(
      await withNativeGesture(async () => {
        expect(readFileSync(log, 'utf8')).toBe('acquire\n')
        return 7
      })
    ).toBe(7)
    await expect(
      withNativeGesture(async () => {
        throw Error('action failed')
      })
    ).rejects.toThrow('action failed')
    expect(readFileSync(log, 'utf8')).toBe('acquire\nrelease\nacquire\nrelease\n')
    const api = {
      sendCommand: async () => {
        expect(readFileSync(log, 'utf8')).toContain('acquire\nrelease\nacquire\nrelease\nacquire\n')
      },
    }
    const source = nativeInputSource(
      "(async () => nativeInputCommand(api, 'Input.insertText', { text: 'sample' }))()"
    )
    await new Function('require', 'api', `return ${source}`)(
      Module.createRequire(import.meta.url),
      api
    )
    expect(readFileSync(log, 'utf8')).toBe('acquire\nrelease\nacquire\nrelease\nacquire\nrelease\n')
    const probe = nativeInputProbe(`(async () => {
      const cdp = (method, params) => debuggerApi.sendCommand(method, params)
      return cdp('Input.insertText', { text: 'sample' })
    })()`)
    const remote = { getCurrentWebContents: () => ({ debugger: api }) }
    const nodeRequire = Module.createRequire(import.meta.url)
    const probeRequire = (id: string) => (id === '@electron/remote' ? remote : nodeRequire(id))
    await new Function('require', `return ${probe}`)(probeRequire)
    expect(readFileSync(log, 'utf8')).toBe(
      'acquire\nrelease\nacquire\nrelease\nacquire\nrelease\nacquire\nrelease\n'
    )
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

it('rejects a direct native command in a scoped renderer script', () => {
  process.env.ABELE_GESTURE_LEASE_FILE = 'tests/e2e/sample.e2e.test.ts'
  const direct = ['api.sendCommand(', "'Input.dispatchMouseEvent'", ', {})'].join('')
  expect(() => nativeInputSource(direct)).toThrow('native input outside helper')
  expect(() => nativeInputSource('api.sendCommand(method, {})')).toThrow(
    'native input outside helper'
  )
  expect(nativeInputSource("api.sendCommand('Page.captureScreenshot', {})")).toContain(
    'Page.captureScreenshot'
  )
})
