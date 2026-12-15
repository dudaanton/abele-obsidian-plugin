// @vitest-environment node
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { expect, it } from 'vitest'

// Execute the live case orchestration with a fake renderer. No app, server or device is used.
function reloadCase(file: string, failReload: boolean) {
  const events: string[] = []
  const stop = new Error('stop after reload boundary')
  let body!: () => Promise<void>
  const local = JSON.stringify({ 'editor:toggle-italic': [{ modifiers: ['Mod'], key: 'I' }] })
  const device = {
    run: (script: string) => {
      if (
        script.includes('setTimeout(()=>button.click()') ||
        (script.includes('button.click();return true') &&
          script.includes('__abeleReviewBeforeReload'))
      )
        events.push('reload')
      if (script.includes('return {bytes:'))
        return {
          bytes: JSON.stringify({ 'editor:toggle-italic': [{ modifiers: ['Mod'], key: 'I' }] }),
          stat: null,
        }
      return true
    },
    create: () => {},
    read: () => local,
    pause: async () => {},
    long: async () => {},
    syncNow: async () => {},
    waitIdle: async () => {
      throw stop
    },
    rows: () => [],
    vault: () => ({}),
  }
  const fixture = {
    primary: device,
    peer: device,
    root: 'Sample',
    ids: new Map([[device, []]]),
    connect: async () => 'sample-id',
    cycle: async () => {},
    put: async () => {},
    items: async () => [{ path: '.obsidian/hotkeys.json', sha: 'sample-local-sha' }],
    server: { httpTrace: () => [] },
  }
  const deps: Record<string, unknown> = {
    '@abele/sync-sdk/core': { sha256: async () => 'sample-local-sha' },
    vitest: {
      expect,
      it: {
        each: () => (_name: string, work: (phase: string) => Promise<void>) => {
          body = () => work('upload')
        },
      },
    },
    './helpers/syncLiveCases': {
      liveSuite: () => () => fixture,
      liveCase: (_file: string, name: string, _ids: number[], work: () => Promise<void>) => {
        if (name.startsWith('settings review keeps')) body = work
      },
    },
    './helpers/syncVault': {
      waitFor: async () => {
        events.push('ready')
        if (failReload) throw stop
      },
    },
    './helpers/phoneWindow': {
      takeReloadLock: async () => {
        events.push('lock')
      },
      releaseReloadLock: () => {
        events.push('unlock')
      },
      reloadAs: async () => {},
    },
    './helpers/target': { onPhone: () => false },
    './helpers/syncFixtureRules': { syncFixtureRules: () => '' },
    './helpers/syncDiagnostics': { captureSyncFailure: () => 'fake diagnostic' },
  }
  const source = readFileSync(`tests/e2e/${file}.e2e.test.ts`, 'utf8')
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  new Function('require', 'exports', code)((name: string) => {
    if (!(name in deps)) throw new Error('Unexpected dependency: ' + name)
    return deps[name]
  }, {})
  return { events, run: () => body() }
}

it.each(['syncReindex', 'syncSettings'])(
  '%s owns the reload lock through readiness and releases it on success or failure',
  async (file) => {
    for (const failReload of [false, true]) {
      const test = reloadCase(file, failReload)
      await expect(test.run()).rejects.toThrow()
      expect(test.events).toEqual(['lock', 'reload', 'ready', 'unlock'])
    }
  }
)
