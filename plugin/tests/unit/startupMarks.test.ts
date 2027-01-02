import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { transformSync } from 'esbuild'
import { describe, expect, it } from 'vitest'

// Execute the real lifecycle body, with feature work replaced by named no-ops. This tests
// the placement of the boundaries without importing the entire plugin into the fake DOM.
const source = readFileSync('src/main.ts', 'utf8')
const file = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true)
const plugin = file.statements.find(ts.isClassDeclaration)!
const body = plugin.members.find((m) => m.name?.getText(file) === 'onload') as ts.MethodDeclaration
const buildFlag = file.statements.find(
  (statement) =>
    ts.isVariableStatement(statement) &&
    statement.declarationList.declarations.some((d) => d.name.getText(file) === 'testingBuild')
)!
// Keep the real module-level guard in scope and inline the release defines as Vite does.
const { code: js } = transformSync(
  `${buildFlag.getText(file)}\nasync function load() ${body.body!.getText(file)}`,
  {
    loader: 'ts',
    target: 'es2022',
    define: { 'process.env.NODE_ENV': '"production"', __ABELE_TEST_SHARING__: 'false' },
  }
)

describe('startup mark boundaries', () => {
  it.each([false, true])('brackets every synchronous phase with AI enabled=%s', async (enabled) => {
    for (const ready of [false, true]) {
      const events: string[] = ['evalStart', 'evalEnd']
      const callbacks: Array<() => void> = []
      const timers: Array<() => void> = []
      let layoutReady = ready
      const workspace = {
        onLayoutReady(fn: () => void) {
          layoutReady ? fn() : callbacks.push(fn)
        },
      }
      const noop = () => {}
      const config = { init: noop, ai: { enabled } }
      const names = {
        markLoad: (name: string) => events.push(name),
        primeVaultMutationEvents: () => events.push('vault epoch events'),
        beginStartup: noop,
        pauseClosedVaultFileWatches: noop,
        ChatService: { getInstance: () => ({ savedBackgroundChatPaths: () => new Set() }) },
        startVaultFileTriggers: () => {
          events.push('file triggers')
          return noop
        },
        yieldSyncTask: async () => {},
        dayjs: { extend: noop },
        weekday: {},
        updateLocale: {},
        dayOfYear: {},
        AbeleConfig: { getInstance: () => config },
        GlobalStore: {
          getInstance: () => ({
            initTasksList: () => events.push('built tasks'),
            initFinance: () => events.push('built finance'),
            initTimeTracking: () => events.push('built time tracking'),
          }),
        },
        window: { setTimeout: (fn: () => void) => timers.push(fn) },
        document: { body: { classList: { add: noop } } },
        startupStepAsync: async (name: string) => {
          events.push(name)
        },
        startupStep: (name: string, run: () => void) => {
          events.push(name)
          if (
            [
              'locale',
              'tasks index',
              'finance index',
              'time tracking index',
              'exchange rates',
            ].includes(name)
          )
            run()
        },
        startExchangeRates: (instance: { app: { workspace: typeof workspace } }) =>
          instance.app.workspace.onLayoutReady(() =>
            events.push(`rates saw finance:${events.includes('built finance')}`)
          ),
        initializeLocale: (locale: string) => events.push(`initializeLocale:${locale}`),
        hostLocale: () => ({ format: 'de' }),
        createPluginSecrets: () => ({}),
        setSecrets: noop,
        initializeDestinations: noop,
        setRequestGuard: noop,
        setKeyboardDiagnostics: noop,
        process: { env: { NODE_ENV: 'production' } },
        AbeleSettingTab: class {},
        Platform: { isDesktopApp: false },
        registerFocusRelease: noop,
        console: { debug: noop },
      }
      const load = new Function(...Object.keys(names), `${js}; return load`)(
        ...Object.values(names)
      )
      const instance = {
        app: { workspace },
        starting: true,
        addSettingTab: noop,
        register: noop,
        syncTimeline: { mark: (phase: string) => events.push(`sync:${phase}`) },
      }
      await load.call(instance)
      expect(events.at(-1)).toBe('onloadEnd')
      layoutReady = true
      callbacks.forEach((fn) => fn())
      expect(events).not.toContain('built tasks')
      timers.forEach((fn) => fn())
      expect(instance.starting).toBe(false)
      // Saved local/node presentations are independent of model execution being enabled.
      expect(events.filter((event) => event === 'chat tabs')).toHaveLength(1)
      for (const name of [
        'evalStart',
        'evalEnd',
        'onloadStart',
        'onloadEnd',
        'vault epoch events',
        'locale',
        'settings section storage',
        'settings section source',
        'initializeLocale:de',
        'layoutStart',
        'layoutEnd',
      ]) {
        expect(
          events.filter((e) => e === name),
          name
        ).toHaveLength(1)
      }
      const before = (a: string, b: string) =>
        expect(events.indexOf(a), `${a} before ${b}`).toBeLessThan(events.indexOf(b))
      before('evalStart', 'evalEnd')
      before('evalEnd', 'onloadStart')
      before('onloadStart', 'onloadEnd')
      before('onloadStart', 'vault epoch events')
      before('vault epoch events', 'locale')
      before('onloadStart', 'locale')
      before('locale', 'initializeLocale:de')
      before('initializeLocale:de', 'settings')
      before('settings section storage', 'settings')
      before('settings', 'settings section source')
      before('layoutStart', 'layoutEnd')
      before('sync:onload', 'sync:layout-ready')
      before('file triggers', 'chat tabs')
      before('links', 'onloadEnd')
      before('layoutEnd', 'tasks index')
      before('onloadEnd', 'tasks index')
      before('tasks index', 'finance index')
      before('finance index', 'time tracking index')
      before('tasks index', 'built tasks')
      before('finance index', 'built finance')
      expect(events.filter((event) => event === 'rates saw finance:true')).toHaveLength(1)
      before('time tracking index', 'built time tracking')
      before(ready ? 'layoutEnd' : 'onloadEnd', ready ? 'onloadEnd' : 'layoutStart')
    }
  })
})
