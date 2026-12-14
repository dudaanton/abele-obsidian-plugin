import { readFileSync } from 'node:fs'
import { expect, it, vi } from 'vitest'
import { transformSync } from 'esbuild'
import { withNativeSheetCleanup } from '../e2e/helpers/nativeSheetCleanup'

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

it('verifies native opening cleanup and clears inherited native UI before page transport setup', () => {
  const external = readFileSync('tests/e2e/syncExternalFiles.e2e.test.ts', 'utf8')
  expect(external).toContain('await verifyPhoneVisible()')
  const boundary = readFileSync('tests/e2e/helpers/liveWindow.ts', 'utf8')
  const recovery = boundary.indexOf('await recoverPhoneBoundary()')
  expect(recovery).toBeGreaterThanOrEqual(0)
  expect(recovery).toBeLessThan(boundary.indexOf('await assertPhoneHostTransport()'))
  expect(boundary).toContain('await recoverPhoneBoundary(currentFile)')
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
