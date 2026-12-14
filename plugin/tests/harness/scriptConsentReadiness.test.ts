import { readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { createFixtureTab } from '../e2e/helpers/phoneFixtureWorkspace'

const source = (name: string) => readFileSync(`tests/e2e/${name}.e2e.test.ts`, 'utf8')

function toolbar(app: unknown, service: unknown, settings?: unknown) {
  const template = source('scriptToolbar').match(/const PRELUDE = `([\s\S]*?)`\n/)![1]
  const prelude = new Function('createFixtureTab', 'NOTE', 'SCRIPTS', `return \`${template}\``)(
    createFixtureTab,
    'sample.md',
    'Scripts'
  )
  const config = settings ?? { ai: {}, saveSettings: async () => {} }
  return new Function(
    'app',
    'window',
    `${prelude}; return { rewrite, pin, phone, idOf, phoneState }`
  )(app, {
    __abeleTest: {
      AbeleConfig: { getInstance: () => config },
      ScriptService: { getInstance: () => service },
    },
  }) as {
    rewrite: (path: string, text: string) => Promise<void>
    pin: (names: string[]) => Promise<void>
    phone: () => string[]
    idOf: (name: string) => string
    phoneState: (expected: string[]) => Promise<string[]>
  }
}

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('drains queued script discovery before the next toolbar mutation', async () => {
  vi.useFakeTimers()
  let indexed = 'old'
  const discover = vi.fn(async () => {
    // Joining an in-flight pass does not await the requested follow-up pass.
    setTimeout(() => {
      indexed = 'renamed'
    }, 1200)
  })
  const service = {
    discover,
    refreshForReview: async () => {
      await discover()
      while (indexed !== 'renamed') await new Promise((resolve) => setTimeout(resolve, 50))
    },
  }
  const app = { vault: { getAbstractFileByPath: () => ({}), modify: async () => {} } }
  const done = vi.fn()
  void toolbar(app, service).rewrite('Scripts/sample.js', 'renamed').then(done)
  await vi.advanceTimersByTimeAsync(500)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(800)
  expect(done).toHaveBeenCalledOnce()
  expect(indexed).toBe('renamed')
})

it('waits for each phone toolbar transition before issuing the next mutation', async () => {
  vi.useFakeTimers()
  const headed = 'abele:abele:script-e2e-toolbar-headed'
  const renamed = 'abele:abele:script-e2e-toolbar-renamed'
  const pinned = 'abele:abele:script-e2e-toolbar-pinned'
  const hand = 'editor:toggle-bold'
  let commands = [headed, hand]
  let name = 'E2E toolbar headed'
  const config = {
    ai: { toolbarScripts: [] as string[] },
    saveSettings: async () => {
      const next = commands.filter((id) => id !== pinned)
      if (config.ai.toolbarScripts.length) next.unshift(pinned)
      setTimeout(() => {
        commands = next
      }, 1200)
    },
  }
  const app = {
    commands: { findCommand: () => ({}) },
    vault: {
      getConfig: () => commands,
      setConfig: (_key: string, value: string[]) => {
        commands = value
      },
      getAbstractFileByPath: () => ({}),
      modify: async (_file: unknown, text: string) => {
        const previous = name.includes('renamed') ? renamed : headed
        name = text.includes('renamed') ? 'E2E toolbar renamed' : 'E2E toolbar headed'
        const nextId = name.includes('renamed') ? renamed : headed
        const next = commands.map((id) => (id === previous ? nextId : id))
        setTimeout(() => {
          commands = next
        }, 1200)
      },
    },
  }
  const service = {
    refreshForReview: async () => {},
    getAll: () => [
      { meta: { name }, commandId: (name.includes('renamed') ? renamed : headed).slice(6) },
      { meta: { name: 'E2E toolbar pinned' }, commandId: pinned.slice(6) },
    ],
  }
  const functions = toolbar(app, service, config)
  const raw = source('scriptToolbar')
  const start = raw.indexOf('      const hand =')
  const end = raw.indexOf('    `)', start)
  const body = new Function('SCRIPTS', 'HEADED', 'HAND', `return \`${raw.slice(start, end)}\``)(
    'Scripts',
    'E2E toolbar headed',
    hand
  )
  const run = new Function(...Object.keys(functions), 'app', `return (async () => { ${body} })()`)
  const done = vi.fn()
  void run(...Object.values(functions), app).then(done)
  await vi.advanceTimersByTimeAsync(500)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(8000)
  expect(done).toHaveBeenCalledOnce()
  expect(done.mock.calls[0][0].pinnedOff).toEqual([renamed, hand])
  expect(done.mock.calls[0][0].takenOff).toEqual([hand])
})

it('rejects a phone toolbar which keeps the old command after rename', async () => {
  vi.useFakeTimers()
  const { phoneState } = toolbar({ vault: { getConfig: () => ['sample-old-command'] } }, {})
  const result = phoneState(['sample-renamed-command']).catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(9000)
  expect(await result).toBeInstanceOf(Error)
  expect(((await result) as Error).message).toContain('sample-renamed-command')
  expect(((await result) as Error).message).toContain('sample-old-command')
})

function replacement(read: () => Promise<string>): Promise<string> {
  const raw = source('interceptorAnswer')
  const template = raw.match(/const replaced = `([\s\S]*?)`\n/)![1]
  const untilDefinition = raw.slice(raw.indexOf('  const until ='), raw.indexOf('  const T ='))
  const prelude = `const wait = ms => new Promise(resolve => setTimeout(resolve, ms)); ${untilDefinition}`
  const script = new Function('prelude', 'onPhone', 'CHAT', `return \`${template}\``)(
    prelude,
    () => true,
    'sample.abchat'
  )
  const first = { id: 'first', content: 'The lamp is on the shelf', revisions: [] }
  const session = { answerCheck: { value: false }, isStreaming: { value: false } }
  const el = { scrollIntoView: () => {}, querySelector: () => ({ getAttribute: () => '' }) }
  const app = { vault: { getAbstractFileByPath: () => ({}), read } }
  const P = { requests: [[], []], first: Promise.resolve() }
  const run = new Function(
    'app',
    'session',
    'answers',
    'P',
    'document',
    'getComputedStyle',
    'qa',
    `return ${script}`
  )
  return run(
    app,
    () => session,
    () => [first, { content: 'Second answer.' }],
    P,
    { querySelector: () => el },
    () => ({ opacity: '1' }),
    () => []
  )
}

it('observes deferred interceptor persistence without forcing a save', async () => {
  vi.useFakeTimers()
  let disk = ''
  setTimeout(() => {
    disk = 'The lamp is on the shelf "by":"interceptor"'
  }, 1400)
  const done = vi.fn()
  void replacement(async () => disk).then(done)
  await vi.advanceTimersByTimeAsync(600)
  expect(done).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1000)
  expect(JSON.parse(done.mock.calls[0][0]).onDisk).toBe(true)
})

it('still fails when the replaced answer never reaches disk', async () => {
  vi.useFakeTimers()
  const result = replacement(async () => '').catch((error: unknown) => error)
  await vi.advanceTimersByTimeAsync(16000)
  expect(await result).toBeInstanceOf(Error)
  expect(((await result) as Error).message).toContain(
    'the replaced answer and its revision on disk'
  )
})
