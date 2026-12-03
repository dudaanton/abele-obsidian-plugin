import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { transformSync } from 'esbuild'
import { expect, it, vi } from 'vitest'
import { desktopWindowStateScript } from '../e2e/helpers/desktopWindowState'

it('does not wrap an exhausted helper retry in another retry at the file boundary', async () => {
  const source = readFileSync(join(__dirname, '../e2e/helpers/liveWindow.ts'), 'utf8')
  const code = transformSync(source, { loader: 'ts', format: 'cjs' }).code
  let setup!: () => Promise<void>
  const focus = vi.fn(() => {
    throw new Error('obsidian dev:cdp gave no answer (3 attempts; idempotent retry exhausted)')
  })
  const evalLong = vi.fn(() => '[]')
  const cli = Object.fromEntries(
    [
      'assertWindowDrawn',
      'closeStrayWindows',
      'notesInEditor',
      'setBackgroundThrottling',
      'useDomMenus',
      'waitForLinkIndex',
    ].map((name) => [name, vi.fn()])
  )
  const imports: Record<string, unknown> = {
    vitest: {
      beforeAll: (fn: () => Promise<void>) => {
        setup = fn
      },
      afterAll: () => {},
      beforeEach: () => {},
    },
    './obsidianCli': {
      ...cli,
      evalLong,
      isObsidianRunning: () => true,
      setFocusEmulation: focus,
    },
    './target': { onPhone: () => false },
    './phone': {},
    './fixtureBoundary': { dismissBoundaryNotices: async (): Promise<unknown[]> => [] },
    './desktopWindowState': { desktopWindowStateScript },
  }
  new Function('require', 'exports', code)((name: string) => imports[name], {})
  await expect(setup()).rejects.toThrow('3 attempts')
  expect(evalLong).toHaveBeenNthCalledWith(1, desktopWindowStateScript('restore'), 30_000)
  expect(focus).toHaveBeenCalledOnce()
})

it('reports every cleanup failure while still checking current and saved root ownership', async () => {
  const source = readFileSync(join(__dirname, '../e2e/helpers/liveWindow.ts'), 'utf8')
  const code = transformSync(source, { loader: 'ts', format: 'cjs' }).code
  let setup!: () => Promise<void>, teardown!: () => Promise<void>
  let beforeTest!: (context: { task: { file: { filepath: string }; name: string } }) => void
  const close = vi.fn()
  const current = vi.fn(() => {
    throw Error('current root leak')
  })
  const saved = vi.fn(async () => {
    throw Error('saved root leak')
  })
  const noop = () => {}
  const imports: Record<string, unknown> = {
    vitest: {
      beforeAll: (fn: () => Promise<void>) => {
        setup = fn
      },
      afterAll: (fn: () => Promise<void>) => {
        teardown = fn
      },
      beforeEach: (fn: typeof beforeTest) => {
        beforeTest = fn
      },
      onTestFailed: noop,
    },
    './obsidianCli': {
      isObsidianRunning: () => true,
      insideCoveredPhone: () => false,
      cliCost: () => ({}),
      closeStrayWindows: close,
      notesInEditor: noop,
      setBackgroundThrottling: noop,
      setFocusEmulation: noop,
      useDomMenus: noop,
      waitForLinkIndex: noop,
      assertWindowDrawn: noop,
      evalLong: () => '[]',
    },
    './target': { onPhone: () => false },
    './phone': {},
    './fixtureBoundary': { dismissBoundaryNotices: async (): Promise<unknown[]> => [] },
    './desktopWindowState': { desktopWindowStateScript },
    './rootViews': { snapshotRootViews: (): unknown[] => [], assertNoLeakedRootViews: current },
    './savedRootViews': {
      snapshotSavedRootViews: async () => ({}),
      assertNoLeakedSavedRootViews: saved,
    },
  }
  new Function('require', 'exports', code)((name: string) => imports[name], {})
  await setup()
  beforeTest({ task: { file: { filepath: '/sample/layout.e2e.test.ts' }, name: 'phone drawer' } })
  close.mockImplementation(() => {
    throw Error('window cleanup failure')
  })
  const failure = (await teardown().catch((error) => error)) as AggregateError
  expect(failure.errors.map(String)).toEqual([
    'Error: window cleanup failure',
    'Error: current root leak',
    'Error: saved root leak',
  ])
  expect(current).toHaveBeenCalledOnce()
  expect(saved).toHaveBeenCalledOnce()
  expect(saved).toHaveBeenCalledWith({}, 'layout.e2e.test.ts > phone drawer')
})
