// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

const source = ts.createSourceFile(
  'obsidianCli.ts',
  readFileSync('tests/e2e/helpers/obsidianCli.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
)
const declaration = source.statements.find(
  (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'reopenVaultWindow'
)!
const code = ts.transpile(declaration.getText(source).replace('export ', ''))

function reopenFixture(
  change: 'neighbor' | 'process' | 'old window' | 'last window' | 'late neighbor'
) {
  const events: string[] = []
  const windowFor = (id: number) => ({
    id,
    webContents: { id: id + 100 },
    isDestroyed: () => false,
  })
  const original = {
    ...windowFor(1),
    close: () => {
      events.push('close selected window')
      if (change !== 'old window') windows = windows.filter((win) => win !== original)
    },
  }
  let current = original as ReturnType<typeof windowFor>
  let windows = ['last window', 'late neighbor'].includes(change)
    ? [current]
    : [current, windowFor(2)]
  let mainPid = 100
  let generation = 1
  let clock = 0
  let scheduledClose: (() => void) | undefined
  let ready: (() => boolean) | undefined
  const remote = {
    getCurrentWindow: () => current,
    getGlobal: () => ({ pid: mainPid }),
    BrowserWindow: {
      getAllWindows: () => windows,
    },
  }
  const app = {
    vault: { getName: () => 'sample-vault' },
    workspace: { layoutReady: true, requestSaveLayout: { run: async () => {} } },
  }
  const evaluate = (probe: string) =>
    new Function('require', 'app', 'window', 'performance', 'setTimeout', `return ${probe}`)(
      () => remote,
      app,
      { __abeleTest: {} },
      { timeOrigin: generation },
      (callback: () => void) => {
        scheduledClose = callback
      }
    )
  const dependencies = {
    onPhone: () => false,
    TARGET_VAULT: 'sample-vault',
    takeReloadLock: async () => {
      events.push('lock')
    },
    closeStrayWindows: () => {},
    evalJsonIdempotent: evaluate,
    evalRawIdempotent: evaluate,
    evalRaw: evaluate,
    rendererControl: evaluate,
    rendererBarrier: {
      invalidate: (_vault: string, _operation: string, probe: (remaining: number) => boolean) => {
        ready = () => probe(2000)
      },
      wait: () => {
        expect(ready?.()).toBe(true)
      },
    },
    pauseAsync: async (ms: number) => {
      clock += ms
      if (change === 'late neighbor' && windows.length === 1 && clock < 1000)
        windows.push(windowFor(2))
      const callback = scheduledClose
      scheduledClose = undefined
      callback?.()
    },
    Date: { now: () => clock },
    execFileSync: () => {
      events.push('open selected vault')
      current = windowFor(3)
      generation++
      windows.push(current)
      if (change === 'neighbor')
        windows = windows.filter((win) => win.id !== 2).concat(windowFor(4))
      if (change === 'process') mainPid++
    },
    setBackgroundThrottling: () => {},
    wakeWindow: () => {},
    waitForLinkIndex: () => {},
    RELOAD_LOCK: 'sample-lock',
    join: () => '',
    unlinkSync: () => {},
    rmdirSync: () => {
      events.push('unlock')
    },
    console: { info: vi.fn() },
  }
  const run = new Function(...Object.keys(dependencies), `${code}; return reopenVaultWindow`)(
    ...Object.values(dependencies)
  ) as () => Promise<void>
  return { run, events }
}

it('reopens the selected vault while a neighboring window is replaced', async () => {
  const { run, events } = reopenFixture('neighbor')
  await run()
  expect(events).toEqual(['lock', 'close selected window', 'open selected vault', 'unlock'])
})

it.each(['process', 'old window'] as const)(
  'rejects a reopen with a changed %s witness',
  async (change) => {
    const { run, events } = reopenFixture(change)
    await expect(run()).rejects.toThrow('Vault renderer did not close/reopen with a fresh context')
    expect(events).toEqual(['lock', 'close selected window', 'open selected vault', 'unlock'])
  }
)

it('refuses to close the last window', async () => {
  const { run, events } = reopenFixture('last window')
  await expect(run()).rejects.toThrow('last window')
  expect(events).toEqual(['lock', 'unlock'])
})

it('waits for a replacement neighboring window before closing the selected vault', async () => {
  const { run, events } = reopenFixture('late neighbor')
  await run()
  expect(events).toEqual(['lock', 'close selected window', 'open selected vault', 'unlock'])
})
