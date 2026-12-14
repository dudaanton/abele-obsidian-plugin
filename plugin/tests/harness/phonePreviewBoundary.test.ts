import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { transformSync } from 'esbuild'
import { withNativeSheetCleanup } from '../e2e/helpers/nativeSheetCleanup'
import { ensurePhoneVisible, phonePageReadiness } from '../e2e/helpers/phoneVisibility'
import { nativePreviewClose, phoneFocusProbe } from '../e2e/helpers/nativePreviewControl'

it('registers phone recovery without first blocking on an unresponsive page', () => {
  const source = readFileSync('tests/e2e/helpers/liveWindow.ts', 'utf8')
  const code = transformSync(source, { loader: 'ts', format: 'cjs' }).code
  const availability = vi.fn(() => {
    throw new Error('page unavailable')
  })
  const beforeAll = vi.fn()
  const imports: Record<string, unknown> = {
    vitest: { beforeAll, afterAll: vi.fn(), beforeEach: vi.fn() },
    './target': { onPhone: () => true },
    './obsidianCli': { isObsidianRunning: availability },
  }
  expect(() =>
    new Function('require', 'exports', code)((name: string) => imports[name] ?? {}, {})
  ).not.toThrow()
  expect(beforeAll).toHaveBeenCalledOnce()
  expect(availability).not.toHaveBeenCalled()
})

it('native cleanup handshakes with a visible page without sending Close, Home or launch', async () => {
  const source = readFileSync('tests/e2e/helpers/phoneVisibilityDriver.ts', 'utf8')
  const code = transformSync(source, { loader: 'ts', format: 'cjs' }).code
  let probes = 0
  const syncStartup = vi.fn(() => [])
  const run = vi.fn(async (args: string[]) => {
    if (args[0] === 'call' && args[1] === '/state') return JSON.stringify({ state: 4 })
    if (args[0] !== 'eval') throw new Error('unexpected native action: ' + args[0])
    probes++
    const win = {
      document: {
        visibilityState: 'visible',
        readyState: 'complete',
        hasFocus: () => probes > 2,
        querySelector: () => ({}),
      },
      app: { workspace: { layoutReady: true }, plugins: { plugins: { abele: { _loaded: true } } } },
      __abeleTest: { syncStartup },
    }
    return JSON.stringify({
      type: 'object',
      value: new Function('window', 'return ' + args[4])(win),
    })
  })
  const imports: Record<string, unknown> = {
    './phone': { driverAsync: run },
    './phoneVisibility': { ensurePhoneVisible, phonePageReadiness },
    './nativePreviewControl': { nativePreviewClose, phoneFocusProbe },
    'node:fs': {},
    'node:os': {},
    'node:path': {},
  }
  const module = {
    exports: {} as { verifyPhoneVisible(file: string, recovery?: 'boundary'): Promise<void> },
  }
  new Function('require', 'module', 'exports', code)(
    (name: string) => imports[name],
    module,
    module.exports
  )
  // Boundary readiness still waits; in-test cleanup now exits as soon as no native preview exists.
  await module.exports.verifyPhoneVisible('sample.e2e.test.ts', 'boundary')
  expect(probes).toBe(5)
  expect(syncStartup).toHaveBeenCalledTimes(5)
  expect(run.mock.calls.every(([args]) => args[0] === 'eval' || args[0] === 'call')).toBe(true)
})

it('verifies native opening cleanup and clears inherited native UI before page transport setup', () => {
  const external = readFileSync('tests/e2e/syncExternalFiles.e2e.test.ts', 'utf8')
  expect(external).toContain('await verifyPhoneVisible()')
  const boundary = readFileSync('tests/e2e/helpers/liveWindow.ts', 'utf8')
  const recovery = boundary.indexOf('await recoverPhoneBoundary()')
  expect(recovery).toBeGreaterThanOrEqual(0)
  expect(recovery).toBeLessThan(boundary.indexOf('await assertPhoneHostTransport()'))
  expect(boundary).toContain('await recoverPhoneBoundary(currentFile)')
})

it('does nothing inside a test when native UI contains no preview, even if page evaluation would fail', async () => {
  const code = transformSync(readFileSync('tests/e2e/helpers/phoneVisibilityDriver.ts', 'utf8'), {
    loader: 'ts',
    format: 'cjs',
  }).code
  const run = vi.fn(async (args: string[]) => {
    if (args[0] === 'call' && args[1] === '/source') return 'Application\n  WebView'
    throw new Error('No action or page probe should be attempted')
  })
  const imports: Record<string, unknown> = {
    './phone': { driverAsync: run },
    './phoneVisibility': { ensurePhoneVisible, phonePageReadiness },
    './nativePreviewControl': { nativePreviewClose, phoneFocusProbe },
    'node:fs': {},
    'node:os': {},
    'node:path': {},
  }
  const module = { exports: {} as { verifyPhoneVisible(file: string): Promise<void> } }
  new Function('require', 'module', 'exports', code)(
    (name: string) => imports[name],
    module,
    module.exports
  )
  await module.exports.verifyPhoneVisible('sample.e2e.test.ts')
  expect(run.mock.calls.map(([args]) => args.slice(0, 2))).toEqual([['call', '/source']])
})

it('verifies the page after the native cleanup returns an empty alert inventory, even on failure', async () => {
  const source = readFileSync('tests/e2e/syncExternalFiles.e2e.test.ts', 'utf8')
  const start = source.indexOf('async function openingStep(')
  const declaration = source.slice(start, source.indexOf('\nasync function shot', start))
  const verify = vi.fn(async () => {})
  const cleanup = vi.fn(withNativeSheetCleanup)
  const opening = new Function(
    'onPhone',
    'withNativeSheetCleanup',
    'driver',
    'verifyPhoneVisible',
    transformSync(declaration + ';return openingStep', { loader: 'ts' }).code
  )(
    () => true,
    cleanup,
    () => JSON.stringify({ alert: null }),
    verify
  )
  const failure = new Error('opening failed')
  await expect(
    opening(async () => {
      throw failure
    })
  ).rejects.toBe(failure)
  expect(cleanup).toHaveBeenCalledOnce()
  expect(verify).toHaveBeenCalledOnce()
})
